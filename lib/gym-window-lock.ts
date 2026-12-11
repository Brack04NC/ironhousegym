// Each successful version upgrade grants one window exclusive ownership. A
// live owner keeps its connection open, including while its tab is suspended.
// The browser closes that connection when the document is destroyed.
function waitForDatabaseLock(name: string, signal: AbortSignal, acquired: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    let held: IDBDatabase | undefined;
    const release = () => { held?.close(); resolve(); };
    signal.addEventListener('abort', release, {once: true});
    function open(version?: number) {
      if (signal.aborted) return;
      const request = indexedDB.open(name, version);
      let upgraded = false;
      request.onupgradeneeded = () => { upgraded = version !== undefined; };
      request.onerror = () => {
        if (signal.aborted) return;
        if (request.error?.name === 'VersionError') open();
        else reject(request.error);
      };
      request.onsuccess = () => {
        const db = request.result;
        if (signal.aborted) { db.close(); return; }
        if (upgraded) {
          held = db;
          db.onclose = () => reject(new Error('Connessione al dispositivo interrotta.'));
          acquired();
        } else {
          const next = db.version + 1;
          db.close();
          open(next);
        }
      };
    }
    open();
  });
}

export async function holdGymWindow(owner: string, signal: AbortSignal, acquired: () => void) {
  const name = 'iron-house-window:' + owner;
  if (signal.aborted) return;
  if (typeof navigator.locks?.request === 'function') {
    await navigator.locks.request(name, {signal}, async () => {
      if (signal.aborted) return;
      const released = new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), {once: true}));
      acquired();
      await released;
    });
  } else {
    await waitForDatabaseLock(name, signal, acquired);
  }
}

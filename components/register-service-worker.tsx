'use client';

import {createContext, useContext, useEffect, useRef, useState, type ReactNode} from 'react';

type Readiness = 'preparing' | 'ready' | 'unavailable' | 'unsupported';
type InstallPrompt = Event & {prompt: () => Promise<unknown>};
type PwaStatus = {
  readiness: Readiness;
  updateAvailable: boolean;
  installed: boolean;
  install: (() => void) | null;
  retry: () => void;
};

const PwaContext = createContext<PwaStatus>({
  readiness: 'preparing', updateAvailable: false, installed: false, install: null, retry: () => {},
});
const updateInterval = 5 * 60 * 1000;

export const usePwaStatus = () => useContext(PwaContext);

function checkOfflineCache(controller: ServiceWorker, repair = false): Promise<boolean> {
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const timeout = window.setTimeout(() => finish(false), repair ? 15000 : 2500);
    function finish(ready: boolean) {
      window.clearTimeout(timeout);
      channel.port1.close();
      resolve(ready);
    }
    channel.port1.onmessage = event => finish(event.data?.ready === true);
    try {
      controller.postMessage({type: repair ? 'PREPARE_OFFLINE_CACHE' : 'CHECK_OFFLINE_CACHE'}, [channel.port2]);
    } catch {
      finish(false);
    }
  });
}

export function RegisterServiceWorker({children}: {children: ReactNode}) {
  const [readiness, setReadiness] = useState<Readiness>('preparing');
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const retryRef = useRef(() => {});

  useEffect(() => {
    const location = new URL(window.location.href);
    if (location.pathname === '/' && /^\?riprendi=[a-f0-9-]{36}$/.test(location.search)) {
      window.history.replaceState(window.history.state, '', '/' + location.hash);
    }
    const standalone = window.matchMedia('(display-mode: standalone)');
    const updateDisplay = () => setInstalled(standalone.matches ||
      (navigator as Navigator & {standalone?: boolean}).standalone === true);
    updateDisplay();
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    const onInstalled = () => { setInstalled(true); setPrompt(null); };
    standalone.addEventListener('change', updateDisplay);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      standalone.removeEventListener('change', updateDisplay);
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) {
      queueMicrotask(() => setReadiness('unsupported'));
      return;
    }
    const workers = navigator.serviceWorker;
    let registration: ServiceWorkerRegistration | undefined;
    let installing: ServiceWorker | null = null;
    let disposed = false;
    let revision = 0;
    let registering = false;
    let updateCheckedAt = -Infinity;
    let retryInstall = true;
    let retryTimer: number | undefined;

    async function refresh() {
      if (disposed) return;
      const check = ++revision;
      setUpdateAvailable(!!registration?.waiting && !!workers.controller);
      const controller = workers.controller;
      const ready = controller ? await checkOfflineCache(controller) : false;
      if (disposed || check !== revision) return;
      setReadiness(ready ? 'ready' : registration?.installing || registering ? 'preparing' : 'unavailable');
    }

    // The online event may precede a rejected registration or a redundant
    // worker. Retry at most once until the next reconnection.
    function retryFirstInstall() {
      if (disposed || workers.controller || !retryInstall || !navigator.onLine) return;
      retryInstall = false;
      retryTimer = window.setTimeout(() => {
        if (!workers.controller && navigator.onLine) void register('check');
      }, 1000);
    }

    function onStateChange() {
      void refresh();
      if (installing?.state === 'redundant') retryFirstInstall();
    }

    function onUpdate() {
      installing?.removeEventListener('statechange', onStateChange);
      installing = registration?.installing ?? null;
      installing?.addEventListener('statechange', onStateChange);
      void refresh();
    }

    async function install() {
      const result = await workers.register('/sw.js', {updateViaCache: 'none'});
      if (disposed) return;
      registration?.removeEventListener('updatefound', onUpdate);
      registration = result;
      registration.addEventListener('updatefound', onUpdate);
      onUpdate();
    }

    async function register(mode: 'initial' | 'check' | 'repair') {
      if (registering || disposed) return;
      window.clearTimeout(retryTimer);
      registering = true;
      if (mode === 'repair' || !workers.controller) setReadiness('preparing');
      try {
        // After a failed first install the browser removes the registration.
        // Calling update() on the retained object would always fail.
        if (!registration?.active && !registration?.installing && !registration?.waiting) {
          await install();
        } else if (mode !== 'initial' && !registration.installing && !registration.waiting) {
          updateCheckedAt = performance.now();
          try {
            await registration.update();
          } catch (error) {
            if (disposed || !(error instanceof DOMException) || error.name !== 'InvalidStateError') throw error;
            await install();
          }
        }
        if (mode === 'repair' && workers.controller) await checkOfflineCache(workers.controller, true);
      } catch {
        retryFirstInstall();
      } finally {
        registering = false;
        void refresh();
      }
    }

    function onReturn() {
      void refresh();
      if (navigator.onLine && (!workers.controller || performance.now() - updateCheckedAt >= updateInterval)) void register('check');
    }

    function onOnline() {
      retryInstall = true;
      onReturn();
    }

    function onVisibility() {
      if (document.visibilityState === 'visible') onReturn();
    }

    retryRef.current = () => void register('repair');
    workers.addEventListener('controllerchange', refresh);
    window.addEventListener('focus', onReturn);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    void register('initial');
    return () => {
      disposed = true;
      window.clearTimeout(retryTimer);
      workers.removeEventListener('controllerchange', refresh);
      registration?.removeEventListener('updatefound', onUpdate);
      installing?.removeEventListener('statechange', onStateChange);
      window.removeEventListener('focus', onReturn);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
      retryRef.current = () => {};
    };
  }, []);

  return <PwaContext.Provider value={{
    readiness,
    updateAvailable,
    installed,
    install: prompt ? () => { setPrompt(null); void prompt.prompt().catch(() => {}); } : null,
    retry: () => retryRef.current(),
  }}>{children}</PwaContext.Provider>;
}

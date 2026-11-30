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

    async function refresh() {
      if (disposed) return;
      const check = ++revision;
      setUpdateAvailable(!!registration?.waiting && !!workers.controller);
      const controller = workers.controller;
      const ready = controller ? await checkOfflineCache(controller) : false;
      if (disposed || check !== revision) return;
      setReadiness(ready ? 'ready' : registration?.installing || registering ? 'preparing' : 'unavailable');
    }

    function onUpdate() {
      installing?.removeEventListener('statechange', refresh);
      installing = registration?.installing ?? null;
      installing?.addEventListener('statechange', refresh);
      void refresh();
    }

    async function register(update: boolean) {
      if (registering || disposed) return;
      registering = true;
      if (update || !workers.controller) setReadiness('preparing');
      try {
        if (!registration) {
          const result = await workers.register('/sw.js', {updateViaCache: 'none'});
          if (disposed) return;
          registration = result;
          registration.addEventListener('updatefound', onUpdate);
          onUpdate();
        } else if (update) {
          await registration.update();
        }
        if (update && workers.controller) await checkOfflineCache(workers.controller, true);
      } catch {
        // Readiness is still measured against the actual controlling worker.
      } finally {
        registering = false;
        void refresh();
      }
    }

    retryRef.current = () => void register(true);
    workers.addEventListener('controllerchange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    void register(false);
    return () => {
      disposed = true;
      workers.removeEventListener('controllerchange', refresh);
      registration?.removeEventListener('updatefound', onUpdate);
      installing?.removeEventListener('statechange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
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

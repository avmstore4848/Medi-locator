import { registerSW } from 'virtual:pwa-register';
import { APP_BUILD_ID, APP_VERSION } from './version';

let swRegistration: ServiceWorkerRegistration | undefined;
let reloadingForUpdate = false;
let initialized = false;

function triggerCleanReload(): void {
  if (typeof window === 'undefined' || reloadingForUpdate) return;
  reloadingForUpdate = true;
  window.location.reload();
}

async function clearRuntimeCaches(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k)));
    }
  } catch {
    // ignore CacheStorage errors
  }
}

export async function checkLiveBuildVersion(forceReloadOnTap = false): Promise<{
  status: 'reloading' | 'up-to-date';
  version: string;
}> {
  if (typeof window === 'undefined') {
    return { status: 'up-to-date', version: APP_VERSION };
  }

  try {
    await swRegistration?.update().catch(() => {});
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update().catch(() => {})));
    }
  } catch {
    // ignore SW check errors
  }

  let remoteBuildId: string | undefined;
  let remoteVersion: string | undefined;

  try {
    const resp = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (resp.ok && (resp.headers.get('content-type') || '').includes('application/json')) {
      const data = (await resp.json()) as { buildId?: string; version?: string };
      remoteBuildId = data?.buildId;
      remoteVersion = data?.version;
    }
  } catch {
    // ignore transient offline fetch failures
  }

  const hasNewServerBuild =
    import.meta.env.PROD &&
    Boolean(remoteBuildId) &&
    remoteBuildId !== APP_BUILD_ID &&
    window.sessionStorage.getItem('medi_reloaded_build') !== remoteBuildId;

  if (hasNewServerBuild && remoteBuildId) {
    window.sessionStorage.setItem('medi_reloaded_build', remoteBuildId);
    await clearRuntimeCaches();
    triggerCleanReload();
    return { status: 'reloading', version: remoteVersion || APP_VERSION };
  }

  if (forceReloadOnTap) {
    await clearRuntimeCaches();
    if ('serviceWorker' in navigator) {
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
      } catch {
        // ignore unregister errors
      }
    }
    triggerCleanReload();
    return { status: 'reloading', version: remoteVersion || APP_VERSION };
  }

  return { status: 'up-to-date', version: remoteVersion || APP_VERSION };
}

export function initAutoAppUpdater(): void {
  if (typeof window === 'undefined' || initialized) return;
  initialized = true;

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (import.meta.env.PROD) {
        triggerCleanReload();
      }
    });
  }

  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      swRegistration = registration;
      if (!registration) return;
      void registration.update().catch(() => {});
      window.setInterval(() => {
        void registration.update().catch(() => {});
      }, 60 * 1000);
    },
  });

  void checkLiveBuildVersion(false);
  window.addEventListener('focus', () => void checkLiveBuildVersion(false));
  window.addEventListener('online', () => void checkLiveBuildVersion(false));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkLiveBuildVersion(false);
    }
  });
  window.setInterval(() => void checkLiveBuildVersion(false), 60 * 1000);
}

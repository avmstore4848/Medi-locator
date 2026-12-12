import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Immediate PWA + APK live-update handler
if (typeof window !== 'undefined') {
  let reloadingForUpdate = false;
  const triggerCleanReload = () => {
    if (reloadingForUpdate) return;
    reloadingForUpdate = true;
    window.location.reload();
  };

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (import.meta.env.PROD) {
        triggerCleanReload();
      }
    });
  }

  let swRegistration: ServiceWorkerRegistration | undefined;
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

  const checkLiveBuildVersion = async () => {
    void swRegistration?.update().catch(() => {});
    if (!import.meta.env.PROD) return;
    try {
      const resp = await fetch(`/version.json?t=${Date.now()}`, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!resp.ok) return;
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return;
      const data = (await resp.json()) as { buildId?: string };
      if (!data?.buildId || data.buildId === __APP_BUILD_ID__) return;

      const lastReloadedBuild = window.sessionStorage.getItem('medi_reloaded_build');
      if (lastReloadedBuild === data.buildId) return;
      window.sessionStorage.setItem('medi_reloaded_build', data.buildId);

      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => {})));
      }
      triggerCleanReload();
    } catch {
      // Ignore offline / transient check errors
    }
  };

  void checkLiveBuildVersion();
  window.addEventListener('focus', () => void checkLiveBuildVersion());
  window.addEventListener('online', () => void checkLiveBuildVersion());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkLiveBuildVersion();
    }
  });
  window.setInterval(() => void checkLiveBuildVersion(), 60 * 1000);
}

// Google Maps Platform Tier 1 quota & auth defense
(window as any).gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-auth-failed'));
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};
const origError = console.error;
console.error = (...args: unknown[]) => {
  origError.apply(console, args);
  const msg = args.map((a) => String(a)).join(' ');
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
  if (
    msg.includes('RefererNotAllowedMapError') ||
    msg.includes('InvalidKeyMapError') ||
    msg.includes('BillingNotEnabledMapError') ||
    msg.includes('ApiNotActivatedMapError')
  ) {
    window.dispatchEvent(new CustomEvent('gmp-auth-failed'));
  }
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

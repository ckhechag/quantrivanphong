import { isDesktopRuntime } from '../services/desktopBridge';

/**
 * Registers the native W3C Service Worker for Web / PWA environments ONLY.
 * Strictly skips registration inside Desktop runtimes (Tauri v2 / Electron).
 */
export function registerPwa(): void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (isDesktopRuntime()) return;
  if (!('serviceWorker' in navigator)) return;

  const isLocalhost =
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === '[::1]';
  const isSecureContext = window.location.protocol === 'https:' || isLocalhost;
  if (!isSecureContext) return;

  const doRegister = () => {
    void navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        void registration.update().catch(() => {});
      })
      .catch(() => {
        // Non-fatal: app still works normally without SW in preview/restricted iframes
      });
  };

  if (document.readyState === 'complete') {
    doRegister();
  } else {
    window.addEventListener('load', doRegister, { once: true });
  }
}

import { Capacitor } from '@capacitor/core';

/**
 * The web version (falyaktub.shahed.uk) opens without internet once it has
 * been opened online: the service worker keeps the app's files (see
 * scripts/sw.template.js). Only in a web PRODUCTION build — never in the
 * Android app, never in `npm run dev` (it would cache the dev server).
 */
export function registerServiceWorker(): void {
  if (Capacitor.getPlatform() !== 'web' || import.meta.env.DEV) return;
  if (!('serviceWorker' in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* the app still works online */ });
  };
  // After the page has loaded, so it never competes with the first paint —
  // and right away if that already happened (the bundle can run after `load`).
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

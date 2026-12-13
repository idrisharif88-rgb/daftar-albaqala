import { Capacitor } from '@capacitor/core';

/**
 * The web version (falyaktub.shahed.uk) opens without internet once it has
 * been opened online: the service worker keeps the app's files (see
 * scripts/sw.template.js). Only in a web PRODUCTION build — never in the
 * Android app, never in `npm run dev` (it would cache the dev server).
 *
 * Updates: a new build means a new sw.js. The browser checks for one when the
 * app comes back to the screen, every 30 minutes, after each sync and on
 * «تحقق من التحديث» in Settings. The new worker takes over at once
 * (skipWaiting), and `controllerchange` tells the page that the files it is
 * running are old → the «نسخة جديدة» bar offers a reload.
 */
export const WEB_UPDATES = Capacitor.getPlatform() === 'web' && !import.meta.env.DEV
  && typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

export const UPDATE_READY_EVENT = 'daftar:update-ready';

let registration: ServiceWorkerRegistration | null = null;
let updateReady = false;

export const isUpdateReady = () => updateReady;

export function registerServiceWorker(): void {
  if (!WEB_UPDATES) return;
  // A page with no worker yet (the very first visit) is not "old" when one arrives.
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || updateReady) return;
    updateReady = true;
    window.dispatchEvent(new Event(UPDATE_READY_EVENT));
  });
  const register = () => {
    navigator.serviceWorker.register('/sw.js')
      .then((r) => { registration = r; })
      .catch(() => { /* the app still works online */ });
  };
  // After the page has loaded, so it never competes with the first paint —
  // and right away if that already happened (the bundle can run after `load`).
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkForUpdate();
  });
  setInterval(() => { void checkForUpdate(); }, 30 * 60 * 1000);
}

/**
 * Ask the server for a newer build. Resolves true once a new version has
 * taken over (reload to use it), false when this is already the newest or
 * the check could not run (offline).
 */
export async function checkForUpdate(): Promise<boolean> {
  if (!WEB_UPDATES || !registration) return false;
  if (updateReady) return true;
  try {
    await registration.update();
  } catch {
    return false;
  }
  if (!registration.installing && !registration.waiting) return updateReady;
  // A new worker is installing: wait (briefly) for it to take over.
  return new Promise<boolean>((resolve) => {
    const done = () => { window.removeEventListener(UPDATE_READY_EVENT, done); clearTimeout(t); resolve(true); };
    const t = setTimeout(() => { window.removeEventListener(UPDATE_READY_EVENT, done); resolve(updateReady); }, 20000);
    window.addEventListener(UPDATE_READY_EVENT, done);
  });
}

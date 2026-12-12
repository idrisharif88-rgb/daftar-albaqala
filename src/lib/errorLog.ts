import { Capacitor } from '@capacitor/core';
import { API_BASE } from '../config';
import { FLAVOR } from '../flavors';
import { getToken } from './storage';

// The error log (server/src/routes/errorLog.ts): crashes, unhandled promises
// and sync failures are queued here and sent to the server, where the owner
// reads them in the Watcher. No question asked, signed in or not.
//
// Never sent: passwords, tokens, customer names, amounts or notes. Messages are
// scrubbed here and again on the server (phone numbers too). A random install
// id tells devices apart; the server adds the shop only from a valid token.

const QUEUE_KEY = 'daftar.error-queue-v1';
const INSTALL_KEY = 'daftar.install-id-v1'; // a device setting: kept at logout
const MAX_QUEUE = 50;
const SAME_MS = 60 * 1000; // the same error within a minute is counted, not repeated
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

interface QueuedError { kind: string; message: string; stack?: string; count: number; at: number }

export function scrub(text: unknown): string {
  return String(text ?? '')
    .replace(/Bearer\s+[\w.-]+/gi, 'Bearer ***')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '***jwt***')
    .replace(/([?&](?:code|token|key|password)=)[^&\s]+/gi, '$1***')
    .replace(/[+\d][\d\s-]{6,}\d/g, m => (m.replace(/\D/g, '').length >= 7 ? '***' : m));
}

const readQueue = (): QueuedError[] => {
  try { const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); return Array.isArray(q) ? q : []; } catch { return []; }
};
const writeQueue = (q: QueuedError[]) => {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-MAX_QUEUE))); } catch { /* storage full */ }
};

function installId(): string {
  try {
    let id = localStorage.getItem(INSTALL_KEY);
    if (!id) {
      id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(INSTALL_KEY, id);
    }
    return id;
  } catch { return 'unknown'; }
}

const platform = () => (Capacitor.isNativePlatform() ? Capacitor.getPlatform() : 'web');

/** «SM-N960F · Android 10» from the WebView's user agent; a browser name on the web. */
export function deviceLabel(ua: string): string {
  const android = ua.match(/Android ([\d.]+);\s*([^;)]+)/);
  if (android) return `${android[2].replace(/\s*Build\/.*$/, '').trim()} · Android ${android[1]}`;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return browser;
}

let flushTimer: ReturnType<typeof setTimeout> | undefined;
let flushing = false;

/** Records an error. Never throws: the error log must not be a cause of errors. */
export function logError(kind: string, error: unknown): void {
  try {
    const err = error as { message?: string; stack?: string; status?: number } | null;
    // Offline, a failed sync is expected — not an error worth reporting.
    if (kind !== 'crash' && typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (err?.status === 0) return; // ApiError(0) = no connection
    const status = err?.status ? ` (http ${err.status})` : '';
    const message = scrub(err?.message || error || 'unknown').slice(0, 480) + status;
    const stack = err?.stack ? scrub(err.stack).slice(0, 2000) : undefined;
    const now = Date.now();
    const q = readQueue();
    const last = q[q.length - 1];
    if (last && last.kind === kind && last.message === message && now - last.at < SAME_MS) {
      last.count += 1;
      last.at = now;
    } else {
      q.push({ kind, message, stack, count: 1, at: now });
    }
    writeQueue(q);
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flushErrors, 5000);
  } catch { /* ignore */ }
}

/** Sends the queue. What doesn't arrive stays for next time (next launch or next error). */
export async function flushErrors(): Promise<void> {
  if (flushing) return;
  const q = readQueue();
  if (!q.length) return;
  flushing = true;
  try {
    const batch = q.slice(0, 20);
    const token = getToken();
    const res = await fetch(`${API_BASE}/errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        installId: installId(), version: VERSION, platform: platform(),
        device: deviceLabel(navigator.userAgent || ''), app: FLAVOR.id, items: batch,
      }),
    });
    // A 4xx other than 429 means the report itself is refused: don't retry it forever.
    if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
      writeQueue(readQueue().slice(batch.length));
      if (readQueue().length) setTimeout(flushErrors, 1000);
    }
  } catch { /* no network: stays queued */ } finally {
    flushing = false;
  }
}

/** Catches what escapes the app and sends the previous session's queue. Called once in main.tsx. */
export function startErrorLog(): void {
  window.addEventListener('error', e => logError('crash', e.error || e.message));
  window.addEventListener('unhandledrejection', e => logError('promise', e.reason));
  setTimeout(flushErrors, 3000);
}

import { createDayLog } from '../log/dayLog';

// Crash and sync-failure reports from the apps, one JSON line each in
// data/errors/YYYY-MM-DD.jsonl, kept 90 days. Files, not MySQL: no migration,
// and a broken database must not stop the reports that would explain it.
//
// 🧩 Server concept: a log is untrusted input. Anyone can POST /errors, so
// every field is cut to a fixed length, secrets and phone numbers are scrubbed
// here too (not only in the app), and the reader never runs or renders it as HTML.

export const KEEP_DAYS = 90;

export interface ErrorItem {
  kind: string;      // 'crash' | 'promise' | 'sync' | …
  message: string;
  stack?: string;
  count: number;
  at: number;        // when it last happened, ms
}

export interface ErrorRecord extends ErrorItem {
  installId: string;
  version: string;
  platform: string;
  device: string;
  app: string;       // 'grocery' | 'contractor' | 'watcher' …
  userId: string | null;   // from a VERIFIED owner token, never from the body
  storeName: string | null;
  receivedAt: number;
}

/** Bearer/JWT tokens, passwords in URLs and any run of 7+ digits (phones —
 *  a shop's CUSTOMER numbers can end up in an error message). */
export function scrub(text: unknown, max: number): string {
  return String(text ?? '')
    .replace(/Bearer\s+[\w.-]+/gi, 'Bearer ***')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '***jwt***')
    .replace(/(password|code|pin)(["'=:\s]+)[^\s"',}]+/gi, '$1$2***')
    .replace(/[+\d][\d\s-]{6,}\d/g, m => (m.replace(/\D/g, '').length >= 7 ? '***' : m))
    .slice(0, max);
}

export const createErrorStore = (dir: string, now: () => number = Date.now) =>
  createDayLog<ErrorRecord>(dir, KEEP_DAYS, now);

export type ErrorStore = ReturnType<typeof createErrorStore>;

export interface ErrorGroup {
  kind: string;
  message: string;
  stack?: string;
  count: number;
  lastAt: number;
  devices: Array<{
    installId: string; device: string; platform: string; version: string; app: string;
    storeName: string | null; count: number; lastAt: number;
  }>;
}

/** Same kind + message = one group; each device listed under it. */
export function groupErrors(records: ErrorRecord[]): ErrorGroup[] {
  const groups = new Map<string, ErrorGroup>();
  for (const r of records) {
    const key = `${r.kind}\n${r.message}`;
    let g = groups.get(key);
    if (!g) {
      g = { kind: r.kind, message: r.message, stack: r.stack, count: 0, lastAt: 0, devices: [] };
      groups.set(key, g);
    }
    g.count += r.count;
    g.lastAt = Math.max(g.lastAt, r.at);
    let d = g.devices.find(x => x.installId === r.installId);
    if (!d) {
      d = { installId: r.installId, device: r.device, platform: r.platform, version: r.version,
        app: r.app, storeName: r.storeName, count: 0, lastAt: 0 };
      g.devices.push(d);
    }
    d.count += r.count;
    if (r.at >= d.lastAt) { d.lastAt = r.at; d.version = r.version; d.storeName = r.storeName ?? d.storeName; }
  }
  return [...groups.values()].sort((a, b) => b.lastAt - a.lastAt);
}

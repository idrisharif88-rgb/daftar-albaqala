import { promises as fs } from 'fs';
import path from 'path';

// Crash and sync-failure reports from the apps, one JSON line each in
// data/errors/YYYY-MM-DD.jsonl, kept 90 days. Files, not MySQL: no migration,
// and a broken database must not stop the reports that would explain it.
//
// 🧩 Server concept: a log is untrusted input. Anyone can POST /errors, so
// every field is cut to a fixed length, secrets and phone numbers are scrubbed
// here too (not only in the app), and the reader never runs or renders it as HTML.

export const KEEP_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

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

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function createErrorStore(dir: string, now: () => number = Date.now) {
  let lastPrune = 0;

  async function prune() {
    if (now() - lastPrune < DAY_MS) return;
    lastPrune = now();
    const cutoff = dayOf(now() - KEEP_DAYS * DAY_MS);
    const files = await fs.readdir(dir).catch(() => [] as string[]);
    await Promise.all(files
      .filter(f => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) && f.slice(0, 10) < cutoff)
      .map(f => fs.unlink(path.join(dir, f)).catch(() => {})));
  }

  async function append(records: ErrorRecord[]) {
    if (!records.length) return;
    await fs.mkdir(dir, { recursive: true });
    await fs.appendFile(
      path.join(dir, `${dayOf(now())}.jsonl`),
      records.map(r => JSON.stringify(r)).join('\n') + '\n',
    );
    await prune();
  }

  /** Records of the last `days` days, newest first. A torn last line is skipped. */
  async function read(days: number): Promise<ErrorRecord[]> {
    const out: ErrorRecord[] = [];
    for (let i = 0; i < days; i++) {
      const file = path.join(dir, `${dayOf(now() - i * DAY_MS)}.jsonl`);
      const text = await fs.readFile(file, 'utf8').catch(() => '');
      for (const line of text.split('\n')) {
        if (!line) continue;
        try { out.push(JSON.parse(line)); } catch { /* torn line */ }
      }
    }
    return out.sort((a, b) => b.at - a.at);
  }

  async function clear() {
    const files = await fs.readdir(dir).catch(() => [] as string[]);
    await Promise.all(files.filter(f => f.endsWith('.jsonl'))
      .map(f => fs.unlink(path.join(dir, f)).catch(() => {})));
  }

  return { append, read, clear };
}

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

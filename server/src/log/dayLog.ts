import { promises as fs } from 'fs';
import path from 'path';

// One JSON line per event in <dir>/YYYY-MM-DD.jsonl, old days removed. Shared
// by the error log (errors/errorStore.ts) and the security log
// (security/securityLog.ts). Files, not MySQL: no migration, and a broken
// database must not stop the log that would explain it.

const DAY_MS = 24 * 60 * 60 * 1000;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function createDayLog<T extends { at: number }>(
  dir: string, keepDays: number, now: () => number = Date.now,
) {
  let lastPrune = 0;

  async function prune() {
    if (now() - lastPrune < DAY_MS) return;
    lastPrune = now();
    const cutoff = dayOf(now() - keepDays * DAY_MS);
    const files = await fs.readdir(dir).catch(() => [] as string[]);
    await Promise.all(files
      .filter(f => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) && f.slice(0, 10) < cutoff)
      .map(f => fs.unlink(path.join(dir, f)).catch(() => {})));
  }

  async function append(records: T[]) {
    if (!records.length) return;
    await fs.mkdir(dir, { recursive: true });
    await fs.appendFile(
      path.join(dir, `${dayOf(now())}.jsonl`),
      records.map(r => JSON.stringify(r)).join('\n') + '\n',
    );
    await prune();
  }

  /** Records of the last `days` days, newest first. A torn last line is skipped. */
  async function read(days: number): Promise<T[]> {
    const out: T[] = [];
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

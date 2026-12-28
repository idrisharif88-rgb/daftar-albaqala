import { NextFunction, Request, Response } from 'express';
import { pool } from './db';

// «Is the server well?» has two answers: the process is up, and its database
// answers. /health used to report only the first, so a dead MySQL looked fine.

const DB_TIMEOUT_MS = 2000;
const CACHE_MS = 5000; // /health is open to anyone: at most one query per 5 s

const DB_DOWN = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOENT', 'PROTOCOL_CONNECTION_LOST',
  'ER_CON_COUNT_ERROR', 'ER_SERVER_SHUTDOWN',
]);

/** MySQL itself is unreachable — not a bad query, which is our bug (500). */
export function isDbDown(err: unknown): boolean {
  const e = err as { code?: string; syscall?: string; fatal?: boolean } | null;
  if (!e?.code || !DB_DOWN.has(e.code)) return false;
  // Files fail with ENOENT too; only a socket's counts.
  return e.code !== 'ENOENT' || e.syscall === 'connect';
}

export function createHealthCheck(ping: () => Promise<unknown>, now: () => number = Date.now) {
  let last: { at: number; ok: Promise<boolean> } | null = null;
  return function databaseOk(): Promise<boolean> {
    if (last && now() - last.at < CACHE_MS) return last.ok;
    let timer: NodeJS.Timeout;
    const ok = Promise.race([
      ping().then(() => true, () => false),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), DB_TIMEOUT_MS); }),
    ]).finally(() => clearTimeout(timer));
    last = { at: now(), ok };
    return ok;
  };
}

const databaseOk = createHealthCheck(() => pool.query('SELECT 1'));

/** GET /health → 200 { status: 'ok' } | 503 { status: 'database down' } */
export async function health(_req: Request, res: Response) {
  const ok = await databaseOk();
  res.status(ok ? 200 : 503).json({
    status: ok ? 'ok' : 'database down',
    service: 'daftar-api',
    time: new Date().toISOString(),
  });
}

/** Last error handler: 503 when the database is away (the app then says «the
 *  problem is ours»), 500 for anything else. */
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  console.error(err);
  if (isDbDown(err)) return res.status(503).json({ error: 'database unavailable' });
  return res.status(500).json({ error: 'internal server error' });
}

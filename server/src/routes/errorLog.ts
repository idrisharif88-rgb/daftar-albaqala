import { Router } from 'express';
import path from 'path';
import { pool } from '../db';
import { asyncHandler } from '../asyncHandler';
import { readBearer } from '../middleware/auth';
import { requireAdmin } from '../middleware/requireAdmin';
import { requireAdminCode } from '../middleware/requireAdminCode';
import { createErrorStore, groupErrors, scrub, type ErrorRecord } from '../errors/errorStore';

// The apps' error log (the Fives app has the same idea):
//   POST   /errors          { installId, version, platform, device, app, items: [...] }
//          no sign-in needed — a crash before login must still arrive. An owner
//          token, if sent and valid, adds the shop; the body can't claim one.
//   GET    /admin/errors?days=7   grouped, for the Watcher
//   DELETE /admin/errors   { code }  clear all, with an authenticator code
//
// Limits: 20 items a request, 200 a device an hour, 3000 for everyone an hour
// (keyed by install id, not IP: behind nginx every request comes from 127.0.0.1).

const MAX_ITEMS = 20;
const PER_DEVICE_HOUR = 200;
const ALL_HOUR = 3000;
const HOUR_MS = 60 * 60 * 1000;

export function errorDir(): string {
  return process.env.ERRORS_DIR || path.join(process.cwd(), 'data', 'errors');
}

// Made on first use, so tests can point ERRORS_DIR at a temp folder first.
let store: ReturnType<typeof createErrorStore> | null = null;
const errors = () => (store ??= createErrorStore(errorDir()));

// Fixed-window counters, in memory (one process; a restart forgetting them is harmless).
let windowStart = Date.now();
let allCount = 0;
const perDevice = new Map<string, number>();
function take(installId: string, n: number): number {
  const now = Date.now();
  if (now - windowStart >= HOUR_MS) { windowStart = now; allCount = 0; perDevice.clear(); }
  const used = perDevice.get(installId) ?? 0;
  const allowed = Math.max(0, Math.min(n, PER_DEVICE_HOUR - used, ALL_HOUR - allCount));
  perDevice.set(installId, used + allowed);
  allCount += allowed;
  return allowed;
}
/** Tests only. */
export function resetErrorLimits() { windowStart = Date.now(); allCount = 0; perDevice.clear(); }

async function shopOf(req: Parameters<typeof readBearer>[0]) {
  const read = readBearer(req);
  if (!read.ok || read.payload.typ !== undefined) return { userId: null, storeName: null };
  const [rows] = await pool.query('SELECT store_name FROM users WHERE id = ?', [read.payload.sub]);
  const row = (rows as Array<{ store_name: string | null }>)[0];
  return row ? { userId: read.payload.sub, storeName: row.store_name } : { userId: null, storeName: null };
}

export const errorReportRouter = Router();

errorReportRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const b = req.body ?? {};
    const installId = scrub(b.installId, 64);
    if (!installId || !Array.isArray(b.items)) return res.status(400).json({ error: 'bad report' });

    const items = b.items.slice(0, MAX_ITEMS);
    const allowed = take(installId, items.length);
    if (allowed === 0) return res.status(429).json({ error: 'too many reports' });

    const { userId, storeName } = await shopOf(req);
    const now = Date.now();
    const records: ErrorRecord[] = items.slice(0, allowed).map((it: Record<string, unknown>) => ({
      kind: scrub(it?.kind, 20) || 'error',
      message: scrub(it?.message, 500) || '(no message)',
      stack: it?.stack ? scrub(it.stack, 2000) : undefined,
      count: Math.min(Math.max(Number(it?.count) || 1, 1), 10_000),
      at: Number.isFinite(Number(it?.at)) ? Math.min(Number(it.at), now) : now,
      installId,
      version: scrub(b.version, 20),
      platform: scrub(b.platform, 20),
      device: scrub(b.device, 80),
      app: scrub(b.app, 20),
      userId,
      storeName: storeName ? scrub(storeName, 80) : null,
      receivedAt: now,
    }));
    await errors().append(records);
    return res.status(202).json({ saved: records.length });
  }),
);

export const errorAdminRouter = Router();
errorAdminRouter.use(requireAdmin);

errorAdminRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const days = [1, 7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
    res.json({ days, groups: groupErrors(await errors().read(days)) });
  }),
);

errorAdminRouter.delete(
  '/',
  requireAdminCode,
  asyncHandler(async (_req, res) => {
    await errors().clear();
    res.json({ cleared: true });
  }),
);

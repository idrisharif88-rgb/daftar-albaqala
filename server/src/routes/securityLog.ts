import { Router } from 'express';
import { pool } from '../db';
import { asyncHandler } from '../asyncHandler';
import { requireAdmin } from '../middleware/requireAdmin';
import { securityStore } from '../security/securityLog';

// GET /admin/security?days=7 — the security log for the Watcher, newest first,
// with the shop each line is about. Read only: there is no «clear», so nobody
// who gets in can wipe their traces. Lines leave by themselves after 90 days.

const MAX_ENTRIES = 2000;

export const securityAdminRouter = Router();
securityAdminRouter.use(requireAdmin);

securityAdminRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const days = [1, 7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
    const all = await securityStore().read(days);

    const [rows] = await pool.query('SELECT id, phone, store_name FROM users');
    const users = rows as Array<{ id: string; phone: string; store_name: string | null }>;
    const byId = new Map(users.map(u => [u.id, u]));
    const byPhone = new Map(users.map(u => [u.phone, u]));

    const entries = all.slice(0, MAX_ENTRIES).map(({ userId, targetId, ...e }) => {
      const shop = byId.get(targetId ?? userId ?? '') ?? (e.phone ? byPhone.get(e.phone) : undefined);
      return {
        ...e,
        phone: shop?.phone ?? e.phone,
        accountId: shop?.id ?? null,
        storeName: shop?.store_name ?? null,
        verified: Boolean(userId || targetId),
      };
    });
    res.json({ days, total: all.length, entries });
  }),
);

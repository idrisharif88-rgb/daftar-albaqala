import { Router } from 'express';
import { validPassword, PASSWORD_ERROR } from '../auth/password';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool } from '../db';
import { asyncHandler } from '../asyncHandler';
import { requireAdmin, adminJwtSecret } from '../middleware/requireAdmin';
import { requireAdminCode } from '../middleware/requireAdminCode';
import { randomUUID } from 'crypto';
import {
  verifyCode, isUsed, markUsed, isLocked, recordFailure, clearFailures,
} from '../admin/totpGate';
import { VALID_ROLES } from '../domain';
import { eraseAccount } from '../account/erase';
import { buildStaffReport, validRange } from '../pos/staffReport';
import { issueTicket, publish } from '../live/hub';
import { issueCode } from '../account/phoneVerification';
import { issueResetCode } from '../account/passwordReset';
import { validLogo, brandKind, BRAND_COLUMNS } from '../account/brandLogo';

// The Watcher app's API: the owner's view over EVERY account.
//
// ⚠️ These are the only routes in the server that are not filtered by a
// tenant's user_id — by design, the owner supports all accounts. That is why
// the door is three locks deep: phone + admin password + authenticator code,
// all configured in server/.env (never in the database, so an SQL injection
// anywhere else cannot mint an admin), and why everything past /login sits
// behind requireAdmin.

const router = Router();

const ADMIN_TOKEN_TTL = '12h';

// Login throttling and the single-use authenticator code live in
// ../admin/totpGate.ts — shared with the change gate (requireAdminCode) so a
// code authorises exactly one thing: a login, or a single change.
export { resetAdminLoginState } from '../admin/totpGate';

function normalizePhone(raw: unknown): string {
  return String(raw ?? '').replace(/[\s-]/g, '').replace(/^\+/, '');
}

// POST /admin/login  { phone, password, code } → { token }
router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const adminPhone = normalizePhone(process.env.ADMIN_PHONE);
    const passwordHash = process.env.ADMIN_PASSWORD_HASH;
    const totpSecret = process.env.ADMIN_TOTP_SECRET;
    const jwtSecret = adminJwtSecret();
    if (!adminPhone || !passwordHash || !totpSecret || !jwtSecret) {
      return res.status(503).json({ error: 'admin is not configured on this server' });
    }

    const now = Date.now();
    if (isLocked(now)) {
      return res.status(429).json({ error: 'too many attempts, try later' });
    }

    const { phone, password, code } = req.body ?? {};
    // bcrypt runs whatever the phone was, so a wrong phone and a wrong
    // password take the same time and give the same answer.
    const passwordOk = await bcrypt.compare(String(password ?? ''), passwordHash);
    const phoneOk = normalizePhone(phone) === adminPhone;
    const step = verifyCode(code, now);
    // A code already used is refused: one code, one login.
    const codeOk = step !== null && !isUsed(step);

    if (!passwordOk || !phoneOk || !codeOk) {
      recordFailure(now);
      return res.status(401).json({ error: 'invalid credentials' });
    }

    markUsed(step as number);
    clearFailures();
    const token = jwt.sign({ sub: 'admin', role: 'admin' }, jwtSecret, {
      expiresIn: ADMIN_TOKEN_TTL,
    });
    return res.json({ token });
  })
);

router.use(requireAdmin);

// GET /admin/users — every account, newest first, with a size and a last
// activity so the owner can see who actually uses the app.
router.get(
  '/users',
  asyncHandler(async (_req, res) => {
    const [rows] = await pool.query(
      `SELECT u.id, u.phone,
              COALESCE((SELECT NULLIF(s.value, '') FROM user_settings s
                          WHERE s.user_id = u.id AND s.\`key\` = 'store_name'), u.store_name) AS store_name,
              (SELECT NULLIF(s.value, '') FROM user_settings s
                 WHERE s.user_id = u.id AND s.\`key\` = 'contractor_store_name') AS contractor_store_name,
              u.plan,
              u.subscription_status, u.subscription_expires_at, u.drive_backup, u.pos_enabled, u.ohda_enabled, u.pos_staff_enabled,
              u.contractor_status, u.sync_consent, u.pos_notes_enabled, u.pos_report_enabled, u.multi_device, u.phone_verified_at, u.activated_at, u.brand_logo_at, u.brand_intro_at, u.account_type, u.reset_requested_at, u.created_at,
              (SELECT COUNT(*) FROM customers c
                 WHERE c.user_id = u.id AND c.deleted_at IS NULL) AS customers_count,
              (SELECT COUNT(*) FROM transactions t
                 WHERE t.user_id = u.id AND t.deleted_at IS NULL) AS transactions_count,
              GREATEST(
                COALESCE((SELECT MAX(c.server_updated_at) FROM customers c WHERE c.user_id = u.id), u.created_at),
                COALESCE((SELECT MAX(t.server_updated_at) FROM transactions t WHERE t.user_id = u.id), u.created_at)
              ) AS last_activity_at,
              u.last_seen_at,
              (SELECT MAX(t.occurred_at) FROM transactions t
                 WHERE t.user_id = u.id AND t.deleted_at IS NULL) AS last_transaction_at
         FROM users u
        ORDER BY u.created_at DESC`
    );
    const users = (rows as Array<Record<string, unknown>>).map((r) => ({
      ...r,
      customers_count: Number(r.customers_count),
      transactions_count: Number(r.transactions_count),
      drive_backup: Number(r.drive_backup) === 1,
      pos_enabled: Number(r.pos_enabled) === 1,
      ohda_enabled: Number(r.ohda_enabled) === 1,
      pos_staff_enabled: Number(r.pos_staff_enabled) === 1,
      pos_notes_enabled: Number(r.pos_notes_enabled) === 1,
      pos_report_enabled: Number(r.pos_report_enabled) === 1,
      multi_device: Number(r.multi_device) === 1,
      phone_verified: r.phone_verified_at != null,
      activated: r.activated_at != null,
      has_logo: r.brand_logo_at != null,
      has_intro: r.brand_intro_at != null,
      reset_requested: r.reset_requested_at != null,
    }));
    return res.json({ users });
  })
);

// POST /admin/users/:id/drive-backup  { enabled: boolean }
// Google Drive backup is an extra the owner grants per account (and may charge
// for). The shop app shows it only when GET /me says so.
router.post(
  '/users/:id/drive-backup',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled must be true or false' });
    }
    const [result] = await pool.query(
      'UPDATE users SET drive_backup = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
      [enabled ? 1 : 0, req.params.id]
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: 'user not found' });
    }
    return res.json({ id: req.params.id, drive_backup: enabled });
  })
);

// POST /admin/users/:id/account-type  { type: 'grocery' | 'club', code }
// Which section the app opens for this account («دفتر النادي», Phase 43). Only
// the developer changes it; every account starts as 'grocery'.
export const ACCOUNT_TYPES = ['grocery', 'club'] as const;
router.post(
  '/users/:id/account-type',
  // Checked before the authenticator code, so a bad type does not spend it.
  (req, res, next) => {
    if (!ACCOUNT_TYPES.includes(req.body?.type)) {
      return res.status(400).json({ error: `type must be one of: ${ACCOUNT_TYPES.join(', ')}` });
    }
    return next();
  },
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const type = req.body.type;
    const [result] = await pool.query(
      'UPDATE users SET account_type = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
      [type, req.params.id]
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: 'user not found' });
    }
    publish(`user:${req.params.id}`, 'access'); // the app re-reads /me and opens the right section
    return res.json({ id: req.params.id, account_type: type });
  })
);

// POST /admin/users/:id/pos  { enabled: boolean }
// The point-of-sale section is an extra the owner switches on per account. The
// shop app shows it only when GET /me says so (and only in a build that ships it).
router.post(
  '/users/:id/pos',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled must be true or false' });
    }
    const [result] = await pool.query(
      'UPDATE users SET pos_enabled = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
      [enabled ? 1 : 0, req.params.id]
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: 'user not found' });
    }
    return res.json({ id: req.params.id, pos_enabled: enabled });
  })
);

// POST /admin/users/:id/ohda  { code, enabled: boolean }
// «العُهد» (Phase 50.1) is switched on per account by the developer. Off, the
// shop app hides the section and its Settings switch (GET /me → ohda_enabled).
// The data stays: switching it back on shows it again.
router.post(
  '/users/:id/ohda',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled must be true or false' });
    }
    const [result] = await pool.query(
      'UPDATE users SET ohda_enabled = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
      [enabled ? 1 : 0, req.params.id]
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: 'user not found' });
    }
    return res.json({ id: req.params.id, ohda_enabled: enabled });
  })
);

// POST /admin/users/:id/multi-device  { enabled: boolean }
// «عدة أجهزة»: one account on several phones (e.g. a father and his son). On:
// each phone asks who uses it, stamps every entry with «الاسم · 727», and
// numbers its invoices «727-12» so two phones never issue the same number.
router.post(
  '/users/:id/multi-device',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled must be true or false' });
    }
    const [result] = await pool.query(
      'UPDATE users SET multi_device = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
      [enabled ? 1 : 0, req.params.id]
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: 'user not found' });
    }
    publish(`user:${req.params.id}`, 'access'); // the phones re-read /me at once
    return res.json({ id: req.params.id, multi_device: enabled });
  })
);

// POST /admin/users/:id/pos-notes  { enabled: boolean }
// POS notes, switched on per shop by the developer. Off: no note is accepted
// or handed out (routes/posSync.ts). Notes already written are kept.
router.post(
  '/users/:id/pos-notes',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled must be true or false' });
    }
    const [result] = await pool.query(
      'UPDATE users SET pos_notes_enabled = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
      [enabled ? 1 : 0, req.params.id]
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: 'user not found' });
    }
    return res.json({ id: req.params.id, pos_notes_enabled: enabled });
  })
);

// POST /admin/users/:id/pos-report  { enabled: boolean }
// Lets this shop's OWNER see the report per staff member. The developer sees
// it regardless (the two routes below).
router.post(
  '/users/:id/pos-report',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled must be true or false' });
    }
    const [result] = await pool.query(
      'UPDATE users SET pos_report_enabled = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
      [enabled ? 1 : 0, req.params.id]
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: 'user not found' });
    }
    return res.json({ id: req.params.id, pos_report_enabled: enabled });
  })
);

// GET /admin/users/:id/notes — every POS note of one shop, newest first,
// deleted ones left out. Read-only, for the developer.
router.get(
  '/users/:id/notes',
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query(
      `SELECT id, author_staff_id, author_name, day, body, edited_at, created_at
         FROM pos_notes WHERE user_id = ? AND deleted_at IS NULL
        ORDER BY created_at DESC LIMIT 500`,
      [req.params.id]
    );
    return res.json({ notes: rows });
  })
);

// GET /admin/users/:id/staff — a shop's staff, for the developer's report.
router.get(
  '/users/:id/staff',
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query(
      `SELECT id, name, phone, role, disabled_at FROM pos_staff WHERE owner_id = ? ORDER BY created_at`,
      [req.params.id]
    );
    return res.json({
      staff: (rows as Array<Record<string, unknown>>).map((r) => ({
        id: r.id, name: r.name, phone: r.phone, role: r.role, disabled: r.disabled_at !== null,
      })),
    });
  })
);

// GET /admin/users/:id/staff/:staffId/report?from&to — the same report the
// owner reads (pos/staffReport.ts), for the developer, always.
router.get(
  '/users/:id/staff/:staffId/report',
  asyncHandler(async (req, res) => {
    const r = validRange(req.query.from, req.query.to);
    if (!r) return res.status(400).json({ error: 'from and to must be YYYY-MM-DD, from <= to' });
    const report = await buildStaffReport(req.params.id, req.params.staffId, r.from, r.to);
    if (!report) return res.status(404).json({ error: 'staff member not found' });
    return res.json(report);
  })
);

// POST /admin/users/:id/pos-staff  { enabled: boolean }
// Staff accounts (cashier / adder / admin) are switched on per account by the
// developer. Off: the shop never sees «الموظفون», and every staff login and
// staff token of that shop is refused (middleware/posActor.ts). Switching it
// off does not delete the staff — switching it back on restores them as they were.
router.post(
  '/users/:id/pos-staff',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled must be true or false' });
    }
    const [result] = await pool.query(
      'UPDATE users SET pos_staff_enabled = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
      [enabled ? 1 : 0, req.params.id]
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: 'user not found' });
    }
    return res.json({ id: req.params.id, pos_staff_enabled: enabled });
  })
);

// What the owner may set an account to: 'active' = server sync on,
// 'none' = sync off (the app keeps working on the phone + Drive), 'suspended' =
// locked out. 'expired' is a state an account falls into, not one handed out.
const SETTABLE = new Set(['active', 'none', 'suspended']);

// Switching sync ON asks the shopkeeper (sync_consent → 'pending') unless he
// has already approved. The developer cannot answer for him: the server keeps
// refusing sync until the shopkeeper's own app says yes (routes/account.ts).
// Takes one bound parameter: the status being set.
// Server sync needs the USER's yes, asked first (POST /users/:id/sync-request,
// answered in their app); switching sync on is refused until it is 'approved'.
// Switching OFF — once neither app syncs — forgets the answer, so the next
// time starts with a new request. `other` = the other app's status column.
const consentOnOff = (other: 'contractor_status' | 'subscription_status') =>
  `sync_consent = CASE WHEN ? = 'none' AND ${other} <> 'active' THEN 'none' ELSE sync_consent END`;

/** Where an account stands before sync may be switched on: the number
 *  verified (022), then the account activated by the developer (023).
 *  «تفعيل مباشر» (direct) skips all of it: the Play app ≤2.2 has no code
 *  screen and no consent prompt, so there the developer decides alone. */
async function accountGate(id: string): Promise<{ verified: boolean; activated: boolean } | null> {
  const [rows] = await pool.query('SELECT phone_verified_at, activated_at FROM users WHERE id = ?', [id]);
  const row = (rows as Array<Record<string, unknown>>)[0];
  return row ? { verified: row.phone_verified_at != null, activated: row.activated_at != null } : null;
}

/** Refuse switching sync on (either app) until the user agreed. */
async function userAgreed(id: string): Promise<boolean | null> {
  const [rows] = await pool.query('SELECT sync_consent FROM users WHERE id = ?', [id]);
  const row = (rows as Array<Record<string, unknown>>)[0];
  return row ? row.sync_consent === 'approved' : null;
}

// POST /admin/events/ticket — the Watcher's one-time ticket for GET /events.
router.post('/events/ticket', (_req, res) => {
  res.json({ ticket: issueTicket('admin') });
});

// POST /admin/users/:id/sync-request — ask the USER to agree to server sync.
// Their app shows «✓ / ✗» at once (it re-reads /me every minute); the Watcher
// then shows the answer. No authenticator code: asking changes nothing on the
// server copy — switching sync on (below) still needs one.
router.post(
  '/users/:id/sync-request',
  asyncHandler(async (req, res) => {
    const [r] = await pool.query(
      `UPDATE users SET sync_consent = CASE WHEN sync_consent = 'approved' THEN 'approved' ELSE 'pending' END,
              updated_at = UTC_TIMESTAMP() WHERE id = ?`,
      [req.params.id],
    );
    if ((r as { affectedRows: number }).affectedRows === 0) return res.status(404).json({ error: 'user not found' });
    const [rows] = await pool.query('SELECT sync_consent FROM users WHERE id = ?', [req.params.id]);
    const consent = (rows as Array<Record<string, unknown>>)[0].sync_consent;
    publish(`user:${req.params.id}`, 'sync-request', { sync_consent: consent }); // the user's app asks at once
    return res.json({ id: req.params.id, sync_consent: consent });
  }),
);

// POST /admin/users/:id/verification-code → { code, phone, expires_at }
// A fresh 6-digit code for this account (any earlier one stops working). The
// Watcher shows it ONCE and opens WhatsApp / SMS on the developer's phone with
// the message filled in; the server never sends it and never shows it again.
// No authenticator code: issuing a code changes nothing until the USER types it.
router.post(
  '/users/:id/verification-code',
  asyncHandler(async (req, res) => {
    const issued = await issueCode(req.params.id);
    if (!issued) return res.status(404).json({ error: 'user not found' });
    return res.json(issued);
  }),
);

// POST /admin/users/:id/reset-code → { code, phone, expires_at }
// «نسيت كلمة المرور» (029): a fresh 6-digit code the user types with a NEW
// password of their own. Shown once, sent from the developer's WhatsApp.
// No authenticator code: like the verification code, issuing changes nothing
// until the USER types it — and the developer never learns the password.
router.post(
  '/users/:id/reset-code',
  asyncHandler(async (req, res) => {
    const issued = await issueResetCode(req.params.id);
    if (!issued) return res.status(404).json({ error: 'user not found' });
    return res.json(issued);
  }),
);

// POST /admin/users/:id/logo  { code, logo: '<data:image/…;base64,…>' | null, kind?: 'logo' | 'intro' }
// The shop's own pictures: 'logo' (default) = the badge beside the greeting on
// Home; 'intro' = the full-screen picture played once after sign-in. null
// removes it. Validated before the authenticator code, so a bad file does not
// spend the code.
router.post(
  '/users/:id/logo',
  (req, res, next) => {
    const kind = brandKind(req.body?.kind);
    if (!kind) return res.status(400).json({ error: "kind must be 'logo' or 'intro'" });
    const logo = req.body?.logo;
    if (logo !== null && validLogo(logo, kind) === null) {
      return res.status(400).json({ error: 'logo must be a PNG/JPEG/WebP data URL within the size limit' });
    }
    return next();
  },
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const kind = brandKind(req.body.kind) as 'logo' | 'intro';
    const col = BRAND_COLUMNS[kind];
    const logo = req.body.logo === null ? null : validLogo(req.body.logo, kind);
    const [r] = await pool.query(
      `UPDATE users SET ${col.data} = ?, ${col.at} = CASE WHEN ? IS NULL THEN NULL ELSE UTC_TIMESTAMP(3) END
        WHERE id = ?`,
      [logo, logo, req.params.id],
    );
    if ((r as { affectedRows: number }).affectedRows === 0) return res.status(404).json({ error: 'user not found' });
    publish(`user:${req.params.id}`, 'access'); // the shop's app fetches it at once
    return res.json({ id: req.params.id, kind, has_logo: logo !== null });
  }),
);

// POST /admin/users/:id/activation  { active: boolean, code }
// «تفعيل» — the developer approves the account. Separate from server sync,
// which can only be switched on afterwards. Needs a verified number (checked
// before the authenticator code, so a refusal does not spend it).
// Deactivating also switches server sync off in both apps: an account that is
// not approved must not keep writing to the server.
router.post(
  '/users/:id/activation',
  asyncHandler(async (req, res, next) => {
    const active = req.body?.active;
    if (typeof active !== 'boolean') return res.status(400).json({ error: 'active must be true or false' });
    if (!active) return next();
    const gate = await accountGate(req.params.id);
    if (gate === null) return res.status(404).json({ error: 'user not found' });
    if (!gate.verified) return res.status(409).json({ error: 'phone not verified' });
    return next();
  }),
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const active = req.body.active === true;
    const [r] = await pool.query(
      active
        ? `UPDATE users SET activated_at = COALESCE(activated_at, UTC_TIMESTAMP()), updated_at = UTC_TIMESTAMP() WHERE id = ?`
        : `UPDATE users SET activated_at = NULL,
                  subscription_status = CASE WHEN subscription_status = 'active' THEN 'none' ELSE subscription_status END,
                  contractor_status = 'none', sync_consent = 'none', updated_at = UTC_TIMESTAMP()
            WHERE id = ?`,
      [req.params.id],
    );
    if ((r as { affectedRows: number }).affectedRows === 0) return res.status(404).json({ error: 'user not found' });
    publish(`user:${req.params.id}`, 'access');
    return res.json({ id: req.params.id, activated: active });
  }),
);

// POST /admin/users/:id/status  { status: 'active' | 'none' | 'suspended', direct?: true }
//                               { app: 'contractor', status: 'active' | 'none' }
// Without `app` it is the account (and the grocery app). With app=contractor it
// switches «دفتر المقاول» on or off for this account only; suspending stays an
// account-wide act, done without `app`.
router.post(
  '/users/:id/status',
  // Checked BEFORE the authenticator code, so a refusal does not spend it.
  asyncHandler(async (req, res, next) => {
    if (String(req.body?.status ?? '') !== 'active') return next();
    if (req.body?.direct === true) return next(); // owner switches it on without asking (old apps)
    const gate = await accountGate(req.params.id);
    if (gate === null) return res.status(404).json({ error: 'user not found' });
    if (!gate.verified) return res.status(409).json({ error: 'phone not verified' });
    if (!gate.activated) return res.status(409).json({ error: 'account not activated' });
    const agreed = await userAgreed(req.params.id);
    if (agreed === null) return res.status(404).json({ error: 'user not found' });
    if (!agreed) return res.status(409).json({ error: 'user has not agreed to sync' });
    return next();
  }),
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const status = String(req.body?.status ?? '');
    // «تفعيل مباشر»: the Play app (≤2.1) has no consent prompt, so a request can
    // never be answered there. The owner switches sync on as before and records
    // the consent as given, so a newer app will not ask afterwards either.
    if (status === 'active' && req.body?.direct === true) {
      // Direct also activates the account: the developer has decided for it.
      await pool.query(
        `UPDATE users SET sync_consent = 'approved', activated_at = COALESCE(activated_at, UTC_TIMESTAMP()) WHERE id = ?`,
        [req.params.id],
      );
    }
    if (req.body?.app === 'contractor') {
      if (status !== 'active' && status !== 'none') {
        return res.status(400).json({ error: "contractor status must be 'active' or 'none'" });
      }
      const [r] = await pool.query(
        `UPDATE users SET ${consentOnOff('subscription_status')}, contractor_status = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
        [status, status, req.params.id],
      );
      if ((r as { affectedRows: number }).affectedRows === 0) {
        return res.status(404).json({ error: 'user not found' });
      }
      publish(`user:${req.params.id}`, 'access');
      return res.json({ id: req.params.id, contractor_status: status });
    }
    if (!SETTABLE.has(status)) {
      return res.status(400).json({ error: "status must be 'active', 'none' or 'suspended'" });
    }
    // Activating clears any expiry date: "active" from the owner means active,
    // not active-until-a-date-set-long-ago.
    const [result] = await pool.query(
      `UPDATE users
          SET ${consentOnOff('contractor_status')},
              subscription_status = ?,
              subscription_expires_at = CASE WHEN ? = 'active' THEN NULL ELSE subscription_expires_at END,
              updated_at = UTC_TIMESTAMP()
        WHERE id = ?`,
      [status, status, status, req.params.id]
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: 'user not found' });
    }
    publish(`user:${req.params.id}`, 'access'); // the app re-reads what it may do, at once
    return res.json({ id: req.params.id, subscription_status: status });
  })
);

// DELETE /admin/users/:id  { code, confirm_phone }
// Erase a whole account — the same hard delete the owner can do from his own
// Settings (../account/erase.ts). Cannot be undone, so besides a fresh
// authenticator code the Watcher must send the account's phone number back:
// an id copied from the wrong row then fails here instead of erasing a book.
router.delete(
  '/users/:id',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const account = await findAccount(req.params.id);
    if (!account) return res.status(404).json({ error: 'user not found' });
    if (normalizePhone(req.body?.confirm_phone) !== String(account.phone)) {
      return res.status(400).json({ error: 'confirm_phone does not match this account' });
    }
    return res.json({ id: req.params.id, deleted: await eraseAccount(req.params.id) });
  })
);

// POST /admin/users/:id/store-name  { code, store_name, app?: 'contractor' }
// The store name the phones show and sign messages with is the SYNCED setting
// (store_name, or contractor_store_name for «دفتر المقاول»). Writing it with
// updated_at = now makes it win the phone's last-write-wins on its next sync.
// The grocery name is also mirrored into users.store_name, which the Watcher lists.
const STORE_NAME_MAX = 100;
router.post(
  '/users/:id/store-name',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const name = String(req.body?.store_name ?? '').trim();
    if (name.length > STORE_NAME_MAX) {
      return res.status(400).json({ error: `store_name is longer than ${STORE_NAME_MAX}` });
    }
    const contractor = req.body?.app === 'contractor';
    const key = contractor ? 'contractor_store_name' : 'store_name';
    if (!(await findAccount(req.params.id))) return res.status(404).json({ error: 'user not found' });
    await pool.query(
      `INSERT INTO user_settings (user_id, \`key\`, value, updated_at)
            VALUES (?, ?, ?, UTC_TIMESTAMP())
       ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = UTC_TIMESTAMP()`,
      [req.params.id, key, name],
    );
    if (!contractor) {
      await pool.query(
        'UPDATE users SET store_name = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
        [name, req.params.id],
      );
    }
    return res.json({ id: req.params.id, key, store_name: name });
  })
);

// POST /admin/users/:id/password  { code, password }
// Set a new password for a shopkeeper who forgot his. Same rule as
// registration (auth/password.ts) and the same bcrypt cost. token_version is
// bumped, so every phone signed in with the old password is signed out.
router.post(
  '/users/:id/password',
  // Checked BEFORE the code gate, so a too-short password does not spend the
  // owner's single-use authenticator code.
  (req, res, next) => {
    if (!validPassword(req.body?.password)) {
      return res.status(400).json({ error: PASSWORD_ERROR });
    }
    return next();
  },
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const password = String(req.body.password);
    const hash = await bcrypt.hash(password, 10);
    const [result] = await pool.query(
      'UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = UTC_TIMESTAMP() WHERE id = ?',
      [hash, req.params.id],
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: 'user not found' });
    }
    return res.json({ id: req.params.id, password_changed: true });
  })
);

// ---- One account's book (slice 2) ----
//
// Every query below names the account in its WHERE clause — the contact AND the
// entry are both matched against :id. The admin may read any account, but a
// contact id pasted under the wrong account must still answer 404, never act on
// someone else's row.

type Row = Record<string, unknown>;

/** Per-currency balance (debt − payment) of live entries, keyed by contact —
 *  plus the two sums it is made of (the Watcher's ▲ / ▼ totals). */
async function balancesFor(userId: string, customerId?: string): Promise<Map<string, Row[]>> {
  const [rows] = await pool.query(
    `SELECT customer_id, currency,
            SUM(CASE WHEN type = 'debt' THEN amount ELSE -amount END) AS balance,
            SUM(CASE WHEN type = 'debt' THEN amount ELSE 0 END) AS debt,
            SUM(CASE WHEN type = 'payment' THEN amount ELSE 0 END) AS payment,
            COUNT(*) AS n
       FROM transactions
      WHERE user_id = ? AND deleted_at IS NULL ${customerId ? 'AND customer_id = ?' : ''}
      GROUP BY customer_id, currency`,
    customerId ? [userId, customerId] : [userId]
  );
  const out = new Map<string, Row[]>();
  for (const r of rows as Row[]) {
    const key = String(r.customer_id);
    const list = out.get(key) ?? [];
    list.push({
      currency: r.currency, balance: Number(r.balance),
      debt: Number(r.debt), payment: Number(r.payment), count: Number(r.n),
    });
    out.set(key, list);
  }
  return out;
}

async function findAccount(id: string): Promise<Row | null> {
  const [rows] = await pool.query(
    'SELECT id, phone, store_name, subscription_status FROM users WHERE id = ?',
    [id]
  );
  return (rows as Row[])[0] ?? null;
}

async function findContact(
  userId: string, customerId: string, opts: { deletedMember?: boolean } = {},
): Promise<Row | null> {
  // `deletedMember`: also find a club subscriber the user deleted in the app —
  // the Watcher may still open him (read-only), as the owner asked.
  const [rows] = await pool.query(
    `SELECT id, name, phone, note, role, created_at, updated_at, deleted_at
       FROM customers
      WHERE id = ? AND user_id = ? AND (deleted_at IS NULL${opts.deletedMember ? " OR role = 'member'" : ''})`,
    [customerId, userId]
  );
  return (rows as Row[])[0] ?? null;
}

// GET /admin/users/:id/customers — the account's live contacts, each with its
// balance per currency and its number of entries. Club subscribers the USER
// deleted in the app are included too, with `deleted_at` (owner, 2026-11-21:
// a delete in the app must not take them off the server's view).
router.get(
  '/users/:id/customers',
  asyncHandler(async (req, res) => {
    const account = await findAccount(req.params.id);
    if (!account) return res.status(404).json({ error: 'user not found' });
    const [rows] = await pool.query(
      `SELECT id, name, phone, note, role, created_at, updated_at, deleted_at
         FROM customers
        WHERE user_id = ? AND (deleted_at IS NULL OR role = 'member')
        ORDER BY deleted_at IS NOT NULL, name`,
      [req.params.id]
    );
    const balances = await balancesFor(req.params.id);
    const customers = (rows as Row[]).map((c) => {
      const b = balances.get(String(c.id)) ?? [];
      return {
        ...c,
        balances: b.filter((x) => x.balance !== 0).map(({ currency, balance }) => ({ currency, balance })),
        totals: b.map(({ currency, debt, payment }) => ({ currency, debt, payment })),
        transactions_count: b.reduce((n, x) => n + Number(x.count), 0),
      };
    });
    return res.json({ account, customers });
  })
);

// GET /admin/users/:id/club — the club's live subscriptions («دفتر النادي»,
// Phase 43): package, price, dates. Read-only; the Watcher pairs them with the
// subscribers from /customers. DATEs as plain «YYYY-MM-DD» text (no zone shift).
router.get(
  '/users/:id/club',
  asyncHandler(async (req, res) => {
    const account = await findAccount(req.params.id);
    if (!account) return res.status(404).json({ error: 'user not found' });
    const [rows] = await pool.query(
      `SELECT id, customer_id, package_name, days, list_price, price, currency,
              DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
              DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
         FROM club_subscriptions
        WHERE user_id = ? AND deleted_at IS NULL
        ORDER BY end_date ASC, created_at ASC`,
      [req.params.id]
    );
    const subscriptions = (rows as Row[]).map((r) => ({
      ...r, days: Number(r.days), price: Number(r.price), list_price: Number(r.list_price),
    }));
    return res.json({ subscriptions });
  })
);

// GET /admin/users/:id/export — the whole book of one account in one response:
// every live contact and every live entry.
//
// This is how a grocer's "send me a copy of my data" request is answered. The
// app lets him export his own book from Settings, but someone who cannot manage
// that asks instead, and the owner needs the same data without reading it off
// the screen contact by contact. The Watcher turns this into a spreadsheet.
//
// Read-only, so no authenticator code — the same rule as the other GETs here.
// Deleted rows stay out: a tombstone is bookkeeping, not part of his book.
router.get(
  '/users/:id/export',
  asyncHandler(async (req, res) => {
    const account = await findAccount(req.params.id);
    if (!account) return res.status(404).json({ error: 'user not found' });
    const [customers] = await pool.query(
      `SELECT id, name, phone, note, role, created_at, updated_at
         FROM customers
        WHERE user_id = ? AND deleted_at IS NULL
        ORDER BY name`,
      [req.params.id]
    );
    const [transactions] = await pool.query(
      `SELECT id, customer_id, type, amount, currency, note, recorded_by, occurred_at, created_at
         FROM transactions
        WHERE user_id = ? AND deleted_at IS NULL
        ORDER BY occurred_at, created_at`,
      [req.params.id]
    );
    return res.json({
      account,
      customers,
      transactions: (transactions as Row[]).map((t) => ({ ...t, amount: Number(t.amount) })),
      exported_at: new Date().toISOString(),
    });
  })
);

// GET /admin/users/:id/customers/:cid — one contact and its live entries,
// newest first, each with its id (the owner deletes by id).
router.get(
  '/users/:id/customers/:cid',
  asyncHandler(async (req, res) => {
    const contact = await findContact(req.params.id, req.params.cid, { deletedMember: true });
    if (!contact) return res.status(404).json({ error: 'customer not found' });
    const [rows] = await pool.query(
      `SELECT id, type, amount, currency, note, recorded_by, occurred_at, created_at, server_updated_at
         FROM transactions
        WHERE user_id = ? AND customer_id = ? AND deleted_at IS NULL
        ORDER BY occurred_at DESC, created_at DESC`,
      [req.params.id, req.params.cid]
    );
    const balances = (await balancesFor(req.params.id, req.params.cid)).get(req.params.cid) ?? [];
    return res.json({
      customer: {
        ...contact,
        balances: balances.filter((x) => x.balance !== 0).map(({ currency, balance }) => ({ currency, balance })),
        totals: balances.map(({ currency, debt, payment }) => ({ currency, debt, payment })),
      },
      transactions: (rows as Row[]).map((t) => ({ ...t, amount: Number(t.amount) })),
    });
  })
);

// PUT /admin/users/:id/customers/:cid  { name?, phone?, note?, role? }
//
// updated_at is stamped with the SERVER's clock: the phones merge contacts
// last-write-wins on updated_at, and an edit that kept the old value would be
// thrown away as stale on the next pull. server_updated_at bumps itself.
router.put(
  '/users/:id/customers/:cid',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const existing = await findContact(req.params.id, req.params.cid);
    if (!existing) return res.status(404).json({ error: 'customer not found' });
    const body = req.body ?? {};

    const name = body.name !== undefined ? String(body.name).trim() : String(existing.name);
    const phone = body.phone !== undefined ? String(body.phone).replace(/[\s-]/g, '') : String(existing.phone);
    const note = body.note !== undefined ? (String(body.note).trim() || null) : existing.note;
    const role = body.role !== undefined ? String(body.role) : String(existing.role);
    if (!name) return res.status(400).json({ error: 'name is required' });
    if (!phone) return res.status(400).json({ error: 'phone is required' });
    if (!VALID_ROLES.has(role)) return res.status(400).json({ error: 'invalid role' });

    // Same rule the app keeps: one live contact per phone in a book.
    if (phone !== existing.phone) {
      const [dupes] = await pool.query(
        `SELECT id FROM customers
          WHERE user_id = ? AND phone = ? AND deleted_at IS NULL AND id <> ?`,
        [req.params.id, phone, req.params.cid]
      );
      if ((dupes as Row[]).length > 0) {
        return res.status(409).json({ error: 'a customer with this phone already exists' });
      }
    }

    await pool.query(
      `UPDATE customers
          SET name = ?, phone = ?, note = ?, role = ?, updated_at = UTC_TIMESTAMP()
        WHERE id = ? AND user_id = ?`,
      [name, phone, note, role, req.params.cid, req.params.id]
    );
    return res.json({ customer: await findContact(req.params.id, req.params.cid) });
  })
);

// DELETE /admin/users/:id/customers/:cid — soft-delete (a tombstone every
// version of the app already understands). Its entries stay in the table.
router.delete(
  '/users/:id/customers/:cid',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const [result] = await pool.query(
      `UPDATE customers
          SET deleted_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP()
        WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
      [req.params.cid, req.params.id]
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: 'customer not found' });
    }
    return res.json({ id: req.params.cid, deleted: true });
  })
);

// DELETE /admin/users/:id/transactions/:tid — delete an entry outright.
//
// A tombstone, not a DELETE (see migration 006): the phones hold their own
// copy, and only a row that still exists can tell them to drop it. Reaches
// only an app new enough to ask for tombstones — for an older one, use the
// reversing entry below instead.
router.delete(
  '/users/:id/transactions/:tid',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const [result] = await pool.query(
      `UPDATE transactions
          SET deleted_at = UTC_TIMESTAMP()
        WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
      [req.params.tid, req.params.id]
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: 'transaction not found' });
    }
    return res.json({ id: req.params.tid, deleted: true });
  })
);

// ---- «العُهد» (Phase 50.1): look at an account's custody book, and clear
// test data. Deletes are tombstones (032) so the phones drop them on their
// next sync; every change needs a fresh authenticator code.
const OHDA_ROLES = ['trustee', 'recipient', 'tenant'];

// GET /admin/users/:id/ohda → { account, people, entries } — live rows only.
router.get(
  '/users/:id/ohda',
  asyncHandler(async (req, res) => {
    const account = await findAccount(req.params.id);
    if (!account) return res.status(404).json({ error: 'user not found' });
    const [people] = await pool.query(
      `SELECT id, name, phone, role FROM customers
        WHERE user_id = ? AND deleted_at IS NULL AND role IN (?)
        ORDER BY role, name`,
      [req.params.id, OHDA_ROLES],
    );
    const [entries] = await pool.query(
      `SELECT o.id, o.kind, o.trustee_id, o.counterpart_id, o.transaction_id, o.on_order,
              o.amount, o.currency, o.batch_id, o.note, o.created_at
         FROM ohda_entries o
         LEFT JOIN transactions t ON t.id = o.transaction_id AND t.user_id = o.user_id
        WHERE o.user_id = ? AND o.deleted_at IS NULL
          AND (o.transaction_id IS NULL OR t.deleted_at IS NULL)
        ORDER BY o.created_at DESC, o.id
        LIMIT 1000`,
      [req.params.id],
    );
    return res.json({
      account: { id: req.params.id, phone: String(account.phone) },
      people,
      entries: (entries as Array<Record<string, unknown>>).map((e) => ({
        ...e,
        amount: Number(e.amount),
        on_order: e.on_order == null ? null : Number(e.on_order) === 1,
      })),
    });
  })
);

// DELETE /admin/users/:id/ohda/:eid  { code }
// One move. Its ledger entry goes with it; a loan / repay goes with its whole
// batch (one split across the senders — half a split would be a wrong book).
router.delete(
  '/users/:id/ohda/:eid',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query(
      'SELECT id, transaction_id, batch_id FROM ohda_entries WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
      [req.params.eid, req.params.id],
    );
    const entry = (rows as Array<{ id: string; transaction_id: string | null; batch_id: string | null }>)[0];
    if (!entry) return res.status(404).json({ error: 'entry not found' });
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [r] = entry.batch_id
        ? await conn.query(
          'UPDATE ohda_entries SET deleted_at = UTC_TIMESTAMP() WHERE user_id = ? AND batch_id = ? AND deleted_at IS NULL',
          [req.params.id, entry.batch_id],
        )
        : await conn.query(
          'UPDATE ohda_entries SET deleted_at = UTC_TIMESTAMP() WHERE user_id = ? AND id = ?',
          [req.params.id, entry.id],
        );
      if (entry.transaction_id) {
        await conn.query(
          'UPDATE transactions SET deleted_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
          [entry.transaction_id, req.params.id],
        );
      }
      await conn.commit();
      return res.json({ id: entry.id, deleted: (r as { affectedRows: number }).affectedRows });
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  })
);

// POST /admin/users/:id/ohda/wipe  { code, confirm_phone }
// Clear the whole custody book: every move, the ledger entries of the ohda
// contacts, and the contacts themselves (senders, receivers, tenants). The
// grocery book is untouched. The account's number must be typed back, as for
// deleting an account.
router.post(
  '/users/:id/ohda/wipe',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const account = await findAccount(req.params.id);
    if (!account) return res.status(404).json({ error: 'user not found' });
    if (normalizePhone(req.body?.confirm_phone) !== String(account.phone)) {
      return res.status(400).json({ error: 'confirm_phone does not match this account' });
    }
    const uid = req.params.id;
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [e] = await conn.query(
        'UPDATE ohda_entries SET deleted_at = UTC_TIMESTAMP() WHERE user_id = ? AND deleted_at IS NULL', [uid],
      );
      const [t] = await conn.query(
        `UPDATE transactions t JOIN customers c ON c.id = t.customer_id AND c.user_id = t.user_id
            SET t.deleted_at = UTC_TIMESTAMP()
          WHERE t.user_id = ? AND t.deleted_at IS NULL AND c.role IN (?)`,
        [uid, OHDA_ROLES],
      );
      const [c] = await conn.query(
        `UPDATE customers SET deleted_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP()
          WHERE user_id = ? AND deleted_at IS NULL AND role IN (?)`,
        [uid, OHDA_ROLES],
      );
      await conn.commit();
      const n = (x: unknown) => (x as { affectedRows: number }).affectedRows;
      return res.json({ entries: n(e), transactions: n(t), people: n(c) });
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  })
);

// POST /admin/users/:id/transactions/:tid/reverse — cancel an entry the
// append-only way: a NEW entry of the opposite type, same amount and currency.
// Every version of the app receives it, and both stay in the history.
router.post(
  '/users/:id/transactions/:tid/reverse',
  requireAdminCode,
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query(
      `SELECT t.id, t.customer_id, t.type, t.amount, t.currency
         FROM transactions t
         JOIN customers c ON c.id = t.customer_id AND c.user_id = t.user_id
        WHERE t.id = ? AND t.user_id = ? AND t.deleted_at IS NULL AND c.deleted_at IS NULL`,
      [req.params.tid, req.params.id]
    );
    const original = (rows as Row[])[0];
    if (!original) return res.status(404).json({ error: 'transaction not found' });

    const id = randomUUID();
    const type = original.type === 'debt' ? 'payment' : 'debt';
    // The short id lets the owner, and the shopkeeper reading the history,
    // match the reversal to the entry it cancels.
    const note = `إلغاء حركة سابقة (${String(original.id).slice(0, 8)})`;
    await pool.query(
      `INSERT INTO transactions
         (id, user_id, customer_id, type, amount, currency, note, occurred_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
      [id, req.params.id, original.customer_id, type, original.amount, original.currency, note]
    );
    return res.status(201).json({ id, type, amount: Number(original.amount), currency: original.currency, note });
  })
);

export default router;

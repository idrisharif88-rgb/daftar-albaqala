import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import { pool } from '../db';
import { asyncHandler } from '../asyncHandler';
import { normalizePhone } from '../auth/phone';
import { publish } from '../live/hub';
import { touchLastSeen } from '../account/lastSeen';
import { requestReset, resetPassword } from '../account/passwordReset';
import { verifyCode } from '../account/phoneVerification';
import { validPassword, PASSWORD_ERROR } from '../auth/password';
import { issueOwnerToken } from '../auth/tokens';
import { createLoginThrottle } from '../auth/loginThrottle';

const router = Router();

// Owner login guesses, per phone (auth/loginThrottle.ts): 10 wrong in 15 min →
// 429 until the window passes. Staff and admin logins already had theirs.
export const ownerLoginThrottle = createLoginThrottle();

// Compared against when the phone is unknown, so an unknown number costs the
// same bcrypt time as a known one — the response time must not tell them apart.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

/** Old app builds expect a token from /register; they get this instead. Same
 *  answer for every number, so it reveals nothing. */
const UPDATE_APP = 'حدّث التطبيق من المتجر لإنشاء حساب جديد.';

// POST /auth/register  { phone, password, store_name, flow: 'code' }
//   → 202 { pending: true } — for a NEW number and a TAKEN one alike.
//
// Sign-up must not tell a stranger whether a number has an account (login and
// forgot-password already hide it). So nothing here depends on the number
// being free: a new number gets its account (unverified, locked — Phase 48)
// and rings the Watcher; a taken number gets nothing. The developer then sends
// the real owner of the number a code by WhatsApp, and /register/confirm signs
// them in. A stranger who typed someone else's number never receives a code.
//
// 🧩 Server concept: "user enumeration" — any answer that differs between a
// known and an unknown account (status, message, even response time) lets
// a stranger build a list of real customers to target.
router.post(
  '/register',
  asyncHandler(async (req, res) => {
    const { phone, password, store_name, flow } = req.body ?? {};
    if (flow !== 'code') return res.status(426).json({ error: UPDATE_APP });
    const normPhone = normalizePhone(phone);
    if (!normPhone || !password) {
      return res.status(400).json({ error: 'phone and password are required' });
    }
    if (!/^\d{6,20}$/.test(normPhone)) {
      return res.status(400).json({ error: 'phone must be 6–20 digits' });
    }
    if (!validPassword(password)) {
      return res.status(400).json({ error: PASSWORD_ERROR });
    }

    // Hashed BEFORE the lookup, for both paths: equal time.
    const passwordHash = await bcrypt.hash(password, 10);

    // Only another OWNER account takes the number. A staff login with the
    // same number is a separate path («دخول موظف»), so a cashier may have a
    // book of their own.
    const [existing] = await pool.query('SELECT 1 FROM users WHERE phone = ? LIMIT 1', [normPhone]);
    if ((existing as unknown[]).length === 0) {
      const id = randomUUID();
      const now = new Date();
      await pool.query(
        `INSERT INTO users (id, phone, password_hash, store_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, normPhone, passwordHash, store_name ?? null, now, now]
      );
      publish('admin', 'registered', { id }); // the Watcher shows the new account at once
    }
    return res.status(202).json({ pending: true });
  })
);

// POST /auth/register/confirm  { phone, password, code } → { token, user }
//   400 { error: 'wrong code' } — ONE answer for every failure (unknown number,
//       wrong password, no code, expired, too many tries, already verified), so
//       it can't be used to probe numbers or passwords either.
//   403 { error: 'account suspended' }
//
// The password is checked FIRST and a mismatch spends no attempt: a stranger
// who knows the number can't burn the real owner's 5 tries.
router.post(
  '/register/confirm',
  asyncHandler(async (req, res) => {
    const normPhone = normalizePhone(req.body?.phone);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const wrong = () => res.status(400).json({ error: 'wrong code' });
    if (!normPhone || !password) return wrong();

    const [rows] = await pool.query(
      'SELECT id, phone, password_hash, store_name, subscription_status FROM users WHERE phone = ?',
      [normPhone],
    );
    const user = (rows as Array<Record<string, string>>)[0];
    const passOk = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
    if (!user || !passOk) return wrong();

    const r = await verifyCode(user.id, req.body?.code);
    if (!r.ok) return wrong();
    publish('admin', 'verified', { id: user.id });

    if (user.subscription_status === 'suspended') return res.status(403).json({ error: 'account suspended' });
    touchLastSeen(user.id);
    return res.json({
      token: await issueOwnerToken(user.id),
      user: { id: user.id, phone: user.phone, store_name: user.store_name },
    });
  })
);

// POST /auth/login — verify credentials, return a token.
router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const { phone, password } = req.body ?? {};
    const normPhone = normalizePhone(phone);
    if (!normPhone || !password) {
      return res.status(400).json({ error: 'phone and password are required' });
    }

    if (ownerLoginThrottle.blocked(normPhone)) {
      return res.status(429).json({ error: 'too many attempts, try again later' });
    }

    const [rows] = await pool.query(
      'SELECT id, phone, password_hash, store_name, subscription_status FROM users WHERE phone = ?',
      [normPhone]
    );
    const user = (rows as Array<Record<string, string>>)[0];

    // Same generic message whether the phone or the password is wrong — and the
    // same bcrypt time: an unknown phone is compared against DUMMY_HASH, so the
    // response time does not reveal which numbers have an account.
    const passOk = await bcrypt.compare(String(password), user?.password_hash ?? DUMMY_HASH);
    if (!user || !passOk) {
      ownerLoginThrottle.fail(normPhone);
      return res.status(401).json({ error: 'invalid phone or password' });
    }
    ownerLoginThrottle.succeed(normPhone);

    // Suspended by the owner (Watcher app): no new session. Checked only AFTER
    // the password, so this answer never tells a stranger the number exists.
    if (user.subscription_status === 'suspended') {
      return res.status(403).json({ error: 'account suspended' });
    }

    touchLastSeen(user.id); // «آخر نشاط» in the Watcher
    const token = await issueOwnerToken(user.id);
    return res.json({
      token,
      user: { id: user.id, phone: user.phone, store_name: user.store_name },
    });
  })
);

// POST /auth/forgot-password  { phone } → 200 { requested: true }
// «نسيت كلمة المرور»: rings the Watcher (🔑) so the developer can send a code.
// Always the same answer, so it never tells whether a number has an account.
router.post(
  '/forgot-password',
  asyncHandler(async (req, res) => {
    const normPhone = normalizePhone(req.body?.phone);
    if (!normPhone) return res.status(400).json({ error: 'phone is required' });
    await requestReset(normPhone);
    return res.json({ requested: true });
  })
);

// POST /auth/reset-password  { phone, code, password } → { token, user } (signed in)
//   400 { error: 'wrong code', attempts_left } | { error: 'password must be …' }
//   410 { error: 'code expired' | 'too many attempts' } — ask for a new code
//   404 { error: 'no code' }   — none was issued (or no such number)
//   403 { error: 'account suspended' } — password set, but no session
router.post(
  '/reset-password',
  asyncHandler(async (req, res) => {
    const normPhone = normalizePhone(req.body?.phone);
    if (!normPhone) return res.status(400).json({ error: 'phone is required' });
    const r = await resetPassword(normPhone, req.body?.code, req.body?.password);
    if (!r.ok) {
      switch (r.reason) {
        case 'bad_password': return res.status(400).json({ error: PASSWORD_ERROR });
        case 'wrong': return res.status(400).json({ error: 'wrong code', attempts_left: r.attempts_left });
        case 'expired': return res.status(410).json({ error: 'code expired' });
        case 'locked': return res.status(410).json({ error: 'too many attempts' });
        default: return res.status(404).json({ error: 'no code' });
      }
    }
    publish('admin', 'password_reset', { id: r.userId });
    const [rows] = await pool.query(
      'SELECT id, phone, store_name, subscription_status FROM users WHERE id = ?', [r.userId],
    );
    const user = (rows as Array<Record<string, string>>)[0];
    if (user.subscription_status === 'suspended') return res.status(403).json({ error: 'account suspended' });
    touchLastSeen(user.id);
    return res.json({
      token: await issueOwnerToken(user.id), // carries the bumped version
      user: { id: user.id, phone: user.phone, store_name: user.store_name },
    });
  })
);

export default router;

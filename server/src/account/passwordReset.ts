import bcrypt from 'bcryptjs';
import { pool } from '../db';
import { publish } from '../live/hub';
import { CODE_TTL_MS, MAX_ATTEMPTS, generateCode, hashCode, sameHash } from './phoneVerification';

// «نسيت كلمة المرور» (029). The user asks from the login screen; the Watcher
// shows 🔑 at once; the developer issues a 6-digit code and sends it by
// WhatsApp; the user types it with a NEW password of their own. The developer
// never sees the password.
//
// 🧩 Server concept: the code proves the person holds the phone. It is
// stored hashed, dies in 10 minutes and after 5 wrong tries — so a stranger who
// knows the number gets 5 guesses in a million. The hash is salted with
// "reset:" so a verification code can never be replayed as a reset code.

export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 128;
/** A second request within this window does not ring the Watcher again. */
const REQUEST_QUIET_MS = 2 * 60_000;

const resetHash = (userId: string, code: string) => hashCode(`reset:${userId}`, code);

/** The user pressed «اطلب الرمز». Silent when the phone is unknown (the
 *  answer must never tell a stranger whether a number has an account). */
export async function requestReset(phone: string, now = new Date()): Promise<void> {
  const [rows] = await pool.query('SELECT id, reset_requested_at FROM users WHERE phone = ?', [phone]);
  const u = (rows as Array<{ id: string; reset_requested_at: Date | null }>)[0];
  if (!u) return;
  const recent = u.reset_requested_at && now.getTime() - new Date(u.reset_requested_at).getTime() < REQUEST_QUIET_MS;
  await pool.query('UPDATE users SET reset_requested_at = ? WHERE id = ?', [now, u.id]);
  if (!recent) publish('admin', 'reset_requested', { id: u.id });
}

/** Issue a fresh reset code for `userId` (replacing any earlier one). Null = no such user. */
export async function issueResetCode(userId: string, now = new Date()): Promise<
  { code: string; phone: string; expires_at: Date } | null
> {
  const [rows] = await pool.query('SELECT phone FROM users WHERE id = ?', [userId]);
  const user = (rows as Array<{ phone: string }>)[0];
  if (!user) return null;
  const code = generateCode();
  const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
  await pool.query(
    'UPDATE users SET reset_code_hash = ?, reset_code_expires_at = ?, reset_attempts = 0 WHERE id = ?',
    [resetHash(userId, code), expiresAt, userId],
  );
  return { code, phone: user.phone, expires_at: expiresAt };
}

export type ResetResult =
  | { ok: true; userId: string }
  | { ok: false; reason: 'no_code' | 'expired' | 'locked' | 'bad_password' }
  | { ok: false; reason: 'wrong'; attempts_left: number };

/** Check the typed code and, when right, set the new password. Spends one attempt when wrong. */
export async function resetPassword(phone: string, typed: unknown, password: unknown, now = new Date()): Promise<ResetResult> {
  const pw = typeof password === 'string' ? password : '';
  if (pw.length < PASSWORD_MIN || pw.length > PASSWORD_MAX) return { ok: false, reason: 'bad_password' };

  const [rows] = await pool.query(
    'SELECT id, reset_code_hash, reset_code_expires_at, reset_attempts FROM users WHERE phone = ?',
    [phone],
  );
  const u = (rows as Array<{
    id: string; reset_code_hash: string | null; reset_code_expires_at: Date | null; reset_attempts: number;
  }>)[0];
  // An unknown phone answers exactly like a phone with no code.
  if (!u || !u.reset_code_hash || !u.reset_code_expires_at) return { ok: false, reason: 'no_code' };
  if (u.reset_attempts >= MAX_ATTEMPTS) return { ok: false, reason: 'locked' };
  if (new Date(u.reset_code_expires_at).getTime() < now.getTime()) return { ok: false, reason: 'expired' };

  const code = String(typed ?? '').replace(/\D/g, '');
  if (code.length === 6 && sameHash(resetHash(u.id, code), u.reset_code_hash)) {
    const hash = await bcrypt.hash(pw, 10);
    await pool.query(
      `UPDATE users SET password_hash = ?, reset_code_hash = NULL, reset_code_expires_at = NULL,
              reset_attempts = 0, reset_requested_at = NULL, updated_at = UTC_TIMESTAMP()
        WHERE id = ?`,
      [hash, u.id],
    );
    return { ok: true, userId: u.id };
  }
  await pool.query('UPDATE users SET reset_attempts = reset_attempts + 1 WHERE id = ?', [u.id]);
  const left = MAX_ATTEMPTS - (u.reset_attempts + 1);
  return left > 0 ? { ok: false, reason: 'wrong', attempts_left: left } : { ok: false, reason: 'locked' };
}

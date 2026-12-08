import jwt from 'jsonwebtoken';
import type { Response } from 'express';
import { pool } from '../db';

// Owner login tokens (security pass, 2026-12-08).
//
// 1. Revocable: every token carries `tv`, compared with users.token_version on
//    each request. A password reset bumps the column → every phone signed in
//    with the old password gets 401. Tokens from before 030 carry no `tv` and
//    count as 0, so nobody was signed out by the deploy.
// 2. Sliding: a token lives 30 days, but a request with one older than a day
//    gets a fresh one back in the X-Renewed-Token header (the app stores it).
//    Used daily → never expires; untouched for 30 days → expired.
//
// 🧩 Server concept: a JWT cannot be "taken back" — it is valid until it
// expires. A version number checked against the database makes it revocable;
// a short life renewed on use makes an idle stolen token die on its own.

export const TOKEN_LIFE = '30d';
export const RENEW_AFTER_S = 24 * 60 * 60;
export const RENEW_HEADER = 'X-Renewed-Token';

function secret(): string {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET is not set');
  return s;
}

export function signOwnerToken(userId: string, tv: number): string {
  return jwt.sign({ sub: userId, tv }, secret(), { expiresIn: TOKEN_LIFE });
}

/** A staff member's token (routes/staffAuth.ts); `tv` = pos_staff.token_version. */
export function signStaffToken(staffId: string, tokenVersion: number): string {
  return jwt.sign({ sub: staffId, typ: 'staff', tv: tokenVersion }, secret(), { expiresIn: TOKEN_LIFE });
}

/** Sign a token for `userId` with its CURRENT token_version. */
export async function issueOwnerToken(userId: string): Promise<string> {
  const [rows] = await pool.query('SELECT token_version FROM users WHERE id = ?', [userId]);
  const tv = Number((rows as Array<{ token_version: number }>)[0]?.token_version ?? 0);
  return signOwnerToken(userId, tv);
}

/** Does the token's version still match the account? False = no such user too. */
export async function ownerTokenCurrent(userId: string, tv: number | undefined): Promise<boolean> {
  const [rows] = await pool.query('SELECT token_version FROM users WHERE id = ?', [userId]);
  const row = (rows as Array<{ token_version: number }>)[0];
  return !!row && Number(row.token_version) === (tv ?? 0);
}

/** Older than a day → a fresh token in the response header. `nowS` for tests. */
export function renewIfOld(
  res: Response, payload: { iat?: number }, sign: () => string, nowS = Math.floor(Date.now() / 1000),
): void {
  if (typeof payload.iat === 'number' && nowS - payload.iat >= RENEW_AFTER_S) {
    res.setHeader(RENEW_HEADER, sign());
  }
}

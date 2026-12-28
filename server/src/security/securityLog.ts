import path from 'path';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { createDayLog } from '../log/dayLog';
import { adminJwtSecret } from '../middleware/requireAdmin';
import { normalizePhone } from '../auth/phone';
import type { AuthedRequest } from '../middleware/auth';
import { classify, type SecurityEvent } from './classify';

// The security log: what people TRY on the server. An attacker skips the app
// and calls the server directly, so only the server sees every attempt.
//
// 🧩 Server concept: detection. Locks (passwords, limits) stop an attack; a log
// is how you learn one happened. It is written after the answer has left, so it
// can neither slow a request down nor break one.
//
// Never recorded: passwords, codes, tokens, the request body, IP addresses.

export const KEEP_DAYS = 90;
/** A flood must not fill the droplet's disk: lines per hour, all together. */
const MAX_PER_HOUR = 2000;
const HOUR_MS = 60 * 60 * 1000;

export interface SecurityRecord extends SecurityEvent {
  at: number;
  method: string;
  path: string;
  status: number;
  userId: string | null;   // the shop, from a token the server verified
  targetId: string | null; // the account an admin route was about
  phone: string | null;    // the number typed at a login — claimed, not proven
  ua: string | null;
}

const dir = () => process.env.SECURITY_DIR || path.join(process.cwd(), 'data', 'security');

// Made on first use, so tests can point SECURITY_DIR at a temp folder first.
let store: ReturnType<typeof createDayLog<SecurityRecord>> | null = null;
export const securityStore = () => (store ??= createDayLog<SecurityRecord>(dir(), KEEP_DAYS));

let hourStart = 0;
let written = 0;
function underCap(now: number): boolean {
  if (now - hourStart >= HOUR_MS) { hourStart = now; written = 0; }
  return ++written <= MAX_PER_HOUR;
}
/** Tests only. */
export function resetSecurityLog() { hourStart = 0; written = 0; store = null; }

/** Signed by us, only out of date. A forged token fails here. */
function tokenExpired(req: Request, admin: boolean): boolean {
  const header = req.headers.authorization;
  const secret = admin ? adminJwtSecret() : process.env.JWT_SECRET;
  if (!header?.startsWith('Bearer ') || !secret) return false;
  try {
    jwt.verify(header.slice('Bearer '.length), secret, { ignoreExpiration: true });
    return true;
  } catch { return false; }
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export function securityLog(req: AuthedRequest, res: Response, next: NextFunction) {
  const where = req.originalUrl.split('?')[0];
  res.on('finish', () => {
    const admin = where.startsWith('/admin');
    const event = classify({
      method: req.method, path: where, status: res.statusCode, matched: Boolean(req.route),
      tokenExpired: res.statusCode === 401 && tokenExpired(req, admin),
    });
    const now = Date.now();
    if (!event || !underCap(now)) return;
    const claimed = where.startsWith('/auth/') || where === '/admin/login' ? req.body?.phone : undefined;
    const phone = typeof claimed === 'string' || typeof claimed === 'number' ? normalizePhone(String(claimed)) : null;
    void securityStore().append([{
      at: now, ...event,
      method: req.method,
      path: where.replace(UUID, ':id').slice(0, 120),
      status: res.statusCode,
      userId: req.userId ?? null,
      targetId: admin ? where.match(UUID)?.[0] ?? null : null,
      phone: phone ? phone.slice(0, 32) : null,
      ua: req.headers['user-agent']?.slice(0, 160) ?? null,
    }]).catch(() => { /* the log never takes the server down */ });
  });
  next();
}

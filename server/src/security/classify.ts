// What goes in the security log: refused requests and sensitive actions that
// succeeded. Ordinary use (sync, reading a book) is never recorded.

export type SecurityLevel = 'alert' | 'warn' | 'info';
export type SecurityType =
  | 'admin_login_failed' | 'admin_denied' | 'admin_code_wrong' | 'login_failed' | 'staff_locked'
  | 'rate_limited' | 'bad_token' | 'permission_denied' | 'probe'
  | 'login' | 'staff_login' | 'admin_login' | 'account_created' | 'password_reset'
  | 'reset_requested' | 'account_deleted' | 'staff_change' | 'admin_change';

export interface SecurityEvent { type: SecurityType; level: SecurityLevel }

export interface Outcome {
  method: string;
  path: string;          // no query string
  status: number;
  matched: boolean;      // some route answered (false = no such address)
  /** The token was really ours and has only run out: an old phone, not an attack. */
  tokenExpired: boolean;
}

const LOGINS = new Set(['/auth/login', '/auth/register/confirm', '/auth/staff/login']);

const ACTIONS: Record<string, SecurityEvent> = {
  'POST /admin/login': { type: 'admin_login', level: 'info' },
  'POST /auth/login': { type: 'login', level: 'info' },
  'POST /auth/staff/login': { type: 'staff_login', level: 'info' },
  'POST /auth/register/confirm': { type: 'account_created', level: 'info' },
  'POST /auth/forgot-password': { type: 'reset_requested', level: 'warn' },
  'POST /auth/reset-password': { type: 'password_reset', level: 'warn' },
  'DELETE /account': { type: 'account_deleted', level: 'warn' },
};

// Browsers and uptime checks ask for these by themselves.
const HARMLESS = new Set(['/', '/favicon.ico', '/robots.txt', '/health']);
const under = (p: string, base: string) => p === base || p.startsWith(`${base}/`);

export function classify({ method, path: raw, status, matched, tokenExpired }: Outcome): SecurityEvent | null {
  const p = raw.length > 1 ? raw.replace(/\/+$/, '') || '/' : raw;
  // The live line's one-time tickets run out all day; crash reports have their own log.
  if (method === 'OPTIONS' || HARMLESS.has(p) || p === '/errors' || p === '/events') return null;

  const admin = under(p, '/admin');
  if (status < 300) {
    const action = ACTIONS[`${method} ${p}`];
    if (action) return action;
    if (method === 'GET' || p.endsWith('/ticket')) return null;
    if (admin) return { type: 'admin_change', level: 'info' };
    if (under(p, '/pos-staff')) return { type: 'staff_change', level: 'info' };
    return null;
  }
  if (status < 400 || status >= 500) return null; // our own faults: the error log

  if (status === 429) return { type: 'rate_limited', level: 'alert' };
  if (status === 423) return { type: 'staff_locked', level: 'alert' };
  if (status === 401) {
    if (p === '/admin/login') return { type: 'admin_login_failed', level: 'alert' };
    if (LOGINS.has(p)) return { type: 'login_failed', level: 'warn' };
    if (tokenExpired) return null;
    return admin ? { type: 'admin_denied', level: 'alert' } : { type: 'bad_token', level: 'warn' };
  }
  if (status === 403) {
    if (admin) return { type: 'admin_code_wrong', level: 'warn' };
    // Elsewhere a 403 is a suspended account or a section switched off: expected.
    return under(p, '/pos-staff') || under(p, '/pos-sync') || under(p, '/pos-chat')
      ? { type: 'permission_denied', level: 'warn' } : null;
  }
  if (status === 400 && p === '/auth/reset-password') return { type: 'login_failed', level: 'warn' };
  // Bots knock on every server all day (/wp-login.php…): worth seeing, not an alarm.
  if (status === 404 && !matched) return { type: 'probe', level: 'info' };
  return null;
}

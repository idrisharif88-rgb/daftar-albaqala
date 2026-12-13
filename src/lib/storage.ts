// Persists the auth session (JWT) across app launches.
//
// For now this uses localStorage, which works in the browser AND inside the
// Capacitor WebView. When we add the offline data layer we'll likely move this
// to @capacitor/preferences for a proper native store; the rest of the app only
// touches these three functions, so that swap stays isolated here.

const TOKEN_KEY = 'daftar.token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(PHONE_KEY);
  localStorage.removeItem(DRIVE_KEY);
  localStorage.removeItem(POS_KEY);
  localStorage.removeItem(POS_STAFF_KEY);
  localStorage.removeItem(STAFF_KEY);
  localStorage.removeItem(POS_NOTES_KEY);
}

// Whether the owner granted this account Google Drive backup — remembered so the
// section still shows offline. Refreshed from GET /me on every launch.
const DRIVE_KEY = 'daftar.drive-allowed';

export function getDriveAllowed(): boolean {
  return localStorage.getItem(DRIVE_KEY) === '1';
}

export function setDriveAllowed(on: boolean): void {
  if (on) localStorage.setItem(DRIVE_KEY, '1'); else localStorage.removeItem(DRIVE_KEY);
}

// Whether the owner switched the point-of-sale section on for this account —
// remembered so it still opens offline. Refreshed from GET /me on every launch.
const POS_KEY = 'daftar.pos-allowed';

export function getPosAllowed(): boolean {
  return localStorage.getItem(POS_KEY) === '1';
}

export function setPosAllowed(on: boolean): void {
  if (on) localStorage.setItem(POS_KEY, '1'); else localStorage.removeItem(POS_KEY);
}

// «العُهد» (032): the developer switched the section on for this account —
// remembered so it still shows offline. Refreshed from GET /me on every launch.
const OHDA_KEY = 'daftar.ohda-allowed';

export function getOhdaAllowed(): boolean {
  return localStorage.getItem(OHDA_KEY) === '1';
}

export function setOhdaAllowed(on: boolean): void {
  if (on) localStorage.setItem(OHDA_KEY, '1'); else localStorage.removeItem(OHDA_KEY);
}

// «عدة أجهزة»: the developer switched this account to several phones — each
// entry then says who recorded it (data/deviceUser.ts). Refreshed from GET /me.
const MULTI_DEVICE_KEY = 'daftar.multi-device';
// Phase 48: a new account stays locked until its number is verified and the
// developer activated it. Remembered so an offline launch stays locked too;
// missing (every install before this) = open.
const ACCOUNT_GATE_KEY = 'daftar.account-gate';
export type AccountGate = 'open' | 'verify' | 'activate';
export function getAccountGate(): AccountGate {
  const v = localStorage.getItem(ACCOUNT_GATE_KEY);
  return v === 'verify' || v === 'activate' ? v : 'open';
}
export function setAccountGate(g: AccountGate): void {
  if (g === 'open') localStorage.removeItem(ACCOUNT_GATE_KEY); else localStorage.setItem(ACCOUNT_GATE_KEY, g);
}
/** What the server says → which screen. Unknown (an older server) = open. */
export function gateOf(verified: unknown, activated: unknown): AccountGate | null {
  if (typeof verified !== 'boolean' || typeof activated !== 'boolean') return null;
  return !verified ? 'verify' : !activated ? 'activate' : 'open';
}

export function getMultiDevice(): boolean {
  return localStorage.getItem(MULTI_DEVICE_KEY) === '1';
}

export function setMultiDevice(on: boolean): void {
  if (on) localStorage.setItem(MULTI_DEVICE_KEY, '1'); else localStorage.removeItem(MULTI_DEVICE_KEY);
}

// Which section this account opens: the grocery book or «دفتر النادي» (Phase
// 43). The server decides (GET /me → account_type, set in the Watcher); kept
// here so the right first page shows before /me answers.
export type AccountType = 'grocery' | 'club';
const ACCOUNT_TYPE_KEY = 'daftar.account-type';

export function getAccountType(): AccountType {
  try { return localStorage.getItem(ACCOUNT_TYPE_KEY) === 'club' ? 'club' : 'grocery'; } catch { return 'grocery'; }
}

export function setAccountType(type: AccountType): void {
  try {
    if (type === 'club') localStorage.setItem(ACCOUNT_TYPE_KEY, 'club'); else localStorage.removeItem(ACCOUNT_TYPE_KEY);
  } catch { /* storage blocked: falls back to the grocery book */ }
}

// The signed-in phone. The token carries only the user id, and the app needs
// the phone to know whether this is the owner's own account (see isOwner).
const PHONE_KEY = 'daftar.phone';

export function getPhone(): string | null {
  return localStorage.getItem(PHONE_KEY);
}

export function setPhone(phone: string): void {
  localStorage.setItem(PHONE_KEY, phone);
}

// Whether the developer switched POS staff accounts on for this (owner's)
// account. Refreshed from GET /me on every launch.
const POS_STAFF_KEY = 'daftar.pos-staff-allowed';

export function getPosStaffAllowed(): boolean {
  return localStorage.getItem(POS_STAFF_KEY) === '1';
}

export function setPosStaffAllowed(on: boolean): void {
  if (on) localStorage.setItem(POS_STAFF_KEY, '1'); else localStorage.removeItem(POS_STAFF_KEY);
}

// A STAFF session (cashier / adder / admin of someone's shop): who they are and
// what they may do. Present only when the token is a staff token. Refreshed
// from GET /auth/staff/me on every launch; the server enforces it regardless.
const STAFF_KEY = 'daftar.staff';

export interface StoredStaff {
  id: string; name: string; role: string; permissions: string[]; store_name: string | null;
  /** «رمز المدير» as a salted hash, checked offline to undo a sale; null = not set. */
  manager_pin?: string | null;
}

export function getStaff(): StoredStaff | null {
  try {
    const raw = localStorage.getItem(STAFF_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as StoredStaff;
    return v && typeof v.id === 'string' && Array.isArray(v.permissions) ? v : null;
  } catch {
    return null;
  }
}

export function setStaff(staff: StoredStaff): void {
  localStorage.setItem(STAFF_KEY, JSON.stringify(staff));
}

// Whether this shop's POS notes are switched on (developer, Watcher). For the
// owner from GET /me, for a staff member from /auth/staff/me.
const POS_NOTES_KEY = 'daftar.pos-notes-allowed';

export function getPosNotesAllowed(): boolean {
  return localStorage.getItem(POS_NOTES_KEY) === '1';
}

export function setPosNotesAllowed(on: boolean): void {
  if (on) localStorage.setItem(POS_NOTES_KEY, '1'); else localStorage.removeItem(POS_NOTES_KEY);
}

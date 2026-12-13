import { syncBrandLogo, clearBrandLogo, markIntroPending } from './brandLogo';

import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { forgetDriveBackup } from '../data/driveBackup';
import * as api from './api';
import {
  getToken, setToken, clearToken, getPhone, setPhone, getDriveAllowed, setDriveAllowed,
  getPosAllowed, setPosAllowed, getOhdaAllowed, setOhdaAllowed, getPosStaffAllowed, setPosStaffAllowed, getStaff, setStaff, getPosNotesAllowed, setPosNotesAllowed, getMultiDevice, setMultiDevice,
  getAccountType, setAccountType, type AccountType,
  type StoredStaff, getAccountGate, setAccountGate, gateOf, type AccountGate } from './storage';
import { ensureLocalOwner } from '../data/owner';
import { isOwnerPhone } from '../config';
import { openLive } from './live';

/** Resolve when `p` does, or after `ms` — whichever is first. Never rejects. */
function withTimeout(p: Promise<unknown>, ms: number): Promise<void> {
  return Promise.race([p.then(() => undefined, () => undefined), new Promise<void>((r) => setTimeout(r, ms))]);
}

/** The account's pictures (logo + intro) and its section, straight after sign-in. */
async function prefetchBrand(onType: (t: AccountType) => void): Promise<void> {
  const res = await api.me();
  if (res.user.account_type) onType(res.user.account_type === 'club' ? 'club' : 'grocery');
  await Promise.all([
    syncBrandLogo(res.user.brand_logo_at, 'logo'),
    syncBrandLogo(res.user.brand_intro_at, 'intro'),
  ]);
}


/** Fired when the Watcher sends a sync request (SyncConsentPrompt listens). */
export const SYNC_REQUEST_EVENT = 'daftar:sync-request';
/** Fired when a chat message arrives or is read (ChatPage + the tab badge listen). */
export const CHAT_EVENT = 'daftar:chat';

// App-wide auth state. Holds the current session (JWT + user) and exposes
// login / register / logout. The token is persisted via storage.ts so a
// returning user stays signed in.

interface User {
  id: string;
  phone: string;
  store_name: string | null;
}

interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  /** The app owner's own account — unlocks owner-only tools. */
  isOwner: boolean;
  /** Google Drive backup granted to this account by the owner. */
  driveBackupAllowed: boolean;
  /** The point-of-sale section was switched on for this account (Watcher). */
  posAllowed: boolean;
  /** «العُهد» was switched on for this account (Watcher, 032). */
  ohdaAllowed: boolean;
  /** Staff accounts were switched on for this OWNER's shop (Watcher). */
  posStaffAllowed: boolean;
  /** «عدة أجهزة»: several phones on this account; each asks who uses it. */
  multiDevice: boolean;
  /** «دفتر النادي» (Phase 43): this account opens the club section, not the grocery book. */
  isClub: boolean;
  /** Set when a STAFF member is signed in (not the owner): who, and what they
   *  may do. Null for the owner. */
  staff: StoredStaff | null;
  /** POS notes are switched on for this shop (developer, Watcher). */
  posNotesAllowed: boolean;
  /** The shopkeeper's answer to the server-sync request (owner only; null
   *  until the server has said). 'pending' = ask him. */
  syncConsent: 'none' | 'pending' | 'approved' | 'rejected' | null;
  /** The number was confirmed with a code. Null = not known yet (offline, or
   *  an older server) — show nothing rather than a wrong prompt. */
  phoneVerified: boolean | null;
  /** Phase 48: 'verify' / 'activate' = the book stays closed behind AccountLock. */
  accountGate: AccountGate;
  /** Set when the developer just activated this account (the lock was open on screen). */
  justActivated: boolean;
  /** Send the code the developer gave; true once the server confirmed it. */
  verifyPhone: (code: string) => Promise<void>;
  /** Record his answer on the server; resolves once it is stored there. */
  answerSyncConsent: (approve: boolean) => Promise<void>;
  /** Re-read what this account may do (pull-to-refresh calls it). */
  refreshAccess: () => Promise<void>;
  login: (phone: string, password: string) => Promise<void>;
  /** «نسيت كلمة المرور»: the code + a new password; signs in like login. */
  resetPassword: (phone: string, code: string, password: string) => Promise<void>;
  staffLogin: (phone: string, password: string) => Promise<void>;
  /** Sign-up step 1: no session yet — the code comes by WhatsApp. */
  register: (phone: string, password: string, storeName: string) => Promise<void>;
  /** Sign-up step 2: the code + the same password → signed in. */
  confirmRegister: (phone: string, password: string, code: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Seeded from storage so a refresh keeps the session. We don't yet decode the
  // token for the user object; it fills in on the next login/register.
  const [user, setUser] = useState<User | null>(null);
  const [authed, setAuthed] = useState<boolean>(() => getToken() !== null);
  const [phone, setPhoneState] = useState<string | null>(getPhone);
  const [driveAllowed, setDriveAllowedState] = useState<boolean>(getDriveAllowed);
  const [posAllowed, setPosAllowedState] = useState<boolean>(getPosAllowed);
  const [ohdaAllowed, setOhdaAllowedState] = useState<boolean>(getOhdaAllowed);
  const [posStaffAllowed, setPosStaffAllowedState] = useState<boolean>(getPosStaffAllowed);
  const [multiDevice, setMultiDeviceState] = useState<boolean>(getMultiDevice);
  const [accountType, setAccountTypeState] = useState<AccountType>(getAccountType);
  const rememberType = (t: AccountType) => { setAccountType(t); setAccountTypeState(t); };
  const [staff, setStaffState] = useState<StoredStaff | null>(getStaff);
  const [posNotesAllowed, setPosNotesAllowedState] = useState<boolean>(getPosNotesAllowed);
  const [syncConsent, setSyncConsent] = useState<AuthState['syncConsent']>(null);
  const [phoneVerified, setPhoneVerified] = useState<boolean | null>(null);
  const [gate, setGateState] = useState<AccountGate>(getAccountGate);
  const [justActivated, setJustActivated] = useState(false);
  const activatedRef = useRef<boolean | null>(null);
  const rememberGate = (g: AccountGate | null) => {
    if (g === null) return;
    setAccountGate(g);
    setGateState((cur) => {
      if (cur !== 'open' && g === 'open') setJustActivated(true);
      return g;
    });
  };
  const rememberNotes = (on: boolean) => {
    setPosNotesAllowed(on);
    setPosNotesAllowedState(on);
  };

  const rememberPhone = (value: string) => {
    setPhone(value);
    setPhoneState(value);
  };

  // What every owner sign-in does with the server's answer.
  const signedIn = async (res: api.AuthResult) => {
    setToken(res.token);
    rememberPhone(res.user.phone);
    setUser(res.user);
    // Wipe any previous grocer's local data on a user switch BEFORE we flip to
    // authenticated, so AutoSync pulls the new user into a clean store.
    await ensureLocalOwner(res.user.id);
    // Phase 48: learn whether the account is open BEFORE the book shows.
    try {
      const me = await Promise.race([
        api.me(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
      ]);
      if (me) {
        activatedRef.current = typeof me.user.activated === 'boolean' ? me.user.activated : null;
        rememberGate(gateOf(me.user.phone_verified, me.user.activated));
      }
    } catch { /* offline: the last answer stands */ }
    // The shop's intro picture, if it has one, must be on the phone BEFORE the
    // book opens — fetched first, so the intro covers the screen instead of
    // appearing over a Home already shown (owner, 2026-11-20). Capped: a slow
    // link opens the book anyway, without the intro.
    await withTimeout(prefetchBrand(rememberType), 5000);
    markIntroPending();
    setAuthed(true);
  };

  const login = useCallback(async (phone: string, password: string) => {
    await signedIn(await api.login(phone, password));
  }, []);

  // «نسيت كلمة المرور» (029): the server answers like a login.
  const resetPassword = useCallback(async (phone: string, code: string, password: string) => {
    await signedIn(await api.resetPassword(phone, code, password));
  }, []);

  // A staff member of someone's shop. Their local store is keyed by their OWN
  // id, so a phone handed from the owner to a cashier (or between two cashiers)
  // starts clean and pulls that shop's POS data.
  const staffLogin = useCallback(async (phone: string, password: string) => {
    const res = await api.staffLogin(phone, password);
    setToken(res.token);
    const next = { ...res.staff, store_name: res.store_name, manager_pin: res.manager_pin ?? null };
    setStaff(next);
    setStaffState(next);
    rememberNotes(res.notes_enabled === true);
    await ensureLocalOwner(`staff:${res.staff.id}`);
    setAuthed(true);
  }, []);

  const register = useCallback(
    async (phone: string, password: string, storeName: string) => {
      await api.register(phone, password, storeName);
    },
    []
  );

  // The number is confirmed by the code; the account still waits for the
  // developer's activation (signedIn reads the gate from /me).
  const confirmRegister = useCallback(async (phone: string, password: string, code: string) => {
    const res = await api.confirmRegister(phone, password, code);
    rememberGate('activate'); // if /me can't answer: stay locked, never open
    await signedIn(res);
  }, []);

  const logout = useCallback(() => {
    void forgetDriveBackup(); // the next person here must not back up into this one's Drive
    clearToken();
    setPhoneState(null);
    setDriveAllowed(false);
    setDriveAllowedState(false);
    setPosAllowed(false);
    setPosAllowedState(false);
    setOhdaAllowed(false);
    setOhdaAllowedState(false);
    setPosStaffAllowedState(false);
    setMultiDevice(false);
    setMultiDeviceState(false);
    setAccountType('grocery');
    setAccountTypeState('grocery');
    setStaffState(null);
    setPosNotesAllowedState(false);
    setSyncConsent(null);
    setPhoneVerified(null);
    rememberGate('open');
    setJustActivated(false);
    clearBrandLogo();
    setUser(null);
    setAuthed(false);
  }, []);

  // Ask the server who this is on every launch: the phone (for a session signed
  // in before it was stored) and what the owner has granted the account, which
  // he can change from the Watcher at any time. Offline, the last answer stands.
  //
  // A STAFF session asks /auth/staff/me instead: what they may do can change at
  // any time. A refusal (401: disabled / new password; 403: the shop's staff
  // accounts switched off, or the shop suspended) signs them out — the server
  // refuses everything they would do anyway.
  // What the account is allowed is re-read: at sign-in / launch, whenever the
  // app comes back to the screen, every minute while it is open, and on demand
  // (pull-to-refresh). So a change made from the Watcher or by the shop owner —
  // a sync request to approve, a permission, notes switched on — shows at once
  // instead of on the next launch.
  const staffRef = useRef(staff);
  staffRef.current = staff;
  const refreshAccess = useCallback(async (): Promise<void> => {
    if (!getToken()) return;
    if (staffRef.current) {
      try {
        const res = await api.staffMe();
        const next = { ...res.staff, store_name: res.store_name, manager_pin: res.manager_pin ?? null };
        setStaff(next);
        setStaffState(next);
        rememberNotes(res.notes_enabled === true);
      } catch (err) {
        if (err instanceof api.ApiError && (err.status === 401 || err.status === 403)) logout();
      }
      return;
    }
    try {
      const res = await api.me();
      rememberPhone(res.user.phone);
      setDriveAllowed(res.user.drive_backup === true);
      setDriveAllowedState(res.user.drive_backup === true);
      setPosAllowed(res.user.pos_enabled === true);
      setPosAllowedState(res.user.pos_enabled === true);
      setOhdaAllowed(res.user.ohda_enabled === true);
      setOhdaAllowedState(res.user.ohda_enabled === true);
      setPosStaffAllowed(res.user.pos_staff_enabled === true);
      setPosStaffAllowedState(res.user.pos_staff_enabled === true);
      setMultiDevice(res.user.multi_device === true);
      setMultiDeviceState(res.user.multi_device === true);
      if (res.user.account_type) rememberType(res.user.account_type === 'club' ? 'club' : 'grocery');
      rememberNotes(res.user.pos_notes_enabled === true);
      setSyncConsent(res.user.sync_consent ?? null);
      setPhoneVerified(typeof res.user.phone_verified === 'boolean' ? res.user.phone_verified : null);
      activatedRef.current = typeof res.user.activated === 'boolean' ? res.user.activated : null;
      rememberGate(gateOf(res.user.phone_verified, res.user.activated));
      void syncBrandLogo(res.user.brand_logo_at, 'logo');
      void syncBrandLogo(res.user.brand_intro_at, 'intro');
    } catch (err) {
      // 401 = the password was reset (token_version) or the account is gone:
      // this login is dead — back to the login screen. The local book stays,
      // so signing in again as the same account loses nothing unsynced.
      if (err instanceof api.ApiError && err.status === 401) logout();
      /* offline: the last answer stands */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logout]);

  // The live line: a sync request or an access change from the Watcher, and
  // a new chat message, arrive at once (timers below are the fallback). The
  // owner listens on his channel, a staff member on theirs (chat only).
  const isStaff = staff !== null;
  useEffect(() => {
    if (!authed) return undefined;
    return openLive((event) => {
      if (event === 'chat') { window.dispatchEvent(new Event(CHAT_EVENT)); return; }
      void refreshAccess().then(() => {
        if (event === 'sync-request') window.dispatchEvent(new Event(SYNC_REQUEST_EVENT));
      });
    }, isStaff ? async () => (await api.staffLiveTicket()).ticket : undefined);
  }, [authed, isStaff, refreshAccess]);

  useEffect(() => {
    if (!authed) return undefined;
    void refreshAccess();
    const visible = () => document.visibilityState === 'visible';
    const onVisible = () => { if (visible()) void refreshAccess(); };
    document.addEventListener('visibilitychange', onVisible);
    const minute = setInterval(() => { if (visible()) void refreshAccess(); }, 60_000);
    return () => { document.removeEventListener('visibilitychange', onVisible); clearInterval(minute); };
  }, [authed, refreshAccess]);

  const verifyPhone = useCallback(async (code: string) => {
    await api.verifyPhone(code);
    setPhoneVerified(true);
    if (activatedRef.current !== null) rememberGate(gateOf(true, activatedRef.current));
  }, []);

  const answerSyncConsent = useCallback(async (approve: boolean) => {
    const res = await api.answerSyncConsent(approve);
    setSyncConsent(res.sync_consent as AuthState['syncConsent']);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user, isAuthenticated: authed,
        // A staff member is never the owner, whatever phone was stored before.
        isOwner: authed && !staff && isOwnerPhone(phone),
        driveBackupAllowed: authed && !staff && driveAllowed,
        // Staff exist only to use the POS; the server gates it per request.
        posAllowed: authed && (staff !== null || posAllowed),
        // The developer's own account always has it (like the POS for him).
        ohdaAllowed: authed && !staff && (ohdaAllowed || isOwnerPhone(phone)),
        posStaffAllowed: authed && !staff && posStaffAllowed,
        multiDevice: authed && !staff && multiDevice,
        isClub: authed && !staff && accountType === 'club',
        staff: authed ? staff : null,
        posNotesAllowed: authed && posNotesAllowed,
        syncConsent: authed && !staff ? syncConsent : null,
        phoneVerified: authed && !staff ? phoneVerified : null,
        accountGate: authed && !staff ? gate : 'open',
        justActivated: authed && !staff && justActivated,
        verifyPhone, answerSyncConsent, refreshAccess,
        login, resetPassword, staffLogin, register, confirmRegister, logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within <AuthProvider>');
  return ctx;
}

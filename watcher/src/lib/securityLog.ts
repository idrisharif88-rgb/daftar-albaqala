import { request } from './api';

// «سجل الأمان» — server/src/routes/securityLog.ts.

export type SecurityLevel = 'alert' | 'warn' | 'info';
export interface SecurityEntry {
  at: number; type: string; level: SecurityLevel;
  method: string; path: string; status: number; ua: string | null;
  phone: string | null; accountId: string | null; storeName: string | null;
  /** false = the number was only typed at a login; the server never proved it. */
  verified: boolean;
}

export function listSecurity(days: number): Promise<{ days: number; total: number; entries: SecurityEntry[] }> {
  return request(`/admin/security?days=${days}`);
}

export const EVENT_LABEL: Record<string, string> = {
  admin_login_failed: 'محاولة دخول المراقب فاشلة',
  admin_denied: 'طلب صفحات المراقب بلا إذن',
  admin_code_wrong: 'رمز تحقق خاطئ في المراقب',
  login_failed: 'كلمة مرور أو رمز خاطئ',
  staff_locked: 'حساب موظف مقفل',
  rate_limited: 'حظر مؤقت: محاولات كثيرة',
  bad_token: 'جلسة مزوّرة أو ناقصة',
  permission_denied: 'فعل غير مسموح لموظف',
  probe: 'عنوان غير موجود (تجسّس آلي)',
  login: 'تسجيل دخول',
  staff_login: 'دخول موظف',
  admin_login: 'دخول المراقب',
  account_created: 'حساب جديد',
  reset_requested: 'طلب «نسيت كلمة المرور»',
  password_reset: 'تغيير كلمة المرور',
  account_deleted: 'حذف حساب',
  staff_change: 'تعديل في الموظفين',
  admin_change: 'تعديل من المراقب',
};

export interface SecurityGroup { key: string; last: SecurityEntry; count: number; firstAt: number }

/** The same event, on the same account, one after another = one row with ×n.
 *  Forty wrong passwords are one attack, not forty lines to scroll past. */
export function groupRuns(entries: SecurityEntry[], gapMs = 30 * 60 * 1000): SecurityGroup[] {
  const out: SecurityGroup[] = [];
  const open = new Map<string, SecurityGroup>();
  for (const e of entries) { // newest first
    const id = `${e.type}|${e.accountId ?? e.phone ?? ''}|${e.type === 'admin_change' ? e.path : ''}`;
    const g = open.get(id);
    if (g && g.firstAt - e.at <= gapMs) { g.count += 1; g.firstAt = e.at; continue; }
    const fresh = { key: `${id}|${e.at}|${out.length}`, last: e, count: 1, firstAt: e.at };
    open.set(id, fresh);
    out.push(fresh);
  }
  return out;
}

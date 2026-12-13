import type { Balance, Role } from './api';

// Short names, as on the shopkeeper app's screens.
const CURRENCY_AR: Record<string, string> = {
  YER: 'ريال', SAR: 'ر.س', USD: '$', GOLD: 'جرام ذهب',
};

export const ROLE_AR: Record<Role, string> = {
  customer: 'زبون',
  supplier: 'صاحب متجر',
  partner: 'شريك',
  worker: 'عامل',
  client: 'جهة',
  broker: 'وسيط',
  materials: 'محل مواد',
  member: 'مشترك',
  trustee: 'صاحب عهدة',
  recipient: 'مستلم',
  tenant: 'مستأجر',
};

const CONTRACTOR_ROLES: Role[] = ['worker', 'client', 'broker', 'materials'];
const GROCERY_ROLES: Role[] = ['customer', 'supplier', 'partner'];

const OHDA_ROLES: Role[] = ['trustee', 'recipient', 'tenant'];
/** «العُهد» (Phase 50): its own three roles; never mixed with the book's. */
export const isOhdaRole = (r: string): boolean => (OHDA_ROLES as string[]).includes(r);

/** «دفتر النادي»'s subscriber (Phase 43) — a book of its own. */
export const isClubRole = (r: string): boolean => r === 'member';

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
/** «2026-12-20» → «20 ديسمبر 2026», as the club app writes it. */
export function arabicDate(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : day;
}

/** The book a contact lives in. Each app shows only its own roles. */
export const isContractorRole = (r: string): boolean => (CONTRACTOR_ROLES as string[]).includes(r);

/** The chip on a contact: its role, plus «المقاول» for the contractor's book
 *  so the two books are told apart in one list. */
export const roleBadge = (r: string): string =>
  isContractorRole(r) ? `${ROLE_AR[r as Role]} · المقاول` : ROLE_AR[r as Role] ?? r;

/** The roles a contact may be changed to — only within its own book. Moving it
 *  to the other app's role would make it vanish from one app and appear in the
 *  other, history and all. */
export const rolesInSameBook = (r: string): Role[] =>
  isClubRole(r) ? ['member'] : isOhdaRole(r) ? [r as Role] : isContractorRole(r) ? CONTRACTOR_ROLES : GROCERY_ROLES;

export function money(amount: number, currency: string): string {
  const n = Math.abs(amount).toLocaleString('en-US', { maximumFractionDigits: 2 });
  return `${n} ${CURRENCY_AR[currency] ?? currency}`;
}

/** «700 ريال عليه» — positive means the contact owes the book's owner. */
export function balanceText(b: Balance): string {
  return `${money(b.balance, b.currency)} ${b.balance > 0 ? 'عليه' : 'له'}`;
}

// Fixed 2026-10-02 14:05, Latin digits — same as the shopkeeper app's exports.
export function dateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ---- Direction of an entry, in the shop app's words (src/flavors/) ----
//
// Stored types are 'debt' (raises the balance) and 'payment' (lowers it), but
// which one GROWS what is owed depends on the role: for a صاحب متجر, taking
// goods on credit is stored as 'payment'. Arrows and colours follow the money
// (▲ debt grows, ▼ it shrinks), so the watcher asks the role, as the app does.
// Keep in step with src/flavors/grocery.ts, contractor.ts and roles.ts.
const ROLE_WORDS: Record<Role, { debt: string; payment: string; grows: 'debt' | 'payment' }> = {
  customer: { debt: 'تسجيل دين', payment: 'تسديد دفعة', grows: 'debt' },
  supplier: { debt: 'تسديد دفعة', payment: 'تسجيل دين', grows: 'payment' },
  partner: { debt: 'دفعت له', payment: 'أخذت منه', grows: 'payment' },
  worker: { debt: 'صرف / سلفة', payment: 'أجرة مستحقة', grows: 'payment' },
  client: { debt: 'مستخلص', payment: 'دفعة مستلمة', grows: 'debt' },
  broker: { debt: 'دفعت له', payment: 'عمولة مستحقة', grows: 'payment' },
  materials: { debt: 'تسديد دفعة', payment: 'تسجيل دين', grows: 'payment' },
  member: { debt: 'اشتراك', payment: 'دفعة', grows: 'debt' },
  trustee: { debt: 'صرف', payment: 'استلام', grows: 'payment' },
  recipient: { debt: 'استلم', payment: 'أعاد', grows: 'debt' },
  tenant: { debt: 'إيجار مستحق', payment: 'دفع إيجار', grows: 'debt' },
};
const wordsFor = (role: string) => ROLE_WORDS[role as Role] ?? ROLE_WORDS.customer;

/** The entry's name for this role — «تسجيل دين», «دفعت له»… */
export const entryLabel = (role: string, type: 'debt' | 'payment'): string => wordsFor(role)[type];

/** True when this entry makes what is owed GROW (▲ red). */
export const growsDebt = (role: string, type: 'debt' | 'payment'): boolean => wordsFor(role).grows === type;

/** The two types, the growing one first. */
export function orderedTypes(role: string): ['debt' | 'payment', 'debt' | 'payment'] {
  const g = wordsFor(role).grows;
  return [g, g === 'debt' ? 'payment' : 'debt'];
}

/** A plain number, Latin digits — «45,000». */
export const num = (amount: number): string =>
  Math.abs(amount).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** Currency short name — «ريال», «$». */
export const currencyShort = (currency: string): string => CURRENCY_AR[currency] ?? currency;

import { ALL_FLAVORS, FLAVOR } from '../flavors';
import type { TxnType } from './transactions';

// What a contact is to the owner of the book.
//
// The app started life as "grocer → customers", where money only ever flowed
// one way. The owner also wants to track debts with the traders they buy from,
// and with the shop they themselves buy from — so a contact can now be someone
// the owner OWES, not just someone who owes them.
//
// The ledger itself did not need a new concept for that: it already has a
// signed balance. What the role changes is LANGUAGE. Recording «دين» against a
// shop you buy from reads backwards, so each role names the two directions in
// its own terms while the arithmetic underneath stays identical for everyone.
//
// Two vocabularies per role, and keeping them apart is the whole point:
//   - OWNER-facing  (buttons, history rows, PDF, Excel) — read from the side of
//     the person holding the phone.
//   - CONTACT-facing (SMS / WhatsApp) — read from the side of the recipient, so
//     «أخذت منه» becomes «أخذت منك».

export type ContactRole =
  // دفتر البقالة
  | 'customer' | 'supplier' | 'partner'
  // دفتر المقاول
  | 'worker' | 'client' | 'broker' | 'materials'
  // دفتر النادي (Phase 43) — inside this app, not a flavor of its own
  | 'member'
  // «العُهد» (Phase 50) — a section of the grocery app, like the club
  | 'trustee' | 'recipient' | 'tenant';

export interface RoleDef {
  role: ContactRole;
  /** Singular, for a chip on a row — «زبون». */
  labelAr: string;
  /**
   * What the OWNER is to a contact of this role — the mirror of `labelAr`.
   * An invoice names the person who issued it, and to a shop the owner buys
   * from he is that shop's «زبون», not its «صاحب متجر». Getting this backwards
   * puts the wrong name against the wrong side of the deal.
   */
  senderLabelAr: string;
  /** Plural, for the filter tabs — «زبائن». */
  pluralAr: string;
  /**
   * Owner-facing text for the two directions.
   *  - `plus`  raises the balance: the contact owes the owner more.
   *  - `minus` lowers it: the owner owes the contact more.
   * Stored as type 'debt' / 'payment' respectively — those are the append-only
   * values already in both databases, so they stay as they are.
   */
  plusAr: string;
  minusAr: string;
  /** The same two directions as the CONTACT reads them in a message. */
  plusContactAr: string;
  minusContactAr: string;
  /**
   * Which of the two types makes what is owed GROW, for this role. It is not
   * always 'debt': for a shop the owner buys from, taking goods on credit is
   * stored as 'payment' (it lowers the signed balance). Colour and button
   * order follow this, so a new debt is never painted green.
   */
  growsType: TxnType;
  /**
   * Optional: the closing balance as one plain sentence the recipient cannot
   * misread — «المقاول مدين لك بـ 5,000 ريال يمني من أجرك» — instead of an
   * amount followed by «(لكم عندنا)». Written for people who don't read
   * statements of account (a worker on a site); «دفتر المقاول» uses it.
   * `amount` arrives already formatted, currency named.
   */
  balanceSentence?: BalanceSentence;
}

export interface BalanceSentence {
  /** «حسابك الآن» — the heading over the sentence in the full message. */
  heading: string;
  /** Balance > 0: the contact owes the owner. */
  theyOwe: (amount: string) => string;
  /** Balance < 0: the owner owes the contact. */
  weOwe: (amount: string) => string;
  settled: string;
}

/** The balance as a sentence for this role, or null if it has none. */
export function balanceSentence(role: string, minor: number, amount: string): string | null {
  const s = roleDef(role).balanceSentence;
  if (!s) return null;
  if (minor > 0) return s.theyOwe(amount);
  if (minor < 0) return s.weOwe(amount);
  return s.settled;
}

// The role definitions themselves live with each build (src/flavors/). Every
// build KNOWS every role, so a contact made in the other app survives a sync
// untouched; it only SHOWS and offers its own.
// «دفتر النادي» (Phase 43) is a SECTION of this app, not a build, so its role
// is known everywhere but offered by no build's pickers: club pages create and
// list it themselves. The subscription is the debt; a payment lowers it.
const CLUB_ROLES: RoleDef[] = [{
  role: 'member', labelAr: 'مشترك', pluralAr: 'مشتركون', senderLabelAr: 'النادي',
  plusAr: 'اشتراك', minusAr: 'دفعة',
  plusContactAr: 'اشتراك', minusContactAr: 'دفعة',
  growsType: 'debt',
}];

// «العُهد» (Phase 50): money held in trust for a sender abroad. Known
// everywhere, offered by no build's picker — the section's own pages create
// and list these contacts. Sign: what the sender leaves with the shop lowers
// his balance ('payment'), a payout raises it ('debt'), so the money still
// held for him is −balance and a positive balance means he owes the shop.
// A receiver and a tenant carry no balance of their own: their page is an
// archive of the payouts / rents linked to them (ohda_entries).
export const OHDA_ROLES: RoleDef[] = [
  {
    role: 'trustee', labelAr: 'صاحب عهدة', pluralAr: 'أصحاب العُهد', senderLabelAr: 'المتجر',
    plusAr: 'صرف', minusAr: 'استلام',
    plusContactAr: 'صُرف من عهدتك', minusContactAr: 'أُضيف إلى عهدتك',
    growsType: 'payment',
  },
  {
    role: 'recipient', labelAr: 'مستلم', pluralAr: 'المستلمون', senderLabelAr: 'المتجر',
    plusAr: 'استلم', minusAr: 'أعاد', plusContactAr: 'استلمت', minusContactAr: 'أعدت',
    growsType: 'debt',
  },
  {
    role: 'tenant', labelAr: 'مستأجر', pluralAr: 'المستأجرون', senderLabelAr: 'المتجر',
    plusAr: 'إيجار مستحق', minusAr: 'دفع إيجار', plusContactAr: 'إيجار مستحق', minusContactAr: 'دفعت إيجار',
    growsType: 'debt',
  },
];

const ALL_ROLES: RoleDef[] = [...ALL_FLAVORS.flatMap((f) => f.roles), ...CLUB_ROLES, ...OHDA_ROLES];

/** The roles this build offers — tabs, pickers, settings. */
export const ROLES: RoleDef[] = FLAVOR.roles;

export const DEFAULT_ROLE: ContactRole = FLAVOR.defaultRole;

const BY_ROLE = new Map<string, RoleDef>(ALL_ROLES.map((r) => [r.role, r]));
const VISIBLE = new Set<string>(ROLES.map((r) => r.role));

/** True when this build shows contacts of this role. A contact belonging to
 *  the other app stays in the local database (and syncs) but is not listed. */
export function isVisibleRole(role: string): boolean {
  return VISIBLE.has(role);
}

/** Codes of the roles this build shows, for SQL `IN (...)` filters. */
export const VISIBLE_ROLE_CODES: ContactRole[] = ROLES.map((r) => r.role);

/** Whether contacts of this role get a price list and invoices. */
export function hasPriceList(role: string): boolean {
  return (FLAVOR.catalogRoles as string[]).includes(role);
}

export function isContactRole(value: unknown): value is ContactRole {
  return typeof value === 'string' && BY_ROLE.has(value);
}

/** Unknown roles degrade to this build's default — a contact synced from a newer app
 *  version must never make an older one unusable. */
export function roleDef(role: string): RoleDef {
  return BY_ROLE.get(role) ?? BY_ROLE.get(DEFAULT_ROLE)!;
}

/** Owner-facing label for one direction of entry, in this role's terms. */
export function directionLabel(role: string, type: TxnType): string {
  const def = roleDef(role);
  return type === 'debt' ? def.plusAr : def.minusAr;
}

/** The direction button's word (owner's pick «C», 2026-11-30): the grocery
 *  pair is cut to «دين» / «تسديد» so it fits beside the triangle; every other
 *  role's wording is already short and stays as it is. */
const SHORT_DIRECTION: Record<string, string> = { 'تسجيل دين': 'دين', 'تسديد دفعة': 'تسديد' };
export function shortDirectionLabel(role: string, type: TxnType): string {
  const full = directionLabel(role, type);
  return SHORT_DIRECTION[full] ?? full;
}

/** Contact-facing label — what the recipient of the SMS/WhatsApp message reads. */
export function contactDirectionLabel(role: string, type: TxnType): string {
  const def = roleDef(role);
  return type === 'debt' ? def.plusContactAr : def.minusContactAr;
}

/** True when this entry increases what is owed (rather than settling it). The
 *  answer depends on the role, not on the raw type — see `growsType`. */
export function isGrowthEntry(role: string, type: TxnType): boolean {
  return roleDef(role).growsType === type;
}

/** Ionic colour for an entry: a growing debt is red, a settlement green. */
export function directionColor(role: string, type: TxnType): 'danger' | 'success' {
  return isGrowthEntry(role, type) ? 'danger' : 'success';
}

/** The two entry types in the order they should be offered: the everyday one
 *  (the debt-growing direction) first. */
export function orderedTypes(role: string): [TxnType, TxnType] {
  const grows = roleDef(role).growsType;
  return [grows, grows === 'debt' ? 'payment' : 'debt'];
}

// ---- Balance wording ----
//
// Two audiences, two perspectives, and mixing them up is how a grocer sends a
// customer a message saying the wrong person owes the money:
//   - the OWNER's screens read from the owner's side  → «عليه» / «عليك»
//   - the CONTACT's SMS/WhatsApp reads from theirs    → «عليك» / «لك»

export type BalanceDirection = 'they_owe' | 'we_owe' | 'settled';

export function balanceDirection(minor: number): BalanceDirection {
  if (minor > 0) return 'they_owe';
  if (minor < 0) return 'we_owe';
  return 'settled';
}

/** Owner-facing: what this balance means for the person holding the phone. */
export function ownerBalanceLabel(minor: number): string {
  switch (balanceDirection(minor)) {
    case 'they_owe': return 'عليه';
    case 'we_owe': return 'عليك';
    default: return 'مسدد';
  }
}

/**
 * Whether a single entry goes out as a numbered «إشعار حركة» — a headed,
 * sectioned document — rather than the bare four-line notice.
 *
 * The owner asked for it (2026-09-07) after comparing the two: the invoice he
 * sends his صاحب متجر reads as a document, and the payment he makes the same
 * shop read as a text message. A شريك had nothing but the bare form at all.
 *
 * A زبون is deliberately left out FOR NOW — that side of the book is not in
 * use yet, and the owner would rather shape its wording when he starts selling
 * than guess at it now.
 */
export function usesMovementNotice(role: string): boolean {
  return (FLAVOR.noticeRoles as string[]).includes(role);
}

/** Contact-facing, for notifications: what it means for the recipient. */
export function contactBalanceLabel(minor: number): string {
  switch (balanceDirection(minor)) {
    case 'they_owe': return 'عليك';
    case 'we_owe': return 'لك';
    default: return 'مسدد';
  }
}

/** The same, in the plural-polite form an invoice closes with — «(لكم عندنا)»
 *  reads as a statement of account rather than a demand, which is what the
 *  owner wanted on a document handed across a counter. */
export function contactBalancePhrase(minor: number): string {
  switch (balanceDirection(minor)) {
    case 'they_owe': return 'عليكم لنا';
    case 'we_owe': return 'لكم عندنا';
    default: return 'الحساب مسدد';
  }
}

/** Ionic colour for a balance — kept in one place so the list, the detail
 *  screen, the PDF and the spreadsheet can't drift apart. */
export function balanceColor(minor: number): 'danger' | 'primary' | 'medium' {
  switch (balanceDirection(minor)) {
    case 'they_owe': return 'danger';
    case 'we_owe': return 'primary';
    default: return 'medium';
  }
}

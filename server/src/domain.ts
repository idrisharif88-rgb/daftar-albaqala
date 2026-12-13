// The values the API accepts for the small closed sets in the schema.
//
// These MUST stay in step with the phone's `src/data/currencies.ts` and
// `src/data/roles.ts`. They were about to be duplicated per route file, which
// is how a currency ends up accepted by /transactions and rejected by
// /sync/push — the same record, two answers, depending on which door it came
// through. One definition, imported everywhere.

export const VALID_TXN_TYPES = new Set(['debt', 'payment']);

// YER = Yemeni riyal (the base), SAR, USD, and GOLD measured in grams.
export const VALID_CURRENCIES = new Set(['YER', 'SAR', 'USD', 'GOLD']);
export const DEFAULT_CURRENCY = 'YER';

// What a contact is to the owner of the book. Two apps share this server, and
// each has its own codes (src/flavors/ on the phone), so one account used in
// both keeps two books that never mix:
//   دفتر البقالة:  customer, supplier, partner
//   دفتر المقاول: worker, client, broker, materials
// A code missing here is rewritten to DEFAULT_ROLE on sync — which would move
// a contractor's contact into the grocery book. Deploy this BEFORE the app.
export const VALID_ROLES = new Set([
  'customer', 'supplier', 'partner',
  'worker', 'client', 'broker', 'materials',
  // «دفتر النادي» (Phase 43): a club's subscriber.
  'member',
  // «العُهد» (Phase 50): a sender abroad, the people paid on his order, and
  // the tenants whose rent is collected for him.
  'trustee', 'recipient', 'tenant',
]);
export const DEFAULT_ROLE = 'customer';

// The automatic-reminder intervals a contact may carry, in days (mirrored in
// src/data/customers.ts REMINDER_INTERVALS). Anything else is stored as none.
export const REMINDER_DAYS = new Set([3, 7, 14, 30]);

// Settings that belong to the ACCOUNT and therefore sync between the owner's
// devices — the name a notification is signed with, and the exchange rates the
// riyal reference figures are computed from.
//
// This is an ALLOWLIST, not a filter, and that is the whole point. The phone
// keeps these in `app_meta`, the same key/value table that also holds the sync
// cursor, the local activation flag and the id of the owning user. Syncing a
// cursor would let one phone rewind another's; `account_active` is the server's
// verdict to issue, not the client's to assert. So only names on this list may
// cross, in either direction.
export const SYNCABLE_SETTING_KEYS = new Set([
  'store_name',
  'owner_name',
  // «دفتر المقاول»'s own names: one account used in both apps must not sign a
  // contractor's messages with the grocery's store name.
  'contractor_store_name',
  'contractor_owner_name',
  'language',
  'rate_SAR',
  'rate_USD',
  'rate_GOLD',
  'rates_updated_at',
  // Device preferences that follow the account to a new phone or a reinstall
  // (migration 009): the accent colour, the display size, the fingerprint
  // lock, and the owner's updates notebook (a JSON list of notes).
  'ui_accent',
  'ui_scale',
  'biometric',
  'updates_notebook',
  // The tour after sign-in was seen, per account type (Phase 43).
  'ui_tour_grocery',
  'ui_tour_club',
  // The club's packages, as one JSON list (Phase 43).
  'club_packages',
  // «العُهد» (Phase 50): the section is on, and whether a sender is told of
  // each payout from his money.
  'ohda_enabled',
  'ohda_notify_trustee',
]);

// Matches the VARCHAR(512) the column is declared as — checked here so an
// oversized value is REPORTED to the client rather than silently truncated by
// MySQL into a different value than the one the owner typed.
export const MAX_SETTING_VALUE_LENGTH = 512;

// The notebook is the one setting that is a document rather than a word: it
// gets its own ceiling (the column is MEDIUMTEXT since migration 009).
const LONG_SETTING_LIMITS: Record<string, number> = { updates_notebook: 200_000, club_packages: 20_000 };

export const maxSettingLength = (key: string): number =>
  LONG_SETTING_LIMITS[key] ?? MAX_SETTING_VALUE_LENGTH;

// A saved basket's membership travels as JSON text (see migration 004). The
// server stores it without reading inside it, so the only thing it can
// meaningfully check is the size — a TEXT column would silently truncate a
// larger value, and a truncated JSON array is not a shorter group, it is a
// broken one.
export const MAX_GROUP_LINES_LENGTH = 8000;

// «العُهد» (Phase 50): what an entry in ohda_entries records. The first three
// explain a ledger entry on the sender; a loan / repay is the shop borrowing
// from the pool and has no ledger entry (see migration 031).
export const OHDA_LEDGER_KINDS = new Set(['transfer', 'rent', 'payout']);
export const OHDA_LOAN_KINDS = new Set(['loan', 'repay']);

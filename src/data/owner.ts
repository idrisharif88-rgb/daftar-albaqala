import { getDB, persist } from './db';
import { kickReminders } from './reminders';

// The on-phone SQLite store is single-tenant: it holds one grocer's data with
// no user_id columns. When a DIFFERENT account logs in, the previous grocer's
// rows must be cleared so the new user never sees them. (Server isolation is by
// user_id and is fine; this guard fixes the client side.)
//
// We record the owning user_id in app_meta. On a user switch we wipe local
// customers / transactions / app_meta so a fresh sync re-pulls the new user's
// data into a clean store, then re-seed the store name from the account.
//
// Caveat: switching users discards any unsynced local rows — acceptable for
// one-grocer-per-phone use.

const OWNER_KEY = 'owner_user_id';

/**
 * Empty the local store completely — every contact, every entry, the price
 * lists, the saved baskets and all app state.
 *
 * Used in two places: a different account signing in on this phone, and the
 * owner deleting their account outright. Both need the same thing, and having
 * had one copy of it inline was how `items` came to be left behind.
 *
 * The point-of-sale tables go too. They used to be spared, because they existed
 * only on this device; now they sync (posSync.ts), so the signed-out account's
 * copy lives on the server and a different account must not inherit — or worse,
 * PUSH — someone else's sales. Unsynced POS rows of the previous account are
 * lost on a switch (same as unsynced ledger rows).
 *
 * NOTE: the native (Android) plugin splits a batch on ";\n", and Android's
 * execSQL runs only the FIRST statement of a single-line ";"-joined string. So
 * each DELETE MUST stay on its own line, or only `transactions` gets wiped —
 * balances reset to zero while the contacts survive, which is exactly the
 * cross-account leak this once caused in production.
 */
export async function wipeLocalStore(): Promise<void> {
  const db = await getDB();
  await db.execute(
    `DELETE FROM attachments;
DELETE FROM transactions;
DELETE FROM item_groups;
DELETE FROM club_subscriptions;
DELETE FROM ohda_entries;
DELETE FROM items;
DELETE FROM pos_notes;
DELETE FROM pos_sales;
DELETE FROM pos_baked;
DELETE FROM pos_day_lock;
DELETE FROM pos_products;
DELETE FROM customers;
DELETE FROM app_meta;`,
  );
  await persist();
  kickReminders(); // the previous account's contacts must not be reminded
}

export async function ensureLocalOwner(userId: string): Promise<void> {
  const db = await getDB();
  const res = await db.query(`SELECT value FROM app_meta WHERE key = ?`, [OWNER_KEY]);
  const current = ((res.values ?? [])[0]?.value as string) ?? null;

  if (current === userId) return; // same owner — nothing to wipe

  if (current !== null) {
    // A different user is signing in — drop the previous grocer's local store.
    // NOTE: the native (Android) plugin splits a batch on ";\n", and Android's
    // execSQL runs only the FIRST statement of a single-line ";"-joined string.
    // So each DELETE MUST be on its own line, or only `transactions` gets wiped
    // (balances reset to zero) while `customers` leak across accounts.
    await wipeLocalStore();
  }

  // Record the new owner so the next switch is detected.
  await db.run(
    `INSERT INTO app_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [OWNER_KEY, userId],
  );

  // The store name is deliberately NOT seeded from the account here.
  //
  // It used to be: `users.store_name`, typed once at registration, was written
  // into app_meta on every login. Once the store name became a SYNCED setting
  // that gave it two sources of truth, and the registration one always won —
  // it is written at login, before the first pull. An owner who had cleared the
  // field got the old registration value back on the next sign-in, with no way
  // to make it stay empty.
  //
  // So the setting owns it now, in one place. A fresh install has no store name
  // until one syncs down or is typed, and messages fall back to the owner's own
  // name (`messageSender`) — which is the right answer anyway for a book that
  // is used for personal debts rather than a shop.
  await persist();
}

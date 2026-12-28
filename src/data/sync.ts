import { persist } from './db';
import { getMeta, setMetaRaw } from './meta';
import { fromMinor, toMinor } from './money';
import { kickReminders } from './reminders';
import { BASE_CURRENCY, isCurrencyCode } from './currencies';
import {
  getDirtyCustomers, markCustomersSynced, applyServerCustomer, type Customer,
} from './customers';
import {
  getDirtyTransactions, markTransactionsSynced, applyServerTransaction, removeServerTransaction,
  type TxnType, type Transaction,
} from './transactions';
import {
  getDirtyItems, markItemsSynced, applyServerItem, type Item,
} from './items';
import {
  getDirtyGroups, markGroupsSynced, applyServerGroup, type WireGroup,
} from './itemGroups';
import {
  pushDirtyAttachments, applyServerAttachment,
} from './attachments';
import {
  syncPush, syncPull, pullAttachments, ApiError,
  type PushCustomer, type PushTransaction, type PushItem, type PushItemGroup, type PushClubSub,
  type PushOhdaEntry, type TableAck,
} from '../lib/api';
import { isServerDown } from '../lib/serverDown';
import {
  getDirtySubscriptions, markSubscriptionsSynced, applyServerSubscription, type WireClubSub,
} from '../features/club/subscriptions';
import {
  getDirtyOhda, markOhdaSynced, applyServerOhda, type WireOhdaEntry,
} from '../features/ohda/ohda';
import { setAccountActive } from './account';
import { getLocalSettings, applyServerSettings, type SettingRow } from './settingsSync';
import { logError } from '../lib/errorLog';

// Sync engine — reconciles the local SQLite store with the cloud (server's
// daftar_db) over /sync/push + /sync/pull. Offline-first: this is best-effort
// and never throws to the UI; it reports an outcome the caller can show.
//
// THE RULE THAT MATTERS: a local row may only be marked clean when the server
// has NAMED it as stored. The first version of this file marked every pushed
// row clean the moment the request came back 200, and the server's reply was
// only a set of counts — so a row the server refused was forgotten locally,
// never retried, and the app still said «تمت المزامنة». That is silent data
// loss, the worst failure a ledger can have: the grocer sees the debt on the
// phone, it does not exist in the cloud, and a reinstall erases it. The server
// now acknowledges rows individually and we honour exactly that list.
//
// Money crosses the wire in MAJOR units (server DECIMAL) but is stored locally
// in INTEGER minor units — converted here (fromMinor on push, toMinor on pull).
// The CURRENCY travels alongside: it is part of the debt, not a display choice.

const CURSOR_KEY = 'sync_since';
// Attachments sync on their own channel and keep their own cursor (see
// attachments.ts). Like sync_since it lives in app_meta, which ensureLocalOwner
// wipes on an account switch — so a new owner re-pulls from zero, as it should.
const ATT_CURSOR_KEY = 'att_sync_since';
const LAST_OK_KEY = 'sync_last_ok_at';
const LAST_STATUS_KEY = 'sync_last_status';
const UNSYNCED_KEY = 'sync_unsynced_count';

// Rows per request. Sized so a chunk stays well under the server's 2 MB body
// limit, and so a dropped connection costs one chunk rather than the whole
// backlog — each chunk that succeeds is durable on its own.
const PUSH_CHUNK = 200;
// Rows per pull page; the server caps this at 500 regardless.
const PULL_PAGE = 500;
// Stop after this many pages. A pull loop that never drains means the cursor
// is not advancing (a server bug); better to end the run and let the warning
// indicator show than to spin the radio flat.
const MAX_PULL_PAGES = 100;

// 'offline' = the phone has no internet; 'server' = it has, and our server is down.
export type SyncStatus = 'ok' | 'offline' | 'server' | 'subscription' | 'error' | 'partial';

export interface SyncOutcome {
  status: SyncStatus;
  pushed?: number;
  pulled?: number;
  /** Rows the server would not take. Non-zero means the book is not fully
   *  backed up, even if everything else worked — surfaced as a warning. */
  rejected?: number;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ---- Wire mapping ----

function toPushCustomer(c: Customer): PushCustomer {
  return {
    id: c.id, name: c.name, phone: c.phone, note: c.note, role: c.role,
    created_at: c.created_at, updated_at: c.updated_at, deleted_at: c.deleted_at,
    debt_limit: c.debt_limit === null ? null : fromMinor(c.debt_limit),
    reminder_days: c.reminder_days, reminder_consent: c.reminder_consent,
  };
}

function toPushItem(i: Item): PushItem {
  return {
    id: i.id, customer_id: i.customer_id, name: i.name,
    price: fromMinor(i.price), // minor → major for the server's DECIMAL
    currency: i.currency, note: i.note,
    created_at: i.created_at, updated_at: i.updated_at, deleted_at: i.deleted_at,
  };
}

function toPushTransaction(t: Transaction): PushTransaction {
  return {
    id: t.id, customer_id: t.customer_id, type: t.type,
    amount: fromMinor(t.amount), // minor → major for the server's DECIMAL
    currency: t.currency,
    note: t.note, occurred_at: t.occurred_at, created_at: t.created_at,
    recorded_by: t.recorded_by,
  };
}

// ---- Cursor ----

async function getCursor(): Promise<string | null> {
  return getMeta(CURSOR_KEY);
}

async function setCursor(value: string): Promise<void> {
  await setMetaRaw(CURSOR_KEY, value);
}

// ---- Status, for the warning indicator ----

export interface SyncHealth {
  /** Outcome of the last completed run. */
  status: SyncStatus | null;
  /** When sync last completed cleanly, ISO — null if it never has. */
  lastOkAt: string | null;
  /** Local rows still not stored in the cloud. */
  unsynced: number;
}

export async function getSyncHealth(): Promise<SyncHealth> {
  const [status, lastOkAt, unsynced] = await Promise.all([
    getMeta(LAST_STATUS_KEY),
    getMeta(LAST_OK_KEY),
    getMeta(UNSYNCED_KEY),
  ]);
  return {
    status: status ? (status as SyncStatus) : null,
    lastOkAt,
    unsynced: Number(unsynced ?? 0) || 0,
  };
}

/** True when the user should see the warning triangle: the last run did not
 *  fully succeed. 'offline' counts — an offline-first app still needs to say
 *  "this is not backed up yet". */
export function needsAttention(health: SyncHealth): boolean {
  // 'subscription' is not a fault: the account simply has no server sync — its
  // book lives on this phone (and its Drive backup). No warning for that.
  return health.status !== null && health.status !== 'ok' && health.status !== 'subscription';
}

async function recordOutcome(outcome: SyncOutcome, unsynced: number): Promise<void> {
  await setMetaRaw(LAST_STATUS_KEY, outcome.status);
  await setMetaRaw(UNSYNCED_KEY, String(unsynced));
  if (outcome.status === 'ok') await setMetaRaw(LAST_OK_KEY, new Date().toISOString());
  if (outcome.status === 'subscription') await setMetaRaw(LAST_REFUSED_KEY, new Date().toISOString());
  await persist();
}

// ---- The run ----

// Screens subscribe so they can refresh when a sync finishes. Without this the
// auto-sync that runs at app open pulls new data into SQLite while the list is
// already on screen showing the old rows, and nothing tells it to look again.
type SyncListener = (outcome: SyncOutcome) => void;
const listeners = new Set<SyncListener>();

/** Subscribe to sync completions. Returns an unsubscribe function. */
export function onSyncComplete(listener: SyncListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(outcome: SyncOutcome): void {
  for (const listener of listeners) {
    // One bad subscriber must not break the others, or the sync itself.
    try { listener(outcome); } catch (err) { console.warn('sync listener failed', err); }
  }
}

// Only one sync at a time — concurrent runs (manual tap during an auto-sync)
// share the in-flight promise instead of racing the same rows.
let inFlight: Promise<SyncOutcome> | null = null;

// An account without server sync is asked again at most once an hour (and on
// every app open or manual tap, which pass `force`) — not after every entry,
// which would send each free user's every tap to the server just to hear 402.
const SUBSCRIPTION_RECHECK_MS = 60 * 60 * 1000;
const LAST_REFUSED_KEY = 'sync_last_refused_at';

export async function runSync({ force = false }: { force?: boolean } = {}): Promise<SyncOutcome> {
  if (inFlight) return inFlight;
  if (!force && (await getMeta(LAST_STATUS_KEY)) === 'subscription') {
    const at = Date.parse((await getMeta(LAST_REFUSED_KEY)) ?? '');
    if (Number.isFinite(at) && Date.now() - at < SUBSCRIPTION_RECHECK_MS) return { status: 'subscription' };
  }
  if (inFlight) return inFlight;
  inFlight = doSync()
    .then((outcome) => { emit(outcome); return outcome; })
    .finally(() => { inFlight = null; });
  return inFlight;
}

/**
 * Push one table's worth of rows, in chunks, and report what the server took.
 * Chunks are independent: an early failure keeps the chunks already accepted,
 * because each was acknowledged and marked clean before the next was sent.
 */
async function pushChunks<T>(
  rows: T[],
  build: (batch: T[]) => {
    customers: PushCustomer[];
    transactions: PushTransaction[];
    items?: PushItem[];
    item_groups?: PushItemGroup[];
    club_subscriptions?: PushClubSub[];
    ohda_entries?: PushOhdaEntry[];
    settings?: SettingRow[];
  },
  pick: (result: {
    customers: TableAck; transactions: TableAck; items?: TableAck;
    item_groups?: TableAck; club_subscriptions?: TableAck; ohda_entries?: TableAck;
  }) => TableAck | undefined,
  markClean: (accepted: Set<string>, batch: T[]) => Promise<void>,
): Promise<{ accepted: number; rejected: number }> {
  let accepted = 0;
  let rejected = 0;
  for (const batch of chunk(rows, PUSH_CHUNK)) {
    const result = await syncPush(build(batch));
    // A server that predates this table says nothing about it. Treat silence as
    // "not stored": the rows stay dirty and go again once the server is
    // upgraded, which is the safe direction to be wrong in.
    const ack = pick(result) ?? { accepted: [], rejected: [] };
    const acceptedIds = new Set(ack.accepted);
    await markClean(acceptedIds, batch);
    accepted += acceptedIds.size;
    rejected += ack.rejected.length;
    if (ack.rejected.length > 0) {
      // Not fatal — the rows stay dirty and go again next run — but it must be
      // visible, because "synced" would otherwise be a lie.
      console.warn('sync: server rejected rows', ack.rejected);
    }
  }
  return { accepted, rejected };
}

async function doSync(): Promise<SyncOutcome> {
  let dirtyCustomers: Customer[] = [];
  let dirtyTxns: Transaction[] = [];
  let dirtyItems: Item[] = [];
  let dirtyGroups: WireGroup[] = [];
  let dirtySubs: WireClubSub[] = [];
  let dirtyOhda: WireOhdaEntry[] = [];
  try {
    dirtyCustomers = await getDirtyCustomers();
    dirtyTxns = await getDirtyTransactions();
    dirtyItems = await getDirtyItems();
    dirtyGroups = await getDirtyGroups();
    dirtySubs = await getDirtySubscriptions();
    dirtyOhda = await getDirtyOhda();

    // The account settings ride along on the first push request of the run,
    // whichever one that turns out to be. They are seven short strings, so
    // spending a whole extra round trip on them would be wasteful — and this
    // run now happens after EVERY entry, not just at app open.
    let pendingSettings: SettingRow[] | null = await getLocalSettings();
    const takeSettings = (): SettingRow[] | undefined => {
      const rows = pendingSettings ?? undefined;
      pendingSettings = null;
      return rows;
    };

    // ---- 1. push contacts FIRST, and only then their transactions ----
    // A transaction is refused if its contact isn't on the server yet, so the
    // order is not cosmetic. Within one request the server already does
    // contacts first; doing it across requests too means a contact accepted in
    // an early chunk is available to a transaction in a later one.
    const custResult = await pushChunks(
      dirtyCustomers,
      (batch) => ({
        customers: batch.map(toPushCustomer), transactions: [], settings: takeSettings(),
      }),
      (r) => r.customers,
      async (acceptedIds, batch) => {
        // Guarded by updated_at inside markCustomersSynced: a row edited again
        // *during* the push stays dirty rather than being wrongly cleared.
        await markCustomersSynced(
          batch.filter((c) => acceptedIds.has(c.id))
            .map((c) => ({ id: c.id, updated_at: c.updated_at })),
        );
      },
    );

    // Items after contacts (an item is refused if its contact isn't stored
    // yet) and before transactions, which is the same dependency order the
    // server applies within a single request.
    const itemResult = await pushChunks(
      dirtyItems,
      (batch) => ({
        customers: [], transactions: [], items: batch.map(toPushItem),
        settings: takeSettings(),
      }),
      (r) => r.items,
      async (acceptedIds, batch) => {
        await markItemsSynced(
          batch.filter((i) => acceptedIds.has(i.id))
            .map((i) => ({ id: i.id, updated_at: i.updated_at })),
        );
      },
    );

    // Groups after the items they point at. Nothing on the server enforces
    // that order — `lines` is opaque text to it — but arriving in dependency
    // order means a device pulling right after this push never sees a basket
    // whose items have not landed yet.
    const groupResult = await pushChunks(
      dirtyGroups,
      (batch) => ({
        customers: [], transactions: [], item_groups: batch,
        settings: takeSettings(),
      }),
      (r) => r.item_groups,
      async (acceptedIds, batch) => {
        await markGroupsSynced(
          batch.filter((g) => acceptedIds.has(g.id))
            .map((g) => ({ id: g.id, updated_at: g.updated_at })),
        );
      },
    );

    // Club subscriptions after their subscribers (refused otherwise).
    const subResult = await pushChunks(
      dirtySubs,
      (batch) => ({
        customers: [], transactions: [], club_subscriptions: batch,
        settings: takeSettings(),
      }),
      (r) => r.club_subscriptions,
      async (acceptedIds, batch) => {
        await markSubscriptionsSynced(
          batch.filter((x) => acceptedIds.has(x.id)).map((x) => ({ id: x.id, updated_at: x.updated_at })),
        );
      },
    );

    const txnResult = await pushChunks(
      dirtyTxns,
      (batch) => ({
        customers: [], transactions: batch.map(toPushTransaction), settings: takeSettings(),
      }),
      (r) => r.transactions,
      async (acceptedIds, batch) => {
        await markTransactionsSynced(batch.filter((t) => acceptedIds.has(t.id)).map((t) => t.id));
      },
    );

    // «العُهد» after the ledger entries they explain (refused otherwise).
    const ohdaResult = await pushChunks(
      dirtyOhda,
      (batch) => ({
        customers: [], transactions: [], settings: takeSettings(),
        ohda_entries: batch.map((e) => ({ ...e })),
      }),
      (r) => r.ohda_entries,
      async (acceptedIds, batch) => { await markOhdaSynced(batch.filter((e) => acceptedIds.has(e.id))); },
    );

    // Nothing was dirty, so neither push above ran and the settings never
    // left. Send them on their own.
    const leftoverSettings = takeSettings();
    if (leftoverSettings && leftoverSettings.length > 0) {
      await syncPush({ customers: [], transactions: [], settings: leftoverSettings });
    }

    await persist();

    // ---- 2. pull server deltas, page by page ----
    let pulled = 0;
    let pages = 0;
    let drained = false;
    let cursor = await getCursor();
    for (;;) {
      const page = await syncPull(cursor, PULL_PAGE);

      for (const c of page.customers) {
        await applyServerCustomer({
          id: c.id, name: c.name, phone: c.phone, note: c.note, role: c.role,
          created_at: c.created_at, updated_at: c.updated_at, deleted_at: c.deleted_at,
          ...('debt_limit' in c ? {
            debt_limit: c.debt_limit === null || c.debt_limit === undefined ? null : toMinor(Number(c.debt_limit)),
            reminder_days: c.reminder_days ?? null,
            reminder_consent: c.reminder_consent === true || Number(c.reminder_consent) === 1,
          } : {}),
        });
      }
      for (const i of page.items ?? []) {
        await applyServerItem({
          id: i.id, customer_id: i.customer_id, name: i.name,
          price: toMinor(Number(i.price)), // major → minor for local storage
          currency: i.currency, note: i.note,
          created_at: i.created_at, updated_at: i.updated_at, deleted_at: i.deleted_at,
        });
      }
      for (const g of page.item_groups ?? []) {
        await applyServerGroup({
          id: g.id, customer_id: g.customer_id, name: g.name, lines_json: g.lines_json,
          created_at: g.created_at, updated_at: g.updated_at, deleted_at: g.deleted_at,
        });
      }
      for (const c of page.club_subscriptions ?? []) {
        await applyServerSubscription({
          id: c.id, customer_id: c.customer_id, package_name: c.package_name, days: Number(c.days),
          list_price: toMinor(Number(c.list_price)), price: toMinor(Number(c.price)),
          currency: isCurrencyCode(c.currency) ? c.currency : BASE_CURRENCY,
          start_date: String(c.start_date).slice(0, 10), end_date: String(c.end_date).slice(0, 10),
          transaction_id: c.transaction_id ?? null, note: c.note ?? null,
          created_at: c.created_at, updated_at: c.updated_at, deleted_at: c.deleted_at,
        });
      }
      for (const t of page.transactions) {
        // The owner deleted it from the Watcher — drop our copy. Idempotent:
        // the cursor's rewind can deliver the same tombstone twice.
        if (t.deleted_at) {
          await removeServerTransaction(t.id);
          continue;
        }
        await applyServerTransaction({
          id: t.id, customer_id: t.customer_id, type: t.type as TxnType,
          amount: toMinor(Number(t.amount)), // major → minor for local storage
          currency: isCurrencyCode(t.currency) ? t.currency : BASE_CURRENCY,
          note: t.note, occurred_at: t.occurred_at, created_at: t.created_at,
          recorded_by: t.recorded_by ?? null,
        });
      }
      for (const o of page.ohda_entries ?? []) {
        await applyServerOhda({
          id: o.id, kind: o.kind as never, trustee_id: o.trustee_id, counterpart_id: o.counterpart_id ?? null,
          transaction_id: o.transaction_id ?? null,
          on_order: o.on_order === null || o.on_order === undefined ? null : o.on_order === true || Number(o.on_order) === 1,
          amount: toMinor(Number(o.amount)),
          currency: isCurrencyCode(o.currency) ? o.currency : BASE_CURRENCY,
          batch_id: o.batch_id ?? null, note: o.note ?? null, created_at: o.created_at,
        }, !!o.deleted_at);
      }
      // The server sends the whole settings set on every page — outside the
      // delta cursor — so this merges the same handful of keys more than once
      // on a multi-page drain. That is the intent: it is idempotent, and it is
      // what lets a device that missed an update repair itself.
      if (page.settings) await applyServerSettings(page.settings);

      pulled += page.customers.length + page.transactions.length +
        (page.items?.length ?? 0) + (page.item_groups?.length ?? 0) +
        (page.club_subscriptions?.length ?? 0) + (page.ohda_entries?.length ?? 0);

      // Save the cursor with the page it belongs to, before asking for the
      // next one. If the app is killed mid-drain, the next run resumes here
      // instead of re-downloading the whole history.
      cursor = page.synced_at;
      await setCursor(cursor);
      await persist();

      if (page.customers.length || page.transactions.length) kickReminders();

      pages++;
      if (!page.has_more) { drained = true; break; }
      if (pages >= MAX_PULL_PAGES) break;
    }

    // ---- 3. attachments — their OWN channel (metadata + bytes separate) ----
    // Runs AFTER the entries are pushed, so an upload's ownership check finds
    // the entry already stored. Metadata deltas come down here too; the bytes
    // themselves are fetched lazily when a file is first opened. Best-effort:
    // a failure leaves rows dirty and shows as 'partial' rather than failing
    // the whole run — except a 402, which means the account was deactivated and
    // must surface the same way the rest of sync does.
    let attFailed = 0;
    try {
      const attPush = await pushDirtyAttachments();
      attFailed = attPush.failed;
      const attCursor = await getMeta(ATT_CURSOR_KEY);
      const attPage = await pullAttachments(attCursor);
      for (const a of attPage.attachments) {
        await applyServerAttachment({
          id: a.id, transaction_id: a.transaction_id, mime: a.mime,
          filename: a.filename, size: a.size, created_at: a.created_at,
          deleted_at: a.deleted_at,
        });
      }
      if (attPage.synced_at) await setMetaRaw(ATT_CURSOR_KEY, attPage.synced_at);
      await persist();
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) throw err;
      attFailed = Math.max(attFailed, 1);
      console.warn('attachment sync failed', err);
      logError('sync', err);
    }

    await setAccountActive(true); // a successful sync means the owner activated us

    const rejected = custResult.rejected + itemResult.rejected + groupResult.rejected +
      subResult.rejected + txnResult.rejected + ohdaResult.rejected;
    // Stopping at the page cap means data is still waiting on the server, which
    // is not a clean sync — report it as partial so the warning stays up rather
    // than telling the owner everything is fine.
    if (!drained) console.warn('sync: pull hit the page cap without draining');
    const outcome: SyncOutcome = {
      status: rejected > 0 || !drained || attFailed > 0 ? 'partial' : 'ok',
      pushed: custResult.accepted + itemResult.accepted + groupResult.accepted +
        subResult.accepted + txnResult.accepted + ohdaResult.accepted,
      pulled,
      rejected,
    };
    await recordOutcome(outcome, rejected);
    return outcome;
  } catch (err) {
    await persist().catch(() => {}); // keep whatever did land
    // Anything still dirty is un-backed-up data the user should know about.
    const unsynced = await countDirty(
      dirtyCustomers.length + dirtyTxns.length + dirtyItems.length + dirtyGroups.length,
    );
    let outcome: SyncOutcome = { status: 'error' };
    if (err instanceof ApiError) {
      if (err.status === 402) {
        await setAccountActive(false); // server says not activated
        outcome = { status: 'subscription' };
      } else if (await isServerDown(err)) {
        outcome = { status: 'server' };
      } else if (err.status === 0) {
        outcome = { status: 'offline' };
      }
    }
    if (outcome.status === 'error' || outcome.status === 'server') { console.warn('sync failed', err); logError('sync', err); }
    await recordOutcome(outcome, unsynced);
    return outcome;
  }
}

// Re-count what is still dirty after a failure. Falls back to the pre-run
// figure if the database itself is the thing that broke.
async function countDirty(fallback: number): Promise<number> {
  try {
    const [customers, transactions, items, groups, ohda] = await Promise.all([
      getDirtyCustomers(), getDirtyTransactions(), getDirtyItems(), getDirtyGroups(), getDirtyOhda(),
    ]);
    return customers.length + transactions.length + items.length + groups.length + ohda.length;
  } catch {
    return fallback;
  }
}

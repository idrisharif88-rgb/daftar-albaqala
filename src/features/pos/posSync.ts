import { getDB, persist } from '../../data/db';
import { getMeta, setMeta } from '../../data/meta';
import {
  ApiError, posSyncPull, posSyncPush,
  type PosPullResult, type PosPushBody, type PosPushResult,
} from '../../lib/api';
import { isServerDown } from '../../lib/serverDown';

// Sync of the point-of-sale section: push what is dirty, pull what is new.
//
// Same shape as the ledger's sync (src/data/sync.ts) and the same promises:
//   - a row is marked clean ONLY if the server named it in `accepted`;
//   - products and day locks are last-write-wins by updated_at, baked and sales
//     are add-only (insert if the id is new), so applying a pull twice changes
//     nothing;
//   - the pull cursor is the server's, kept in app_meta.
// It never throws: the outcome says what happened.
//
// A product's CODE is never overwritten by a pull — it is printed on labels.

export type PosSyncOutcome =
  | { status: 'ok'; pushed: number; pulled: number; refused: number }
  | { status: 'skipped' }   // 402 (sync not active) / 403 (section not enabled): nothing to do
  | { status: 'offline' }
  | { status: 'server' }    // the internet works, our server does not
  | { status: 'error'; message: string };

export interface PosSyncApi {
  push(body: PosPushBody): Promise<PosPushResult>;
  pull(since: string | null): Promise<PosPullResult>;
}
const realApi: PosSyncApi = { push: posSyncPush, pull: posSyncPull };

const CURSOR_KEY = 'pos_sync_since';
const LAST_KEY = 'pos_last_sync';

/** When the last full sync finished (ISO), or null if it never has. */
export const getPosLastSync = (): Promise<string | null> => getMeta(LAST_KEY);
const CHUNK = 200;
const ms = (iso: string | null | undefined): number => (iso ? new Date(iso).getTime() : 0);

type Row = Record<string, unknown>;
const rowsOf = async (sql: string, params: unknown[] = []): Promise<Row[]> =>
  (((await (await getDB()).query(sql, params)).values ?? []) as Row[]);

/** How many POS rows on this phone the server has not acknowledged yet. A
 *  staff session must not end while this is above zero: the next sign-in on
 *  the phone wipes the local store (data/owner.ts), and these rows exist
 *  nowhere else. */
export async function countUnsyncedPos(): Promise<number> {
  const [r] = await rowsOf(
    `SELECT (SELECT COUNT(*) FROM pos_products WHERE synced = 0)
          + (SELECT COUNT(*) FROM pos_baked WHERE synced = 0)
          + (SELECT COUNT(*) FROM pos_sales WHERE synced = 0)
          + (SELECT COUNT(*) FROM pos_day_lock WHERE synced = 0)
          + (SELECT COUNT(*) FROM pos_notes WHERE synced = 0) AS n`,
  );
  return Number(r?.n) || 0;
}

let inFlight: Promise<PosSyncOutcome> | null = null;

/** Run one sync. Concurrent calls share the run in progress. */
export function runPosSync(api: PosSyncApi = realApi): Promise<PosSyncOutcome> {
  if (!inFlight) {
    inFlight = doSync(api).finally(() => { inFlight = null; });
  }
  return inFlight;
}

let again = false;

/**
 * Sync NOW, in the background — called after every sale. Never waits and never
 * blocks the screen. If a run is already going, one more run is queued for when
 * it ends, so a sale made during a sync is sent right after it instead of
 * waiting for the next change; any number of sales in that window share it.
 */
export function requestPosSync(): void {
  if (inFlight) { again = true; return; }
  void runPosSync().finally(() => {
    if (again) { again = false; requestPosSync(); }
  });
}

async function doSync(api: PosSyncApi): Promise<PosSyncOutcome> {
  try {
    const { pushed, refused } = await pushDirty(api);
    const pulled = await pullAll(api);
    await setMeta(LAST_KEY, new Date().toISOString());
    return { status: 'ok', pushed, pulled, refused };
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 402 || err.status === 403) return { status: 'skipped' };
      if (await isServerDown(err)) return { status: 'server' };
      if (err.status === 0) return { status: 'offline' };
    }
    return { status: 'error', message: err instanceof Error ? err.message : 'sync failed' };
  }
}

// ---------------------------------------------------------------- push

async function pushDirty(api: PosSyncApi): Promise<{ pushed: number; refused: number }> {
  const db = await getDB();
  let pushed = 0;
  let refused = 0;
  // Keep going while a round still clears something: a sale refused as
  // `missing_product` may go through once its product has been acknowledged.
  for (let round = 0; round < 50; round++) {
    const products = await rowsOf(
      `SELECT id, name, code, price, daily, created_at, updated_at, deleted_at
         FROM pos_products WHERE synced = 0 LIMIT ?`, [CHUNK]);
    const baked = await rowsOf(
      'SELECT id, product_id, day, qty, created_at FROM pos_baked WHERE synced = 0 LIMIT ?', [CHUNK]);
    const sales = await rowsOf(
      'SELECT id, product_id, day, qty, price, created_at FROM pos_sales WHERE synced = 0 LIMIT ?', [CHUNK]);
    const locks = await rowsOf(
      'SELECT day, locked_at, reopened, updated_at FROM pos_day_lock WHERE synced = 0 LIMIT ?', [CHUNK]);
    // Only what this phone wrote: the author is the server's to set.
    const notes = await rowsOf(
      'SELECT id, day, body, edited_at, created_at, deleted_at FROM pos_notes WHERE synced = 0 LIMIT ?', [CHUNK]);
    if (products.length + baked.length + sales.length + locks.length + notes.length === 0) break;

    const res = await api.push({
      products: products as never, baked: baked as never,
      sales: sales as never, day_locks: locks as never,
      ...(notes.length > 0 ? { notes: notes as never } : {}),
    });

    let cleared = 0;
    const clear = async (table: string, idCol: string, ids: string[]) => {
      for (const id of ids) {
        await db.run(`UPDATE ${table} SET synced = 1 WHERE ${idCol} = ?`, [id]);
        cleared += 1;
      }
    };
    await clear('pos_products', 'id', res.products.accepted);
    await clear('pos_baked', 'id', res.baked.accepted);
    await clear('pos_sales', 'id', res.sales.accepted);
    await clear('pos_day_lock', 'day', res.day_locks.accepted);
    await clear('pos_notes', 'id', res.notes?.accepted ?? []);
    pushed += cleared;
    // What is STILL refused after this round (not a running total: a row that
    // stays refused would otherwise be counted once per round).
    refused = res.products.rejected.length + res.baked.rejected.length +
      res.sales.rejected.length + res.day_locks.rejected.length + (res.notes?.rejected.length ?? 0);
    await persist();
    if (cleared === 0) break; // nothing moved: what is left was refused — stop, don't spin
  }
  return { pushed, refused };
}

// ---------------------------------------------------------------- pull

async function pullAll(api: PosSyncApi): Promise<number> {
  let since = await getMeta(CURSOR_KEY);
  let total = 0;
  for (let page = 0; page < 200; page++) {
    const res = await api.pull(since);
    total += await applyPull(res);
    since = res.synced_at;
    await setMeta(CURSOR_KEY, since);
    if (!res.has_more) break;
  }
  return total;
}

/** Apply one pull page. Idempotent: running it twice changes nothing. */
export async function applyPull(res: PosPullResult): Promise<number> {
  const db = await getDB();
  let applied = 0;

  for (const p of res.products) {
    const local = (await rowsOf('SELECT updated_at FROM pos_products WHERE id = ?', [p.id]))[0];
    if (!local) {
      // The same code under another id here: refuse rather than break the
      // unique index. (Two devices issued one number — the server flags it too.)
      const clash = await rowsOf('SELECT id FROM pos_products WHERE code = ? AND id <> ?', [p.code, p.id]);
      if (clash.length > 0) continue;
      await db.run(
        `INSERT INTO pos_products (id, name, code, price, daily, created_at, updated_at, deleted_at, synced)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [p.id, p.name, p.code, p.price, p.daily === 0 ? 0 : 1, p.created_at, p.updated_at, p.deleted_at],
      );
      applied += 1;
    } else if (ms(p.updated_at) > ms(String(local.updated_at))) {
      // Last write wins; the code stays as it is.
      await db.run(
        'UPDATE pos_products SET name = ?, price = ?, daily = ?, updated_at = ?, deleted_at = ?, synced = 1 WHERE id = ?',
        [p.name, p.price, p.daily === 0 ? 0 : 1, p.updated_at, p.deleted_at, p.id],
      );
      applied += 1;
    }
  }

  for (const b of res.baked) {
    if ((await rowsOf('SELECT id FROM pos_baked WHERE id = ?', [b.id])).length > 0) continue;
    await db.run(
      'INSERT INTO pos_baked (id, product_id, day, qty, created_at, synced) VALUES (?, ?, ?, ?, ?, 1)',
      [b.id, b.product_id, b.day, b.qty, b.created_at],
    );
    applied += 1;
  }
  for (const s of res.sales) {
    if ((await rowsOf('SELECT id FROM pos_sales WHERE id = ?', [s.id])).length > 0) continue;
    await db.run(
      'INSERT INTO pos_sales (id, product_id, day, qty, price, created_at, synced) VALUES (?, ?, ?, ?, ?, ?, 1)',
      [s.id, s.product_id, s.day, s.qty, s.price, s.created_at],
    );
    applied += 1;
  }

  for (const l of res.day_locks) {
    const local = (await rowsOf('SELECT updated_at FROM pos_day_lock WHERE day = ?', [l.day]))[0];
    if (!local) {
      await db.run(
        'INSERT INTO pos_day_lock (day, locked_at, reopened, updated_at, synced) VALUES (?, ?, ?, ?, 1)',
        [l.day, l.locked_at, l.reopened, l.updated_at],
      );
      applied += 1;
    } else if (ms(l.updated_at) > ms(String(local.updated_at))) {
      await db.run(
        'UPDATE pos_day_lock SET locked_at = ?, reopened = ?, updated_at = ?, synced = 1 WHERE day = ?',
        [l.locked_at, l.reopened, l.updated_at, l.day],
      );
      applied += 1;
    }
  }
  // Notes: insert if new; otherwise the server's copy wins (author, text, last
  // edit, deletion) — unless this phone holds a change not yet pushed, which
  // goes up on the next run.
  for (const n of res.notes ?? []) {
    const local = (await rowsOf('SELECT id FROM pos_notes WHERE id = ?', [n.id]))[0];
    if (!local) {
      await db.run(
        `INSERT INTO pos_notes (id, author_staff_id, author_name, day, body, edited_at, created_at, updated_at, deleted_at, synced)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [n.id, n.author_staff_id ?? null, n.author_name ?? '', n.day, n.body, n.edited_at ?? null, n.created_at,
          n.updated_at ?? n.created_at, n.deleted_at],
      );
    } else {
      await db.run(
        `UPDATE pos_notes SET author_staff_id = ?, author_name = ?, updated_at = ?,
                body = CASE WHEN synced = 0 THEN body ELSE ? END,
                edited_at = CASE WHEN synced = 0 THEN edited_at ELSE ? END,
                deleted_at = COALESCE(deleted_at, ?)
          WHERE id = ?`,
        [n.author_staff_id ?? null, n.author_name ?? '', n.updated_at ?? n.created_at,
          n.body, n.edited_at ?? null, n.deleted_at, n.id],
      );
    }
    applied += 1;
  }
  await persist();
  return applied;
}

import { getDB, persist } from '../../data/db';
import { uuidv4 } from '../../data/uuid';
import { deviceLabel } from '../../data/deviceUser';
import { kickReminders } from '../../data/reminders';
import { BASE_CURRENCY, isCurrencyCode, type CurrencyCode } from '../../data/currencies';
import type { Customer } from '../../data/customers';
import type { Movement } from './report';
import { handedOver, splitLoan, splitRepay, type Share, type TrusteeFunds } from './math';

// «العُهد» data (Phase 50).
//   trustee   = a contact with role 'trustee' — a sender abroad
//   recipient = role 'recipient' — someone paid on a sender's order
//   tenant    = role 'tenant' — pays rent that belongs to a sender
//   transfer / rent = a ledger PAYMENT on the trustee (money left with the shop)
//   payout          = a ledger DEBT on the trustee (money handed out)
//   loan / repay    = the shop borrowing from the pool — no ledger entry
// Each of these writes one ohda_entries row; a ledger entry and its row are
// written in ONE SQLite transaction, so the book never holds half of a move.

export type OhdaRole = 'trustee' | 'recipient' | 'tenant';
export type OhdaKind = 'transfer' | 'rent' | 'payout' | 'loan' | 'repay';

export interface OhdaEntry {
  id: string;
  kind: OhdaKind;
  trustee_id: string;
  counterpart_id: string | null;
  transaction_id: string | null;
  on_order: boolean | null;
  /** Minor units. */
  amount: number;
  currency: CurrencyCode;
  batch_id: string | null;
  note: string | null;
  created_at: string;
}

/** The two reasons a payout can have, by who received it. `true` = on_order. */
export const payoutReasons = (toHimself: boolean) => (toHimself
  ? { true: 'طلبها بنفسه', false: 'سداد سلفة سابقة' }
  : { true: 'بتعليمات المرسل', false: 'بطلب المستلم' });

/**
 * Why a payout was made. When the sender received his own money nobody
 * «ordered» it: the same on_order column then tells a withdrawal (1) from a
 * loan repaid into his hand (0) — no new column, and older rows read as 1.
 */
export function payoutReason(e: Pick<OhdaEntry, 'trustee_id' | 'counterpart_id' | 'on_order'>): string {
  return payoutReasons(e.counterpart_id === e.trustee_id)[e.on_order === false ? 'false' : 'true'];
}

const KINDS: readonly OhdaKind[] = ['transfer', 'rent', 'payout', 'loan', 'repay'];
const COLS = 'id, kind, trustee_id, counterpart_id, transaction_id, on_order, amount, currency, batch_id, note, created_at';
/** The server's VARCHAR(255). */
export const NOTE_MAX = 255;
const nowIso = () => new Date().toISOString();

function fromRow(r: Record<string, unknown>): OhdaEntry {
  return {
    id: String(r.id),
    kind: (KINDS as readonly string[]).includes(String(r.kind)) ? (r.kind as OhdaKind) : 'transfer',
    trustee_id: String(r.trustee_id),
    counterpart_id: (r.counterpart_id as string | null) ?? null,
    transaction_id: (r.transaction_id as string | null) ?? null,
    on_order: r.on_order === null || r.on_order === undefined ? null : Number(r.on_order) === 1,
    amount: Number(r.amount),
    currency: isCurrencyCode(r.currency) ? r.currency : BASE_CURRENCY,
    batch_id: (r.batch_id as string | null) ?? null,
    note: (r.note as string | null) ?? null,
    created_at: String(r.created_at),
  };
}

// ---- People ----

const PERSON_COLS = 'id, name, phone, note, role, created_at, updated_at, deleted_at';

function toPerson(r: Record<string, unknown>): Customer {
  return {
    id: String(r.id), name: String(r.name), phone: String(r.phone), note: (r.note as string | null) ?? null,
    role: r.role as OhdaRole, created_at: String(r.created_at), updated_at: String(r.updated_at),
    deleted_at: null, debt_limit: null, reminder_days: null, reminder_consent: false,
  };
}

export async function listPeople(role: OhdaRole): Promise<Customer[]> {
  const db = await getDB();
  const res = await db.query(
    `SELECT ${PERSON_COLS} FROM customers WHERE role = ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE`,
    [role],
  );
  return ((res.values ?? []) as Record<string, unknown>[]).map(toPerson);
}

export async function getPerson(id: string): Promise<Customer | null> {
  const db = await getDB();
  const res = await db.query(`SELECT ${PERSON_COLS} FROM customers WHERE id = ?`, [id]);
  const row = (res.values ?? [])[0] as Record<string, unknown> | undefined;
  return row ? toPerson(row) : null;
}

/** A new sender / receiver / tenant. The phone is unique within that role. */
export async function createPerson(role: OhdaRole, input: { name: string; phone: string; note?: string | null }): Promise<string> {
  const name = input.name.trim();
  const phone = input.phone.replace(/[^\d+]/g, '');
  if (!name) throw new Error('الاسم مطلوب');
  if (!phone) throw new Error('رقم الهاتف مطلوب');
  const db = await getDB();
  const dup = await db.query(
    'SELECT 1 FROM customers WHERE role = ? AND deleted_at IS NULL AND phone = ? LIMIT 1', [role, phone],
  );
  if ((dup.values ?? []).length > 0) throw new Error('يوجد شخص بهذا الرقم');
  const id = uuidv4();
  const now = nowIso();
  await db.run(
    `INSERT INTO customers (id, name, phone, note, role, created_at, updated_at, deleted_at, synced)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0)`,
    [id, name, phone, input.note?.trim() || null, role, now, now],
  );
  await persist();
  return id;
}

/** The name the shop owner goes by in his own receivers list («أنا»). */
export const SELF_NAME = 'أنا';

/**
 * The shop owner as a receiver: he takes money from one sender's عهدة for
 * himself. Kept as an ordinary recipient row (his own number) so the payout
 * syncs and archives like any other; created on first use.
 */
export async function ensureSelfRecipient(ownerPhone: string): Promise<{ id: string; name: string }> {
  const phone = ownerPhone.replace(/[^\d+]/g, '');
  const db = await getDB();
  const found = await db.query(
    `SELECT id, name FROM customers WHERE role = 'recipient' AND deleted_at IS NULL AND phone = ? LIMIT 1`, [phone],
  );
  const row = (found.values ?? [])[0] as { id: string; name: string } | undefined;
  if (row) return row;
  const id = await createPerson('recipient', { name: SELF_NAME, phone, note: 'صاحب المحل' });
  return { id, name: SELF_NAME };
}

// ---- Funds ----

/**
 * Every sender's funds in one currency: held = −ledger balance, lent = loans
 * minus repayments. Two grouped queries for the whole list.
 */
export async function trusteeFunds(currency: CurrencyCode): Promise<(TrusteeFunds & { name: string; phone: string })[]> {
  const db = await getDB();
  const people = await listPeople('trustee');
  const bal = await db.query(
    `SELECT t.customer_id AS id,
            SUM(CASE WHEN t.type = 'debt' THEN t.amount ELSE -t.amount END) AS balance
       FROM transactions t JOIN customers c ON c.id = t.customer_id
      WHERE c.role = 'trustee' AND t.currency = ?
      GROUP BY t.customer_id`,
    [currency],
  );
  const loans = await db.query(
    `SELECT trustee_id AS id, SUM(CASE WHEN kind = 'loan' THEN amount ELSE -amount END) AS lent
       FROM ohda_entries WHERE kind IN ('loan', 'repay') AND currency = ?
      GROUP BY trustee_id`,
    [currency],
  );
  const balance = new Map(((bal.values ?? []) as { id: string; balance: number }[]).map((r) => [r.id, Number(r.balance)]));
  const lent = new Map(((loans.values ?? []) as { id: string; lent: number }[]).map((r) => [r.id, Number(r.lent)]));
  return people.map((p) => ({
    id: p.id, name: p.name, phone: p.phone,
    held: -(balance.get(p.id) ?? 0),
    lent: lent.get(p.id) ?? 0,
  }));
}

/** Currencies the section has ever used, base first — for the currency tabs. */
export async function usedCurrencies(): Promise<CurrencyCode[]> {
  const db = await getDB();
  const res = await db.query(
    `SELECT DISTINCT t.currency AS c FROM transactions t JOIN customers c ON c.id = t.customer_id
      WHERE c.role = 'trustee'`,
  );
  const codes = ((res.values ?? []) as { c: unknown }[]).map((r) => r.c).filter(isCurrencyCode);
  return codes.length ? codes : [BASE_CURRENCY];
}

// ---- Writes ----

interface LedgerLine {
  customerId: string;
  type: 'debt' | 'payment';
  amount: number;
  currency: CurrencyCode;
  note: string | null;
}

function assertAmount(amount: number) {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('المبلغ يجب أن يكون أكبر من صفر');
}

type MoveDetails = Omit<OhdaEntry, 'id' | 'transaction_id' | 'created_at' | 'amount' | 'currency'>;

/** The two statements of one move: the ledger entry, then its ohda row. */
function moveStatements(line: LedgerLine, entry: MoveDetails, now: string, recordedBy: string | null) {
  const transactionId = uuidv4();
  const entryId = uuidv4();
  const set = [
    {
      statement: `INSERT INTO transactions
         (id, customer_id, type, amount, currency, note, occurred_at, created_at, recorded_by, synced)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      values: [transactionId, line.customerId, line.type, line.amount, line.currency, line.note, now, now, recordedBy],
    },
    {
      statement: `INSERT INTO ohda_entries (${COLS}, synced) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      values: [entryId, entry.kind, entry.trustee_id, entry.counterpart_id, transactionId,
        entry.on_order === null ? null : entry.on_order ? 1 : 0,
        line.amount, line.currency, entry.batch_id, entry.note, now],
    },
  ];
  return { transactionId, entryId, set };
}

/** One ledger entry + its ohda row, atomically. */
async function writeMove(line: LedgerLine, entry: MoveDetails) {
  assertAmount(line.amount);
  const db = await getDB();
  const { transactionId, entryId, set } = moveStatements(line, entry, nowIso(), await deviceLabel());
  await db.executeSet(set, true);
  await persist();
  kickReminders();
  return { transactionId, entryId };
}

/** Money comes in for a sender: a transfer he sent, or rent collected for him. */
export async function recordIn(input: {
  trusteeId: string; kind: 'transfer' | 'rent'; amount: number; currency: CurrencyCode;
  tenantId?: string | null; tenantName?: string | null; note?: string | null;
}) {
  if (input.kind === 'rent' && !input.tenantId) throw new Error('اختر المستأجر');
  const words = input.kind === 'rent' ? `إيجار${input.tenantName ? ` من ${input.tenantName}` : ''}` : 'حوالة';
  const note = [words, input.note?.trim()].filter(Boolean).join(' — ');
  return writeMove(
    { customerId: input.trusteeId, type: 'payment', amount: input.amount, currency: input.currency, note },
    { kind: input.kind, trustee_id: input.trusteeId, counterpart_id: input.tenantId ?? null,
      on_order: null, batch_id: null, note: input.note?.trim() || null },
  );
}

/**
 * Money goes out of a sender's عهدة to a receiver — who may be the sender
 * himself (recipientId = trusteeId). May take him below 0.
 */
export async function recordPayout(input: {
  trusteeId: string; recipientId: string; recipientName: string; amount: number; currency: CurrencyCode;
  /** See payoutReason for what it means when he receives his own money. */
  onOrder: boolean; note?: string | null;
}) {
  const why = payoutReason({ trustee_id: input.trusteeId, counterpart_id: input.recipientId, on_order: input.onOrder });
  const note = [`صرف إلى ${input.recipientName}`, why, input.note?.trim()].filter(Boolean).join(' — ');
  return writeMove(
    { customerId: input.trusteeId, type: 'debt', amount: input.amount, currency: input.currency, note },
    { kind: 'payout', trustee_id: input.trusteeId, counterpart_id: input.recipientId,
      on_order: input.onOrder, batch_id: null, note: input.note?.trim() || null },
  );
}

async function writeBatch(kind: 'loan' | 'repay', shares: Share[], currency: CurrencyCode, note: string | null) {
  if (shares.length === 0) throw new Error('لا يوجد من يُقسَّم عليه المبلغ');
  const db = await getDB();
  const batch = uuidv4();
  const now = nowIso();
  await db.executeSet(shares.map((s) => ({
    statement: `INSERT INTO ohda_entries (${COLS}, synced) VALUES (?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, 0)`,
    values: [uuidv4(), kind, s.id, s.amount, currency, batch, note, now],
  })), true);
  await persist();
  return { batchId: batch, shares };
}

/** The shop borrows from the pool, split by math.splitLoan. */
export async function borrow(amount: number, currency: CurrencyCode, note?: string | null) {
  assertAmount(amount);
  const funds = await trusteeFunds(currency);
  return writeBatch('loan', splitLoan(amount, funds), currency, note?.trim() || null);
}

/** The shop puts the money back in the drawer, for whom it borrowed from (math.splitRepay). */
export async function repay(amount: number, currency: CurrencyCode, note?: string | null) {
  assertAmount(amount);
  const funds = await trusteeFunds(currency);
  return writeBatch('repay', splitRepay(amount, funds), currency, note?.trim() || null);
}

/**
 * The shop repays ONE sender into his own hand: the loan goes down, and what
 * leaves his عهدة (math.handedOver) is a payout to himself. One transaction —
 * the book must never hold the repayment without the money having left.
 */
export async function repayTo(input: {
  trusteeId: string; amount: number; currency: CurrencyCode; note?: string | null;
}): Promise<void> {
  assertAmount(input.amount);
  const funds = (await trusteeFunds(input.currency)).find((f) => f.id === input.trusteeId);
  if (!funds) throw new Error('صاحب العهدة غير موجود');
  if (input.amount > funds.lent) throw new Error('المبلغ أكبر من سلفته عندك');
  const out = handedOver(input.amount, funds);
  const note = input.note?.trim() || null;
  const now = nowIso();
  const db = await getDB();
  const set = [{
    statement: `INSERT INTO ohda_entries (${COLS}, synced) VALUES (?, 'repay', ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, 0)`,
    values: [uuidv4(), input.trusteeId, input.amount, input.currency, uuidv4(), note, now] as unknown[],
  }];
  if (out > 0) {
    set.push(...moveStatements(
      { customerId: input.trusteeId, type: 'debt', amount: out, currency: input.currency, note: ['سداد سلفة', note].filter(Boolean).join(' — ') },
      { kind: 'payout', trustee_id: input.trusteeId, counterpart_id: input.trusteeId, on_order: false, batch_id: null, note },
      now, await deviceLabel(),
    ).set);
  }
  await db.executeSet(set, true);
  await persist();
  kickReminders();
}

/**
 * The note of a loan or a repayment, added or changed later. The one thing in
 * this table that may change: amounts and dates stay as written. One loan is
 * split over several senders, so every line of the batch gets the same note.
 * A cleared note is kept as '' (not NULL): the server takes '' as «remove it»
 * and NULL as «this phone has nothing to say».
 */
export async function setLoanNote(batchId: string, note: string): Promise<void> {
  const db = await getDB();
  await db.run(
    `UPDATE ohda_entries SET note = ?, synced = 0 WHERE batch_id = ? AND kind IN ('loan', 'repay')`,
    [note.trim().replace(/\s*\n\s*/g, ' ').slice(0, NOTE_MAX), batchId],
  );
  await persist();
}

/** Preview of a loan / repayment before it is saved. */
export async function previewSplit(kind: 'loan' | 'repay', amount: number, currency: CurrencyCode) {
  const funds = await trusteeFunds(currency);
  const shares = kind === 'loan' ? splitLoan(amount, funds) : splitRepay(amount, funds);
  const names = new Map(funds.map((f) => [f.id, f.name]));
  return shares.map((s) => ({ ...s, name: names.get(s.id) ?? '' }));
}

// ---- History ----

export interface OhdaLine extends OhdaEntry {
  /** The receiver / tenant (on a sender's page), or the sender (on theirs). */
  otherName: string | null;
}

/** Everything on a sender's page: ledger moves with their details, and loans. */
export async function trusteeHistory(trusteeId: string): Promise<OhdaLine[]> {
  const db = await getDB();
  const res = await db.query(
    `SELECT ${COLS.split(', ').map((c) => `o.${c}`).join(', ')}, p.name AS other_name
       FROM ohda_entries o
       LEFT JOIN customers p ON p.id = o.counterpart_id
       LEFT JOIN transactions t ON t.id = o.transaction_id
      WHERE o.trustee_id = ? AND (o.transaction_id IS NULL OR t.id IS NOT NULL)
      ORDER BY o.created_at DESC`,
    [trusteeId],
  );
  return ((res.values ?? []) as Record<string, unknown>[]).map((r) => ({
    ...fromRow(r), otherName: (r.other_name as string | null) ?? null,
  }));
}

/** A receiver's or tenant's archive: what they received / paid, from whose عهدة. */
export async function personArchive(personId: string): Promise<OhdaLine[]> {
  const db = await getDB();
  const res = await db.query(
    `SELECT ${COLS.split(', ').map((c) => `o.${c}`).join(', ')}, s.name AS other_name
       FROM ohda_entries o
       JOIN customers s ON s.id = o.trustee_id
       JOIN transactions t ON t.id = o.transaction_id
      WHERE o.counterpart_id = ?
      ORDER BY o.created_at DESC`,
    [personId],
  );
  return ((res.values ?? []) as Record<string, unknown>[]).map((r) => ({
    ...fromRow(r), otherName: (r.other_name as string | null) ?? null,
  }));
}

// ---- Reports (report.ts) ----

/**
 * Every move in one currency, oldest first. It starts from the LEDGER, not
 * from ohda_entries, so a report always closes on the balance the sender's
 * page shows — including a correction that has no ohda row of its own.
 */
export async function ohdaMovements(currency: CurrencyCode): Promise<Movement[]> {
  const db = await getDB();
  const ledger = await db.query(
    `SELECT t.type, t.amount, t.occurred_at AS at, COALESCE(o.note, CASE WHEN o.id IS NULL THEN t.note END) AS note,
            o.kind, o.on_order, c.id AS trustee_id, c.name AS trustee_name, c.deleted_at AS gone,
            p.id AS other_id, p.name AS other_name, p.role AS other_role
       FROM transactions t
       JOIN customers c ON c.id = t.customer_id
       LEFT JOIN ohda_entries o ON o.transaction_id = t.id
       LEFT JOIN customers p ON p.id = o.counterpart_id
      WHERE c.role = 'trustee' AND t.currency = ?`,
    [currency],
  );
  const loans = await db.query(
    `SELECT o.kind, o.amount, o.created_at AS at, o.note, c.id AS trustee_id, c.name AS trustee_name, c.deleted_at AS gone
       FROM ohda_entries o JOIN customers c ON c.id = o.trustee_id
      WHERE o.kind IN ('loan', 'repay') AND o.currency = ?`,
    [currency],
  );
  const toMovement = (r: Record<string, unknown>): Movement => {
    const amount = Number(r.amount);
    const kind = (KINDS as readonly string[]).includes(String(r.kind)) ? (r.kind as OhdaKind) : 'ledger';
    return {
      kind, amount, at: new Date(String(r.at)).getTime(), note: (r.note as string | null) ?? null,
      trusteeId: String(r.trustee_id), trusteeName: String(r.trustee_name), trusteeActive: r.gone == null,
      otherId: (r.other_id as string | null) ?? null, otherName: (r.other_name as string | null) ?? null,
      otherRole: r.other_role === 'recipient' || r.other_role === 'tenant' ? r.other_role : null,
      reason: kind === 'payout' && r.other_id === r.trustee_id
        ? payoutReasons(true)[Number(r.on_order) === 0 ? 'false' : 'true'] : null,
      held: r.type === 'payment' ? amount : r.type === 'debt' ? -amount : 0,
      lent: kind === 'loan' ? amount : kind === 'repay' ? -amount : 0,
    };
  };
  return [...(ledger.values ?? []), ...(loans.values ?? [])].map(toMovement).sort((a, b) => a.at - b.at);
}

// ---- Sync helpers (src/data/sync.ts) ----

/** On the wire: amount in MAJOR units. */
export interface WireOhdaEntry extends Omit<OhdaEntry, 'amount'> { amount: number }

export async function getDirtyOhda(): Promise<WireOhdaEntry[]> {
  const db = await getDB();
  const res = await db.query(`SELECT ${COLS} FROM ohda_entries WHERE synced = 0 ORDER BY created_at`);
  return ((res.values ?? []) as Record<string, unknown>[]).map((r) => {
    const e = fromRow(r);
    return { ...e, amount: e.amount / 100 };
  });
}

/** Guarded by the note: one edited again DURING the push stays unsynced. */
export async function markOhdaSynced(sent: Pick<OhdaEntry, 'id' | 'note'>[]): Promise<void> {
  if (sent.length === 0) return;
  const db = await getDB();
  for (const e of sent) {
    await db.run(`UPDATE ohda_entries SET synced = 1 WHERE id = ? AND COALESCE(note, '') = ?`, [e.id, e.note ?? '']);
  }
}

/**
 * Apply a pulled row: append-only, so insert if new and never overwrite —
 * except a loan's note (setLoanNote), unless this phone has its own unsent one.
 */
export async function applyServerOhda(e: OhdaEntry, deleted = false): Promise<void> {
  const db = await getDB();
  // Deleted in the Watcher (032): the phone drops its copy too.
  if (deleted) {
    await db.run('DELETE FROM ohda_entries WHERE id = ?', [e.id]);
    return;
  }
  await db.run(
    `INSERT OR IGNORE INTO ohda_entries (${COLS}, synced) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [e.id, e.kind, e.trustee_id, e.counterpart_id, e.transaction_id,
      e.on_order === null ? null : e.on_order ? 1 : 0, e.amount, e.currency, e.batch_id, e.note, e.created_at],
  );
  if (e.kind === 'loan' || e.kind === 'repay') {
    await db.run('UPDATE ohda_entries SET note = ? WHERE id = ? AND synced = 1', [e.note, e.id]);
  }
}

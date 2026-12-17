import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import app from '../app';
import { pool } from '../db';
import { cleanDb, seedUser, tokenFor } from './helpers';

// «العُهد» (Phase 50): ohda_entries are append-only like transactions, carry
// every id through a tenant check, and ride the pull cursor as v5.

const AUTH = (token: string) => ({ Authorization: `Bearer ${token}` });
const T = '2026-12-13T09:00:00Z';

const contact = (role: string, phone: string) => ({
  id: randomUUID(), name: `جهة ${phone}`, phone, role, note: null,
  created_at: T, updated_at: T, deleted_at: null,
});
const txn = (customerId: string, type: 'debt' | 'payment', amount: number) => ({
  id: randomUUID(), customer_id: customerId, type, amount, currency: 'USD',
  note: null, occurred_at: T, created_at: T,
});

describe('ohda entries sync', () => {
  let userA: string; let tokenA: string; let tokenB: string;

  before(() => { assert.equal(process.env.DB_NAME, 'daftar_test'); });
  beforeEach(async () => {
    await cleanDb();
    userA = await seedUser();
    tokenA = tokenFor(userA); tokenB = tokenFor(await seedUser());
  });
  after(async () => { await pool.end(); });

  const push = (token: string, body: Record<string, unknown>) =>
    request(app).post('/sync/push').set(AUTH(token)).send(body);

  /** A sender, a receiver, a transfer in and a payout out — one push. */
  async function seedBook() {
    const trustee = contact('trustee', '254700000001');
    const recipient = contact('recipient', '254700000002');
    const tIn = txn(trustee.id, 'payment', 3000);
    const tOut = txn(trustee.id, 'debt', 1000);
    const transfer = { id: randomUUID(), kind: 'transfer', trustee_id: trustee.id, transaction_id: tIn.id,
      amount: 3000, currency: 'USD', created_at: T };
    const payout = { id: randomUUID(), kind: 'payout', trustee_id: trustee.id, counterpart_id: recipient.id,
      transaction_id: tOut.id, on_order: false, amount: 1000, currency: 'USD', created_at: T };
    const res = await push(tokenA, {
      customers: [trustee, recipient], transactions: [tIn, tOut], ohda_entries: [transfer, payout],
    });
    return { res, trustee, recipient, transfer, payout };
  }

  test('roles, ledger entries and their ohda rows land in one push and pull back', async () => {
    const { res, trustee, recipient, payout } = await seedBook();
    assert.deepEqual(res.body.customers.rejected, []);
    assert.deepEqual(res.body.ohda_entries.rejected, []);
    assert.equal(res.body.ohda_entries.accepted.length, 2);

    const pull = await request(app).get('/sync/pull').set(AUTH(tokenA));
    assert.ok(String(pull.body.synced_at).startsWith('v5|'));
    assert.equal(pull.body.customers.find((c: { id: string }) => c.id === trustee.id).role, 'trustee');
    assert.equal(pull.body.customers.find((c: { id: string }) => c.id === recipient.id).role, 'recipient');
    const got = pull.body.ohda_entries.find((o: { id: string }) => o.id === payout.id);
    assert.equal(got.counterpart_id, recipient.id);
    assert.equal(Number(got.on_order), 0);
    assert.equal(Number(got.amount), 1000);
  });

  test('a loan split is stored without touching the ledger; resending is idempotent', async () => {
    const { trustee } = await seedBook();
    const batch = randomUUID();
    const loan = { id: randomUUID(), kind: 'loan', trustee_id: trustee.id, amount: 250, currency: 'USD',
      batch_id: batch, created_at: T };
    const first = await push(tokenA, { ohda_entries: [loan] });
    assert.deepEqual(first.body.ohda_entries.accepted, [loan.id]);
    const again = await push(tokenA, { ohda_entries: [{ ...loan, amount: 999 }] });
    assert.deepEqual(again.body.ohda_entries.accepted, [loan.id]);
    const [rows] = await pool.query('SELECT amount FROM ohda_entries WHERE id = ?', [loan.id]);
    assert.equal(Number((rows as { amount: string }[])[0].amount), 250); // append-only
    const [tx] = await pool.query('SELECT COUNT(*) AS n FROM transactions WHERE user_id = ?', [userA]);
    assert.equal(Number((tx as { n: number }[])[0].n), 2);
  });

  test('a repayment handed to the sender himself: he is the receiver of his own payout', async () => {
    const { trustee } = await seedBook();
    const base = { trustee_id: trustee.id, amount: 200, currency: 'USD', created_at: T };
    const out = txn(trustee.id, 'debt', 200);
    const repay = { ...base, id: randomUUID(), kind: 'repay', batch_id: randomUUID() };
    const payout = { ...base, id: randomUUID(), kind: 'payout', counterpart_id: trustee.id, transaction_id: out.id, on_order: true };
    const res = await push(tokenA, { transactions: [out], ohda_entries: [repay, payout] });
    assert.deepEqual(res.body.ohda_entries.rejected, []);
    assert.deepEqual(res.body.ohda_entries.accepted, [repay.id, payout.id]);
  });

  test('only the note of a loan can be written later, and only by its owner', async () => {
    const { trustee, transfer } = await seedBook();
    const loan = { id: randomUUID(), kind: 'repay', trustee_id: trustee.id, amount: 250, currency: 'USD',
      batch_id: randomUUID(), created_at: T };
    await push(tokenA, { ohda_entries: [loan] });
    const noteOf = async (id: string) => {
      const [rows] = await pool.query('SELECT note, amount FROM ohda_entries WHERE id = ?', [id]);
      return (rows as { note: string | null; amount: string }[])[0];
    };

    const edit = await push(tokenA, { ohda_entries: [{ ...loan, amount: 999, note: 'نقداً' }] });
    assert.deepEqual(edit.body.ohda_entries.accepted, [loan.id]);
    assert.equal((await noteOf(loan.id)).note, 'نقداً');
    assert.equal(Number((await noteOf(loan.id)).amount), 250);
    const pull = await request(app).get('/sync/pull').set(AUTH(tokenA));
    assert.equal(pull.body.ohda_entries.find((o: { id: string }) => o.id === loan.id).note, 'نقداً');

    await push(tokenA, { ohda_entries: [loan] }); // an old copy, no note
    assert.equal((await noteOf(loan.id)).note, 'نقداً');
    const other = await push(tokenB, { ohda_entries: [{ ...loan, note: 'غريب' }] });
    assert.equal(other.body.ohda_entries.rejected[0].reason, 'foreign_owner');
    assert.equal((await noteOf(loan.id)).note, 'نقداً');
    await push(tokenA, { ohda_entries: [{ ...loan, note: '' }] });
    assert.equal((await noteOf(loan.id)).note, null);

    await push(tokenA, { ohda_entries: [{ ...transfer, note: 'تعديل' }] }); // a ledger move stays as written
    assert.equal((await noteOf(transfer.id)).note, null);
  });

  test('tenant isolation: another owner can neither reuse an id nor point at these contacts', async () => {
    const { trustee, transfer } = await seedBook();
    const reuse = await push(tokenB, { ohda_entries: [transfer] });
    assert.equal(reuse.body.ohda_entries.rejected[0].reason, 'foreign_owner');
    const point = await push(tokenB, { ohda_entries: [{ id: randomUUID(), kind: 'loan', trustee_id: trustee.id,
      amount: 10, currency: 'USD', batch_id: randomUUID(), created_at: T }] });
    assert.equal(point.body.ohda_entries.rejected[0].reason, 'missing_customer');
    const pullB = await request(app).get('/sync/pull').set(AUTH(tokenB));
    assert.equal(pullB.body.ohda_entries.length, 0);
  });

  test('invalid rows are refused; a missing ledger entry is retryable', async () => {
    const { trustee, recipient } = await seedBook();
    const base = { trustee_id: trustee.id, amount: 10, currency: 'USD', created_at: T };
    const bad = [
      { ...base, id: randomUUID(), kind: 'gift', batch_id: randomUUID() },
      { ...base, id: randomUUID(), kind: 'transfer' },                                  // no transaction
      { ...base, id: randomUUID(), kind: 'loan' },                                      // no batch
      { ...base, id: randomUUID(), kind: 'payout', transaction_id: randomUUID() },      // no receiver
      { ...base, id: randomUUID(), kind: 'loan', batch_id: randomUUID(), amount: 0 },
      { ...base, id: randomUUID(), kind: 'loan', batch_id: randomUUID(), currency: 'XXX' },
    ];
    const res = await push(tokenA, { ohda_entries: bad });
    assert.equal(res.body.ohda_entries.rejected.length, bad.length);
    assert.ok(res.body.ohda_entries.rejected.every((r: { reason: string }) => r.reason === 'invalid'));

    const early = await push(tokenA, { ohda_entries: [{ ...base, id: randomUUID(), kind: 'payout',
      counterpart_id: recipient.id, transaction_id: randomUUID() }] });
    assert.equal(early.body.ohda_entries.rejected[0].reason, 'missing_customer');
  });

  test('a v4 cursor starts the ohda entries from zero', async () => {
    const { transfer } = await seedBook();
    const [clock] = await pool.query('SELECT NOW(3) AS now');
    const now = (clock as { now: Date | string }[])[0].now;
    const f = new Date((now instanceof Date ? now : new Date(String(now))).getTime() + 60_000).toISOString();
    const res = await request(app).get('/sync/pull').set(AUTH(tokenA))
      .query({ since: `v4|${f}|z|${f}|z|${f}|z|${f}|z|${f}|z` });
    assert.equal(res.status, 200);
    assert.ok(res.body.ohda_entries.some((r: { id: string }) => r.id === transfer.id));
  });
});

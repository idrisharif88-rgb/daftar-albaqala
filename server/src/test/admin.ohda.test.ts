import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../app';
import { pool } from '../db';
import { cleanDb, seedUser, tokenFor } from './helpers';
import { resetAdminLoginState } from '../routes/admin';
import { base32Encode, base32Decode, currentStep, totpAt } from '../admin/totp';

// «العُهد» from the Watcher (Phase 50.1): switch the section per account,
// look at the custody book, delete one move or wipe the test data. Deletes
// are tombstones the phones pick up on their next pull.

const ADMIN_PHONE = '777000111';
const ADMIN_PASSWORD = 'correct horse battery';
const TOTP_SECRET = base32Encode(Buffer.from('12345678901234567890'));
const T = '2026-12-13T09:00:00Z';

async function adminToken(): Promise<string> {
  const code = totpAt(base32Decode(TOTP_SECRET), currentStep());
  const res = await request(app).post('/admin/login').send({ phone: ADMIN_PHONE, password: ADMIN_PASSWORD, code });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.token;
}
// Each code works once; the login spent the current step, so a test has the next one.
const codeNow = (offset: number) => totpAt(base32Decode(TOTP_SECRET), currentStep() + offset);

const contact = (role: string, phone: string) => ({
  id: randomUUID(), name: `جهة ${phone}`, phone, role, note: null, created_at: T, updated_at: T, deleted_at: null,
});
const txn = (customerId: string, type: 'debt' | 'payment', amount: number) => ({
  id: randomUUID(), customer_id: customerId, type, amount, currency: 'USD', note: null, occurred_at: T, created_at: T,
});

/** A shop with a sender, a receiver, a transfer, a payout, a 2-line loan and
 *  one ordinary grocery contact — pushed the way a phone does. */
async function seedBook(userId: string) {
  const trustee = contact('trustee', '254700000001');
  const trustee2 = contact('trustee', '254700000003');
  const recipient = contact('recipient', '254700000002');
  const grocer = contact('customer', '711111111');
  const tIn = txn(trustee.id, 'payment', 3000);
  const tIn2 = txn(trustee2.id, 'payment', 1000);
  const tOut = txn(trustee.id, 'debt', 1000);
  const tGrocer = txn(grocer.id, 'debt', 50);
  const batch = randomUUID();
  const entries = [
    { id: randomUUID(), kind: 'transfer', trustee_id: trustee.id, transaction_id: tIn.id, amount: 3000, currency: 'USD', created_at: T },
    { id: randomUUID(), kind: 'transfer', trustee_id: trustee2.id, transaction_id: tIn2.id, amount: 1000, currency: 'USD', created_at: T },
    { id: randomUUID(), kind: 'payout', trustee_id: trustee.id, counterpart_id: recipient.id, transaction_id: tOut.id,
      on_order: true, amount: 1000, currency: 'USD', created_at: T },
    { id: randomUUID(), kind: 'loan', trustee_id: trustee.id, amount: 200, currency: 'USD', batch_id: batch, created_at: T },
    { id: randomUUID(), kind: 'loan', trustee_id: trustee2.id, amount: 100, currency: 'USD', batch_id: batch, created_at: T },
  ];
  const res = await request(app).post('/sync/push').set({ Authorization: `Bearer ${tokenFor(userId)}` }).send({
    customers: [trustee, trustee2, recipient, grocer], transactions: [tIn, tIn2, tOut, tGrocer], ohda_entries: entries,
  });
  assert.deepEqual(res.body.ohda_entries.rejected, []);
  return { trustee, recipient, grocer, tOut, tGrocer, transfer: entries[0], payout: entries[2], loan: entries[3] };
}

describe('/admin — «العُهد»', () => {
  let token: string;

  before(async () => {
    assert.equal(process.env.DB_NAME, 'daftar_test');
    process.env.ADMIN_PHONE = ADMIN_PHONE;
    process.env.ADMIN_PASSWORD_HASH = await bcrypt.hash(ADMIN_PASSWORD, 4);
    process.env.ADMIN_TOTP_SECRET = TOTP_SECRET;
    process.env.ADMIN_JWT_SECRET = 'a'.repeat(64);
  });
  beforeEach(async () => {
    await cleanDb();
    resetAdminLoginState();
    token = await adminToken();
  });
  after(async () => { await pool.end(); });

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const phoneOf = async (id: string) =>
    String(((await pool.query('SELECT phone FROM users WHERE id = ?', [id]))[0] as Array<{ phone: string }>)[0].phone);
  const deletedAt = async (table: string, id: string) =>
    ((await pool.query(`SELECT deleted_at FROM ${table} WHERE id = ?`, [id]))[0] as Array<{ deleted_at: unknown }>)[0].deleted_at;

  test('the switch: off by default, needs a code, and /me follows it', async () => {
    const user = await seedUser();
    let me = await request(app).get('/me').set({ Authorization: `Bearer ${tokenFor(user)}` });
    assert.equal(me.body.user.ohda_enabled, false);

    const noCode = await request(app).post(`/admin/users/${user}/ohda`).set(auth()).send({ enabled: true });
    assert.equal(noCode.status, 403);
    const on = await request(app).post(`/admin/users/${user}/ohda`).set(auth()).send({ code: codeNow(1), enabled: true });
    assert.equal(on.status, 200, JSON.stringify(on.body));

    me = await request(app).get('/me').set({ Authorization: `Bearer ${tokenFor(user)}` });
    assert.equal(me.body.user.ohda_enabled, true);
    const list = await request(app).get('/admin/users').set(auth());
    assert.equal(list.body.users.find((u: { id: string }) => u.id === user).ohda_enabled, true);
  });

  test('lists the book; deleting a payout also removes its ledger entry, and the phone hears of it', async () => {
    const user = await seedUser();
    const { recipient, payout, tOut } = await seedBook(user);

    let book = await request(app).get(`/admin/users/${user}/ohda`).set(auth());
    assert.equal(book.status, 200);
    assert.equal(book.body.people.length, 3, 'the grocery contact is not listed');
    assert.equal(book.body.entries.length, 5);
    const p = book.body.entries.find((e: { id: string }) => e.id === payout.id);
    assert.equal(p.counterpart_id, recipient.id);
    assert.equal(p.on_order, true);
    assert.equal(p.amount, 1000);

    const del = await request(app).delete(`/admin/users/${user}/ohda/${payout.id}`).set(auth()).send({ code: codeNow(1) });
    assert.equal(del.status, 200, JSON.stringify(del.body));
    assert.ok(await deletedAt('ohda_entries', payout.id));
    assert.ok(await deletedAt('transactions', tOut.id));

    book = await request(app).get(`/admin/users/${user}/ohda`).set(auth());
    assert.equal(book.body.entries.length, 4);

    const pull = await request(app).get('/sync/pull?tombstones=1').set({ Authorization: `Bearer ${tokenFor(user)}` });
    assert.ok(pull.body.ohda_entries.find((o: { id: string }) => o.id === payout.id).deleted_at);
  });

  test('a loan line takes its whole split with it', async () => {
    const user = await seedUser();
    const { loan } = await seedBook(user);
    const del = await request(app).delete(`/admin/users/${user}/ohda/${loan.id}`).set(auth()).send({ code: codeNow(1) });
    assert.equal(del.status, 200);
    assert.equal(del.body.deleted, 2);
    const book = await request(app).get(`/admin/users/${user}/ohda`).set(auth());
    assert.equal(book.body.entries.filter((e: { kind: string }) => e.kind === 'loan').length, 0);
  });

  test('wipe refuses a number that is not the account\'s', async () => {
    const user = await seedUser();
    const { transfer } = await seedBook(user);
    const wrong = await request(app).post(`/admin/users/${user}/ohda/wipe`).set(auth())
      .send({ code: codeNow(1), confirm_phone: '700000000' });
    assert.equal(wrong.status, 400);
    assert.equal(await deletedAt('ohda_entries', transfer.id), null);
  });

  test('wipe clears only the custody book of that account', async () => {
    const user = await seedUser();
    const other = await seedUser();
    const { trustee, grocer, tGrocer, transfer } = await seedBook(user);
    const theirs = await seedBook(other);

    const res = await request(app).post(`/admin/users/${user}/ohda/wipe`).set(auth())
      .send({ code: codeNow(1), confirm_phone: await phoneOf(user) });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, { entries: 5, transactions: 3, people: 3 });

    assert.ok(await deletedAt('ohda_entries', transfer.id));
    assert.ok(await deletedAt('customers', trustee.id));
    assert.equal(await deletedAt('customers', grocer.id), null, 'the grocery book is untouched');
    assert.equal(await deletedAt('transactions', tGrocer.id), null);
    assert.equal(await deletedAt('ohda_entries', theirs.transfer.id), null, 'another account is untouched');

    const book = await request(app).get(`/admin/users/${user}/ohda`).set(auth());
    assert.deepEqual([book.body.people.length, book.body.entries.length], [0, 0]);
  });
});

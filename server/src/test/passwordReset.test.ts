import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../app';
import { pool } from '../db';
import { cleanDb, seedUser } from './helpers';
import { base32Decode, base32Encode, currentStep, totpAt } from '../admin/totp';
import { resetAdminLoginState } from '../routes/admin';
import { MAX_ATTEMPTS } from '../account/phoneVerification';

// «نسيت كلمة المرور» (029): the user asks, the Watcher issues a code, the user
// types it with a new password of their own and is signed in.

const AUTH = (t: string) => ({ Authorization: `Bearer ${t}` });
const ADMIN_PHONE = '777000444';
const ADMIN_PASSWORD = 'reset test password';
const TOTP_SECRET = base32Encode(Buffer.from('reset-totp-secret-01'));
const codeAt = (offset = 0) => totpAt(base32Decode(TOTP_SECRET), currentStep() + offset);

describe('password reset', () => {
  let user: string; let phone: string;

  before(async () => {
    assert.equal(process.env.DB_NAME, 'daftar_test');
    process.env.ADMIN_PHONE = ADMIN_PHONE;
    process.env.ADMIN_PASSWORD_HASH = await bcrypt.hash(ADMIN_PASSWORD, 4);
    process.env.ADMIN_TOTP_SECRET = TOTP_SECRET;
    process.env.ADMIN_JWT_SECRET = process.env.ADMIN_JWT_SECRET || 'x'.repeat(40);
  });
  beforeEach(async () => {
    await cleanDb();
    resetAdminLoginState();
    user = await seedUser({ status: 'none' });
    await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash('old-pass', 4), user]);
    const [rows] = await pool.query('SELECT phone FROM users WHERE id = ?', [user]);
    phone = (rows as Array<{ phone: string }>)[0].phone;
  });
  after(async () => { await pool.end(); });

  async function adminToken(): Promise<string> {
    resetAdminLoginState();
    const login = await request(app).post('/admin/login')
      .send({ phone: ADMIN_PHONE, password: ADMIN_PASSWORD, code: codeAt() });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    return login.body.token;
  }
  const issue = async () => request(app).post(`/admin/users/${user}/reset-code`).set(AUTH(await adminToken()));
  const reset = (code: string, password = 'new-pass-1') =>
    request(app).post('/auth/reset-password').send({ phone, code, password });
  const login = (password: string) => request(app).post('/auth/login').send({ phone, password });
  const wrongOf = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

  test('a request is flagged for the Watcher; an unknown number answers the same', async () => {
    const a = await request(app).post('/auth/forgot-password').send({ phone });
    const b = await request(app).post('/auth/forgot-password').send({ phone: '799999999' });
    assert.equal(a.status, 200);
    assert.deepEqual(a.body, b.body);
    const list = await request(app).get('/admin/users').set(AUTH(await adminToken()));
    assert.equal(list.body.users.find((u: { id: string }) => u.id === user).reset_requested, true);
  });

  test('the code sets the new password, signs in, and works once', async () => {
    await request(app).post('/auth/forgot-password').send({ phone });
    const { body } = await issue();
    const [rows] = await pool.query('SELECT reset_code_hash FROM users WHERE id = ?', [user]);
    assert.notEqual((rows as Array<{ reset_code_hash: string }>)[0].reset_code_hash, body.code);

    const ok = await reset(body.code);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.user.id, user);
    assert.ok(ok.body.token);
    assert.equal((await login('new-pass-1')).status, 200);
    assert.equal((await login('old-pass')).status, 401);
    assert.equal((await reset(body.code, 'other-pass-1')).status, 404); // spent

    const list = await request(app).get('/admin/users').set(AUTH(await adminToken()));
    assert.equal(list.body.users.find((u: { id: string }) => u.id === user).reset_requested, false);
  });

  test('wrong codes count down, then lock; the password is untouched', async () => {
    const { body } = await issue();
    for (let i = 1; i < MAX_ATTEMPTS; i++) {
      const r = await reset(wrongOf(body.code));
      assert.equal(r.status, 400);
      assert.equal(r.body.attempts_left, MAX_ATTEMPTS - i);
    }
    assert.equal((await reset(wrongOf(body.code))).status, 410);
    assert.equal((await reset(body.code)).status, 410); // even the right one, once locked
    assert.equal((await login('old-pass')).status, 200);
  });

  test('an expired code is refused', async () => {
    const { body } = await issue();
    await pool.query('UPDATE users SET reset_code_expires_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE WHERE id = ?', [user]);
    assert.equal((await reset(body.code)).status, 410);
  });

  test('a short password is refused without spending an attempt', async () => {
    const { body } = await issue();
    assert.equal((await reset(body.code, '123')).status, 400);
    assert.equal((await reset(body.code)).status, 200);
  });

  test('no code issued, or an unknown number → 404', async () => {
    assert.equal((await reset('123456')).status, 404);
    const r = await request(app).post('/auth/reset-password').send({ phone: '799999999', code: '123456', password: 'whatever-1' });
    assert.equal(r.status, 404);
  });

  test('a verification code is not a reset code', async () => {
    const t = await adminToken();
    const v = await request(app).post(`/admin/users/${user}/verification-code`).set(AUTH(t));
    await issue();
    assert.equal((await reset(v.body.code)).status, 400);
  });

  test('the Watcher route needs the admin', async () => {
    assert.equal((await request(app).post(`/admin/users/${user}/reset-code`)).status, 401);
  });
});

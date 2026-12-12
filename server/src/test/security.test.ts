import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import app from '../app';
import { pool } from '../db';
import { cleanDb, seedUser, tokenFor } from './helpers';
import { base32Decode, base32Encode, currentStep, totpAt } from '../admin/totp';
import { resetAdminLoginState } from '../routes/admin';
import { validPassword } from '../auth/password';
import { RENEW_HEADER } from '../auth/tokens';

// Security pass (2026-12-08, docs/SECURITY-PLAN.md): password rule, sign-up
// that hides taken numbers, revocable + sliding owner tokens, headers.

const AUTH = (t: string) => ({ Authorization: `Bearer ${t}` });
const ADMIN_PHONE = '777000555';
const ADMIN_PASSWORD = 'security test password';
const TOTP_SECRET = base32Encode(Buffer.from('security-totp-sec-01'));
const codeAt = (offset = 0) => totpAt(base32Decode(TOTP_SECRET), currentStep() + offset);
const GOOD = 'shop-2026';

describe('security pass', () => {
  before(async () => {
    assert.equal(process.env.DB_NAME, 'daftar_test');
    process.env.ADMIN_PHONE = ADMIN_PHONE;
    process.env.ADMIN_PASSWORD_HASH = await bcrypt.hash(ADMIN_PASSWORD, 4);
    process.env.ADMIN_TOTP_SECRET = TOTP_SECRET;
    process.env.ADMIN_JWT_SECRET = process.env.ADMIN_JWT_SECRET || 'x'.repeat(40);
  });
  beforeEach(async () => { await cleanDb(); resetAdminLoginState(); });
  after(async () => { await pool.end(); });

  async function adminToken(): Promise<string> {
    resetAdminLoginState();
    const login = await request(app).post('/admin/login')
      .send({ phone: ADMIN_PHONE, password: ADMIN_PASSWORD, code: codeAt() });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    return login.body.token;
  }
  const register = (phone: string, password = GOOD) =>
    request(app).post('/auth/register').send({ phone, password, store_name: 'بقالة', flow: 'code' });
  const confirm = (phone: string, code: string, password = GOOD) =>
    request(app).post('/auth/register/confirm').send({ phone, code, password });
  const idOf = async (phone: string) => {
    const [rows] = await pool.query('SELECT id FROM users WHERE phone = ?', [phone]);
    return (rows as Array<{ id: string }>)[0]?.id;
  };
  const phoneOf = async (id: string) => {
    const [rows] = await pool.query('SELECT phone FROM users WHERE id = ?', [id]);
    return (rows as Array<{ phone: string }>)[0].phone;
  };
  const issueCode = async (id: string) =>
    (await request(app).post(`/admin/users/${id}/verification-code`).set(AUTH(await adminToken()))).body.code as string;

  // ------------------------------------------------------------ 1. passwords

  test('password rule: 8+ chars, a digit and a symbol; Arabic counts', () => {
    for (const ok of ['shop-2026', 'abc12345!', 'كلمة_سر٣٣٣٣', 'مرور 2026']) assert.ok(validPassword(ok), ok);
    for (const bad of ['short1!', 'abcdefgh', 'abcdefg1', 'abcdefg!', '12345678', 123456789, null]) {
      assert.ok(!validPassword(bad), String(bad));
    }
  });

  test('register refuses a weak password; login still accepts an old 6-char one', async () => {
    assert.equal((await register('799100001', 'secret12')).status, 400);
    const id = await seedUser();
    await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash('123456', 4), id]);
    const login = await request(app).post('/auth/login').send({ phone: await phoneOf(id), password: '123456' });
    assert.equal(login.status, 200);
  });

  // ------------------------------------------------------------ 2. sign-up

  test('an old app (no flow) is told to update, for any number', async () => {
    const r = await request(app).post('/auth/register').send({ phone: '799100002', password: GOOD });
    assert.equal(r.status, 426);
    assert.equal(await idOf('799100002'), undefined);
  });

  test('a new number and a taken one get the same answer; only the new one is created', async () => {
    const taken = await phoneOf(await seedUser());
    const a = await register('799100003');
    const b = await register(taken);
    assert.equal(a.status, 202);
    assert.equal(b.status, 202);
    assert.deepEqual(a.body, b.body);
    assert.ok(!a.body.token);
    assert.ok(await idOf('799100003'));
    const [[n]] = await pool.query('SELECT COUNT(*) AS n FROM users WHERE phone = ?', [taken]) as unknown as [[{ n: number }]];
    assert.equal(Number(n.n), 1);
  });

  test('the code + the same password signs in and verifies the number', async () => {
    await register('799100004');
    const id = await idOf('799100004');
    const code = await issueCode(id);
    const ok = await confirm('799100004', code);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.user.id, id);
    const me = await request(app).get('/me').set(AUTH(ok.body.token));
    assert.equal(me.body.user.phone_verified, true);
    assert.equal(me.body.user.activated, false); // still waits for the developer
  });

  test('confirm: every failure is the same 400; a wrong password spends no attempt', async () => {
    const taken = await phoneOf(await seedUser()); // verified already
    await register('799100005');
    const id = await idOf('799100005');
    const code = await issueCode(id);
    const wrongCode = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
    const answers = [
      await confirm('799100099', code),          // unknown number
      await confirm(taken, code),                // taken (verified) number
      await confirm('799100005', code, 'other-pass-1'), // right code, wrong password
      await confirm('799100005', wrongCode),     // wrong code
    ];
    for (const r of answers) {
      assert.equal(r.status, 400);
      assert.deepEqual(r.body, { error: 'wrong code' });
    }
    const [[row]] = await pool.query('SELECT verify_attempts FROM users WHERE id = ?', [id]) as unknown as [[{ verify_attempts: number }]];
    assert.equal(row.verify_attempts, 1); // only the wrong code counted
    assert.equal((await confirm('799100005', code)).status, 200);
  });

  // ------------------------------------------------------------ 3. revocation

  test('a password reset signs out every old login; pre-030 tokens (no tv) still work', async () => {
    const id = await seedUser();
    const old = tokenFor(id); // no tv → counts as 0
    assert.equal((await request(app).get('/me').set(AUTH(old))).status, 200);

    const t = await adminToken();
    const reset = await request(app).post(`/admin/users/${id}/reset-code`).set(AUTH(t));
    const r = await request(app).post('/auth/reset-password')
      .send({ phone: await phoneOf(id), code: reset.body.code, password: 'brand-new-1' });
    assert.equal(r.status, 200);

    assert.equal((await request(app).get('/me').set(AUTH(old))).status, 401);
    assert.equal((await request(app).get('/pos-sync/pull').set(AUTH(old))).status, 401);
    assert.equal((await request(app).get('/me').set(AUTH(r.body.token))).status, 200);
  });

  test('the Watcher setting a password signs old logins out too', async () => {
    const id = await seedUser();
    const old = tokenFor(id);
    const t = await adminToken();
    const set = await request(app).post(`/admin/users/${id}/password`).set(AUTH(t))
      .send({ code: codeAt(1), password: 'brand-new-1' });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal((await request(app).get('/me').set(AUTH(old))).status, 401);
    const login = await request(app).post('/auth/login').send({ phone: await phoneOf(id), password: 'brand-new-1' });
    assert.equal((await request(app).get('/me').set(AUTH(login.body.token))).status, 200);
  });

  test('a token for an account that no longer exists is refused', async () => {
    assert.equal((await request(app).get('/me').set(AUTH(tokenFor('no-such-user')))).status, 401);
  });

  // ------------------------------------------------------------ 4. sliding renewal

  test('a token older than a day comes back renewed; a fresh one does not', async () => {
    const id = await seedUser();
    const secret = process.env.JWT_SECRET as string;
    const fresh = jwt.sign({ sub: id, tv: 0 }, secret, { expiresIn: '30d' });
    const r1 = await request(app).get('/me').set(AUTH(fresh));
    assert.equal(r1.headers[RENEW_HEADER.toLowerCase()], undefined);

    const iat = Math.floor(Date.now() / 1000) - 2 * 86400;
    const aged = jwt.sign({ sub: id, tv: 0, iat }, secret, { expiresIn: '30d' });
    const r2 = await request(app).get('/me').set(AUTH(aged));
    const renewed = r2.headers[RENEW_HEADER.toLowerCase()] as string;
    assert.ok(renewed);
    const p = jwt.verify(renewed, secret) as { sub: string; tv: number; iat: number; exp: number };
    assert.equal(p.sub, id);
    assert.equal(p.tv, 0);
    assert.ok(p.exp - p.iat >= 29 * 86400);
    assert.equal((await request(app).get('/me').set(AUTH(renewed))).status, 200);
  });

  test('a token unused for 30 days is expired', async () => {
    const id = await seedUser();
    const iat = Math.floor(Date.now() / 1000) - 31 * 86400;
    const dead = jwt.sign({ sub: id, tv: 0, iat, exp: iat + 30 * 86400 }, process.env.JWT_SECRET as string);
    assert.equal((await request(app).get('/me').set(AUTH(dead))).status, 401);
  });

  // ------------------------------------------------------------ 5. headers

  test('security headers on JSON and on the static pages; no x-powered-by', async () => {
    const r = await request(app).get('/health');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['x-frame-options'], 'DENY');
    assert.equal(r.headers['referrer-policy'], 'no-referrer');
    assert.match(r.headers['strict-transport-security'], /max-age=\d+/);
    assert.match(r.headers['content-security-policy'], /default-src 'none'/);
    assert.equal(r.headers['x-powered-by'], undefined);
    const page = await request(app).get('/delete-account.html');
    assert.equal(page.status, 200);
    assert.match(page.headers['content-security-policy'], /style-src 'unsafe-inline'/);
  });

  // ------------------------------------------------------------ owner login (2026-12-12)

  test('owner login: 10 wrong passwords lock the phone (429), even the right password', async () => {
    const id = await seedUser();
    const phone = await phoneOf(id);
    await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(GOOD, 4), id]);
    for (let i = 0; i < 10; i++) {
      assert.equal((await request(app).post('/auth/login').send({ phone, password: 'wrong-123' })).status, 401);
    }
    assert.equal((await request(app).post('/auth/login').send({ phone, password: GOOD })).status, 429);
  });

  test('owner login: a success clears the count', async () => {
    const id = await seedUser();
    const phone = await phoneOf(id);
    await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(GOOD, 4), id]);
    for (let i = 0; i < 9; i++) await request(app).post('/auth/login').send({ phone, password: 'wrong-123' });
    assert.equal((await request(app).post('/auth/login').send({ phone, password: GOOD })).status, 200);
    for (let i = 0; i < 9; i++) await request(app).post('/auth/login').send({ phone, password: 'wrong-123' });
    assert.equal((await request(app).post('/auth/login').send({ phone, password: GOOD })).status, 200);
  });

  test('owner login: an unknown phone is throttled the same and still pays the bcrypt time', async () => {
    const phone = '799555000';
    const t0 = Date.now();
    assert.equal((await request(app).post('/auth/login').send({ phone, password: 'wrong-123' })).status, 401);
    // DUMMY_HASH is cost 10 (tens of ms); without it the answer came back in ~1 ms
    assert.ok(Date.now() - t0 >= 20, `answered in ${Date.now() - t0} ms`);
    for (let i = 0; i < 9; i++) await request(app).post('/auth/login').send({ phone, password: 'wrong-123' });
    assert.equal((await request(app).post('/auth/login').send({ phone, password: 'wrong-123' })).status, 429);
  });
});

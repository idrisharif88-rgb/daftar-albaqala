import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { pool } from '../db';
import { cleanDb, seedUser, tokenFor } from './helpers';
import { classify } from '../security/classify';
import { resetSecurityLog } from '../security/securityLog';
import { resetAdminLoginState } from '../routes/admin';

const AUTH = (t: string) => ({ Authorization: `Bearer ${t}` });
const c = (o: Partial<Parameters<typeof classify>[0]>) =>
  classify({ method: 'GET', path: '/sync/pull', status: 200, matched: true, tokenExpired: false, ...o })?.type ?? null;

describe('security log', () => {
  let dir: string;
  let adminToken: string;

  const raw = async () => {
    // Lines are written after the answer has left; give them a moment.
    await new Promise(r => setTimeout(r, 60));
    const files = await fs.readdir(dir);
    return (await Promise.all(files.map(f => fs.readFile(path.join(dir, f), 'utf8')))).join('');
  };
  const read = async () => {
    await raw();
    const r = await request(app).get('/admin/security?days=1').set(AUTH(adminToken));
    assert.equal(r.status, 200);
    return r.body.entries as Array<Record<string, unknown>>;
  };

  before(async () => {
    assert.equal(process.env.DB_NAME, 'daftar_test');
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'daftar-security-'));
    process.env.SECURITY_DIR = dir;
    process.env.ADMIN_JWT_SECRET = process.env.ADMIN_JWT_SECRET || 'x'.repeat(40);
    adminToken = jwt.sign({ sub: 'admin', role: 'admin' }, process.env.ADMIN_JWT_SECRET, { expiresIn: '1h' });
  });
  beforeEach(async () => {
    await cleanDb();
    resetSecurityLog();
    resetAdminLoginState();
    for (const f of await fs.readdir(dir)) await fs.unlink(path.join(dir, f));
  });
  after(async () => { await fs.rm(dir, { recursive: true, force: true }); await pool.end(); });

  test('ordinary use and expected refusals are not recorded', () => {
    assert.equal(c({}), null);
    assert.equal(c({ method: 'POST', path: '/sync/push' }), null);
    assert.equal(c({ status: 402 }), null);
    assert.equal(c({ status: 500 }), null);
    assert.equal(c({ status: 401, tokenExpired: true }), null);
    assert.equal(c({ status: 401, path: '/events' }), null);
    assert.equal(c({ status: 403, path: '/customers' }), null);
    assert.equal(c({ status: 404, path: '/favicon.ico', matched: false }), null);
    assert.equal(c({ method: 'POST', path: '/admin/events/ticket' }), null);
    assert.equal(c({ status: 429, method: 'POST', path: '/errors' }), null);
  });

  test('attacks and sensitive actions are recorded', () => {
    assert.equal(c({ status: 401, method: 'POST', path: '/auth/login' }), 'login_failed');
    assert.equal(c({ status: 401, method: 'POST', path: '/admin/login' }), 'admin_login_failed');
    assert.equal(c({ status: 401, path: '/admin/users' }), 'admin_denied');
    assert.equal(c({ status: 401 }), 'bad_token');
    assert.equal(c({ status: 429, method: 'POST', path: '/auth/login' }), 'rate_limited');
    assert.equal(c({ status: 423, method: 'POST', path: '/auth/staff/login' }), 'staff_locked');
    assert.equal(c({ status: 403, method: 'POST', path: '/admin/users/1/status' }), 'admin_code_wrong');
    assert.equal(c({ status: 404, path: '/.env', matched: false }), 'probe');
    assert.equal(c({ method: 'DELETE', path: '/account' }), 'account_deleted');
    assert.equal(c({ method: 'DELETE', path: '/account/' }), 'account_deleted');
    assert.equal(c({ method: 'PUT', path: '/admin/users/1/customers/2' }), 'admin_change');
  });

  test('a wrong password shows the shop it was aimed at, and never the password', async () => {
    const id = await seedUser();
    const [rows] = await pool.query('SELECT phone FROM users WHERE id = ?', [id]);
    const phone = (rows as Array<{ phone: string }>)[0].phone;
    await request(app).post('/auth/login').send({ phone: `+${phone}`, password: 'Guess-me-77' });
    const [e] = await read();
    assert.equal(e.type, 'login_failed');
    assert.equal(e.accountId, id);
    assert.equal(e.verified, false);
    assert.doesNotMatch(await raw(), /Guess-me-77/);
  });

  test('a forged token is recorded; an out-of-date one of ours is not', async () => {
    const id = await seedUser();
    const old = jwt.sign({ sub: id }, process.env.JWT_SECRET as string, { expiresIn: -10 });
    assert.equal((await request(app).get('/me').set(AUTH(old))).status, 401);
    assert.equal(await raw(), '');
    const forged = jwt.sign({ sub: id }, 'someone-elses-secret');
    await request(app).get('/me').set(AUTH(forged));
    const entries = await read();
    assert.deepEqual(entries.map(e => e.type), ['bad_token']);
    assert.doesNotMatch(await raw(), new RegExp(forged.slice(-20)));
  });

  test('query strings and ids stay out of the path', async () => {
    const id = await seedUser();
    await request(app).get(`/admin/users/${id}/customers?secret=1`);
    const [e] = await read();
    assert.equal(e.type, 'admin_denied');
    assert.equal(e.path, '/admin/users/:id/customers');
    assert.equal(e.accountId, id);
  });

  test('only the admin reads it, and nobody can clear it', async () => {
    const id = await seedUser();
    assert.equal((await request(app).get('/admin/security')).status, 401);
    assert.equal((await request(app).get('/admin/security').set(AUTH(tokenFor(id)))).status, 401);
    assert.equal((await request(app).delete('/admin/security').set(AUTH(adminToken))).status, 404);
  });

  test('a flood stops at the hourly cap', async () => {
    const { securityLog } = await import('../security/securityLog');
    const { EventEmitter } = await import('node:events');
    for (let i = 0; i < 2100; i++) {
      const res = Object.assign(new EventEmitter(), { statusCode: 401 });
      securityLog({ originalUrl: '/me', method: 'GET', headers: {}, body: {} } as never, res as never, () => {});
      res.emit('finish');
    }
    await new Promise(r => setTimeout(r, 600));
    assert.equal((await raw()).trim().split('\n').length, 2000);
  });
});

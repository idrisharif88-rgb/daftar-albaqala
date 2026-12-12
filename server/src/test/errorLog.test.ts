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
import { base32Decode, base32Encode, currentStep, totpAt } from '../admin/totp';
import { resetAdminLoginState } from '../routes/admin';
import { resetErrorLimits } from '../routes/errorLog';
import { scrub, groupErrors, type ErrorRecord } from '../errors/errorStore';

const TOTP_SECRET = base32Encode(Buffer.from('errorlog-totp-secret'));
const AUTH = (t: string) => ({ Authorization: `Bearer ${t}` });
const report = (extra: Record<string, unknown> = {}) => ({
  installId: 'install-1', version: '2.6', platform: 'android', device: 'SM-N960F 10', app: 'grocery',
  items: [{ kind: 'crash', message: 'x is undefined', stack: 'at f (a.js:1)', count: 1, at: Date.now() }],
  ...extra,
});

describe('error log', () => {
  let dir: string;
  let adminToken: string;

  before(async () => {
    assert.equal(process.env.DB_NAME, 'daftar_test');
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'daftar-errors-'));
    process.env.ERRORS_DIR = dir;
    process.env.ADMIN_TOTP_SECRET = TOTP_SECRET;
    process.env.ADMIN_JWT_SECRET = process.env.ADMIN_JWT_SECRET || 'x'.repeat(40);
    adminToken = jwt.sign({ sub: 'admin', role: 'admin' }, process.env.ADMIN_JWT_SECRET, { expiresIn: '1h' });
  });
  beforeEach(async () => {
    await cleanDb();
    resetErrorLimits();
    resetAdminLoginState();
    for (const f of await fs.readdir(dir)) await fs.unlink(path.join(dir, f));
  });
  after(async () => { await fs.rm(dir, { recursive: true, force: true }); await pool.end(); });

  test('a report without sign-in is saved; the Watcher reads it grouped', async () => {
    assert.equal((await request(app).post('/errors').send(report())).status, 202);
    assert.equal((await request(app).post('/errors').send(report({ installId: 'install-2' }))).status, 202);
    const res = await request(app).get('/admin/errors?days=7').set(AUTH(adminToken));
    assert.equal(res.status, 200);
    assert.equal(res.body.groups.length, 1);
    assert.equal(res.body.groups[0].count, 2);
    assert.equal(res.body.groups[0].devices.length, 2);
    assert.equal(res.body.groups[0].devices[0].storeName, null);
  });

  test('the shop comes from a verified owner token, never from the body', async () => {
    const id = await seedUser();
    await pool.query('UPDATE users SET store_name = ? WHERE id = ?', ['بقالة النور', id]);
    await request(app).post('/errors').set(AUTH(await tokenFor(id))).send(report({ userId: 'fake', storeName: 'fake' }));
    await request(app).post('/errors').set(AUTH('not-a-token')).send(report({ installId: 'i-2', storeName: 'fake' }));
    const groups = (await request(app).get('/admin/errors').set(AUTH(adminToken))).body.groups;
    const names = groups[0].devices.map((d: { storeName: string | null }) => d.storeName).sort();
    assert.deepEqual(names, ['بقالة النور', null].sort());
  });

  test('a shop token cannot read the log', async () => {
    const id = await seedUser();
    assert.equal((await request(app).get('/admin/errors').set(AUTH(await tokenFor(id)))).status, 401);
    assert.equal((await request(app).get('/admin/errors')).status, 401);
  });

  test('bad reports 400; 20 items a request; 200 a device an hour', async () => {
    assert.equal((await request(app).post('/errors').send({ items: [] })).status, 400);
    assert.equal((await request(app).post('/errors').send({ installId: 'a', items: 'x' })).status, 400);
    const many = Array.from({ length: 30 }, (_, i) => ({ kind: 'crash', message: `m${i}`, count: 1, at: Date.now() }));
    assert.equal((await request(app).post('/errors').send(report({ items: many }))).body.saved, 20);
    for (let i = 0; i < 9; i++) await request(app).post('/errors').send(report({ items: many }));
    assert.equal((await request(app).post('/errors').send(report({ items: many }))).status, 429);
    assert.equal((await request(app).post('/errors').send(report({ installId: 'other' }))).status, 202);
  });

  test('clearing needs an authenticator code', async () => {
    await request(app).post('/errors').send(report());
    assert.equal((await request(app).delete('/admin/errors').set(AUTH(adminToken)).send({ code: '000000' })).status, 403);
    const code = totpAt(base32Decode(TOTP_SECRET), currentStep());
    assert.equal((await request(app).delete('/admin/errors').set(AUTH(adminToken)).send({ code })).status, 200);
    assert.equal((await request(app).get('/admin/errors').set(AUTH(adminToken))).body.groups.length, 0);
  });

  test('scrub hides tokens, passwords and phone numbers; keeps short numbers', () => {
    const out = scrub('Bearer abc.def password=hunter2 call 0791234567 or +962 79 123 4567, line 42', 500);
    assert.ok(!out.includes('abc.def') && !out.includes('hunter2'));
    assert.ok(!out.includes('0791234567') && !out.includes('123 4567'));
    assert.ok(out.includes('line 42'));
    assert.equal(scrub('x'.repeat(900), 500).length, 500);
  });

  test('groupErrors: same kind + message is one group, each device once', () => {
    const base = { kind: 'sync', message: 'push 500', count: 1, version: '2.6', platform: 'android',
      device: 'd', app: 'grocery', userId: null, storeName: null, receivedAt: 0 };
    const rs = [
      { ...base, installId: 'a', at: 1 }, { ...base, installId: 'a', at: 5 },
      { ...base, installId: 'b', at: 3 }, { ...base, message: 'other', installId: 'a', at: 2 },
    ] as ErrorRecord[];
    const g = groupErrors(rs);
    assert.equal(g.length, 2);
    assert.equal(g[0].message, 'push 500');
    assert.equal(g[0].count, 3);
    assert.deepEqual(g[0].devices.map(d => [d.installId, d.count]), [['a', 2], ['b', 1]]);
  });
});

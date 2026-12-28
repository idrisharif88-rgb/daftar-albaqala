import { test, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import app from '../app';
import { pool } from '../db';
import { asyncHandler } from '../asyncHandler';
import { createHealthCheck, errorHandler, isDbDown } from '../health';

describe('health', () => {
  after(() => pool.end());

  test('database up: 200 and "status":"ok" (scripts/deploy.sh reads it)', async () => {
    const r = await request(app).get('/health');
    assert.equal(r.status, 200);
    assert.match(r.text, /"status":"ok"/);
  });

  test('a dead or silent database is not ok, and is asked once per 5 s', async () => {
    let calls = 0; let clock = 0;
    const dead = createHealthCheck(async () => { calls += 1; throw new Error('down'); }, () => clock);
    assert.equal(await dead(), false);
    assert.equal(await dead(), false);
    assert.equal(calls, 1);
    clock = 5001;
    await dead();
    assert.equal(calls, 2);
    const silent = createHealthCheck(() => new Promise(() => {}));
    assert.equal(await silent(), false);
  });

  test('a request that meets a dead database gets 503; a bug stays 500', async () => {
    const fail = (err: object) => {
      const a = express();
      a.get('/', asyncHandler(async () => { throw Object.assign(new Error('x'), err); }));
      a.use(errorHandler);
      return request(a).get('/');
    };
    assert.equal((await fail({ code: 'ECONNREFUSED' })).status, 503);
    assert.equal((await fail({ code: 'ER_PARSE_ERROR' })).status, 500);
    assert.equal((await fail({})).status, 500);
    assert.equal(isDbDown({ code: 'ENOENT', syscall: 'open' }), false);
    assert.equal(isDbDown({ code: 'ENOENT', syscall: 'connect' }), true);
  });
});

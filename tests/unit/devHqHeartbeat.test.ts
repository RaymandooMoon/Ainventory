import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { registerDevHqRoutes } from '../../server/devHqRouter.js';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';
import { ensureScaleGuardTables } from '../../server/rateLimitStore.js';

const token = randomUUID();

// Dispatch through Express in-process so these checks don't require a listening socket.
function request<T>(router: express.Router, url: string, body?: object): Promise<T> {
  return new Promise((resolve, reject) => {
    const headers = { 'x-agent-telemetry-token': token, 'x-office-api-key': token };
    const req = { method: body ? 'POST' : 'GET', url, headers, body };
    const res = {
      setHeader() {},
      status(code: number) {
        if (code >= 400) reject(new Error(`Request to ${url} failed with ${code}`));
        return this;
      },
      json: resolve,
    };
    router(req as unknown as express.Request, res as unknown as express.Response, reject);
  });
}

test('HEARTBEAT renews Dev HQ activity without repeating starts or reopening completed sessions', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-hq-heartbeat-'));
  const { db, closeAndFlush } = await createDatabaseAdapter({
    dbPath: path.join(dir, 'test.db'), forceSqlJs: true,
  });
  t.after(async () => {
    await closeAndFlush();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await ensureScaleGuardTables(db);
  const router = express.Router();
  registerDevHqRoutes(router, { db, env: { DEV_HQ_AGENT_TELEMETRY_TOKEN: token } });
  const sessionId = 'heartbeat-test';
  const pulse = (action: string, ttlSec = 30) => request(router, '/dev-hq/agent-telemetry', {
    sessionId, action, ttlSec, actorIds: ['exec-cto'],
    titlePublicKo: '갱신 테스트', titlePublicEn: 'Renewal test', detailEn: action,
  });
  const session = () => db.prepare('SELECT * FROM dev_hq_live_sessions WHERE session_id = ?').get(sessionId);

  await pulse('START');
  const started = await session();
  await pulse('HEARTBEAT', 60);
  await pulse('HEARTBEAT', 90);
  const renewed = await session();
  assert.equal(renewed.status, 'ACTIVE');
  assert.ok(renewed.expires_at_ms > started.expires_at_ms);
  assert.equal(renewed.expires_at_ms - renewed.updated_at_ms, 90000);
  assert.equal(renewed.detail_chairman_en, 'HEARTBEAT');
  const messages = await db.prepare('SELECT body_ko, body_en FROM dev_hq_ain_talk_messages').all();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].body_ko, '갱신 테스트 작업을 시작했습니다.');
  assert.equal(messages[0].body_en, 'Started: Renewal test');

  await pulse('COMPLETE');
  await pulse('HEARTBEAT');
  assert.equal((await session()).status, 'COMPLETED');
});

test('office-platform HEARTBEAT refreshes integration without another event or audit entry', async () => {
  const router = createOfficePlatformRouter({ apiKey: token, env: {} });
  const tenant = '/tenants/invtry-hq';
  const state = () => request<{
    events: unknown[];
    audit: unknown[];
    integrations: { antigravity: { summary: string } };
  }>(router, `${tenant}/state`);
  const pulse = (phase: string) => request(router, `${tenant}/adapters/agent-tool`, {
    source: 'antigravity', phase, title: phase,
  });
  await pulse('START');
  const before = await state();
  await pulse('HEARTBEAT');
  const after = await state();
  assert.equal(after.integrations.antigravity.summary, 'HEARTBEAT');
  assert.deepEqual(after.events, before.events);
  assert.deepEqual(after.audit, before.audit);
});

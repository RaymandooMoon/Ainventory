// [UPM-HQ-01] Chairman-only dry-run preview of the HQ data-retention purge
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { ensureDevHqTables } from '../../server/devHqRouter.js';
import { ensureHqSchema } from '../../server/hq/hqSchema.js';
import { registerHqRetentionPreviewRoute } from '../../server/devHqRetentionPreview.js';
import { ensureScaleGuardTables } from '../../server/rateLimitStore.js';

type Json = Record<string, any>;
type SessionUser = {
  id?: number;
  email: string;
  role: string;
  auth_provider?: string;
};

const DAY_MS = 86_400_000;
const CHAIRMAN_EMAIL = 'chair@example.com';
const CHAIRMAN_TOKEN = ['test', 'devhq', 'chairman', 'retention', 'preview', 'token'].join('_');
const ROUTE_PATH = '/api/dev-hq/hq-retention/dry-run';

let tmpDir = '';
let db: any = null;
let closeAndFlush: (() => void) | undefined;
let server: http.Server | null = null;
let baseUrl = '';
let sessionUser: SessionUser | null = null;

async function countAllTables() {
  const count = async (table: string) => {
    const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get();
    return Number(row?.n || 0);
  };
  return {
    hq_audit_log: await count('hq_audit_log'),
    hq_usage_daily: await count('hq_usage_daily'),
    hq_approvals: await count('hq_approvals'),
    hq_agent_work_log: await count('hq_agent_work_log'),
    hq_sessions: await count('hq_sessions'),
  };
}

async function seedFixture(now: number) {
  const iso = (daysAgo: number) => new Date(now - daysAgo * DAY_MS).toISOString();
  const day = (daysAgo: number) => iso(daysAgo).slice(0, 10);

  await db
    .prepare(
      `INSERT INTO hq_entitlements
       (workspace_id, plan, max_agents, appearance_change, appearance_rechoose_remaining, gemini_brief_daily, retention_days, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run('ws_a', 'beta', 4, 1, 1, 3, 7, new Date(now).toISOString());

  const audit = db.prepare(
    'INSERT INTO hq_audit_log (id, workspace_id, actor, action, meta_json, at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  await audit.run('aud_old', 'ws_a', 'a1', 'approval.request', '{}', iso(10));
  await audit.run('aud_new', 'ws_a', 'a1', 'approval.request', '{}', iso(1));
  await audit.run('aud_sys_old', null, 'system', 'account.deleted', '{}', iso(120));
  await audit.run('aud_sys_recent', null, 'system', 'account.deleted', '{}', iso(30));

  const usage = db.prepare(
    'INSERT INTO hq_usage_daily (workspace_id, agent_id, day, source, updated_at) VALUES (?, ?, ?, ?, ?)',
  );
  await usage.run('ws_a', 'a1', day(10), 'self_report', iso(10));
  await usage.run('ws_a', 'a1', day(1), 'self_report', iso(1));

  const approval = db.prepare(
    'INSERT INTO hq_approvals (id, workspace_id, agent_id, title, status, created_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  await approval.run('apr_old_done', 'ws_a', 'a1', 'old decision', 'approved', iso(12), iso(11));
  await approval.run('apr_recent_pending', 'ws_a', 'a1', 'recent pending', 'pending', iso(2), null);

  const session = db.prepare(
    'INSERT INTO hq_sessions (token_hash, user_id, created_at, expires_at_ms) VALUES (?, ?, ?, ?)',
  );
  await session.run('sess_expired', 'u1', iso(40), now - 60_000);
  await session.run('sess_live', 'u1', iso(1), now + DAY_MS);
}

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-retention-preview-'));
  const handle = await createDatabaseAdapter({
    databaseUrl: '',
    dbPath: path.join(tmpDir, 'hq-preview.db'),
  });
  db = handle.db;
  closeAndFlush = handle.closeAndFlush;

  await ensureHqSchema(db);
  await ensureDevHqTables(db);
  await ensureScaleGuardTables(db);
  await seedFixture(Date.now());

  const app = express();
  const router = express.Router();
  registerHqRetentionPreviewRoute(router, {
    db,
    env: {
      NODE_ENV: 'test',
      CHAIRMAN_EMAIL,
      DEV_HQ_CHAIRMAN_TOKEN: CHAIRMAN_TOKEN,
    },
    resolveOptionalSessionUser: async () => sessionUser,
  });
  app.use('/api', router);

  const srv = http.createServer(app);
  server = srv;
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  const srv = server;
  if (srv) {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  closeAndFlush?.();
  if (tmpDir) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[UPM-HQ-01] rejects anonymous, non-admin, demo-admin, and wrong-token callers with 403 without touching rows', async () => {
  const beforeCounts = await countAllTables();
  try {
    sessionUser = null;
    const anon = await fetch(`${baseUrl}${ROUTE_PATH}`);
    assert.equal(anon.status, 403);
    assert.deepEqual(await anon.json(), { ok: false, error: 'DEV_HQ_CHAIRMAN_REQUIRED' });

    sessionUser = { id: 2, email: 'member@example.com', role: 'user' };
    const member = await fetch(`${baseUrl}${ROUTE_PATH}`);
    assert.equal(member.status, 403);
    assert.deepEqual(await member.json(), { ok: false, error: 'DEV_HQ_CHAIRMAN_REQUIRED' });

    sessionUser = { role: 'admin', auth_provider: 'sample_demo', email: 'demo@example.com' };
    const demoAdmin = await fetch(`${baseUrl}${ROUTE_PATH}`);
    assert.equal(demoAdmin.status, 403);
    assert.deepEqual(await demoAdmin.json(), { ok: false, error: 'DEV_HQ_CHAIRMAN_REQUIRED' });

    sessionUser = null;
    const wrongToken = await fetch(`${baseUrl}${ROUTE_PATH}`, {
      headers: { 'X-Chairman-Token': ['wrong', 'chairman', 'token', 'value', '0000'].join('_') },
    });
    assert.equal(wrongToken.status, 403);
    assert.deepEqual(await wrongToken.json(), { ok: false, error: 'DEV_HQ_CHAIRMAN_REQUIRED' });

    const afterCounts = await countAllTables();
    assert.deepEqual(afterCounts, beforeCounts);
  } finally {
    sessionUser = null;
  }
});

test('[UPM-HQ-01] chairman session gets dry-run counts, cutoffs, and no-store header', async () => {
  try {
    sessionUser = { email: CHAIRMAN_EMAIL, role: 'user' };
    const res = await fetch(`${baseUrl}${ROUTE_PATH}`);
    assert.equal(res.status, 200);
    assert.match(String(res.headers.get('cache-control') || ''), /no-store/i);

    const body = (await res.json()) as Json;
    assert.equal(body.ok, true);
    assert.equal(body.dryRun, true);
    assert.deepEqual(body.buckets, {
      auditRows: 1,
      usageRows: 1,
      approvalRows: 1,
      systemAuditRows: 1,
      workLogRows: 0,
      sessionRows: 1,
    });
    assert.equal(body.totalRows, 5);
    assert.ok(Array.isArray(body.categories) && body.categories.length > 0);

    for (const cat of body.categories as Array<Record<string, unknown>>) {
      assert.equal(typeof cat.cutoff, 'string');
      assert.ok((cat.cutoff as string).length > 0);
      assert.equal(typeof cat.rows, 'number');
    }

    const auditCat = (body.categories as Array<Record<string, any>>).find(
      (c) => c.bucket === 'auditRows',
    );
    assert.ok(auditCat);
    const generatedMs = Date.parse(String(body.generatedAt));
    const auditCutoffMs = Date.parse(String(auditCat.cutoff));
    assert.ok(
      Math.abs(auditCutoffMs - (generatedMs - 7 * DAY_MS)) <= 60_000,
      'audit cutoff should be ~7 days before generatedAt',
    );
  } finally {
    sessionUser = null;
  }
});

test('[UPM-HQ-01] repeated dry runs delete nothing via session or X-Chairman-Token and stay deterministic', async () => {
  const beforeCounts = await countAllTables();
  try {
    sessionUser = { email: CHAIRMAN_EMAIL, role: 'user' };
    const firstRes = await fetch(`${baseUrl}${ROUTE_PATH}`);
    assert.equal(firstRes.status, 200);
    const first = (await firstRes.json()) as Json;

    const secondRes = await fetch(`${baseUrl}${ROUTE_PATH}`);
    assert.equal(secondRes.status, 200);
    const second = (await secondRes.json()) as Json;

    sessionUser = null;
    const thirdRes = await fetch(`${baseUrl}${ROUTE_PATH}`, {
      headers: { 'X-Chairman-Token': CHAIRMAN_TOKEN },
    });
    assert.equal(thirdRes.status, 200);
    const third = (await thirdRes.json()) as Json;
    assert.equal(third.ok, true);
    assert.equal(third.dryRun, true);
    assert.equal(third.totalRows, 5);

    const afterCounts = await countAllTables();
    assert.deepEqual(afterCounts, beforeCounts);

    assert.deepEqual(second.buckets, first.buckets);
    assert.equal(second.totalRows, first.totalRows);
    assert.equal(second.workspaces, first.workspaces);
    const stableCategories = (payload: Json) =>
      (payload.categories as Array<Record<string, unknown>>).map(
        ({ bucket, table, rows, rules }) => ({ bucket, table, rows, rules }),
      );
    assert.deepEqual(stableCategories(second), stableCategories(first));
  } finally {
    sessionUser = null;
  }
});

test('[UPM-HQ-01] POST and DELETE to the dry-run endpoint are not handled (404)', async () => {
  try {
    sessionUser = { email: CHAIRMAN_EMAIL, role: 'user' };
    const postRes = await fetch(`${baseUrl}${ROUTE_PATH}`, { method: 'POST' });
    assert.equal(postRes.status, 404);

    const delRes = await fetch(`${baseUrl}${ROUTE_PATH}`, { method: 'DELETE' });
    assert.equal(delRes.status, 404);
  } finally {
    sessionUser = null;
  }
});

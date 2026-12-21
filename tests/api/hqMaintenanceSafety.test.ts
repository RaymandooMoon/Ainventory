// [UPM-HQ-01] HQ retention safety: dry run counts exactly what a real run deletes, failures answer 500 and alert once
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { registerHqMaintenanceRoutes } from '../../server/hq/hqMaintenance.js';
import { HQ_MAINTENANCE_REMINDER_MS, decideMaintenanceAlert, recordMaintenanceOutcome } from '../../server/hq/hqMaintenanceAlerts.js';
import { purgeExpiredHqData, retentionDays } from '../../server/hq/hqRetention.js';
import { ensureHqSchema } from '../../server/hq/hqSchema.js';
import { HQ_TEST_ENV, hqClient, startHqServer } from './hqTestHarness.ts';
import type { Json } from './hqTestHarness.ts';

const OPS_TOKEN = ['hq', 'maintenance', 'safety', 'token'].join('-');
const DAY_MS = 86_400_000;

async function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-maint-'));
  const handle = await createDatabaseAdapter({ databaseUrl: '', dbPath: path.join(dir, 'hq.db') });
  await ensureHqSchema(handle.db);
  return {
    db: handle.db as any,
    close: () => {
      handle.closeAndFlush?.();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function seed(db: any, workspaceId: string, now: number) {
  const iso = (days: number) => new Date(now - days * DAY_MS).toISOString();
  const audit = db.prepare('INSERT INTO hq_audit_log (id, workspace_id, actor, action, meta_json, at) VALUES (?, ?, ?, ?, ?, ?)');
  await audit.run('old', workspaceId, 'a', 'approval.request', '{}', iso(10));
  await audit.run('edge_inside', workspaceId, 'a', 'approval.request', '{}', iso(6.9));
  await audit.run('fresh', workspaceId, 'a', 'approval.request', '{}', iso(1));
  const approval = db.prepare('INSERT INTO hq_approvals (id, workspace_id, agent_id, title, status, created_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  await approval.run('apr_old', workspaceId, 'a', 't', 'approved', iso(12), iso(11));
  await approval.run('apr_decided_recently', workspaceId, 'a', 't', 'approved', iso(30), iso(2));
}

test('[UPM-HQ-01] a dry run counts the same rows a real run deletes and deletes none of them', async () => {
  const { db, close } = await tempDb();
  try {
    const now = Date.now();
    await db
      .prepare('INSERT INTO hq_entitlements (workspace_id, plan, max_agents, appearance_change, appearance_rechoose_remaining, gemini_brief_daily, retention_days, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('ws_a', 'beta', 6, 1, 1, 5, 7, new Date(now).toISOString());
    await seed(db, 'ws_a', now);
    const before = await db.prepare('SELECT COUNT(*) AS n FROM hq_audit_log').get();
    const dry = await purgeExpiredHqData(db, new Date(now), { dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.auditRows, 1);
    assert.equal(dry.approvalRows, 1);
    const after = await db.prepare('SELECT COUNT(*) AS n FROM hq_audit_log').get();
    assert.equal(Number(after.n), Number(before.n), 'dry run deletes nothing');

    const real = await purgeExpiredHqData(db, new Date(now));
    assert.equal(real.dryRun, false);
    assert.deepEqual({ ...real, dryRun: true }, dry, 'the real run removes exactly what the dry run counted');
    const kept = (await db.prepare('SELECT id FROM hq_audit_log ORDER BY id').all()).map((r: { id: string }) => r.id);
    assert.deepEqual(kept, ['edge_inside', 'fresh'], 'rows still inside the retention window survive');
    const approvals = (await db.prepare('SELECT id FROM hq_approvals').all()).map((r: { id: string }) => r.id);
    assert.deepEqual(approvals, ['apr_decided_recently'], 'a decision made recently restarts the clock');
  } finally {
    close();
  }
});

test('[UPM-HQ-01] a broken retention_days never widens the purge to everything', () => {
  for (const bad of [0, -3, 'abc', null, undefined, Number.NaN, 0.5]) assert.equal(retentionDays(bad), 7, String(bad));
  assert.equal(retentionDays(30), 30);
});

test('[UPM-HQ-01] POST /internal/maintenance {dryRun:true} reports counts, keeps rows and skips the usage pass', async () => {
  const hq = await startHqServer({ ...HQ_TEST_ENV, OPS_CRON_TOKEN: OPS_TOKEN });
  try {
    const login = await hqClient(hq.base)('POST', '/auth/mock', { provider: 'github', subject: 'owner', email: 'owner@example.com' });
    const workspaceId = String(login.json.workspace.id);
    await seed(hq.db, workspaceId, Date.now());
    const res = await fetch(`${hq.base}/internal/maintenance`, {
      method: 'POST',
      headers: { 'x-ops-token': OPS_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ dryRun: true }),
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as Json;
    assert.equal(json.dryRun, true);
    assert.deepEqual(json.tasks, ['retention']);
    assert.equal(json.usage, undefined);
    assert.equal(json.retention.auditRows, 1);
    const left = await hq.db.prepare("SELECT COUNT(*) AS n FROM hq_audit_log WHERE id = 'old'").get();
    assert.equal(Number(left.n), 1);
    const state = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_maintenance_state').get();
    assert.equal(Number(state.n), 0, 'a dry run records no alert state');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] a failing task answers 500 with its error code and goes to the alert recorder', async () => {
  const brokenDb = {
    exec: async () => {
      throw Object.assign(new Error('db down'), { code: 'DB_UNAVAILABLE' });
    },
    prepare: () => {
      throw new Error('unreachable');
    },
  };
  const recorded: unknown[] = [];
  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerHqMaintenanceRoutes(router, {
    db: brokenDb,
    env: {},
    fetchImpl: undefined,
    authenticate: async () => ({ ok: true }),
    recordOutcome: async (_db: unknown, result: unknown) => {
      recorded.push(result);
      return [{ task: 'retention', sent: 'alert', delivered: false }];
    },
  });
  app.use(router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/internal/maintenance`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tasks: ['retention'] }),
    });
    assert.equal(res.status, 500, 'Cloud Scheduler must see the run as failed');
    const json = (await res.json()) as Json;
    assert.equal(json.ok, false);
    assert.deepEqual(json.retention, { ok: false, error: 'DB_UNAVAILABLE', task: 'retention' });
    assert.equal(json.alerts[0].sent, 'alert');
    assert.equal(recorded.length, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[UPM-HQ-01] alert decisions: first failure alerts, repeats wait 6 hours, first success sends recovery', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  assert.equal(decideMaintenanceAlert(null, { ok: true }, now), null);
  assert.equal(decideMaintenanceAlert(null, { ok: false }, now), 'alert');
  const recent = { failing_since: '2026-12-21T11:00:00Z', last_alert_at: '2026-12-21T11:00:00Z' };
  assert.equal(decideMaintenanceAlert(recent, { ok: false }, now), null);
  const stale = { failing_since: '2026-12-21T05:00:00Z', last_alert_at: new Date(now.getTime() - HQ_MAINTENANCE_REMINDER_MS).toISOString() };
  assert.equal(decideMaintenanceAlert(stale, { ok: false }, now), 'reminder');
  assert.equal(decideMaintenanceAlert(recent, { ok: true }, now), 'recovery');
});

test('[UPM-HQ-01] recordMaintenanceOutcome mails once per failure streak, then a recovery, without row contents', async () => {
  const { db, close } = await tempDb();
  const mails: Array<Record<string, string>> = [];
  const deliver = async (mail: Record<string, string>) => {
    mails.push(mail);
    return { sent: true };
  };
  const quiet = { error: () => {} };
  const env = { RESEND_API_KEY: 'test-only', HQ_OPS_ALERT_EMAIL: 'ops@example.com' };
  try {
    const t0 = new Date('2026-12-21T00:00:00Z');
    const fail = { retention: { ok: false, error: 'DB_UNAVAILABLE', task: 'retention' } };
    const first = await recordMaintenanceOutcome(db, fail, { env, now: t0, deliver, logger: quiet });
    assert.deepEqual(first, [{ task: 'retention', sent: 'alert', delivered: true }]);
    const again = await recordMaintenanceOutcome(db, fail, { env, now: new Date(t0.getTime() + 15 * 60_000), deliver, logger: quiet });
    assert.deepEqual(again, [], 'the next 15-minute run stays quiet');
    const state = await db.prepare("SELECT failing_since FROM hq_maintenance_state WHERE task = 'retention'").get();
    assert.equal(state.failing_since, t0.toISOString(), 'the streak keeps its start time');
    const back = await recordMaintenanceOutcome(db, { retention: { ok: true, auditRows: 3 } }, { env, now: new Date(t0.getTime() + 30 * 60_000), deliver, logger: quiet });
    assert.deepEqual(back, [{ task: 'retention', sent: 'recovery', delivered: true }]);
    assert.equal(mails.length, 2);
    assert.equal(mails[0].toEmail, 'ops@example.com');
    assert.match(mails[0].subject, /보관 기간 정리/);
    assert.match(mails[0].text, /DB_UNAVAILABLE/);
    const cleared = await db.prepare("SELECT failing_since FROM hq_maintenance_state WHERE task = 'retention'").get();
    assert.equal(cleared.failing_since, null);
  } finally {
    close();
  }
});

test('[UPM-HQ-01] a mail outage never turns into a thrown error', async () => {
  const { db, close } = await tempDb();
  try {
    const sent = await recordMaintenanceOutcome(db, { usage: { ok: false, error: 'TASK_FAILED' } }, {
      env: {},
      deliver: async () => {
        throw new Error('smtp down');
      },
      logger: { error: () => {} },
    });
    assert.deepEqual(sent, [{ task: 'usage', sent: 'alert', delivered: false }]);
  } finally {
    close();
  }
});

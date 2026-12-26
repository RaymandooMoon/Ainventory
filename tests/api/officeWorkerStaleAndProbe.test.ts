// [UPM-OPS-06] Stale dev job expiry notice and live-probe worker status preservation
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import express from 'express';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { runLiveInfrastructureProbe } from '../../server/officePlatformAdapters.js';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';

function startBridgeServer(routerOptions: Record<string, unknown>): Promise<{ server: http.Server; baseUrl: string }> {
  const app = express();
  app.use('/api/office-platform/v1', createOfficePlatformRouter(routerOptions));
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}/api/office-platform/v1` });
    });
  });
}

test('[UPM-OPS-06] Stale queued dev jobs notify AIN Talk and mark linked command failed when worker reconnects', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainvtry-worker-stale-'));
  const dbPath = path.join(tmpDir, 'stale.sqlite');
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath, forceSqlJs: true });
  const workerToken = crypto.randomBytes(24).toString('hex');
  const officeApiKey = crypto.randomBytes(24).toString('hex');

  const { server, baseUrl } = await startBridgeServer({
    db,
    apiKey: officeApiKey,
    workerToken,
    env: { OFFICE_PLATFORM_DISABLE_LIVE_PROBE: '1' },
    failClosedInProduction: true,
    resolveOperatorSession: async (req: { headers?: Record<string, string> }) => ({
      ok: req.headers?.['x-test-chairman'] === '1',
      actor: 'chairman',
    }),
  });
  try {
    const cmdJson = (await (
      await fetch(`${baseUrl}/tenants/invtry-hq/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-chairman': '1' },
        body: JSON.stringify({ kind: 'message', agentId: 'exec-cto', note: '/build 오래된 개발 지시', awaitBrief: true }),
      })
    ).json()) as { command: { id: string; workerJobId: string } };
    assert.ok(cmdJson.command.workerJobId);

    const oldMs = Date.now() - 31 * 60_000;
    await db
      .prepare('UPDATE office_platform_worker_jobs SET created_at_ms = ? WHERE id = ?')
      .run(oldMs, cmdJson.command.workerJobId);

    const claimJson = (await (
      await fetch(`${baseUrl}/tenants/invtry-hq/worker/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
        body: JSON.stringify({ workerId: 'w-late' }),
      })
    ).json()) as { job: unknown };
    assert.equal(claimJson.job, null);

    const stateJson = (await (
      await fetch(`${baseUrl}/tenants/invtry-hq/state`, { headers: { 'x-test-chairman': '1' } })
    ).json()) as { commands: Array<{ id: string; status: string; ackResult: string | null }> };
    const linked = stateJson.commands.find((c) => c.id === cmdJson.command.id);
    assert.equal(linked?.status, 'failed');
    assert.match(String(linked?.ackResult || ''), /만료|취소/);

    const msgsJson = (await (
      await fetch(`${baseUrl}/tenants/invtry-hq/ain-talk/messages`, { headers: { 'x-test-chairman': '1' } })
    ).json()) as { messages: Array<{ workerJobId?: string; workerPhase?: string; bodyKo?: string }> };
    const notice = msgsJson.messages.find(
      (m) => m.workerJobId === cmdJson.command.workerJobId && m.workerPhase === 'cancelled'
    );
    assert.ok(notice);
    assert.match(String(notice.bodyKo || ''), /자동으로 취소됐어요/);
  } finally {
    server.close();
    closeAndFlush();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[UPM-OPS-06] live-probe preserves online OAuth worker status across mounts and resets when offline', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainvtry-worker-probe-'));
  const dbPath = path.join(tmpDir, 'probe.sqlite');
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath, forceSqlJs: true });
  const workerToken = crypto.randomBytes(24).toString('hex');
  const officeApiKey = crypto.randomBytes(24).toString('hex');
  const env = { OFFICE_PLATFORM_DISABLE_LIVE_PROBE: '1' };

  const { server: s1, baseUrl: u1 } = await startBridgeServer({
    db,
    apiKey: officeApiKey,
    workerToken,
    env,
    failClosedInProduction: true,
  });
  try {
    await fetch(`${u1}/tenants/invtry-hq/worker/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
      body: JSON.stringify({
        workerId: 'w-hb',
        hostLabel: 'GCP Seoul OAuth',
        engines: { opencode: { loggedIn: true, tier: 'GREEN' }, claude: { loggedIn: true, tier: 'GREEN' } },
      }),
    });

    const probe1 = (await (
      await fetch(`${u1}/tenants/invtry-hq/telemetry/live-probe`, {
        method: 'POST',
        headers: { 'x-office-api-key': officeApiKey },
      })
    ).json()) as { integrations: { antigravity: { status: string; connection: string; metric: string } } };
    assert.equal(probe1.integrations.antigravity.status, 'active');
    assert.equal(probe1.integrations.antigravity.connection, 'ok');
    assert.match(probe1.integrations.antigravity.metric, /opencode:GREEN/);
  } finally {
    s1.close();
  }

  // Fresh instance after heartbeat becomes stale (>45s): probe must report unknown / 확인 전
  const oldMs = Date.now() - 60_000;
  await db
    .prepare('UPDATE office_platform_worker_heartbeats SET heartbeat_json = ?, updated_at_ms = ? WHERE tenant_id = ?')
    .run(
      JSON.stringify({
        workerId: 'w-hb',
        hostLabel: 'GCP Seoul OAuth',
        mode: 'subscription-oauth',
        activeJobId: null,
        autoMergeEnabled: false,
        engines: { opencode: { loggedIn: true, tier: 'GREEN' } },
        lastCrash: null,
        lastHeartbeatMs: oldMs,
        lastHeartbeatIso: new Date(oldMs).toISOString(),
      }),
      oldMs,
      'invtry-hq'
    );

  const { server: s2, baseUrl: u2 } = await startBridgeServer({
    db,
    apiKey: officeApiKey,
    workerToken,
    env,
    failClosedInProduction: true,
  });
  try {
    const probe2 = (await (
      await fetch(`${u2}/tenants/invtry-hq/telemetry/live-probe`, {
        method: 'POST',
        headers: { 'x-office-api-key': officeApiKey },
      })
    ).json()) as { integrations: { antigravity: { status: string; connection: string; metric: string } } };
    assert.equal(probe2.integrations.antigravity.status, 'unknown');
    assert.equal(probe2.integrations.antigravity.connection, 'unknown');
    assert.equal(probe2.integrations.antigravity.metric, '확인 전');
  } finally {
    s2.close();
    closeAndFlush();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[UPM-OPS-06] reading the bridge again and again does not keep a silent bridge active past 10 minutes', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 26, 9, 0) });
  const heardAtIso = new Date().toISOString();
  let card: Record<string, unknown> = {
    id: 'antigravity',
    status: 'active',
    connection: 'ok',
    connectionCheckedAtIso: heardAtIso,
    updatedAtIso: heardAtIso,
    summary: '연결됨',
    metric: 'OAuth LIVE',
  };
  const read = async () => {
    const updates = await runLiveInfrastructureProbe({
      env: { OFFICE_PLATFORM_DISABLE_LIVE_PROBE: '1' },
      tenantId: 'other-hq',
      githubRepo: 'other/repo',
      existingIntegrations: { antigravity: card },
    });
    card = { ...card, ...updates.antigravity };
  };

  for (let minute = 3; minute <= 9; minute += 3) {
    t.mock.timers.tick(3 * 60_000);
    await read();
    assert.equal(card.status, 'active', `${minute} minutes after the last sign of life`);
    assert.equal(card.connectionCheckedAtIso, heardAtIso, 'a read is no new evidence');
    assert.equal(card.updatedAtIso, new Date().toISOString());
  }
  t.mock.timers.tick(2 * 60_000);
  await read();
  assert.equal(card.status, 'unknown');
  assert.equal(card.connection, 'unknown');
  assert.equal(card.connectionCheckedAtIso, null);

  // An active card without any evidence time is not believed either.
  card = { ...card, status: 'active', connection: 'ok', connectionCheckedAtIso: null, updatedAtIso: new Date().toISOString() };
  await read();
  assert.equal(card.status, 'unknown');
});

// [UPM-OPS-06] Regression tests for pack cache reload, failed approval merge, read-only live-probe, and outboundDispatch status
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
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';

function startTestServer(routerOptions: Record<string, unknown>): Promise<{ server: http.Server; baseUrl: string }> {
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

test('[UPM-OPS-06] Pack cache reloads rotated credentials and deleted rows across server instances', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-plat-pack-rot-'));
  const dbPath = path.join(tmpDir, 'rot.sqlite');
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath, forceSqlJs: true });
  const adminApiKey = crypto.randomBytes(12).toString('hex');
  const acmePath = path.resolve(import.meta.dirname, '../../public/office-packs/acme-ai-studio-pack.json');
  const basePack = JSON.parse(fs.readFileSync(acmePath, 'utf8'));
  const makePack = (brandName: string) => ({
    ...basePack,
    packId: 'rot-co-v1',
    tenant: { ...basePack.tenant, tenantId: 'rot-co', brandName, githubRepo: 'rot-co/app', probeUrl: 'https://rot-co.example/' },
  });

  const opts = { db, dbDialect: 'sqlite', apiKey: adminApiKey, failClosedInProduction: true };
  const [{ server: sA, baseUrl: uA }, { server: sB, baseUrl: uB }] = await Promise.all([
    startTestServer(opts),
    startTestServer(opts),
  ]);
  try {
    const pub1 = (await (
      await fetch(`${uA}/tenants/rot-co/pack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-office-api-key': adminApiKey },
        body: JSON.stringify({ pack: makePack('OLD CO'), issueTenantCredentials: true }),
      })
    ).json()) as { issuedCredentials: { apiKey: string; readToken: string } };
    const k1 = pub1.issuedCredentials.apiKey;
    const r1 = pub1.issuedCredentials.readToken;

    const read1 = await fetch(`${uB}/tenants/rot-co/pack`, { headers: { 'x-office-read-token': r1 } });
    assert.equal(read1.status, 200);
    assert.equal(((await read1.json()) as { pack: { tenant: { brandName: string } } }).pack.tenant.brandName, 'OLD CO');

    const pub2 = (await (
      await fetch(`${uA}/tenants/rot-co/pack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-office-api-key': adminApiKey },
        body: JSON.stringify({ pack: makePack('NEW CO'), issueTenantCredentials: true }),
      })
    ).json()) as { issuedCredentials: { apiKey: string; readToken: string } };
    const k2 = pub2.issuedCredentials.apiKey;
    const r2 = pub2.issuedCredentials.readToken;

    assert.equal((await fetch(`${uB}/tenants/rot-co/pack`, { headers: { 'x-office-read-token': r1 } })).status, 401);
    const read2 = await fetch(`${uB}/tenants/rot-co/pack`, { headers: { 'x-office-read-token': r2 } });
    assert.equal(read2.status, 200);
    assert.equal(((await read2.json()) as { pack: { tenant: { brandName: string } } }).pack.tenant.brandName, 'NEW CO');

    assert.equal(
      (
        await fetch(`${uB}/tenants/rot-co/events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-office-api-key': k1 },
          body: JSON.stringify({ agentId: 'exec-ops', action: 'WORKING', title: 'revoked key' }),
        })
      ).status,
      401
    );
    assert.equal(
      (
        await fetch(`${uB}/tenants/rot-co/events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-office-api-key': k2 },
          body: JSON.stringify({ agentId: 'exec-ops', action: 'WORKING', title: 'new key' }),
        })
      ).status,
      202
    );

    await db.prepare('DELETE FROM office_platform_packs WHERE tenant_id = ?').run('rot-co');
    assert.equal((await fetch(`${uB}/tenants/rot-co/pack`, { headers: { 'x-office-api-key': adminApiKey } })).status, 404);
  } finally {
    sA.close();
    sB.close();
    closeAndFlush();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[UPM-OPS-06] Failed approval execution status survives stale-cache merge from another instance', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-plat-merge-fail-'));
  const dbPath = path.join(tmpDir, 'merge.sqlite');
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath, forceSqlJs: true });
  const apiKey = crypto.randomBytes(12).toString('hex');
  const opts = { db, dbDialect: 'sqlite', apiKey, env: {} };
  const [{ server: sA, baseUrl: uA }, { server: sB, baseUrl: uB }] = await Promise.all([
    startTestServer(opts),
    startTestServer(opts),
  ]);
  try {
    const evJson = (await (
      await fetch(`${uA}/tenants/invtry-hq/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
        body: JSON.stringify({
          agentId: 'exec-cto',
          action: 'APPROVAL_REQUEST',
          sourceApp: 'github',
          actionType: 'github_merge',
          title: 'PR #88 merge fail test',
          meta: { repo: 'RaymandooMoon/Ainventory', pullNumber: 88 },
          requiresApproval: true,
        }),
      })
    ).json()) as { approval: { id: string } };
    const approvalId = evJson.approval.id;

    // Warm instance B cache while approval is still pending / executionStatus: null
    await fetch(`${uB}/tenants/invtry-hq/state`);

    const execFail = await fetch(`${uA}/tenants/invtry-hq/approvals/${approvalId}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(execFail.status, 422);

    const unrelated = await fetch(`${uB}/tenants/invtry-hq/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({ agentId: 'exec-ceo', action: 'WORKING', title: 'stale merge event' }),
    });
    assert.equal(unrelated.status, 202);

    const stateJson = (await (await fetch(`${uB}/tenants/invtry-hq/state`)).json()) as {
      approvals: Array<{ id: string; executionStatus: string | null; executionResult: { code?: string } | null }>;
    };
    const found = stateJson.approvals.find((a) => a.id === approvalId);
    assert.equal(found?.executionStatus, 'failed');
    assert.equal(found?.executionResult?.code, 'GITHUB_TOKEN_NOT_CONFIGURED');
  } finally {
    sA.close();
    sB.close();
    closeAndFlush();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[UPM-OPS-06] Read-only live-probe ignores caller targets and stores only the registered targets and no audit row', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-plat-probe-ro-'));
  const dbPath = path.join(tmpDir, 'probe-ro.sqlite');
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath, forceSqlJs: true });
  const adminApiKey = crypto.randomBytes(12).toString('hex');
  const acmePath = path.resolve(import.meta.dirname, '../../public/office-packs/acme-ai-studio-pack.json');
  const basePack = JSON.parse(fs.readFileSync(acmePath, 'utf8'));
  const requestedUrls: string[] = [];
  const mockFetch = async (url: string) => {
    requestedUrls.push(String(url));
    if (String(url).includes('/pulls')) return { ok: true, status: 200, headers: { get: () => null }, json: async () => [] };
    if (String(url).includes('/actions/runs')) return { ok: true, status: 200, json: async () => ({ workflow_runs: [] }) };
    return { ok: true, status: 200, headers: { get: () => null }, body: { cancel: async () => {} } };
  };

  const { server, baseUrl } = await startTestServer({
    db,
    dbDialect: 'sqlite',
    apiKey: adminApiKey,
    failClosedInProduction: true,
    fetchImpl: mockFetch,
  });
  try {
    const pubJson = (await (
      await fetch(`${baseUrl}/tenants/viewer-co/pack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-office-api-key': adminApiKey },
        body: JSON.stringify({
          pack: {
            ...basePack,
            packId: 'viewer-co-v1',
            tenant: { ...basePack.tenant, tenantId: 'viewer-co', brandName: 'VIEWER CO', githubRepo: 'viewer-co/app', probeUrl: 'https://viewer-co.example/' },
          },
          issueTenantCredentials: true,
        }),
      })
    ).json()) as { issuedCredentials: { readToken: string } };

    const probeRes = await fetch(`${baseUrl}/tenants/viewer-co/telemetry/live-probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-read-token': pubJson.issuedCredentials.readToken },
      body: JSON.stringify({
        githubRepo: 'evil-attacker/hijack',
        probeUrl: 'https://evil-attacker.example/',
        browserProbeUrl: 'https://evil-attacker.example/browser',
      }),
    });
    assert.equal(probeRes.status, 200);
    assert.equal(requestedUrls.some((u) => u.includes('evil-attacker')), false);
    assert.equal(requestedUrls.some((u) => u.includes('viewer-co/app')), true);

    const intJson = (await (
      await fetch(`${baseUrl}/tenants/viewer-co/integrations`, { headers: { 'x-office-api-key': adminApiKey } })
    ).json()) as { integrations: { github: { metric: string } } };
    assert.match(intJson.integrations.github.metric, /^PR 0/, 'the registered repository was checked');
    assert.doesNotMatch(JSON.stringify(intJson), /evil-attacker/);

    const stJson = (await (
      await fetch(`${baseUrl}/tenants/viewer-co/state`, { headers: { 'x-office-api-key': adminApiKey } })
    ).json()) as { audit: Array<{ action: string }> };
    assert.equal(stJson.audit.some((a) => a.action === 'INFRA_PROBE'), false);
  } finally {
    server.close();
    closeAndFlush();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[UPM-OPS-06] outboundDispatch reports HTTP 4xx/5xx/3xx and falsey dispatcher responses as failures', async () => {
  const apiKey = crypto.randomBytes(12).toString('hex');
  const origFetch = globalThis.fetch;
  const responses = [
    new Response('upstream error', { status: 502 }),
    new Response('', { status: 302 }),
    new Response('ok', { status: 200 }),
  ];
  let idx = 0;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === 'https://callback.example/hook') {
      const next = responses[idx] ?? new Response('unexpected', { status: 500 });
      idx += 1;
      return next;
    }
    return origFetch(input, init);
  }) as typeof fetch;

  const { server, baseUrl } = await startTestServer({ apiKey });
  try {
    const sendCb = async () =>
      (await (
        await fetch(`${baseUrl}/tenants/invtry-hq/commands`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
          body: JSON.stringify({
            kind: 'message',
            agentId: 'exec-cto',
            note: 'cb check',
            awaitBrief: true,
            callbackUrl: 'https://callback.example/hook',
          }),
        })
      ).json()) as { outboundDispatch: { attempted: boolean; ok: boolean; blockedReason: string | null } };

    assert.deepEqual((await sendCb()).outboundDispatch, { attempted: true, ok: false, blockedReason: 'HTTP_502' });
    assert.deepEqual((await sendCb()).outboundDispatch, { attempted: true, ok: false, blockedReason: 'HTTP_302' });
    assert.deepEqual((await sendCb()).outboundDispatch, { attempted: true, ok: true, blockedReason: null });
  } finally {
    globalThis.fetch = origFetch;
    server.close();
  }

  let dispatchMode: 'obj-fail' | 'false' = 'obj-fail';
  const { server: s2, baseUrl: u2 } = await startTestServer({
    apiKey,
    outboundDispatcher: async () => (dispatchMode === 'obj-fail' ? { ok: false, status: 500 } : false),
  });
  try {
    const sendCustom = async () =>
      (await (
        await fetch(`${u2}/tenants/invtry-hq/commands`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
          body: JSON.stringify({
            kind: 'message',
            agentId: 'exec-cto',
            note: 'cb custom',
            awaitBrief: true,
            callbackUrl: 'https://callback.example/hook',
          }),
        })
      ).json()) as { outboundDispatch: { attempted: boolean; ok: boolean; blockedReason: string | null } };

    assert.deepEqual((await sendCustom()).outboundDispatch, { attempted: true, ok: false, blockedReason: 'HTTP_500' });
    dispatchMode = 'false';
    assert.deepEqual((await sendCustom()).outboundDispatch, { attempted: true, ok: false, blockedReason: 'DISPATCH_FAILED' });
  } finally {
    s2.close();
  }
});

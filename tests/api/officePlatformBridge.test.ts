// [UPM-OPS-06] White-Label Spatial AI HQ Platform Bridge v2.0 (CISA Fail-Closed, DB Persistence, Pull Command Bus & 6-System Adapters)
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import {
  createOfficePlatformRouter,
  isSafeOutboundCallbackUrl,
} from '../../server/officePlatformRouter.js';

interface BridgeTestOptions {
  db?: unknown;
  dbDialect?: string;
  apiKey?: string;
  hmacSecret?: string;
  readToken?: string;
  tenantTokens?: Record<string, string>;
  githubWebhookSecret?: string;
  cloudflareWebhookSecret?: string;
  gcpWebhookToken?: string;
  failClosedInProduction?: boolean;
  resolveOperatorSession?: (req: unknown) => Promise<{ ok: boolean; actor?: string }>;
  outboundDispatcher?: (url: string, payload: string, sig: string) => Promise<void>;
  fetchImpl?: (url: string, init?: unknown) => Promise<unknown>;
}

function startTestServer(routerOptions: BridgeTestOptions): Promise<{ server: http.Server; baseUrl: string }> {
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

test('[UPM-OPS-06] OfficePlatformBridge: SSRF guard blocks loopback, private RFC1918, metadata IPs, and non-HTTP schemes', () => {
  assert.equal(isSafeOutboundCallbackUrl('https://hooks.client-app.io/ai-callback'), true);
  assert.equal(isSafeOutboundCallbackUrl('http://127.0.0.1:8080/admin'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://localhost/internal'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://10.0.0.5/hook'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://192.168.1.2/hook'), false);
  assert.equal(isSafeOutboundCallbackUrl('file:///etc/passwd'), false);
});

test('[UPM-OPS-06] OfficePlatformBridge: CISA Fail-Closed production gate (503) and strict tenant read isolation (401)', async () => {
  // 1. Fail-Closed when production keys are unset and caller is not verified operator
  const { server: s1, baseUrl: url1 } = await startTestServer({
    failClosedInProduction: true,
    apiKey: '',
    hmacSecret: '',
  });
  try {
    const res = await fetch(`${url1}/tenants/invtry-hq/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: 'exec-cto', action: 'WORKING', title: 'Unauthed write' }),
    });
    assert.equal(res.status, 503);
    const body = (await res.json()) as { code: string };
    assert.equal(body.code, 'OFFICE_PLATFORM_KEYS_NOT_CONFIGURED');
  } finally {
    s1.close();
  }

  // 2. Strict tenant-scoped read isolation: Tenant A's token cannot read Tenant B's state!
  const tokenA = crypto.randomBytes(16).toString('hex');
  const tokenB = crypto.randomBytes(16).toString('hex');
  const { server: s2, baseUrl: url2 } = await startTestServer({
    failClosedInProduction: true,
    tenantTokens: { 'tenant-a': tokenA, 'tenant-b': tokenB },
  });
  try {
    const noTok = await fetch(`${url2}/tenants/tenant-a/state`);
    assert.equal(noTok.status, 401);

    const crossTenant = await fetch(`${url2}/tenants/tenant-a/state`, {
      headers: { 'x-office-read-token': tokenB },
    });
    assert.equal(crossTenant.status, 401);

    const validTenant = await fetch(`${url2}/tenants/tenant-a/state`, {
      headers: { 'x-office-read-token': tokenA },
    });
    assert.equal(validTenant.status, 200);
  } finally {
    s2.close();
  }
});

test('[UPM-OPS-06] OfficePlatformBridge: HMAC-SHA256 webhook, 8 Native MCP tools, Pull Command Queue round-trip, and Outbound Callback', async () => {
  const testSecret = crypto.randomBytes(16).toString('hex');
  const testApiKey = crypto.randomBytes(12).toString('hex');
  const dispatched: { url: string; payload: unknown; sig: string }[] = [];

  const { server, baseUrl } = await startTestServer({
    apiKey: testApiKey,
    hmacSecret: testSecret,
    outboundDispatcher: async (url: string, payload: string, sig: string) => {
      dispatched.push({ url, payload: JSON.parse(payload), sig });
    },
  });

  try {
    const hRes = await fetch(`${baseUrl}/health`);
    assert.equal(hRes.status, 200);
    const health = (await hRes.json()) as { ok: boolean; protocols: string[]; mcpToolsCount: number };
    assert.equal(health.ok, true);
    assert.ok(health.protocols.includes('mcp-jsonrpc-2.0'));
    assert.ok(health.protocols.includes('pull-command-bus-v1'));
    assert.equal(health.mcpToolsCount, 8);

    const badRes = await fetch(`${baseUrl}/tenants/acme-ai/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: 'exec-cto', action: 'WORKING', title: 'Bad call' }),
    });
    assert.equal(badRes.status, 401);

    // Valid API key but tampered HMAC signature must still be rejected (401)
    const badHmacRes = await fetch(`${baseUrl}/tenants/acme-ai/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-office-api-key': testApiKey,
        'x-office-signature': 'sha256=deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
      },
      body: JSON.stringify({ agentId: 'exec-cto', action: 'WORKING', title: 'Tampered HMAC' }),
    });
    assert.equal(badHmacRes.status, 401);

    const signedPost = (subPath: string, bodyObj: Record<string, unknown>) => {
      const raw = JSON.stringify(bodyObj);
      const sig = `sha256=${crypto.createHmac('sha256', testSecret).update(raw).digest('hex')}`;
      return fetch(`${baseUrl}${subPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-office-api-key': testApiKey,
          'x-office-signature': sig,
        },
        body: raw,
      });
    };

    const listRes = await signedPost('/tenants/acme-ai/mcp', {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    });
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as { result: { tools: { name: string }[] } };
    assert.equal(listJson.result.tools.length, 8);
    assert.ok(listJson.result.tools.some((t) => t.name === 'office_set_desk_props'));
    assert.ok(listJson.result.tools.some((t) => t.name === 'office_poll_commands'));
    assert.ok(listJson.result.tools.some((t) => t.name === 'office_ack_command'));

    // Place live desk props via MCP
    const propCallRes = await signedPost('/tenants/acme-ai/mcp', {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'office_set_desk_props',
        arguments: {
          agentId: 'exec-aro',
          title: '커피·노트·태블릿 배치',
          deskProps: { coffee: true, notebook: true, tablet: true, documents: false },
        },
      },
    });
    assert.equal(propCallRes.status, 200);

    // Request approval via MCP
    const callRes = await signedPost('/tenants/acme-ai/mcp', {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'office_request_approval',
        arguments: {
          agentId: 'exec-cto',
          sourceApp: 'github',
          title: 'Deploy v2.4 to production',
          callbackUrl: 'https://agent.acme.example/webhooks/approval',
        },
      },
    });
    assert.equal(callRes.status, 200);
    const callJson = (await callRes.json()) as { result: { content: { text: string }[] } };
    const parsedContent = JSON.parse(callJson.result.content[0].text) as { ok: boolean; approvalId: string };
    assert.equal(parsedContent.ok, true);
    assert.ok(parsedContent.approvalId);

    // Human approves -> outbound callback AND queued into Pull Command Bus
    const cmdRes = await signedPost('/tenants/acme-ai/commands', {
      kind: 'approve',
      approvalId: parsedContent.approvalId,
      note: 'Ship it!',
    });
    assert.equal(cmdRes.status, 200);
    const cmdJson = (await cmdRes.json()) as {
      approval: { status: string };
      command: { id: string; status: string };
      outboundDispatch: { ok: boolean };
    };
    assert.equal(cmdJson.approval.status, 'approved');
    assert.equal(cmdJson.outboundDispatch.ok, true);
    assert.equal(cmdJson.command.status, 'pending');
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].url, 'https://agent.acme.example/webhooks/approval');
    assert.ok(dispatched[0].sig.startsWith('sha256='));

    // Human sends direct natural-language command to local firewalled AI
    const directRes = await signedPost('/tenants/acme-ai/commands', {
      kind: 'message',
      agentId: 'exec-ceo',
      note: 'Q4 IR 마진표 업데이트 보고',
    });
    assert.equal(directRes.status, 200);
    const directJson = (await directRes.json()) as { command: { id: string } };

    // Firewalled local AI pulls pending commands via MCP `office_poll_commands`
    const pollRes = await signedPost('/tenants/acme-ai/mcp', {
      jsonrpc: '2.0',
      id: 20,
      method: 'tools/call',
      params: {
        name: 'office_poll_commands',
        arguments: { agentId: 'exec-ceo' },
      },
    });
    assert.equal(pollRes.status, 200);
    const pollJson = (await pollRes.json()) as { result: { content: { text: string }[] } };
    const polled = JSON.parse(pollJson.result.content[0].text) as { commands: { id: string; note: string }[] };
    assert.equal(polled.commands.length, 1);
    assert.equal(polled.commands[0].id, directJson.command.id);

    // Local AI acknowledges & completes the command via MCP `office_ack_command`
    const ackRes = await signedPost('/tenants/acme-ai/mcp', {
      jsonrpc: '2.0',
      id: 21,
      method: 'tools/call',
      params: {
        name: 'office_ack_command',
        arguments: {
          commandId: directJson.command.id,
          agentId: 'exec-ceo',
          status: 'completed',
          summary: 'Q4 IR 마진표 반영 완료',
        },
      },
    });
    assert.equal(ackRes.status, 200);

    const stRes = await fetch(`${baseUrl}/tenants/acme-ai/state`);
    const stJson = (await stRes.json()) as {
      events: { action: string; deskProps?: Record<string, boolean> }[];
      approvals: { status: string }[];
      commands: { id: string; status: string }[];
      audit: unknown[];
    };
    assert.equal(stJson.approvals[0].status, 'approved');
    assert.equal(stJson.commands.find((c) => c.id === directJson.command.id)?.status, 'completed');
    const propEvent = stJson.events.find((e) => e.action === 'DESK_PROPS');
    assert.deepEqual(propEvent?.deskProps, { coffee: true, notebook: true, tablet: true, documents: false });
    const approvalEvent = stJson.events.find((e) => e.action === 'APPROVAL_REQUEST');
    assert.equal(approvalEvent?.deskProps?.documents, true);
    assert.ok(stJson.audit.length >= 4);
  } finally {
    server.close();
  }
});

test('[UPM-OPS-06] OfficePlatformBridge: DB persistence across restarts + 6-System Live Adapters & Probe', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-plat-db-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath, forceSqlJs: true });

  const ghSecret = crypto.randomBytes(16).toString('hex');
  const cfSecret = crypto.randomBytes(16).toString('hex');
  const gcpToken = crypto.randomBytes(16).toString('hex');
  const apiKey = crypto.randomBytes(12).toString('hex');

  const mockFetch = async (url: string) => {
    if (url.includes('/pulls')) {
      return { ok: true, status: 200, json: async () => [{ number: 142, html_url: 'https://github.com/RaymandooMoon/Ainventory/pull/142' }] };
    }
    if (url.includes('/actions/runs')) {
      return { ok: true, status: 200, json: async () => ({ workflow_runs: [{ name: 'CI Build', status: 'completed', conclusion: 'success', html_url: 'https://github.com/RaymandooMoon/Ainventory/actions' }] }) };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: (k: string) => (k.toLowerCase() === 'cf-ray' ? '92ab12cd-ICN' : null) },
      json: async () => ({}),
    };
  };

  // Boot Server Instance #1
  const { server: s1, baseUrl: url1 } = await startTestServer({
    db,
    dbDialect: 'sqlite',
    apiKey,
    githubWebhookSecret: ghSecret,
    cloudflareWebhookSecret: cfSecret,
    gcpWebhookToken: gcpToken,
    fetchImpl: mockFetch,
  });

  try {
    // 0. Tampered adapter secrets without valid API key MUST be rejected with 401
    const badGh = await fetch(`${url1}/tenants/invtry-hq/adapters/github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': 'sha256=deadbeef' },
      body: JSON.stringify({ event: 'push' }),
    });
    assert.equal(badGh.status, 401);

    const badCf = await fetch(`${url1}/tenants/invtry-hq/adapters/cloudflare`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-webhook-auth': 'wrong-secret' },
      body: JSON.stringify({ alert_type: 'waf' }),
    });
    assert.equal(badCf.status, 401);

    // 1. GitHub PR Webhook (verified via X-Hub-Signature-256)
    const ghBody = JSON.stringify({
      action: 'opened',
      repository: { full_name: 'RaymandooMoon/Ainventory' },
      pull_request: { number: 142, title: 'Live Bridge v2', html_url: 'https://github.com/RaymandooMoon/Ainventory/pull/142', user: { login: 'RaymandooMoon' } },
    });
    const ghSig = `sha256=${crypto.createHmac('sha256', ghSecret).update(ghBody).digest('hex')}`;
    const ghRes = await fetch(`${url1}/tenants/invtry-hq/adapters/github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-github-event': 'pull_request', 'x-hub-signature-256': ghSig },
      body: ghBody,
    });
    assert.equal(ghRes.status, 202);
    const ghJson = (await ghRes.json()) as { approval?: { id: string } };
    assert.ok(ghJson.approval?.id);

    // 1b. Exercise explicit approval rejection flow (`kind: 'reject'`)
    const rejRes = await fetch(`${url1}/tenants/invtry-hq/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({ kind: 'reject', approvalId: ghJson.approval.id, note: '보안 재검토 필요' }),
    });
    assert.equal(rejRes.status, 200);
    const rejJson = (await rejRes.json()) as { approval: { status: string } };
    assert.equal(rejJson.approval.status, 'rejected');

    // 2. Cloudflare Notification Webhook
    const cfRes = await fetch(`${url1}/tenants/invtry-hq/adapters/cloudflare`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-webhook-auth': cfSecret },
      body: JSON.stringify({ alert_type: 'pages_deployment', text: 'Pages deployed OK' }),
    });
    assert.equal(cfRes.status, 202);

    // 3. GCP Cloud Monitoring Webhook
    const gcpRes = await fetch(`${url1}/tenants/invtry-hq/adapters/gcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-gcp-webhook-token': gcpToken },
      body: JSON.stringify({ incident: { state: 'open', policy_name: 'Cloud Run 5xx', summary: 'Spike detected' } }),
    });
    assert.equal(gcpRes.status, 202);

    // 4. Google Stitch & Gemini Browser Agent-Tool Telemetry
    for (const src of ['stitch', 'gemini-browser']) {
      const tRes = await fetch(`${url1}/tenants/invtry-hq/adapters/agent-tool`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
        body: JSON.stringify({ source: src, phase: 'COMPLETE', title: `${src} verified` }),
      });
      assert.equal(tRes.status, 202);
    }

    // 5. Run Live Infrastructure Probe & verify GET /integrations endpoint
    const probeRes = await fetch(`${url1}/tenants/invtry-hq/telemetry/live-probe`, { method: 'POST' });
    assert.equal(probeRes.status, 200);
    const probeJson = (await probeRes.json()) as { integrations: Record<string, { status: string; metric: string }> };
    assert.equal(probeJson.integrations.github.metric, 'PR 1 · CI OK');
    assert.ok(probeJson.integrations.cloudflare.metric.startsWith('HTTP 200'));
    assert.ok(probeJson.integrations.gcp.metric.includes('RSS '));

    const intRes = await fetch(`${url1}/tenants/invtry-hq/integrations`);
    assert.equal(intRes.status, 200);
    const intJson = (await intRes.json()) as { integrations: Record<string, { id: string }> };
    assert.equal(Object.keys(intJson.integrations).length, 6);

    // Queue a direct command and ack via REST POST /commands/:id/ack before simulated Cloud Run restart
    const qRes = await fetch(`${url1}/tenants/invtry-hq/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({ kind: 'message', agentId: 'exec-cto', note: '재기동 생존 명령 테스트' }),
    });
    const qJson = (await qRes.json()) as { command: { id: string } };
    const restAck = await fetch(`${url1}/tenants/invtry-hq/commands/${qJson.command.id}/ack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({ status: 'completed', summary: 'REST Ack 완료' }),
    });
    assert.equal(restAck.status, 200);
  } finally {
    s1.close();
  }

  // Boot Fresh Server Instance #2 on the SAME DB (simulates Cloud Run cold start!)
  const { server: s2, baseUrl: url2 } = await startTestServer({
    db,
    dbDialect: 'sqlite',
    apiKey,
  });
  try {
    const stateRes = await fetch(`${url2}/tenants/invtry-hq/state`);
    assert.equal(stateRes.status, 200);
    const state = (await stateRes.json()) as {
      events: unknown[];
      approvals: unknown[];
      commands: { note: string; status: string }[];
      integrations: Record<string, { status: string }>;
    };
    assert.ok(state.events.length >= 5, 'Expected persisted events after server restart');
    assert.ok(state.approvals.length >= 2, 'Expected persisted approvals after server restart');
    assert.equal(state.commands[0]?.note, '재기동 생존 명령 테스트');
    assert.equal(state.commands[0]?.status, 'completed');
    assert.equal(state.integrations.stitch.status, 'ok');
    assert.equal(state.integrations['gemini-browser'].status, 'ok');
  } finally {
    s2.close();
    closeAndFlush();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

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
  env?: Record<string, string | undefined>;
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
  getGeminiClient?: () => unknown;
  cbtTriageUpdater?: (db: unknown, id: unknown, patch: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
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

test('[UPM-OPS-06] OfficePlatformBridge: SSRF guard blocks loopback, private RFC1918, Cloud Run metadata, IPv6-mapped IPv4, CGNAT, and non-HTTP schemes', () => {
  assert.equal(isSafeOutboundCallbackUrl('https://hooks.client-app.io/ai-callback'), true);
  assert.equal(isSafeOutboundCallbackUrl('https://fc-studio.example/health'), true);
  assert.equal(isSafeOutboundCallbackUrl('http://127.0.0.1:8080/admin'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://localhost/internal'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://metadata.google.internal/computeMetadata/v1/'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://metadata/computeMetadata/v1/'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://[::]/'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://[::1]/'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://[::ffff:169.254.169.254]/'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://[::ffff:127.0.0.1]/'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://100.64.0.1/cgnat'), false);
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

    // 이미 결정한 결재는 두 번 바꿀 수 없고, 명령도 다시 쌓이지 않습니다.
    const againRes = await fetch(`${url1}/tenants/invtry-hq/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({ kind: 'approve', approvalId: ghJson.approval.id }),
    });
    assert.equal(againRes.status, 409);
    const againJson = (await againRes.json()) as { error: string; approval: { status: string } };
    assert.equal(againJson.error, 'APPROVAL_ALREADY_DECIDED');
    assert.equal(againJson.approval.status, 'rejected');

    // 처리 도중 서버가 꺼져 표시만 남은 결재는 2분이 지나면 다시 정할 수 있고, 외부 실행 표시는 자동으로 풀리지 않습니다.
    for (const [index, claimStatus, ageMs, expected] of [
      [1, 'deciding', 5 * 60_000, 200],
      [2, 'deciding', 10_000, 409],
      [3, 'executing', 5 * 60_000, 409],
    ] as const) {
      const body = JSON.stringify({
        action: 'opened',
        repository: { full_name: 'RaymandooMoon/Ainventory' },
        pull_request: { number: 500 + index, title: `Stale claim ${index}`, html_url: `https://github.com/RaymandooMoon/Ainventory/pull/${500 + index}`, user: { login: 'RaymandooMoon' } },
      });
      const opened = await fetch(`${url1}/tenants/invtry-hq/adapters/github`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-github-event': 'pull_request',
          'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', ghSecret).update(body).digest('hex')}`,
        },
        body,
      });
      const staleId = ((await opened.json()) as { approval?: { id: string } }).approval?.id;
      assert.ok(staleId);
      await db
        .prepare('INSERT INTO office_platform_approval_claims (approval_id, tenant_id, status, claimed_at) VALUES (?, ?, ?, ?)')
        .run(staleId, 'invtry-hq', claimStatus, new Date(Date.now() - ageMs).toISOString());
      const decided = await fetch(`${url1}/tenants/invtry-hq/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
        body: JSON.stringify({ kind: 'reject', approvalId: staleId }),
      });
      assert.equal(decided.status, expected);
      if (expected === 409) {
        const json = (await decided.json()) as { error: string; approval: { status: string } };
        assert.equal(json.error, 'APPROVAL_IN_PROGRESS');
        assert.equal(json.approval.status, 'pending');
      }
    }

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
    const probeRes = await fetch(`${url1}/tenants/invtry-hq/telemetry/live-probe`, {
      method: 'POST',
      headers: { 'x-office-api-key': apiKey },
    });
    assert.equal(probeRes.status, 200);
    const probeJson = (await probeRes.json()) as {
      integrations: Record<
        string,
        {
          status: string;
          connection?: string;
          connectionCheckedAtIso?: string | null;
          ciStatus?: string;
          metaFileSource?: string | null;
          metaFileDate?: string | null;
          waitingCount?: number | null;
          waitingTruncated?: boolean;
          waitingLabel?: string | null;
          summary?: string;
          metric: string;
        }
      >;
    };
    assert.equal(probeJson.integrations.github.status, 'ok');
    assert.equal(probeJson.integrations.github.connection, 'ok');
    assert.ok(Boolean(probeJson.integrations.github.connectionCheckedAtIso));
    assert.equal(probeJson.integrations.github.ciStatus, 'passed');
    assert.equal(probeJson.integrations.github.waitingCount, 1);
    assert.equal(probeJson.integrations.github.waitingTruncated, false);
    assert.equal(probeJson.integrations.github.waitingLabel, '열린 PR 1건');
    assert.equal(probeJson.integrations.github.metric, 'PR 1 · CI 통과');
    assert.ok(probeJson.integrations.cloudflare.metric.startsWith('HTTP 200'));
    assert.equal(probeJson.integrations.gcp.status, 'unknown');
    assert.equal(probeJson.integrations.gcp.connection, 'unknown');
    assert.equal(probeJson.integrations.gcp.connectionCheckedAtIso, null);
    assert.ok(probeJson.integrations.gcp.metric.includes('RSS '));
    assert.equal(probeJson.integrations.stitch.status, 'unknown');
    assert.equal(probeJson.integrations.stitch.connection, 'unknown');
    assert.equal(probeJson.integrations.stitch.connectionCheckedAtIso, null);
    assert.equal(probeJson.integrations.stitch.metaFileSource, 'local');
    assert.ok(String(probeJson.integrations.stitch.summary || '').includes('로컬 파일 발견'));
    assert.equal(probeJson.integrations['gemini-browser'].status, 'unknown');
    assert.equal(probeJson.integrations['gemini-browser'].connection, 'unknown');
    assert.equal(probeJson.integrations['gemini-browser'].connectionCheckedAtIso, null);
    assert.equal(probeJson.integrations['gemini-browser'].metric, '페이지 응답 200 (내용은 확인 안 함)');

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
      events: { title?: string }[];
      approvals: unknown[];
      commands: { note: string; status: string }[];
      integrations: Record<
        string,
        {
          status: string;
          connection?: string;
          connectionCheckedAtIso?: string | null;
          summary?: string;
          metric?: string;
        }
      >;
    };
    assert.ok(state.events.length >= 5, 'Expected persisted events after server restart');
    assert.ok(state.events.some((e) => e.title === 'gemini-browser verified'));
    assert.ok(state.approvals.length >= 2, 'Expected persisted approvals after server restart');
    assert.equal(state.commands[0]?.note, '재기동 생존 명령 테스트');
    assert.equal(state.commands[0]?.status, 'completed');
    assert.equal(state.integrations.stitch.status, 'unknown');
    assert.equal(state.integrations.stitch.connection, 'unknown');
    assert.equal(state.integrations.stitch.connectionCheckedAtIso, null);
    assert.ok(String(state.integrations.stitch.summary || '').includes('로컬 파일 발견'));
    assert.equal(state.integrations.gcp.status, 'unknown');
    assert.equal(state.integrations.gcp.connection, 'unknown');
    assert.equal(state.integrations.gcp.connectionCheckedAtIso, null);
    assert.equal(state.integrations['gemini-browser'].status, 'unknown');
    assert.equal(state.integrations['gemini-browser'].connection, 'unknown');
    assert.equal(state.integrations['gemini-browser'].connectionCheckedAtIso, null);
    assert.equal(state.integrations['gemini-browser'].metric, '페이지 응답 200 (내용은 확인 안 함)');
  } finally {
    s2.close();
    closeAndFlush();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[UPM-OPS-06] Wave 2: Hybrid 2-Track Direct Command (Gemini 1st-pass brief + deterministic fail-open fallback)', async () => {
  const apiKey = crypto.randomBytes(12).toString('hex');
  let shouldThrow = false;
  const { server, baseUrl } = await startTestServer({
    apiKey,
    getGeminiClient: () => ({
      models: {
        generateContent: async () => {
          if (shouldThrow) throw new Error('Simulated Gemini timeout');
          return { text: 'Forge 보고: PR #142 및 Cloudflare Edge TTFB 1차 점검 완료, 로컬 세션에 실행 지시 전달했습니다.' };
        },
      },
    }),
  });

  try {
    // 1. Live Gemini 1st-pass persona briefing (`awaitBrief: true`)
    const okRes = await fetch(`${baseUrl}/tenants/invtry-hq/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({
        kind: 'message',
        agentId: 'exec-cto',
        note: '배포 상태 점검 보고',
        awaitBrief: true,
      }),
    });
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as {
      command: { id: string; status: string; aiBrief: string | null; briefMode: string | null };
    };
    assert.equal(okJson.command.status, 'pending');
    assert.equal(okJson.command.briefMode, 'gemini-live');
    assert.ok(okJson.command.aiBrief?.includes('Forge 보고'));

    // 2. Fail-open deterministic fallback when Gemini errors
    shouldThrow = true;
    const fbRes = await fetch(`${baseUrl}/tenants/invtry-hq/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({
        kind: 'message',
        agentId: 'exec-ceo',
        note: '전사 IR 체크',
        awaitBrief: true,
      }),
    });
    assert.equal(fbRes.status, 200);
    const fbJson = (await fbRes.json()) as {
      command: { aiBrief: string | null; briefMode: string | null };
    };
    assert.equal(fbJson.command.briefMode, 'live-context-fallback');
    assert.ok((fbJson.command.aiBrief || '').length > 10);
  } finally {
    server.close();
  }
});

test('[UPM-OPS-06] Wave 2: Live PR & CBT Approval Sync (idempotent) + 2-Step Confirmed Execution (400/200/409/422)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-plat-exec-'));
  const dbPath = path.join(tmpDir, 'exec.sqlite');
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath, forceSqlJs: true });

  await db.exec(`
    CREATE TABLE IF NOT EXISTS cbt_feedback_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT,
      severity TEXT,
      message TEXT,
      route TEXT,
      status TEXT,
      created_at TEXT
    );
  `);
  await db
    .prepare(
      `INSERT INTO cbt_feedback_reports (category, severity, message, route, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run('ui', 'p1_ux', '옷장 검색 필터 개선: 모바일에서 필터 칩이 잘립니다', '/closet', 'needs_founder', new Date().toISOString());

  const apiKey = crypto.randomBytes(12).toString('hex');
  const mockGhToken = `ghp_${crypto.randomBytes(16).toString('hex')}`;
  const ghCalls: Array<{ url: string; method: string }> = [];
  const cbtPatches: Array<{ id: unknown; patch: Record<string, unknown> }> = [];

  const mockFetch = async (url: string, init?: unknown) => {
    const method = ((init as { method?: string } | undefined)?.method || 'GET').toUpperCase();
    ghCalls.push({ url, method });
    if (url.includes('/pulls?state=open')) {
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            number: 142,
            title: 'Wave 2 Spatial HQ',
            html_url: 'https://github.com/RaymandooMoon/Ainventory/pull/142',
            user: { login: 'RaymandooMoon' },
            head: { ref: 'feat/wave2', sha: 'c'.repeat(40) },
            base: { ref: 'main' },
          },
        ],
      };
    }
    if (url.includes('/pulls/142/merge') && method === 'PUT') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ merged: true, sha: 'abc1234567890', message: 'Pull Request successfully merged' }),
      };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };

  const { server, baseUrl } = await startTestServer({
    db,
    dbDialect: 'sqlite',
    apiKey,
    env: { GITHUB_TOKEN: mockGhToken },
    fetchImpl: mockFetch,
    cbtTriageUpdater: async (_db, id, patch) => {
      cbtPatches.push({ id, patch });
      return { ok: true };
    },
  });

  try {
    // 1. Sync live open PR + pending CBT feedback idempotently
    const sync1 = await fetch(`${baseUrl}/tenants/invtry-hq/sync-live-approvals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
    });
    assert.equal(sync1.status, 200);
    const s1Json = (await sync1.json()) as {
      addedCount: number;
      approvals: Array<{ id: string; actionType: string }>;
    };
    assert.equal(s1Json.addedCount, 2);

    const sync2 = await fetch(`${baseUrl}/tenants/invtry-hq/sync-live-approvals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
    });
    assert.equal(sync2.status, 200);
    const s2Json = (await sync2.json()) as { addedCount: number };
    assert.equal(s2Json.addedCount, 0, 'Second sync must be strictly idempotent');

    const prApproval = s1Json.approvals.find((a) => a.actionType === 'github_merge');
    const cbtApproval = s1Json.approvals.find((a) => a.actionType === 'cbt_approve');
    assert.ok(prApproval && cbtApproval);

    // 2. Reject execution without explicit confirm: true (400)
    const noConfirm = await fetch(`${baseUrl}/tenants/invtry-hq/approvals/${prApproval.id}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({ confirm: false }),
    });
    assert.equal(noConfirm.status, 400);

    // 3. Execute GitHub PR Merge with confirm: true -> 200 + PUT /pulls/142/merge
    const execPr = await fetch(`${baseUrl}/tenants/invtry-hq/approvals/${prApproval.id}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({ confirm: true, note: '의장 2단계 승인' }),
    });
    assert.equal(execPr.status, 200);
    const execPrJson = (await execPr.json()) as { approval: { status: string; executionStatus: string } };
    assert.equal(execPrJson.approval.status, 'approved');
    assert.equal(execPrJson.approval.executionStatus, 'executed');
    assert.ok(ghCalls.some((c) => c.method === 'PUT' && c.url.includes('/pulls/142/merge')));

    // 4. Replay on already executed approval -> 409 ALREADY_EXECUTED
    const replay = await fetch(`${baseUrl}/tenants/invtry-hq/approvals/${prApproval.id}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(replay.status, 409);

    // 5. Execute CBT approval -> calls updateFeedbackTriage with status: 'approved_for_dev'
    const execCbt = await fetch(`${baseUrl}/tenants/invtry-hq/approvals/${cbtApproval.id}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({ confirm: true, note: '개발 착수 승인' }),
    });
    assert.equal(execCbt.status, 200);
    assert.equal(cbtPatches.length, 1);
    assert.equal(cbtPatches[0].patch.status, 'approved_for_dev');
    assert.equal(cbtPatches[0].patch.approvalStatus, 'approved');
    assert.equal(cbtPatches[0].patch.founderNote, '개발 착수 승인');
  } finally {
    server.close();
  }

  // 5b. 2-step approval note is kept in both decisionNote and audit detail for merge, workflow and CBT (and ignored when blank)
  const { server: sNote, baseUrl: noteUrl } = await startTestServer({
    db,
    dbDialect: 'sqlite',
    apiKey,
    env: { GITHUB_TOKEN: mockGhToken },
    fetchImpl: async (url: string) => {
      if (url.includes('/merge')) {
        return { ok: true, status: 200, json: async () => ({ merged: true, sha: '1234567890abcdef' }) };
      }
      if (url.includes('/dispatches')) {
        return { ok: true, status: 204, json: async () => ({}) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    },
    cbtTriageUpdater: async (_db, id, patch) => {
      cbtPatches.push({ id, patch });
      return { ok: true };
    },
  });
  try {
    const cases = [
      {
        actionType: 'github_merge',
        title: 'PR #201 Merge',
        meta: { repo: 'RaymandooMoon/Ainventory', pullNumber: 201, headSha: 'a'.repeat(40) },
        note: '릴리스 승인해요',
        auditAction: 'EXECUTE_GITHUB_MERGE_OK',
      },
      {
        actionType: 'github_workflow',
        title: 'Workflow Deploy',
        meta: { repo: 'RaymandooMoon/Ainventory', workflowFile: 'deploy.yml', ref: 'main' },
        note: '배포 진행해요',
        auditAction: 'EXECUTE_GITHUB_WORKFLOW_OK',
      },
      {
        actionType: 'cbt_approve',
        title: 'CBT #77 Approve',
        meta: { feedbackId: 77 },
        note: '개발 착수 승인해요',
        auditAction: 'EXECUTE_CBT_APPROVE_OK',
      },
      {
        actionType: 'github_workflow',
        title: 'Workflow Blank Note',
        meta: { repo: 'RaymandooMoon/Ainventory', workflowFile: 'blank.yml', ref: 'main' },
        note: '   ',
        auditAction: 'EXECUTE_GITHUB_WORKFLOW_OK',
      },
    ];
    for (const tc of cases) {
      const evRes = await fetch(`${noteUrl}/tenants/invtry-hq/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
        body: JSON.stringify({
          agentId: 'exec-cto',
          action: 'APPROVAL_REQUEST',
          sourceApp: tc.actionType === 'cbt_approve' ? 'cbt' : 'github',
          actionType: tc.actionType,
          title: tc.title,
          meta: tc.meta,
          requiresApproval: true,
        }),
      });
      const { approval } = (await evRes.json()) as { approval: { id: string } };
      const execRes = await fetch(`${noteUrl}/tenants/invtry-hq/approvals/${approval.id}/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
        body: JSON.stringify({ confirm: true, note: tc.note }),
      });
      assert.equal(execRes.status, 200);
      const execJson = (await execRes.json()) as {
        approval: { decisionNote: string };
        execution: { summary: string };
      };
      const stJson = (await (await fetch(`${noteUrl}/tenants/invtry-hq/state`, {
        headers: { 'x-office-api-key': apiKey },
      })).json()) as { audit: Array<{ action: string; detail: string }> };
      const auditEntry = stJson.audit.find((a) => a.action === tc.auditAction && a.detail.includes(execJson.execution.summary));
      assert.ok(auditEntry);
      if (tc.note.trim()) {
        assert.equal(execJson.approval.decisionNote, `${execJson.execution.summary} · ${tc.note}`);
        assert.ok(auditEntry.detail.includes(tc.note));
        if (tc.actionType === 'cbt_approve') {
          assert.equal(cbtPatches.at(-1)?.patch.founderNote, tc.note);
        }
      } else {
        assert.equal(execJson.approval.decisionNote, execJson.execution.summary);
        assert.equal(auditEntry.detail.endsWith('·'), false);
      }
    }
  } finally {
    sNote.close();
  }

  // 6. Missing GITHUB_TOKEN returns 422 with manualUrl fallback
  const { server: sNoTok, baseUrl: noTokUrl } = await startTestServer({
    apiKey,
    env: {},
  });
  try {
    const evRes = await fetch(`${noTokUrl}/tenants/invtry-hq/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({
        agentId: 'exec-cto',
        action: 'APPROVAL_REQUEST',
        sourceApp: 'github',
        actionType: 'github_merge',
        title: 'PR #999 Merge',
        externalUrl: 'https://github.com/RaymandooMoon/Ainventory/pull/999',
        meta: { repo: 'RaymandooMoon/Ainventory', pullNumber: 999 },
        requiresApproval: true,
      }),
    });
    const evJson = (await evRes.json()) as { approval: { id: string } };
    const execFail = await fetch(`${noTokUrl}/tenants/invtry-hq/approvals/${evJson.approval.id}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(execFail.status, 422);
    const failJson = (await execFail.json()) as { code: string; manualUrl: string };
    assert.equal(failJson.code, 'GITHUB_TOKEN_NOT_CONFIGURED');
    assert.equal(failJson.manualUrl, 'https://github.com/RaymandooMoon/Ainventory/pull/999');
  } finally {
    sNoTok.close();
    closeAndFlush();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[UPM-OPS-06] Wave 2: 1-Click DB Pack Publish + Per-Tenant Hashed Credential Isolation + 6/6 Live Probe', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-plat-pack-'));
  const dbPath = path.join(tmpDir, 'pack.sqlite');
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath, forceSqlJs: true });
  const adminApiKey = crypto.randomBytes(12).toString('hex');

  const acmePath = path.resolve(import.meta.dirname, '../../public/office-packs/acme-ai-studio-pack.json');
  const basePack = JSON.parse(fs.readFileSync(acmePath, 'utf8'));
  const customPack = {
    ...basePack,
    packId: 'nebula-ops-hq-v1',
    tenant: {
      ...basePack.tenant,
      tenantId: 'nebula-ops',
      brandName: 'NEBULA OPS',
      githubRepo: 'nebula-ops/platform',
      probeUrl: 'https://nebula-ops.example/',
    },
  };

  let issuedApiKey = '';
  let issuedReadToken = '';

  const mockFetch = async (url: string) => {
    if (url.includes('/pulls')) {
      return { ok: true, status: 200, json: async () => [] };
    }
    if (url.includes('/actions/runs')) {
      return { ok: true, status: 200, json: async () => ({ workflow_runs: [{ conclusion: 'success', html_url: 'https://github.com/nebula-ops/platform/actions' }] }) };
    }
    if (url.includes('raw.githubusercontent.com')) {
      return { ok: true, status: 200, json: async () => ({ title: 'Nebula Stitch', screens: { a: {}, b: {} } }) };
    }
    return {
      ok: true,
      status: 200,
      headers: {
        get: (k: string) => {
          const lower = k.toLowerCase();
          if (lower === 'cf-ray') return 'abc-ICN';
          if (lower === 'strict-transport-security') return 'max-age=31536000';
          return null;
        },
      },
      text: async () => '<!doctype html><html><head><title>NEBULA OPS</title></head><body>OK</body></html>',
    };
  };

  // Instance #1: Publish tenant pack with 1-time credentials
  const { server: s1, baseUrl: url1 } = await startTestServer({
    db,
    dbDialect: 'sqlite',
    apiKey: adminApiKey,
    fetchImpl: mockFetch,
  });
  try {
    // Reject unsafe probeUrl on POST /pack with HTTP 400 (HTTP-level SSRF gate)
    const ssrfPackRes = await fetch(`${url1}/tenants/nebula-ops/pack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': adminApiKey },
      body: JSON.stringify({
        pack: { ...customPack, tenant: { ...customPack.tenant, probeUrl: 'http://metadata.google.internal/computeMetadata/v1/' } },
      }),
    });
    assert.equal(ssrfPackRes.status, 400);

    const pubRes = await fetch(`${url1}/tenants/nebula-ops/pack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': adminApiKey },
      body: JSON.stringify({ pack: customPack, issueTenantCredentials: true }),
    });
    assert.equal(pubRes.status, 201);
    const pubJson = (await pubRes.json()) as {
      ok: boolean;
      sharePath: string;
      issuedCredentials: { apiKey: string; readToken: string };
    };
    assert.equal(pubJson.ok, true);
    assert.equal(pubJson.sharePath, '/dev-slice/?tenant=nebula-ops');
    assert.ok(pubJson.issuedCredentials.apiKey.startsWith('off_live_'));
    assert.ok(pubJson.issuedCredentials.readToken.startsWith('off_read_'));
    issuedApiKey = pubJson.issuedCredentials.apiKey;
    issuedReadToken = pubJson.issuedCredentials.readToken;

    // Verify DB stores ONLY SHA-256 hashes and NEVER plaintext issued tokens
    const dbRow = (await db
      .prepare('SELECT pack_json, api_key_hash, read_token_hash FROM office_platform_packs WHERE tenant_id = ?')
      .get('nebula-ops')) as { pack_json: string; api_key_hash: string; read_token_hash: string };
    assert.equal(dbRow.api_key_hash.length, 64);
    assert.equal(dbRow.read_token_hash.length, 64);
    assert.equal(dbRow.api_key_hash.includes('off_live_'), false);
    assert.equal(dbRow.read_token_hash.includes('off_read_'), false);
    assert.equal(dbRow.pack_json.includes(issuedApiKey), false);
    assert.equal(dbRow.pack_json.includes(issuedReadToken), false);
  } finally {
    s1.close();
  }

  // Instance #2 (Fail-Closed Production + Global HMAC): Verify DB reload, strict tenant key isolation, HMAC compat, and 6/6 live probe!
  const globalHmac = crypto.randomBytes(16).toString('hex');
  const { server: s2, baseUrl: url2 } = await startTestServer({
    db,
    dbDialect: 'sqlite',
    failClosedInProduction: true,
    apiKey: adminApiKey,
    hmacSecret: globalHmac,
    fetchImpl: mockFetch,
  });
  try {
    // Unauthenticated read to tenant with issued readToken must be rejected (401)
    const unauthPack = await fetch(`${url2}/tenants/nebula-ops/pack`);
    assert.equal(unauthPack.status, 401);

    // Valid per-tenant readToken loads DB-persisted pack
    const authedPack = await fetch(`${url2}/tenants/nebula-ops/pack`, {
      headers: { 'x-office-read-token': issuedReadToken },
    });
    assert.equal(authedPack.status, 200);
    const packJson = (await authedPack.json()) as { pack: { tenant: { brandName: string }; agents: unknown[] } };
    assert.equal(packJson.pack.tenant.brandName, 'NEBULA OPS');
    assert.equal(packJson.pack.agents.length, 4);

    // Per-tenant off_live_ apiKey can write to its own tenant (202) even when global HMAC is set, NOT to invtry-hq (401)
    const ownWrite = await fetch(`${url2}/tenants/nebula-ops/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': issuedApiKey },
      body: JSON.stringify({ agentId: 'exec-ops', action: 'WORKING', title: 'Tenant key verified' }),
    });
    assert.equal(ownWrite.status, 202);

    const crossWrite = await fetch(`${url2}/tenants/invtry-hq/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': issuedApiKey },
      body: JSON.stringify({ agentId: 'exec-cto', action: 'WORKING', title: 'Cross-tenant attempt' }),
    });
    assert.equal(crossWrite.status, 401);

    // HTTP-level SSRF rejection on POST /telemetry/live-probe
    const ssrfProbe = await fetch(`${url2}/tenants/nebula-ops/telemetry/live-probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-read-token': issuedReadToken },
      body: JSON.stringify({ probeUrl: 'http://169.254.169.254/latest/meta-data/' }),
    });
    assert.equal(ssrfProbe.status, 400);
    const ssrfJson = (await ssrfProbe.json()) as { code: string };
    assert.equal(ssrfJson.code, 'SSRF_BLOCKED_UNSAFE_URL');

    // External tenant 6/6 live probe uses isolated nebula-ops/platform repo & remote Stitch metadata!
    const extProbeRes = await fetch(`${url2}/tenants/nebula-ops/telemetry/live-probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': issuedApiKey },
    });
    assert.equal(extProbeRes.status, 200);
    const extProbeJson = (await extProbeRes.json()) as {
      integrations: Record<
        string,
        {
          status: string;
          connection?: string;
          connectionCheckedAtIso?: string | null;
          metaFileSource?: string | null;
          metaFileDate?: string | null;
          metric: string;
          summary: string;
          externalUrl?: string | null;
        }
      >;
    };
    assert.equal(extProbeJson.integrations.stitch.status, 'unknown');
    assert.equal(extProbeJson.integrations.stitch.connection, 'unknown');
    assert.equal(extProbeJson.integrations.stitch.connectionCheckedAtIso, null);
    assert.equal(extProbeJson.integrations.stitch.metaFileSource, 'github');
    assert.ok(extProbeJson.integrations.stitch.summary.includes('GitHub 저장 파일 발견'));
    assert.equal(extProbeJson.integrations.stitch.metric, '스크린 2개 (파일)');
    assert.ok(extProbeJson.integrations.cloudflare.summary.includes('nebula-ops.example'));
    assert.equal(extProbeJson.integrations['gemini-browser'].status, 'unknown');
    assert.equal(extProbeJson.integrations['gemini-browser'].connection, 'unknown');
    assert.equal(extProbeJson.integrations['gemini-browser'].connectionCheckedAtIso, null);
    assert.equal(extProbeJson.integrations['gemini-browser'].metric, '페이지 응답 200 (내용은 확인 안 함)');
    assert.equal(extProbeJson.integrations['gemini-browser'].summary, '페이지 응답 200 (내용은 확인 안 함)');
    assert.equal(extProbeJson.integrations['gemini-browser'].metric.includes('DOM'), false);
    assert.equal(extProbeJson.integrations['gemini-browser'].externalUrl, 'https://nebula-ops.example/');

    // Primary tenant 6/6 Live Infrastructure Probe (uses local .stitch/metadata.json + mockFetch)
    const probeRes = await fetch(`${url2}/tenants/invtry-hq/telemetry/live-probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': adminApiKey },
    });
    assert.equal(probeRes.status, 200);
    const probeJson = (await probeRes.json()) as {
      integrations: Record<
        string,
        {
          status: string;
          metric: string;
          summary: string;
          connection?: string;
          connectionCheckedAtIso?: string | null;
          ciStatus?: string;
          metaFileSource?: string | null;
          metaFileDate?: string | null;
          waitingCount?: number;
        }
      >;
    };
    for (const id of ['github', 'cloudflare']) {
      assert.equal(probeJson.integrations[id]?.status, 'ok', `Expected ${id} status ok`);
      assert.equal(probeJson.integrations[id]?.connection, 'ok', `Expected ${id} connection ok`);
      assert.ok(Boolean(probeJson.integrations[id]?.connectionCheckedAtIso), `Expected ${id} checkedAtIso`);
    }
    assert.equal(probeJson.integrations.github.ciStatus, 'passed');
    assert.equal(probeJson.integrations.antigravity.status, 'unknown');
    assert.equal(probeJson.integrations.antigravity.connection, 'unknown');
    assert.equal(probeJson.integrations.antigravity.connectionCheckedAtIso, null);
    assert.equal(probeJson.integrations.antigravity.waitingCount, 0);
    assert.ok(probeJson.integrations.antigravity.summary.includes('명령 없음 · 연결은 확인 전'));
    assert.equal(probeJson.integrations.stitch.status, 'unknown');
    assert.equal(probeJson.integrations.stitch.connection, 'unknown');
    assert.equal(probeJson.integrations.stitch.connectionCheckedAtIso, null);
    assert.equal(probeJson.integrations.stitch.metaFileSource, 'local');
    assert.ok(probeJson.integrations.stitch.summary.includes('로컬 파일 발견'));
    assert.ok(probeJson.integrations.stitch.metric.includes('스크린'));
    assert.ok(probeJson.integrations.stitch.metric.includes('(파일)'));
    assert.equal(probeJson.integrations.gcp.status, 'unknown');
    assert.equal(probeJson.integrations.gcp.connection, 'unknown');
    assert.equal(probeJson.integrations.gcp.connectionCheckedAtIso, null);
    assert.equal(probeJson.integrations['gemini-browser'].status, 'unknown');
    assert.equal(probeJson.integrations['gemini-browser'].connection, 'unknown');
    assert.equal(probeJson.integrations['gemini-browser'].connectionCheckedAtIso, null);
    assert.equal(probeJson.integrations['gemini-browser'].metric, '페이지 응답 200 (내용은 확인 안 함)');
    assert.equal(probeJson.integrations['gemini-browser'].summary, '페이지 응답 200 (내용은 확인 안 함)');
    assert.equal(probeJson.integrations['gemini-browser'].metric.includes('DOM'), false);
  } finally {
    s2.close();
    closeAndFlush();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[UPM-OPS-06] Wave 2: Concurrent execution race lock (409), rejected-approval guard (409), github_workflow dispatch & live SSE frame', async () => {
  const apiKey = crypto.randomBytes(12).toString('hex');
  const mockGhToken = `ghp_${crypto.randomBytes(16).toString('hex')}`;
  let dispatchCalls = 0;

  const slowMockFetch = async (url: string, init?: unknown) => {
    const method = ((init as { method?: string } | undefined)?.method || 'GET').toUpperCase();
    if (url.includes('/dispatches') && method === 'POST') {
      dispatchCalls += 1;
      await new Promise((r) => setTimeout(r, 60));
      return { ok: true, status: 204, json: async () => ({}) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };

  const { server, baseUrl } = await startTestServer({
    apiKey,
    env: { GITHUB_ACTIONS_DISPATCH_TOKEN: mockGhToken },
    fetchImpl: slowMockFetch,
  });

  try {
    // 1. Seed github_workflow approval and fire TWO concurrent execute requests -> 1 succeeds (200), 1 gets 409 EXECUTION_IN_PROGRESS
    const wfEv = await fetch(`${baseUrl}/tenants/invtry-hq/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({
        agentId: 'exec-cto',
        action: 'APPROVAL_REQUEST',
        sourceApp: 'github',
        actionType: 'github_workflow',
        title: 'Run CBT Auto Deploy Workflow',
        meta: { repo: 'RaymandooMoon/Ainventory', workflowFile: 'cbt-approved-dev-deploy.yml', ref: 'main' },
        requiresApproval: true,
      }),
    });
    const wfJson = (await wfEv.json()) as { approval: { id: string } };
    const execReq = () =>
      fetch(`${baseUrl}/tenants/invtry-hq/approvals/${wfJson.approval.id}/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
        body: JSON.stringify({ confirm: true }),
      });

    const [r1, r2] = await Promise.all([execReq(), execReq()]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);
    assert.equal(dispatchCalls, 1, 'External GitHub workflow dispatch must execute strictly once under concurrency');

    // 2. Rejected approval MUST NOT be executable (409 ALREADY_REJECTED)
    const rejEv = await fetch(`${baseUrl}/tenants/invtry-hq/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({
        agentId: 'exec-aro',
        action: 'APPROVAL_REQUEST',
        sourceApp: 'github',
        actionType: 'standard',
        title: 'Rejected item test',
        requiresApproval: true,
      }),
    });
    const rejEvJson = (await rejEv.json()) as { approval: { id: string } };
    await fetch(`${baseUrl}/tenants/invtry-hq/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({ kind: 'reject', approvalId: rejEvJson.approval.id, note: '반려' }),
    });
    const execRejected = await fetch(`${baseUrl}/tenants/invtry-hq/approvals/${rejEvJson.approval.id}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(execRejected.status, 409);
    const execRejJson = (await execRejected.json()) as { code: string };
    assert.equal(execRejJson.code, 'ALREADY_REJECTED');

    // 3. Direct SSE /stream frame verification
    const sseCtrl = new AbortController();
    const sseRes = await fetch(`${baseUrl}/tenants/invtry-hq/stream`, { signal: sseCtrl.signal });
    assert.equal(sseRes.status, 200);
    assert.ok(sseRes.headers.get('content-type')?.includes('text/event-stream'));
    const reader = sseRes.body!.getReader();
    const firstChunk = await reader.read();
    const text = new TextDecoder().decode(firstChunk.value);
    assert.ok(text.includes('event: connected'), `Expected connected SSE frame, got: ${text.slice(0, 120)}`);
    sseCtrl.abort();
  } finally {
    server.close();
  }
});

test('[UPM-OPS-06] Live probe keeps connection separate from waiting work and counts up to 100 PRs', async () => {
  const apiKey = crypto.randomBytes(12).toString('hex');
  let pullsMode: 'ten' | 'hundred' | 'link_next' = 'ten';
  let runsMode: 'fail_conclusion' | 'read_error' | 'success' = 'fail_conclusion';
  const requestedPullUrls: string[] = [];

  const mockFetch = async (url: string) => {
    if (url.includes('/pulls')) {
      requestedPullUrls.push(url);
      const count = pullsMode === 'hundred' ? 100 : pullsMode === 'link_next' ? 2 : 12;
      return {
        ok: true,
        status: 200,
        headers: {
          get: (k: string) =>
            k.toLowerCase() === 'link' && pullsMode === 'link_next'
              ? '<https://api.github.com/repos/RaymandooMoon/Ainventory/pulls?state=open&per_page=100&page=2>; rel="next"'
              : null,
        },
        json: async () =>
          Array.from({ length: count }, (_, i) => ({
            number: i + 1,
            html_url: `https://github.com/RaymandooMoon/Ainventory/pull/${i + 1}`,
          })),
      };
    }
    if (url.includes('/actions/runs')) {
      if (runsMode === 'read_error') return { ok: false, status: 500, json: async () => null };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          workflow_runs: [
            {
              name: 'CI Build',
              status: 'completed',
              conclusion: runsMode === 'fail_conclusion' ? 'failure' : 'success',
              html_url: 'https://github.com/RaymandooMoon/Ainventory/actions',
            },
          ],
        }),
      };
    }
    return { ok: true, status: 200, headers: { get: () => null }, body: { cancel: async () => {} } };
  };

  const { server, baseUrl } = await startTestServer({ apiKey, fetchImpl: mockFetch });
  try {
    for (const note of ['대기 명령 1', '대기 명령 2']) {
      const cmdRes = await fetch(`${baseUrl}/tenants/invtry-hq/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
        body: JSON.stringify({ kind: 'message', agentId: 'exec-cto', note }),
      });
      assert.equal(cmdRes.status, 200);
    }

    const beforeProbeIntRes = await fetch(`${baseUrl}/tenants/invtry-hq/integrations`);
    assert.equal(beforeProbeIntRes.status, 200);
    const beforeProbeIntJson = (await beforeProbeIntRes.json()) as {
      integrations: Record<
        string,
        {
          status: string;
          connection?: string;
          connectionCheckedAtIso?: string | null;
          waitingCount?: number | null;
        }
      >;
    };
    assert.equal(beforeProbeIntJson.integrations.antigravity.status, 'unknown');
    assert.equal(beforeProbeIntJson.integrations.antigravity.connection, 'unknown');
    assert.equal(beforeProbeIntJson.integrations.antigravity.connectionCheckedAtIso, null);
    assert.equal(beforeProbeIntJson.integrations.antigravity.waitingCount, 2);

    const probeOnce = async () => {
      const res = await fetch(`${baseUrl}/tenants/invtry-hq/telemetry/live-probe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-office-api-key': apiKey },
      });
      assert.equal(res.status, 200);
      return (await res.json()) as {
        integrations: Record<
          string,
          {
            status: string;
            connection?: string;
            connectionCheckedAtIso?: string | null;
            ciStatus?: string;
            waitingCount?: number | null;
            waitingTruncated?: boolean;
            waitingLabel?: string | null;
            metric: string;
            summary: string;
          }
        >;
      };
    };

    pullsMode = 'hundred';
    runsMode = 'fail_conclusion';
    const failProbe = await probeOnce();
    assert.equal(failProbe.integrations.antigravity.status, 'unknown');
    assert.equal(failProbe.integrations.antigravity.connection, 'unknown');
    assert.equal(failProbe.integrations.antigravity.connectionCheckedAtIso, null);
    assert.equal(failProbe.integrations.antigravity.waitingCount, 2);
    assert.equal(failProbe.integrations.antigravity.waitingLabel, 'Pull 명령 2건 대기');
    assert.equal(failProbe.integrations.github.status, 'warn');
    assert.equal(failProbe.integrations.github.connection, 'ok');
    assert.ok(Boolean(failProbe.integrations.github.connectionCheckedAtIso));
    assert.equal(failProbe.integrations.github.ciStatus, 'failed');
    assert.equal(failProbe.integrations.github.waitingCount, 100);
    assert.equal(failProbe.integrations.github.waitingTruncated, true);
    assert.equal(failProbe.integrations.github.metric, 'PR 100개 이상 · CI 실패');

    pullsMode = 'ten';
    runsMode = 'read_error';
    const readErrProbe = await probeOnce();
    assert.equal(readErrProbe.integrations.github.status, 'unknown');
    assert.equal(readErrProbe.integrations.github.connection, 'unknown');
    assert.equal(readErrProbe.integrations.github.connectionCheckedAtIso, null);
    assert.equal(readErrProbe.integrations.github.ciStatus, 'unknown');
    assert.equal(readErrProbe.integrations.github.waitingCount, 12);
    assert.equal(readErrProbe.integrations.github.waitingTruncated, false);
    assert.equal(readErrProbe.integrations.github.metric, 'PR 12 · CI 확인 전');

    pullsMode = 'link_next';
    runsMode = 'success';
    const nextLinkProbe = await probeOnce();
    assert.equal(nextLinkProbe.integrations.github.status, 'ok');
    assert.equal(nextLinkProbe.integrations.github.connection, 'ok');
    assert.ok(Boolean(nextLinkProbe.integrations.github.connectionCheckedAtIso));
    assert.equal(nextLinkProbe.integrations.github.ciStatus, 'passed');
    assert.equal(nextLinkProbe.integrations.github.waitingCount, 2);
    assert.equal(nextLinkProbe.integrations.github.waitingTruncated, true);
    assert.equal(nextLinkProbe.integrations.github.metric, 'PR 2개 이상 · CI 통과');

    assert.equal(requestedPullUrls.length, 3);
    for (const reqUrl of requestedPullUrls) {
      assert.ok(reqUrl.includes('per_page=100'), reqUrl);
      assert.equal(reqUrl.includes('per_page=5'), false, reqUrl);
    }
  } finally {
    server.close();
  }
});

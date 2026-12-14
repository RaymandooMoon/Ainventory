// [UPM-OPS-06] Office command -> subscription-OAuth worker dispatch (inbox directives must actually reach the worker)
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';

interface CommandView {
  id: string;
  agentId: string;
  status: string;
  dispatchMode: string | null;
  dispatchReason: string | null;
  workerJobId: string | null;
  assignedEngine: string | null;
  ackResult: string | null;
  aiBrief: string | null;
  briefFallbackReason: string | null;
}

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

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

async function mcpPoll(baseUrl: string, apiKey: string) {
  const { json } = await postJson(
    `${baseUrl}/tenants/invtry-hq/mcp`,
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'office_poll_commands', arguments: {} } },
    { 'x-office-api-key': apiKey }
  );
  const result = json.result as { content: Array<{ text: string }> } | undefined;
  return result ? (JSON.parse(result.content[0].text) as { commands: CommandView[] }).commands : null;
}

test('[UPM-OPS-06] CommandDispatch: chairman directive becomes an OAuth worker job and the command tracks claim -> complete', async () => {
  const workerToken = crypto.randomBytes(24).toString('hex');
  const apiKey = crypto.randomBytes(24).toString('hex');
  const { server, baseUrl } = await startBridgeServer({
    apiKey,
    workerToken,
    failClosedInProduction: false,
    resolveOperatorSession: async (req: { headers?: Record<string, string> }) => ({
      ok: req.headers?.['x-test-chairman'] === '1',
      actor: 'chairman',
    }),
  });
  const chairman = { 'x-test-chairman': '1' };
  const worker = { 'x-dev-hq-worker-token': workerToken };

  try {
    await postJson(
      `${baseUrl}/tenants/invtry-hq/worker/heartbeat`,
      { workerId: 'mac-1', hostLabel: 'Local Mac', engines: { opencode: { loggedIn: true, tier: 'GREEN' } } },
      worker
    );
    const put = await fetch(`${baseUrl}/tenants/invtry-hq/agent-brains/dept-cto-stitch`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...chairman },
      body: JSON.stringify({ modelId: 'opencode:gemini-4-neon' }),
    });
    assert.equal(put.status, 200);

    const sent = await postJson(
      `${baseUrl}/tenants/invtry-hq/commands`,
      {
        kind: 'message',
        agentId: 'dept-cto-stitch',
        note: '현재 Google Stitch DESIGN.md와 최신 UI 시안 정합성을 확인해줘.',
        awaitBrief: true,
      },
      chairman
    );
    assert.equal(sent.status, 200);
    const queued = sent.json.command as CommandView;
    assert.equal(queued.dispatchMode, 'oauth-worker');
    assert.equal(queued.dispatchReason, 'WORKER_ONLINE');
    assert.equal(queued.assignedEngine, 'opencode:gemini-4-neon');
    assert.match(String(queued.workerJobId), /^wjob_/);
    assert.equal(queued.briefFallbackReason, 'GEMINI_NOT_CONFIGURED');
    assert.doesNotMatch(String(queued.aiBrief), /실행 큐에 전달했습니다/);

    // MCP pull must not hand the same directive to a second runtime
    const pulled = await mcpPoll(baseUrl, apiKey);
    assert.ok(pulled);
    assert.equal(pulled.some((c) => c.id === queued.id), false);

    const claimed = await postJson(`${baseUrl}/tenants/invtry-hq/worker/claim`, { workerId: 'mac-1' }, worker);
    const job = claimed.json.job as { id: string; payload: { commandId: string } };
    assert.equal(job.id, queued.workerJobId);
    assert.equal(job.payload.commandId, queued.id);

    const afterClaim = (await (await fetch(`${baseUrl}/tenants/invtry-hq/state`)).json()) as { commands: CommandView[] };
    const running = afterClaim.commands.find((c) => c.id === queued.id);
    assert.equal(running?.status, 'running');
    assert.match(String(running?.ackResult), /Prism/);

    const done = await postJson(
      `${baseUrl}/tenants/invtry-hq/worker/jobs/${job.id}/complete`,
      { workerId: 'mac-1', status: 'completed', result: { replyKo: '정합성 확인 완료', headlineKo: 'Prism 응답 완료' } },
      worker
    );
    assert.equal(done.status, 200);
    const afterDone = (await (await fetch(`${baseUrl}/tenants/invtry-hq/state`)).json()) as { commands: CommandView[] };
    const completed = afterDone.commands.find((c) => c.id === queued.id);
    assert.equal(completed?.status, 'completed');
    assert.equal(completed?.ackResult, 'Prism 응답 완료');
  } finally {
    server.close();
  }
});

test('[UPM-OPS-06] CommandDispatch: non-chairman API-key directive stays on MCP pull and says why', async () => {
  const apiKey = crypto.randomBytes(24).toString('hex');
  const { server, baseUrl } = await startBridgeServer({
    apiKey,
    workerToken: crypto.randomBytes(24).toString('hex'),
    failClosedInProduction: false,
    resolveOperatorSession: async () => ({ ok: false }),
  });
  try {
    const sent = await postJson(
      `${baseUrl}/tenants/invtry-hq/commands`,
      { kind: 'message', agentId: 'exec-cto', note: '상태 점검해줘', awaitBrief: true },
      { 'x-office-api-key': apiKey }
    );
    assert.equal(sent.status, 200);
    const queued = sent.json.command as CommandView;
    assert.equal(queued.dispatchMode, 'mcp-pull');
    assert.equal(queued.dispatchReason, 'NOT_CHAIRMAN_SESSION');
    assert.equal(queued.workerJobId ?? null, null);
    const pulled = await mcpPoll(baseUrl, apiKey);
    assert.ok(pulled?.some((c) => c.id === queued.id));
  } finally {
    server.close();
  }
});

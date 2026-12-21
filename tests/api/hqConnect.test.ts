// [UPM-HQ-02] HQ MCP agent tools (appearance, usage, approvals), connectors and usage (/api/hq/v1, flag-gated)
import test from 'node:test';
import assert from 'node:assert/strict';
import { HQ_TEST_ENV, hqClient, mcpClient, startHqServer, toolCall } from './hqTestHarness.ts';
import type { Json } from './hqTestHarness.ts';

const LOOK = { body: 'skin-2', outfit: 'hoodie', hair: 'curly', accessory: 'headphones' };

async function setupAgent(base: string, subject = 'owner') {
  const call = hqClient(base);
  const wsId = (await call('POST', '/auth/mock', { subject })).json.workspace.id;
  const agent = (await call('POST', `/workspaces/${wsId}/agents`, { displayName: 'Claude', toolKind: 'claude' })).json.agent;
  const tokenRes = await call('POST', `/workspaces/${wsId}/agents/${agent.id}/token`, {});
  return { call, wsId, agent, tokenRes, mcp: mcpClient(base, tokenRes.json.token) };
}

const parsed = (res: { json: Json }) => res.json.result?.structuredContent;

test('[UPM-HQ-02] agent token is shown once, unauthenticated MCP is rejected, tools/list exposes the five HQ tools', async () => {
  const hq = await startHqServer();
  try {
    const { tokenRes, mcp } = await setupAgent(hq.base);
    assert.equal(tokenRes.status, 201);
    assert.match(tokenRes.json.token, /^hqa_/);
    assert.equal(tokenRes.headers.get('cache-control'), 'no-store');
    assert.equal(tokenRes.json.mcpPath, '/api/hq/v1/mcp');

    const anon = await fetch(`${hq.base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
    assert.equal(anon.status, 401);
    const forged = await mcpClient(hq.base, `hqa_${'x'.repeat(43)}`)('tools/list');
    assert.equal(forged.status, 401);

    const init = await mcp('initialize', { protocolVersion: '2025-06-18' });
    assert.equal(init.json.result.serverInfo.name, 'mooncrew');
    const names = (await mcp('tools/list')).json.result.tools.map((t: Json) => t.name).sort();
    assert.deepEqual(names, ['office_choose_appearance', 'office_get_approval', 'office_report_usage', 'office_request_approval', 'office_set_status']);
    assert.equal((await mcp('resources/list')).json.error.code, -32601);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] re-issuing a token revokes the old one', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agent, mcp } = await setupAgent(hq.base);
    const second = await call('POST', `/workspaces/${wsId}/agents/${agent.id}/token`, {});
    assert.equal((await mcp('ping')).status, 401);
    assert.equal((await mcpClient(hq.base, second.json.token)('ping')).status, 200);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] AI proposes its own look; the user accepts; a free user re-chooses once, then it locks', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agent, mcp } = await setupAgent(hq.base);
    const bad = await mcp('tools/call', toolCall('office_choose_appearance', { appearance: { ...LOOK, hair: 'mohawk' }, reason: 'x' }));
    assert.equal(bad.json.result.isError, true);
    assert.match(bad.json.result.content[0].text, /APPEARANCE_UNKNOWN_HAIR/);

    const propose = async (look: Json) => mcp('tools/call', toolCall('office_choose_appearance', { appearance: look, reason: 'I pair-program late, so headphones.' }));
    assert.equal(parsed(await propose(LOOK)).status, 'proposed');
    const listed = (await call('GET', `/workspaces/${wsId}/agents`)).json.agents[0];
    assert.deepEqual(listed.appearanceProposal.appearance, LOOK);
    assert.equal(listed.appearance, null, 'a proposal does not change the look until the user accepts');

    const accept = () => call('POST', `/workspaces/${wsId}/agents/${agent.id}/appearance/accept`, {});
    const first = await accept();
    assert.equal(first.json.verdict.reason, 'FIRST_CHOICE');
    assert.deepEqual(first.json.agent.appearance, LOOK);
    assert.equal((await accept()).status, 409, 'no pending proposal');

    await propose({ ...LOOK, outfit: 'blazer' });
    assert.equal((await accept()).json.verdict.reason, 'BETA_RECHOOSE');
    await propose({ ...LOOK, outfit: 'cardigan' });
    const locked = await accept();
    assert.equal(locked.status, 403);
    assert.equal(locked.json.error, 'HQ_APPEARANCE_LOCKED');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] self-reported usage accumulates per day and rejects out-of-range values', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agent, mcp } = await setupAgent(hq.base);
    await mcp('tools/call', toolCall('office_report_usage', { tokensIn: 100, tokensOut: 40, costUsd: 0.01 }));
    await mcp('tools/call', toolCall('office_report_usage', { tokensIn: 50, tokensOut: 10, costUsd: 0.02 }));
    const tooBig = await mcp('tools/call', toolCall('office_report_usage', { tokensIn: 1e12, tokensOut: 0 }));
    assert.equal(tooBig.json.result.isError, true);
    const oldDay = await mcp('tools/call', toolCall('office_report_usage', { tokensIn: 1, tokensOut: 1, day: '2020-01-01' }));
    assert.equal(oldDay.json.result.isError, true);

    const usage = (await call('GET', `/workspaces/${wsId}/usage?days=7`)).json.usage;
    assert.equal(usage.length, 1);
    assert.equal(usage[0].agentId, agent.id);
    assert.equal(usage[0].tokensIn, 150);
    assert.equal(usage[0].tokensOut, 50);
    assert.ok(Math.abs(usage[0].costUsd - 0.03) < 1e-9);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] approval round trip: AI requests, user decides once, only the requesting AI can read it', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, mcp } = await setupAgent(hq.base);
    const req = parsed(await mcp('tools/call', toolCall('office_request_approval', { title: 'Merge PR 12', detail: 'All checks green' })));
    assert.equal(req.status, 'pending');
    const approvalId = req.approval.id;

    const pending = (await call('GET', `/workspaces/${wsId}/approvals?status=pending`)).json.approvals;
    assert.equal(pending.length, 1);
    assert.equal((await call('POST', `/workspaces/${wsId}/approvals/${approvalId}/decision`, { decision: 'maybe' })).status, 400);
    const decided = await call('POST', `/workspaces/${wsId}/approvals/${approvalId}/decision`, { decision: 'approved', note: 'Go' });
    assert.equal(decided.json.approval.status, 'approved');
    assert.equal((await call('POST', `/workspaces/${wsId}/approvals/${approvalId}/decision`, { decision: 'rejected' })).status, 409);

    const got = parsed(await mcp('tools/call', toolCall('office_get_approval', { approvalId })));
    assert.equal(got.approval.status, 'approved');
    assert.equal(got.approval.decisionNote, 'Go');
    const recent = parsed(await mcp('tools/call', toolCall('office_get_approval', {})));
    assert.equal(recent.approvals.length, 1);

    const other = await call('POST', `/workspaces/${wsId}/agents`, { displayName: 'Cursor', toolKind: 'cursor' });
    const otherToken = (await call('POST', `/workspaces/${wsId}/agents/${other.json.agent.id}/token`, {})).json.token;
    const peek = await mcpClient(hq.base, otherToken)('tools/call', toolCall('office_get_approval', { approvalId }));
    assert.equal(peek.json.result.isError, true);
    assert.match(peek.json.result.content[0].text, /HQ_APPROVAL_NOT_FOUND/);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] connector admin keys are stored encrypted and only a masked prefix is returned', async () => {
  const hq = await startHqServer({ ...HQ_TEST_ENV, HQ_CREDENTIAL_ENC_KEY: 'a'.repeat(64) });
  try {
    const { call, wsId } = await setupAgent(hq.base);
    const fakeKey = ['sk', 'admin', 'A'.repeat(30)].join('-');
    assert.equal((await call('POST', `/workspaces/${wsId}/connectors`, { provider: 'openai', adminKey: 'nope' })).status, 400);
    assert.equal((await call('POST', `/workspaces/${wsId}/connectors`, { provider: 'gemini', adminKey: fakeKey })).status, 400);
    const saved = await call('POST', `/workspaces/${wsId}/connectors`, { provider: 'openai', adminKey: fakeKey });
    assert.equal(saved.status, 201);
    assert.ok(!JSON.stringify(saved.json).includes(fakeKey));
    const row = await hq.db.prepare('SELECT ciphertext FROM hq_connector_credentials WHERE workspace_id = ?').get(wsId);
    assert.ok(!String(row.ciphertext).includes(fakeKey));
    const list = (await call('GET', `/workspaces/${wsId}/connectors`)).json.connectors;
    assert.equal(list.length, 1);
    const exported = await call('GET', '/account/export');
    assert.ok(!JSON.stringify(exported.json).includes(String(row.ciphertext)));
    assert.equal((await call('DELETE', `/workspaces/${wsId}/connectors/${list[0].id}`)).status, 200);
    assert.equal((await call('DELETE', `/workspaces/${wsId}/connectors/${list[0].id}`)).status, 404);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] MCP is excluded from the CSRF header gate and other tenants cannot use C routes', async () => {
  const hq = await startHqServer();
  try {
    const { wsId, agent } = await setupAgent(hq.base);
    const intruder = hqClient(hq.base);
    await intruder('POST', '/auth/mock', { subject: 'intruder' });
    for (const [method, route] of [
      ['POST', `/workspaces/${wsId}/agents/${agent.id}/token`],
      ['GET', `/workspaces/${wsId}/approvals`],
      ['GET', `/workspaces/${wsId}/usage`],
      ['GET', `/workspaces/${wsId}/connectors`],
      ['POST', `/workspaces/${wsId}/agents/${agent.id}/appearance/accept`],
      ['POST', `/workspaces/${wsId}/approvals/missing/decision`],
      ['POST', `/workspaces/${wsId}/connectors`],
      ['DELETE', `/workspaces/${wsId}/connectors/missing`],
    ]) {
      assert.equal((await intruder(method, route, method === 'POST' ? {} : undefined)).status, 404, route);
    }
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] a viewer member can read C data but cannot issue tokens, accept looks, decide or manage connectors', async () => {
  const hq = await startHqServer();
  try {
    const { wsId, agent } = await setupAgent(hq.base);
    const viewer = hqClient(hq.base);
    const viewerId = (await viewer('POST', '/auth/mock', { subject: 'viewer' })).json.user.id;
    await hq.db
      .prepare('INSERT INTO hq_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)')
      .run(wsId, viewerId, 'viewer', new Date().toISOString());
    assert.equal((await viewer('GET', `/workspaces/${wsId}/usage`)).status, 200);
    for (const [method, route] of [
      ['POST', `/workspaces/${wsId}/agents/${agent.id}/token`],
      ['POST', `/workspaces/${wsId}/agents/${agent.id}/appearance/accept`],
      ['POST', `/workspaces/${wsId}/approvals/missing/decision`],
      ['POST', `/workspaces/${wsId}/connectors`],
      ['DELETE', `/workspaces/${wsId}/connectors/missing`],
    ]) {
      const res = await viewer(method, route, method === 'POST' ? {} : undefined);
      assert.equal(res.status, 403, route);
      assert.equal(res.json.error, 'HQ_ROLE_REQUIRED', route);
    }
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] AI-written approval and reason text loses bidi and zero-width characters', async () => {
  const hq = await startHqServer();
  try {
    const { mcp } = await setupAgent(hq.base);
    const res = parsed(await mcp('tools/call', toolCall('office_request_approval', { title: 'Merge ‮evil‬ PR​ 9' })));
    assert.equal(res.approval.title, 'Merge evil PR 9');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-04] avatar-pack manifest supports ETag/304 revalidation and enforces tenant isolation', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agent } = await setupAgent(hq.base, 'pack-owner');
    const path = `/workspaces/${wsId}/agents/${agent.id}/avatar-pack`;
    const first = await call('GET', path);
    assert.equal(first.status, 200);
    assert.equal(first.json.pack.version, 1);
    assert.equal(first.json.pack.ownerId, `${wsId}:${agent.id}`);
    assert.equal(first.json.pack.width, 32);
    assert.equal(first.json.pack.height, 48);
    assert.equal(first.headers.get('cache-control'), 'private, max-age=60');
    const etag = first.headers.get('etag');
    assert.match(String(etag), /^"pxm1-[0-9a-f]{16}"$/);

    const revalidated = await call('GET', path, undefined, { 'if-none-match': String(etag) });
    assert.equal(revalidated.status, 304);

    const intruder = hqClient(hq.base);
    await intruder('POST', '/auth/mock', { subject: 'pack-intruder' });
    assert.equal((await intruder('GET', path)).status, 404);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] /connect snippets reach the served MCP endpoint the way real clients call it (init, notify, list, GET 405)', async () => {
  const { buildConnectSnippets } = await import('../../src/hq/connect/connectSnippets.ts');
  const hq = await startHqServer();
  try {
    const { tokenRes } = await setupAgent(hq.base);
    const origin = new URL(hq.base).origin;
    const snippets = buildConnectSnippets({ origin, mcpPath: tokenRes.json.mcpPath, serverName: tokenRes.json.serverName, token: tokenRes.json.token });
    const cursor = snippets.find((s) => s.tool === 'cursor');
    const config = JSON.parse(Buffer.from(String(new URL(String(cursor?.value)).searchParams.get('config')), 'base64').toString('utf8'));
    const headers = { ...config.headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    const post = (body: Json, extra: Record<string, string> = {}) =>
      fetch(config.url, { method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(body) });

    const init = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '0' } } });
    assert.equal(init.status, 200);
    assert.match(String(init.headers.get('content-type')), /application\/json/);
    const initBody = (await init.json()) as Json;
    assert.equal(initBody.result.protocolVersion, '2025-03-26');
    assert.equal(initBody.result.serverInfo.name, tokenRes.json.serverName);

    const notified = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { 'mcp-protocol-version': '2025-03-26' });
    assert.equal(notified.status, 202);
    const list = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { 'mcp-protocol-version': '2025-03-26' });
    assert.equal(((await list.json()) as Json).result.tools.length, 5);

    // 2025-03-26 clients may batch; notifications get no reply, an all-notification batch gets 202.
    const batch = await post([
      { jsonrpc: '2.0', id: 3, method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 4, method: 'tools/list' },
      { nope: true },
    ] as unknown as Json);
    const replies = (await batch.json()) as Json[];
    assert.deepEqual(replies.map((r) => r.id), [3, 4, null]);
    assert.equal(replies[2].error.code, -32600);
    assert.equal((await post([{ jsonrpc: '2.0', method: 'notifications/initialized' }] as unknown as Json)).status, 202);
    assert.equal((await post([] as unknown as Json)).status, 400);

    // Clients probe GET for a server stream and may DELETE a session; both must be 405, never 401 (which starts OAuth).
    for (const method of ['GET', 'DELETE']) {
      const res = await fetch(config.url, { method, headers: { authorization: config.headers.Authorization, accept: 'text/event-stream' } });
      assert.equal(res.status, 405, method);
      assert.equal(res.headers.get('allow'), 'POST');
    }
  } finally {
    await hq.close();
  }
});

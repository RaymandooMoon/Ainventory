// [UPM-HQ-02] HQ MCP agent tools (appearance, usage, approvals), connectors and usage (/api/hq/v1, flag-gated)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { setHqAgentCharacter } from '../../server/hq/hqAgentCharacter.js';
import { recordHqAgentActivity } from '../../server/hq/hqAgentProgress.js';
import { issueHqAgentToken } from '../../server/hq/hqAgentTokens.js';
import { createHqApproval, decideHqApproval } from '../../server/hq/hqApprovals.js';
import { deleteHqConnector, saveHqConnector } from '../../server/hq/hqConnectors.js';
import { createHqMcpHandler } from '../../server/hq/hqMcp.js';
import { recordHqUsage } from '../../server/hq/hqUsage.js';
import { setAgentAppearance } from '../../server/hq/hqWorkspaceService.js';
import { runHqUsageCollection } from '../../server/hq/usageCollectors/runUsageCollection.js';
import { HQ_TEST_ENV, deleteOwnAccount, hqClient, mcpClient, startHqServer, toolCall } from './hqTestHarness.ts';
import type { Json } from './hqTestHarness.ts';

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const yieldTick = () => new Promise<void>((resolve) => setTimeout(resolve, 10));

/** Minimal Postgres-dialect adapter whose transactions overlap unless serialized by FOR UPDATE row locks. */
function makePgMock(handlers: {
  get: (sql: string, args: unknown[]) => unknown;
  run: (sql: string, args: unknown[]) => { changes: number };
  all?: (sql: string, args: unknown[]) => unknown[];
  beforeOp?: (sql: string, args: unknown[]) => Promise<void>;
}) {
  const sqls: string[] = [];
  const ops: Array<{ sql: string; args: unknown[]; txId: number | null }> = [];
  const locks = new Map<string, Promise<void>>();
  let nextTxId = 0;
  const makeClient = (unlockers: Map<string, () => void>, txId: number | null) => ({
    dialect: 'postgres',
    async exec() {},
    prepare(sql: string) {
      const lockIfNeeded = async (args: unknown[]) => {
        if (!/\bFOR UPDATE\b/i.test(sql)) return;
        const table = /FROM\s+(\w+)/i.exec(sql)?.[1] ?? '';
        const key = `${table}:${String(args[0] ?? '')}`;
        if (unlockers.has(key)) return;
        while (locks.has(key)) await locks.get(key);
        let unlock!: () => void;
        const gate = new Promise<void>((resolve) => {
          unlock = resolve;
        });
        locks.set(key, gate);
        unlockers.set(key, () => {
          locks.delete(key);
          unlock();
        });
      };
      return {
        async get(...args: unknown[]) {
          sqls.push(sql);
          ops.push({ sql, args, txId });
          await lockIfNeeded(args);
          if (handlers.beforeOp) await handlers.beforeOp(sql, args);
          return handlers.get(sql, args);
        },
        async all(...args: unknown[]) {
          sqls.push(sql);
          ops.push({ sql, args, txId });
          return handlers.all ? handlers.all(sql, args) : [];
        },
        async run(...args: unknown[]) {
          sqls.push(sql);
          ops.push({ sql, args, txId });
          if (handlers.beforeOp) await handlers.beforeOp(sql, args);
          return handlers.run(sql, args);
        },
      };
    },
  });
  const db = {
    dialect: 'postgres',
    async exec() {},
    prepare(sql: string) {
      return makeClient(new Map(), null).prepare(sql);
    },
    async transaction<T>(fn: (tx: ReturnType<typeof makeClient>) => Promise<T>): Promise<T> {
      const txId = ++nextTxId;
      const unlockers = new Map<string, () => void>();
      try {
        return await fn(makeClient(unlockers, txId));
      } finally {
        for (const unlock of unlockers.values()) unlock();
      }
    },
  };
  return { db, sqls, ops };
}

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
    const lockedProposal = await propose({ ...LOOK, outfit: 'cardigan' });
    assert.equal(lockedProposal.json.result.isError, true);
    assert.equal(lockedProposal.json.result.content[0].text, 'HQ_APPEARANCE_LOCKED');
    const afterLocked = (await call('GET', `/workspaces/${wsId}/agents`)).json.agents[0];
    assert.equal(afterLocked.appearanceProposal, null);
    assert.equal(afterLocked.progress.tasksTotal, 2, 'rejected proposal does not count as activity');
    const audit = (await call('GET', `/workspaces/${wsId}/audit?limit=50`)).json.entries as Json[];
    assert.equal(audit.filter((e) => e.action === 'appearance.propose').length, 2);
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
    assert.equal((await call('POST', `/workspaces/${wsId}/connectors`, { age16Confirmed: true, provider: 'openai', adminKey: 'nope' })).status, 400);
    assert.equal((await call('POST', `/workspaces/${wsId}/connectors`, { age16Confirmed: true, provider: 'gemini', adminKey: fakeKey })).status, 400);
    const saved = await call('POST', `/workspaces/${wsId}/connectors`, { age16Confirmed: true, provider: 'openai', adminKey: fakeKey });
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

const testKey = (provider: string) => [...(provider === 'openai' ? ['sk', 'admin'] : ['sk', 'ant', 'admin']), randomBytes(16).toString('hex')].join('-');
const connectorEnv = (from = '2026-01-01T00:00:00Z') => ({ ...HQ_TEST_ENV, HQ_AGE_GATE_FROM: from, HQ_CREDENTIAL_ENC_KEY: randomBytes(32).toString('hex') });

test('[UPM-HQ-02] saving and replacing each provider key requires a fresh boolean age answer', async () => {
  const env = connectorEnv();
  const hq = await startHqServer(env);
  try {
    const { call, wsId } = await setupAgent(hq.base);
    const path = `/workspaces/${wsId}/connectors`;
    for (const provider of ['openai', 'anthropic']) {
      const input = { provider, adminKey: testKey(provider) };
      await assert.rejects(saveHqConnector(hq.db, wsId, input, env), { code: 'HQ_CONNECTOR_AGE_REQUIRED' });
      for (const age16Confirmed of [undefined, false, 1, 'true', [true]]) {
        const refused = await call('POST', path, { ...input, age16Confirmed, age14: true, ageConfirmedAt: new Date().toISOString() });
        assert.equal(refused.status, 400);
        assert.equal(refused.json.error, 'HQ_CONNECTOR_AGE_REQUIRED');
      }
      const start = Date.now();
      const saved = await call('POST', path, { ...input, age16Confirmed: true, ageConfirmedAt: '2000-01-01' });
      assert.equal(saved.status, 201);
      const { id, ageConfirmed } = saved.json.connector;
      assert.equal(ageConfirmed, true);
      const row = await hq.db.prepare('SELECT age_confirmed_at FROM hq_connector_credentials WHERE id = ?').get(id);
      assert.ok(Date.parse(row.age_confirmed_at) >= start && Date.parse(row.age_confirmed_at) <= Date.now());
      const replacement = { provider, adminKey: testKey(provider) };
      assert.equal((await call('POST', path, replacement)).status, 400);
      assert.ok((await call('GET', path)).json.connectors.some((c: Json) => c.id === id));
      const next = await call('POST', path, { ...replacement, age16Confirmed: true });
      assert.equal(next.status, 201);
      assert.notEqual(next.json.connector.id, id);
      assert.equal(next.json.connector.ageConfirmed, true);
    }
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] admin keys switch at midnight KST on 27 January, independently of sign-up', async (t) => {
  const cutoff = Date.parse('2027-01-26T15:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: cutoff - 1 });
  const hq = await startHqServer({ ...HQ_TEST_ENV, HQ_CREDENTIAL_ENC_KEY: randomBytes(32).toString('hex') });
  try {
    const call = hqClient(hq.base);
    const { workspace, user } = (await call('POST', '/auth/mock', { subject: 'owner' })).json;
    const path = `/workspaces/${workspace.id}/connectors`;
    const input = { provider: 'openai', adminKey: testKey('openai') };
    const answer = { age16Confirmed: true };
    const initial = await call('POST', path, { ...input, ...answer });
    assert.equal(initial.status, 201);
    assert.equal(initial.json.connector.ageConfirmed, false);
    const replacement = await call('POST', path, { ...input, adminKey: testKey('openai') });
    assert.equal(replacement.status, 201);
    const { id } = replacement.json.connector;
    const read = () => hq.db.prepare('SELECT age_confirmed_at, age_confirmed_by FROM hq_connector_credentials WHERE id = ?').get(id);
    assert.deepEqual({ ...await read() }, { age_confirmed_at: null, age_confirmed_by: null });
    const confirm = `${path}/${id}/confirm-age`;
    assert.equal((await call('POST', confirm, answer)).status, 404);

    t.mock.timers.tick(1);
    for (const provider of ['openai', 'anthropic']) {
      const refused = await call('POST', path, { provider, adminKey: testKey(provider) });
      assert.equal(refused.json.error, 'HQ_CONNECTOR_AGE_REQUIRED');
    }
    assert.equal((await call('POST', confirm, answer)).status, 200);
    assert.deepEqual({ ...await read() }, { age_confirmed_at: new Date(cutoff).toISOString(), age_confirmed_by: user.id });
    assert.equal((await call('POST', path, { ...input, ...answer })).status, 201);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] before the admin key age requirement starts, no key asks for an age and no time is stored', async () => {
  const hq = await startHqServer(connectorEnv('2999-01-01T00:00:00Z'));
  try {
    const { call, wsId } = await setupAgent(hq.base);
    const path = `/workspaces/${wsId}/connectors`;
    for (const body of [{}, { age16Confirmed: true }]) {
      const saved = await call('POST', path, { provider: 'openai', adminKey: testKey('openai'), ...body });
      assert.equal(saved.status, 201);
      const { id } = saved.json.connector;
      const row = await hq.db.prepare('SELECT age_confirmed_at, age_confirmed_by FROM hq_connector_credentials WHERE id = ?').get(id);
      assert.deepEqual([row.age_confirmed_at, row.age_confirmed_by], [null, null]);
      assert.equal((await call('POST', `${path}/${id}/confirm-age`, { age16Confirmed: true })).status, 404);
    }
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] only the owner can confirm a legacy key, once, without replacing it, and export and erase the time', async () => {
  const hq = await startHqServer(connectorEnv());
  try {
    const { call, wsId } = await setupAgent(hq.base);
    const path = `/workspaces/${wsId}/connectors`;
    const { id } = (await call('POST', path, { provider: 'openai', adminKey: testKey('openai'), age16Confirmed: true })).json.connector;
    await hq.db.prepare('UPDATE hq_connector_credentials SET age_confirmed_at = NULL, age_confirmed_by = NULL WHERE id = ?').run(id);
    const read = () => hq.db.prepare('SELECT * FROM hq_connector_credentials WHERE id = ?').get(id);
    const before = await read();
    const confirm = `${path}/${id}/confirm-age`;
    assert.equal((await call('GET', path)).json.connectors[0].ageConfirmed, false);
    assert.equal((await call('POST', confirm, {})).status, 400);
    const other = hqClient(hq.base);
    const login = (await other('POST', '/auth/mock', { subject: 'other' })).json;
    const answer = { age16Confirmed: true };
    assert.equal((await other('POST', confirm, answer)).status, 404);
    assert.equal((await other('POST', `/workspaces/${login.workspace.id}/connectors/${id}/confirm-age`, answer)).status, 404);
    await hq.db.prepare('INSERT INTO hq_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(wsId, login.user.id, 'admin', new Date().toISOString());
    assert.equal((await other('POST', confirm, answer)).status, 403);
    await hq.db.prepare("UPDATE hq_members SET role = 'viewer' WHERE workspace_id = ? AND user_id = ?").run(wsId, login.user.id);
    assert.equal((await other('POST', confirm, answer)).status, 403);
    assert.deepEqual(await read(), before);
    assert.equal((await call('POST', confirm, answer)).status, 200);
    const after = await read();
    assert.equal(after.ciphertext, before.ciphertext);
    assert.ok(Number.isFinite(Date.parse(after.age_confirmed_at)));
    assert.equal((await call('GET', path)).json.connectors[0].ageConfirmed, true);
    assert.equal((await call('POST', confirm, answer)).status, 200);
    assert.deepEqual(await read(), after);
    const data = (await call('GET', '/account/export')).json;
    assert.equal(data.user.ageConfirmedAt, null);
    assert.equal(data.workspaces[0].connectors[0].age_confirmed_at, after.age_confirmed_at);
    assert.equal((await deleteOwnAccount(call)).status, 200);
    assert.ok(!(await read()));
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] a key that an admin added in another office goes when that admin closes the account', async () => {
  const hq = await startHqServer(connectorEnv());
  try {
    const { call, wsId } = await setupAgent(hq.base);
    const admin = hqClient(hq.base);
    const { user } = (await admin('POST', '/auth/mock', { subject: 'admin' })).json;
    await hq.db.prepare('INSERT INTO hq_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(wsId, user.id, 'admin', new Date().toISOString());
    const path = `/workspaces/${wsId}/connectors`;
    const own = (await call('POST', path, { provider: 'openai', adminKey: testKey('openai'), age16Confirmed: true })).json.connector.id;
    const saved = await admin('POST', path, { provider: 'anthropic', adminKey: testKey('anthropic'), age16Confirmed: true });
    assert.equal(saved.status, 201);
    const data = (await admin('GET', '/account/export')).json;
    assert.ok(Date.parse(data.user.otherWorkspaceKeyConfirmations[0].age_confirmed_at));
    assert.equal((await call('GET', '/account/export')).json.workspaces[0].connectors.find((c: Json) => c.provider === 'anthropic').age_confirmed_at, null);
    assert.equal((await deleteOwnAccount(admin)).status, 200);
    assert.deepEqual((await call('GET', path)).json.connectors.map((c: Json) => c.id), [own]);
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
    // Too long is refused, never cut: the person would approve words they cannot see. Hidden characters do not count.
    const ask = (args: Record<string, unknown>) => mcp('tools/call', toolCall('office_request_approval', args));
    for (const args of [{ title: '가'.repeat(141) }, { title: 'Go', detail: 'x'.repeat(2001) }]) {
      const refused = await ask(args);
      assert.equal(refused.json.result.isError, true);
      assert.equal(refused.json.result.content[0].text, 'HQ_APPROVAL_TOO_LONG');
    }
    const longest = parsed(await ask({ title: '가'.repeat(140) + '\u200b', detail: '🙂'.repeat(2000) }));
    assert.equal(Array.from(String(longest.approval.title)).length, 140);
    assert.equal(Array.from(String(longest.approval.detail)).length, 2000);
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

test('[UPM-HQ-02] concurrent appearance accepts return 409 on the duplicate and keep the free re-choose', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agent, mcp } = await setupAgent(hq.base);
    const accept = () => call('POST', `/workspaces/${wsId}/agents/${agent.id}/appearance/accept`, {});
    await mcp('tools/call', toolCall('office_choose_appearance', { appearance: LOOK, reason: 'First look' }));
    const first = await Promise.all([accept(), accept()]);
    assert.deepEqual(first.map((r) => r.status).sort(), [200, 409]);
    assert.equal(first.find((r) => r.status === 200)?.json.verdict.reason, 'FIRST_CHOICE');
    assert.equal(first.find((r) => r.status === 409)?.json.error, 'HQ_APPEARANCE_NO_PROPOSAL');
    assert.equal((await call('GET', `/workspaces/${wsId}`)).json.entitlements.appearanceRechooseRemaining, 1);

    await mcp('tools/call', toolCall('office_choose_appearance', { appearance: { ...LOOK, outfit: 'blazer' }, reason: 'Second look' }));
    const second = await Promise.all([accept(), accept()]);
    assert.deepEqual(second.map((r) => r.status).sort(), [200, 409]);
    assert.equal(second.find((r) => r.status === 200)?.json.verdict.reason, 'BETA_RECHOOSE');
    assert.equal(second.find((r) => r.status === 409)?.json.error, 'HQ_APPEARANCE_NO_PROPOSAL');
    assert.equal((await call('GET', `/workspaces/${wsId}`)).json.entitlements.appearanceRechooseRemaining, 0);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] appearance accept locks entitlements on PostgreSQL so two agents share one free re-choose', async () => {
  const ent = {
    workspace_id: 'ws_1',
    plan: 'beta_free',
    max_agents: 6,
    appearance_change: 0,
    appearance_rechoose_remaining: 1,
    gemini_brief_daily: 5,
    retention_days: 7,
  };
  const makeAgentRow = (id: string, outfit: string) => ({
    id,
    workspace_id: 'ws_1',
    display_name: id,
    tool_kind: 'claude',
    appearance_json: JSON.stringify(LOOK),
    appearance_reason: 'Initial',
    appearance_proposal_json: JSON.stringify({ ...LOOK, outfit }),
    appearance_proposal_reason: `Swap ${id}`,
    created_at: '2026-01-01T00:00:00.000Z',
  });
  const agents = new Map<string, Json>([
    ['agt_1', makeAgentRow('agt_1', 'blazer')],
    ['agt_2', makeAgentRow('agt_2', 'cardigan')],
  ]);
  const pg = makePgMock({
    beforeOp: async (sql) => {
      if (sql.includes('hq_entitlements')) await yieldTick();
    },
    get: (sql, args) => {
      if (sql.includes('FROM hq_entitlements')) return { ...ent };
      if (sql.includes('FROM hq_agents')) {
        const row = agents.get(String(args[0]));
        return row && row.workspace_id === args[1] ? { ...row } : undefined;
      }
      return undefined;
    },
    run: (sql, args) => {
      if (sql.startsWith('UPDATE hq_entitlements')) {
        ent.appearance_rechoose_remaining = Number(args[0]);
      } else if (sql.startsWith('UPDATE hq_agents')) {
        const row = agents.get(String(args[2]));
        if (row && row.workspace_id === args[3]) {
          row.appearance_json = args[0];
          row.appearance_reason = args[1];
          row.appearance_proposal_json = null;
          row.appearance_proposal_reason = null;
        }
      }
      return { changes: 1 };
    },
  });
  const results = await Promise.allSettled([
    setAgentAppearance(pg.db, 'ws_1', 'agt_1'),
    setAgentAppearance(pg.db, 'ws_1', 'agt_2'),
  ]);
  const fulfilled = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof setAgentAppearance>>> => r.status === 'fulfilled');
  const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(fulfilled[0].value.verdict.reason, 'BETA_RECHOOSE');
  assert.equal(rejected.length, 1);
  const err = rejected[0].reason as { code?: string; status?: number };
  assert.equal(err.code, 'HQ_APPEARANCE_LOCKED');
  assert.equal(err.status, 403);
  assert.equal(ent.appearance_rechoose_remaining, 0);
  const remainingProposals = [...agents.values()].filter((row) => row.appearance_proposal_json !== null);
  assert.equal(remainingProposals.length, 1);
  assert.equal(pg.sqls.some((s) => s.includes('FROM hq_entitlements') && /FOR UPDATE/i.test(s)), true);
  assert.equal(pg.sqls.some((s) => s.includes('FROM hq_agents') && /FOR UPDATE/i.test(s)), true);
  const firstLock = pg.sqls.find((s) => /\bFOR UPDATE\b/i.test(s)) ?? '';
  assert.match(firstLock, /FROM hq_entitlements\b/);
});

test('[UPM-HQ-02] agent token issue locks the agent row on PostgreSQL so only one key stays valid', async () => {
  const tokens = new Map<string, { agent_id: string; workspace_id: string }>();
  const pg = makePgMock({
    beforeOp: async (sql) => {
      if (sql.startsWith('DELETE FROM hq_agent_tokens')) await yieldTick();
    },
    get: (sql, args) => {
      if (sql.includes('FROM hq_entitlements')) return args[0] === 'ws_1' ? { workspace_id: 'ws_1' } : undefined;
      if (sql.includes('FROM hq_agents')) return args[0] === 'agt_1' && args[1] === 'ws_1' ? { id: 'agt_1' } : undefined;
      return undefined;
    },
    run: (sql, args) => {
      if (sql.startsWith('DELETE FROM hq_agent_tokens')) {
        for (const [hash, row] of tokens) {
          if (row.agent_id === args[0]) tokens.delete(hash);
        }
      } else if (sql.startsWith('INSERT INTO hq_agent_tokens')) {
        tokens.set(String(args[0]), { agent_id: String(args[1]), workspace_id: String(args[2]) });
      }
      return { changes: 1 };
    },
  });
  const [t1, t2] = await Promise.all([
    issueHqAgentToken(pg.db, 'ws_1', 'agt_1'),
    issueHqAgentToken(pg.db, 'ws_1', 'agt_1'),
  ]);
  assert.equal(tokens.size, 1);
  const stored = tokens.keys().next().value;
  assert.ok(stored === sha256(t1) || stored === sha256(t2));
  const firstLock = pg.sqls.find((s) => /\bFOR UPDATE\b/i.test(s)) ?? '';
  assert.match(firstLock, /FROM hq_entitlements\b/);
  assert.equal(pg.sqls.some((s) => s.includes('FROM hq_agents') && /FOR UPDATE/i.test(s)), true);

  await assert.rejects(
    issueHqAgentToken(pg.db, 'ws_1', 'agt_missing'),
    (err: { code?: string; status?: number }) => err.code === 'HQ_AGENT_NOT_FOUND' && err.status === 404
  );
  assert.equal(tokens.size, 1);
});

test('[UPM-HQ-02] concurrent approval requests cannot exceed 20 pending per agent', async () => {
  const hq = await startHqServer();
  try {
    const { wsId, agent, mcp } = await setupAgent(hq.base);
    for (let i = 0; i < 19; i += 1) {
      const res = await mcp('tools/call', toolCall('office_request_approval', { title: `Action ${i}` }));
      assert.equal(Boolean(res.json.result?.isError), false);
    }
    const burst = await Promise.all(
      ['Approve A', 'Approve B', 'Approve C'].map((title) => mcp('tools/call', toolCall('office_request_approval', { title })))
    );
    assert.equal(burst.filter((r) => !r.json.result?.isError).length, 1);
    assert.equal(burst.filter((r) => r.json.result?.isError && r.json.result?.content?.[0]?.text === 'HQ_APPROVAL_QUEUE_FULL').length, 2);
    const count = await hq.db
      .prepare("SELECT COUNT(*) AS n FROM hq_approvals WHERE workspace_id = ? AND agent_id = ? AND status = 'pending'")
      .get(wsId, agent.id);
    assert.equal(Number(count.n), 20);
  } finally {
    await hq.close();
  }

  const approvals = new Map<string, Json>();
  for (let i = 0; i < 19; i += 1) {
    approvals.set(`apr_${i}`, {
      id: `apr_${i}`,
      workspace_id: 'ws_1',
      agent_id: 'agt_1',
      title: `Seed ${i}`,
      detail: '',
      status: 'pending',
      decision_note: null,
      created_at: '2026-01-01T00:00:00.000Z',
      decided_at: null,
    });
  }
  const pg = makePgMock({
    beforeOp: async (sql) => {
      if (sql.includes('SELECT COUNT(*)')) await yieldTick();
    },
    get: (sql, args) => {
      if (sql.includes('FROM hq_entitlements')) return args[0] === 'ws_1' ? { workspace_id: 'ws_1' } : undefined;
      if (sql.includes('FROM hq_agents')) return args[0] === 'agt_1' && args[1] === 'ws_1' ? { id: 'agt_1' } : undefined;
      if (sql.includes('SELECT COUNT(*)')) {
        return { n: [...approvals.values()].filter((r) => r.workspace_id === args[0] && r.agent_id === args[1] && r.status === 'pending').length };
      }
      if (sql.includes('FROM hq_approvals WHERE id = ?')) {
        const row = approvals.get(String(args[0]));
        return row ? { ...row } : undefined;
      }
      return undefined;
    },
    run: (sql, args) => {
      if (sql.startsWith('INSERT INTO hq_approvals')) {
        approvals.set(String(args[0]), {
          id: args[0],
          workspace_id: args[1],
          agent_id: args[2],
          title: args[3],
          detail: args[4],
          status: 'pending',
          decision_note: null,
          created_at: args[5],
          decided_at: null,
        });
      }
      return { changes: 1 };
    },
  });
  const results = await Promise.allSettled([
    createHqApproval(pg.db, { workspaceId: 'ws_1', agentId: 'agt_1', title: 'Approve A', detail: '' }),
    createHqApproval(pg.db, { workspaceId: 'ws_1', agentId: 'agt_1', title: 'Approve B', detail: '' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  assert.equal(rejected.length, 1);
  const err = rejected[0].reason as { code?: string; status?: number };
  assert.equal(err.code, 'HQ_APPROVAL_QUEUE_FULL');
  assert.equal(err.status, 429);
  assert.equal(approvals.size, 20);
  const firstLock = pg.sqls.find((s) => /\bFOR UPDATE\b/i.test(s)) ?? '';
  assert.match(firstLock, /FROM hq_entitlements\b/);
  assert.equal(pg.sqls.some((s) => s.includes('FROM hq_agents') && /FOR UPDATE/i.test(s)), true);
});

test('[UPM-HQ-02] workspace writes lock entitlements first on PostgreSQL, refuse missing workspaces, and audit in the same transaction', async () => {
  const now = new Date('2026-12-26T00:00:00.000Z');
  let hasEntitlement = true;
  const ent: Json = {
    workspace_id: 'ws_1',
    plan: 'beta_free',
    max_agents: 6,
    appearance_change: 0,
    appearance_rechoose_remaining: 1,
    gemini_brief_daily: 5,
    retention_days: 7,
  };
  const agent: Json = {
    id: 'agt_1',
    workspace_id: 'ws_1',
    display_name: 'Claude',
    tool_kind: 'claude',
    appearance_json: null,
    appearance_reason: null,
    appearance_proposal_json: JSON.stringify(LOOK),
    appearance_proposal_reason: 'First',
    created_at: now.toISOString(),
  };
  const approvals = new Map<string, Json>();
  const connectors = new Map<string, Json>();
  const audits: Array<{ action: string; actor: string; workspaceId: string }> = [];
  const pg = makePgMock({
    get: (sql, args) => {
      if (sql.includes('FROM hq_entitlements')) return hasEntitlement && args[0] === 'ws_1' ? { ...ent } : undefined;
      if (sql.includes('FROM hq_users')) return args[0] === 'usr_1' ? { id: 'usr_1' } : undefined;
      if (sql.includes('FROM hq_members')) return args[0] === 'ws_1' && args[1] === 'usr_1' ? { role: 'owner' } : undefined;
      if (sql.includes('FROM hq_agents')) return args[0] === 'agt_1' && args[1] === 'ws_1' ? { ...agent } : undefined;
      if (sql.includes('SELECT COUNT(*)')) {
        return { n: [...approvals.values()].filter((r) => r.workspace_id === args[0] && r.agent_id === args[1] && r.status === 'pending').length };
      }
      if (sql.includes('FROM hq_approvals WHERE id = ?')) {
        const row = approvals.get(String(args[0]));
        return row && (!sql.includes('workspace_id = ?') || row.workspace_id === args[1]) ? { ...row } : undefined;
      }
      if (sql.includes('FROM hq_connector_credentials WHERE id = ?')) {
        const row = connectors.get(String(args[0]));
        return row ? { ...row } : undefined;
      }
      return undefined;
    },
    run: (sql, args) => {
      if (sql.startsWith('UPDATE hq_agents')) {
        agent.appearance_json = args[0];
        agent.appearance_reason = args[1];
        agent.appearance_proposal_json = null;
        agent.appearance_proposal_reason = null;
      } else if (sql.startsWith('INSERT INTO hq_approvals')) {
        approvals.set(String(args[0]), {
          id: args[0],
          workspace_id: args[1],
          agent_id: args[2],
          title: args[3],
          detail: args[4],
          status: 'pending',
          decision_note: null,
          created_at: args[5],
          decided_at: null,
        });
      } else if (sql.startsWith('UPDATE hq_approvals')) {
        const row = approvals.get(String(args[4]));
        if (!row || row.workspace_id !== args[5] || row.status !== 'pending') return { changes: 0 };
        row.status = args[0];
        row.decided_by = args[1];
        row.decision_note = args[2];
        row.decided_at = args[3];
      } else if (sql.startsWith('INSERT INTO hq_connector_credentials')) {
        connectors.set(String(args[0]), {
          id: args[0],
          workspace_id: args[1],
          provider: args[2],
          ciphertext: args[3],
          masked_prefix: args[4],
          created_at: args[5],
          last_polled_at: null,
        });
      } else if (sql.startsWith('DELETE FROM hq_connector_credentials WHERE id = ?')) {
        return { changes: connectors.delete(String(args[0])) ? 1 : 0 };
      } else if (sql.startsWith('INSERT INTO hq_audit_log')) {
        audits.push({ workspaceId: String(args[1]), actor: String(args[2]), action: String(args[3]) });
      }
      return { changes: 1 };
    },
  });

  const checkWriteTx = (startIdx: number, writePrefix: string, expectedAction?: string, expectAgentLock = false) => {
    const slice = pg.ops.slice(startIdx);
    const lockOps = slice.filter((op) => /\bFOR UPDATE\b/i.test(op.sql));
    assert.ok(lockOps.length > 0, `expected a FOR UPDATE lock for ${writePrefix}`);
    assert.match(lockOps[0].sql, /FROM hq_entitlements\b/);
    assert.notEqual(lockOps[0].txId, null);
    if (expectAgentLock) {
      assert.ok(lockOps.length >= 2, `expected agent lock after entitlement lock for ${writePrefix}`);
      assert.match(lockOps[1].sql, /FROM hq_agents\b/);
      assert.equal(lockOps[1].txId, lockOps[0].txId);
    }
    const writeOp = slice.find((op) => op.sql.startsWith(writePrefix));
    assert.ok(writeOp, `expected ${writePrefix}`);
    assert.equal(writeOp.txId, lockOps[0].txId);
    if (expectedAction) {
      const auditOp = slice.find((op) => op.sql.startsWith('INSERT INTO hq_audit_log') && op.args[3] === expectedAction);
      assert.ok(auditOp, `expected audit ${expectedAction}`);
      assert.equal(auditOp.txId, writeOp.txId);
      assert.equal(auditOp.args[2], 'usr_1');
    }
  };

  let start = pg.ops.length;
  await issueHqAgentToken(pg.db, 'ws_1', 'agt_1', now, { auditActor: 'usr_1' });
  checkWriteTx(start, 'INSERT INTO hq_agent_tokens', 'agent.token.issue', true);

  start = pg.ops.length;
  await setAgentAppearance(pg.db, 'ws_1', 'agt_1', undefined, { auditActor: 'usr_1' });
  checkWriteTx(start, 'UPDATE hq_agents', 'appearance.accept', true);

  start = pg.ops.length;
  const approval = await createHqApproval(pg.db, { workspaceId: 'ws_1', agentId: 'agt_1', title: 'Deploy', detail: 'Green' }, now);
  checkWriteTx(start, 'INSERT INTO hq_approvals', undefined, true);

  start = pg.ops.length;
  await decideHqApproval(pg.db, 'ws_1', approval.id, { decision: 'approved', note: 'Go', actor: 'usr_1', auditActor: 'usr_1' }, now);
  checkWriteTx(start, 'UPDATE hq_approvals', 'approval.approved');

  start = pg.ops.length;
  await setHqAgentCharacter(pg.db, 'ws_1', 'agt_1', 'pulse', now, { auditActor: 'usr_1' });
  checkWriteTx(start, 'INSERT INTO hq_agent_character', 'agent.character', true);

  const fakeKey = ['sk', 'admin', 'B'.repeat(30)].join('-');
  const encEnv: Record<string, string | undefined> = { HQ_CREDENTIAL_ENC_KEY: 'a'.repeat(64) };
  start = pg.ops.length;
  const connector = await saveHqConnector(pg.db, 'ws_1', { age16Confirmed: true, provider: 'openai', adminKey: fakeKey }, encEnv, now, { auditActor: 'usr_1' });
  checkWriteTx(start, 'INSERT INTO hq_connector_credentials', 'connector.save');

  start = pg.ops.length;
  await deleteHqConnector(pg.db, 'ws_1', connector.id, { auditActor: 'usr_1' });
  checkWriteTx(start, 'DELETE FROM hq_connector_credentials', 'connector.delete');

  assert.deepEqual(
    audits.map((a) => a.action),
    ['agent.token.issue', 'appearance.accept', 'approval.approved', 'agent.character', 'connector.save', 'connector.delete']
  );

  hasEntitlement = false;
  const beforeMissing = pg.ops.length;
  const isWsNotFound = (err: { code?: string; status?: number }) => err.code === 'HQ_WORKSPACE_NOT_FOUND' && err.status === 404;
  await assert.rejects(issueHqAgentToken(pg.db, 'ws_1', 'agt_1', now, { auditActor: 'usr_1' }), isWsNotFound);
  await assert.rejects(setAgentAppearance(pg.db, 'ws_1', 'agt_1', undefined, { auditActor: 'usr_1' }), isWsNotFound);
  await assert.rejects(createHqApproval(pg.db, { workspaceId: 'ws_1', agentId: 'agt_1', title: 'Deploy', detail: 'Green' }, now), isWsNotFound);
  await assert.rejects(decideHqApproval(pg.db, 'ws_1', approval.id, { decision: 'approved', note: 'Go', actor: 'usr_1', auditActor: 'usr_1' }, now), isWsNotFound);
  await assert.rejects(setHqAgentCharacter(pg.db, 'ws_1', 'agt_1', 'pulse', now, { auditActor: 'usr_1' }), isWsNotFound);
  await assert.rejects(saveHqConnector(pg.db, 'ws_1', { age16Confirmed: true, provider: 'openai', adminKey: fakeKey }, encEnv, now, { auditActor: 'usr_1' }), isWsNotFound);
  await assert.rejects(deleteHqConnector(pg.db, 'ws_1', 'con_missing', { auditActor: 'usr_1' }), isWsNotFound);
  assert.equal(pg.ops.slice(beforeMissing).some((op) => /^(INSERT|UPDATE|DELETE)\b/.test(op.sql)), false);
});

test('[UPM-HQ-02] MCP proposal, usage, approval, progress and collector writes lock workspace first on PostgreSQL and skip/refuse missing rows', async () => {
  const now = new Date('2026-12-26T00:00:00.000Z');
  const encEnv: Record<string, string | undefined> = { HQ_CREDENTIAL_ENC_KEY: 'a'.repeat(64) };
  const fakeOpenAiKey = ['sk', 'admin', 'C'.repeat(30)].join('-');
  const fakeAnthropicKey = ['sk', 'ant', 'admin01', 'D'.repeat(30)].join('-');
  const token = `hqa_${'t'.repeat(43)}`;
  const liveWorkspaces = new Set<string>(['ws_1', 'ws_2']);
  const liveAgents = new Set<string>(['agt_1']);
  const connectors = new Map<string, Json>();
  const usageRows = new Map<string, Json>();
  const unansweredDays: string[] = []; // workspaces that got "this day was not reported" rows
  const progressRows = new Map<string, Json>();
  const approvals = new Map<string, Json>();
  const audits: Array<{ workspaceId: string; actor: string; action: string }> = [];
  const lastPolled: Array<{ id: string; workspaceId: string; at: string }> = [];

  const pg = makePgMock({
    get: (sql, args) => {
      if (sql.includes('FROM hq_entitlements')) {
        return liveWorkspaces.has(String(args[0])) ? { workspace_id: args[0] } : undefined;
      }
      if (sql.includes('FROM hq_agent_tokens t JOIN hq_agents a')) {
        return args[0] === sha256(token)
          ? {
              agent_id: 'agt_1',
              workspace_id: 'ws_1',
              last_used_at: new Date().toISOString(),
              display_name: 'Claude',
              tool_kind: 'claude',
              appearance_json: null,
            }
          : undefined;
      }
      if (sql.includes('FROM rate_limit_buckets')) {
        return { window_start_ms: 0, count: 1, expires_at_ms: Date.now() + 60_000 };
      }
      if (sql.includes('FROM hq_agents WHERE id = ? AND workspace_id = ?')) {
        return liveAgents.has(String(args[0])) && args[1] === 'ws_1' ? { id: args[0] } : undefined;
      }
      if (sql.includes('SELECT COUNT(*)')) {
        return { n: [...approvals.values()].filter((r) => r.workspace_id === args[0] && r.agent_id === args[1] && r.status === 'pending').length };
      }
      if (sql.includes('FROM hq_approvals WHERE id = ?')) {
        return approvals.get(String(args[0]));
      }
      if (sql.includes('FROM hq_connector_credentials WHERE id = ? AND workspace_id = ?')) {
        const row = connectors.get(String(args[0]));
        return row && row.workspace_id === args[1] ? { ...row } : undefined;
      }
      if (sql.includes('FROM hq_connector_credentials WHERE id = ?')) {
        return connectors.get(String(args[0]));
      }
      return undefined;
    },
    all: (sql) => {
      if (sql.includes('FROM hq_connector_credentials')) {
        return [...connectors.values()].map((r) => ({ ...r }));
      }
      return [];
    },
    run: (sql, args) => {
      if (sql.startsWith('INSERT INTO hq_approvals')) {
        approvals.set(String(args[0]), {
          id: args[0],
          workspace_id: args[1],
          agent_id: args[2],
          title: args[3],
          detail: args[4],
          status: 'pending',
          decision_note: null,
          created_at: args[5],
          decided_at: null,
        });
      } else if (sql.startsWith('INSERT INTO hq_audit_log')) {
        audits.push({ workspaceId: String(args[1]), actor: String(args[2]), action: String(args[3]) });
      } else if (sql.startsWith('INSERT INTO hq_agent_progress')) {
        progressRows.set(String(args[0]), { workspace_id: args[1], tasks_total: args[2] });
      } else if (sql.startsWith('INSERT INTO hq_usage_daily') && sql.endsWith('DO NOTHING')) {
        unansweredDays.push(String(args[0]));
      } else if (sql.startsWith('INSERT INTO hq_usage_daily')) {
        usageRows.set(`${String(args[0])}:${String(args[1])}:${String(args[2])}:${String(args[3])}`, { tokensIn: args[4] });
      } else if (sql.startsWith('INSERT INTO hq_connector_credentials')) {
        connectors.set(String(args[0]), {
          id: args[0],
          workspace_id: args[1],
          provider: args[2],
          ciphertext: args[3],
          masked_prefix: args[4],
          created_at: args[5],
          last_polled_at: null,
        });
      } else if (sql.startsWith('UPDATE hq_connector_credentials SET last_polled_at')) {
        lastPolled.push({ id: String(args[1]), workspaceId: String(args[2]), at: String(args[0]) });
      }
      return { changes: 1 };
    },
  });

  const handler = createHqMcpHandler(pg.db, { env: {} });
  const callMcp = async (tool: string, args: Json) => {
    let statusCode = 200;
    let body: Json = {};
    const req = {
      headers: { authorization: `Bearer ${token}` },
      ip: '127.0.0.1',
      body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } },
    };
    const res = {
      set() {
        return this;
      },
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: Json) {
        body = payload;
        return this;
      },
      end() {
        return this;
      },
    };
    await handler(req as never, res as never, (err: unknown) => {
      throw err;
    });
    return { statusCode, body };
  };

  const checkLockedAgentTx = (
    startIdx: number,
    writePrefix: string,
    opts: { action?: string; expectProgress?: boolean } = {}
  ) => {
    const slice = pg.ops.slice(startIdx);
    const locks = slice.filter((op) => /\bFOR UPDATE\b/i.test(op.sql));
    assert.ok(locks.length >= 2, `expected workspace + agent locks for ${writePrefix}`);
    assert.match(locks[0].sql, /FROM hq_entitlements\b/);
    assert.match(locks[1].sql, /FROM hq_agents\b/);
    assert.notEqual(locks[0].txId, null);
    assert.equal(locks[1].txId, locks[0].txId);
    const writeOp = slice.find((op) => op.sql.startsWith(writePrefix));
    assert.ok(writeOp, `expected ${writePrefix}`);
    assert.equal(writeOp.txId, locks[0].txId);
    if (opts.action) {
      const auditOp = slice.find((op) => op.sql.startsWith('INSERT INTO hq_audit_log') && op.args[3] === opts.action);
      assert.ok(auditOp, `expected audit ${opts.action}`);
      assert.equal(auditOp.txId, writeOp.txId);
      assert.equal(auditOp.args[2], 'agt_1');
    }
    if (opts.expectProgress) {
      const progOp = slice.find((op) => op.sql.startsWith('INSERT INTO hq_agent_progress'));
      assert.ok(progOp, `expected progress write for ${writePrefix}`);
      assert.equal(progOp.txId, writeOp.txId);
    }
  };

  let start = pg.ops.length;
  const proposed = await callMcp('office_choose_appearance', { appearance: LOOK, reason: 'Calm' });
  assert.equal(proposed.statusCode, 200);
  assert.equal(Boolean(proposed.body.result?.isError), false);
  checkLockedAgentTx(start, 'UPDATE hq_agents', { action: 'appearance.propose', expectProgress: true });

  start = pg.ops.length;
  const reported = await callMcp('office_report_usage', { tokensIn: 12, tokensOut: 4 });
  assert.equal(reported.statusCode, 200);
  assert.equal(Boolean(reported.body.result?.isError), false);
  checkLockedAgentTx(start, 'INSERT INTO hq_usage_daily', { expectProgress: true });

  start = pg.ops.length;
  const requested = await callMcp('office_request_approval', { title: 'Ship', detail: 'OK' });
  assert.equal(requested.statusCode, 200);
  assert.equal(Boolean(requested.body.result?.isError), false);
  checkLockedAgentTx(start, 'INSERT INTO hq_approvals', { action: 'approval.request', expectProgress: true });

  start = pg.ops.length;
  assert.equal(await recordHqAgentActivity(pg.db, { workspaceId: 'ws_1', agentId: 'agt_1', task: true }, now), true);
  checkLockedAgentTx(start, 'INSERT INTO hq_agent_progress', { expectProgress: true });

  assert.deepEqual(audits.map((a) => a.action), ['appearance.propose', 'approval.request']);
  assert.equal(progressRows.get('agt_1')?.workspace_id, 'ws_1');

  // Missing agent: refuse or skip with zero hq_* writes.
  liveAgents.delete('agt_1');
  const isAgentNotFound = (err: { code?: string; status?: number }) => err.code === 'HQ_AGENT_NOT_FOUND' && err.status === 404;
  start = pg.ops.length;
  assert.equal((await callMcp('office_choose_appearance', { appearance: LOOK, reason: 'Calm' })).body.result?.content?.[0]?.text, 'HQ_AGENT_NOT_FOUND');
  assert.equal((await callMcp('office_report_usage', { tokensIn: 1, tokensOut: 1 })).body.result?.content?.[0]?.text, 'HQ_AGENT_NOT_FOUND');
  assert.equal((await callMcp('office_request_approval', { title: 'Late' })).body.result?.content?.[0]?.text, 'HQ_AGENT_NOT_FOUND');
  await assert.rejects(recordHqUsage(pg.db, { workspaceId: 'ws_1', agentId: 'agt_1', source: 'self_report' }, { tokensIn: 1, tokensOut: 1 }, now, { recordActivity: true }), isAgentNotFound);
  assert.equal(await recordHqAgentActivity(pg.db, { workspaceId: 'ws_1', agentId: 'agt_1', task: true }, now), false);
  assert.equal(pg.ops.slice(start).some((op) => /^(INSERT|UPDATE|DELETE)\s+(?:INTO\s+)?hq_/i.test(op.sql)), false);

  // Missing workspace: refuse or skip with zero hq_* writes.
  liveAgents.add('agt_1');
  liveWorkspaces.delete('ws_1');
  const isWsNotFound = (err: { code?: string; status?: number }) => err.code === 'HQ_WORKSPACE_NOT_FOUND' && err.status === 404;
  start = pg.ops.length;
  assert.equal((await callMcp('office_choose_appearance', { appearance: LOOK, reason: 'Calm' })).body.result?.content?.[0]?.text, 'HQ_WORKSPACE_NOT_FOUND');
  assert.equal((await callMcp('office_report_usage', { tokensIn: 1, tokensOut: 1 })).body.result?.content?.[0]?.text, 'HQ_WORKSPACE_NOT_FOUND');
  assert.equal((await callMcp('office_request_approval', { title: 'Late' })).body.result?.content?.[0]?.text, 'HQ_WORKSPACE_NOT_FOUND');
  await assert.rejects(createHqApproval(pg.db, { workspaceId: 'ws_1', agentId: 'agt_1', title: 'Late' }, now, { auditActor: 'agt_1', recordActivity: true }), isWsNotFound);
  await assert.rejects(recordHqUsage(pg.db, { workspaceId: 'ws_1', agentId: 'agt_1', source: 'self_report' }, { tokensIn: 1, tokensOut: 1 }, now, { recordActivity: true }), isWsNotFound);
  assert.equal(await recordHqAgentActivity(pg.db, { workspaceId: 'ws_1', agentId: 'agt_1', task: true }, now), false);
  assert.equal(pg.ops.slice(start).some((op) => /^(INSERT|UPDATE|DELETE)\s+(?:INTO\s+)?hq_/i.test(op.sql)), false);

  // Usage collector: outside call runs before any lock; deleted workspace or connector writes nothing and does not stop others.
  liveWorkspaces.add('ws_1');
  const c1 = await saveHqConnector(pg.db, 'ws_1', { age16Confirmed: true, provider: 'openai', adminKey: fakeOpenAiKey }, encEnv, now);
  const c2 = await saveHqConnector(pg.db, 'ws_2', { age16Confirmed: true, provider: 'anthropic', adminKey: fakeAnthropicKey }, encEnv, now);
  usageRows.clear();
  start = pg.ops.length;
  let sawLockBeforeOpenAiFetch = false;
  const collectors = {
    openai: async () => {
      sawLockBeforeOpenAiFetch = pg.ops.slice(start).some((op) => /\bFOR UPDATE\b/i.test(op.sql));
      liveWorkspaces.delete('ws_1');
      return [{ day: '2026-12-25', tokensIn: 9, tokensOut: 1, costUsd: 0.1, errors: 0 }];
    },
    anthropic: async () => [{ day: '2026-12-25', tokensIn: 5, tokensOut: 2, costUsd: 0.2, errors: 0 }],
  };
  const summary = await runHqUsageCollection(pg.db, { env: encEnv, now, collectors: collectors as never });
  assert.equal(sawLockBeforeOpenAiFetch, false);
  assert.equal(summary.connectors, 2);
  assert.equal(summary.rows, 1);
  assert.equal(summary.failures.length, 0);
  assert.deepEqual([...usageRows.keys()], ['ws_2:connector:anthropic:2026-12-25:anthropic']);
  assert.deepEqual(unansweredDays, ['ws_2']);
  assert.deepEqual(lastPolled.map((p) => [p.id, p.workspaceId]), [[c2.id, 'ws_2']]);
  const ws2Slice = pg.ops.slice(start);
  const ws2Locks = ws2Slice.filter((op) => /\bFOR UPDATE\b/i.test(op.sql) && String(op.args[0]) !== 'ws_1');
  assert.equal(ws2Locks.length, 2);
  assert.match(ws2Locks[0].sql, /FROM hq_entitlements\b/);
  assert.match(ws2Locks[1].sql, /FROM hq_connector_credentials\b/);
  assert.equal(ws2Locks[1].txId, ws2Locks[0].txId);
  const ws2UsageOp = ws2Slice.find((op) => op.sql.startsWith('INSERT INTO hq_usage_daily'));
  const ws2PollOp = ws2Slice.find((op) => op.sql.startsWith('UPDATE hq_connector_credentials SET last_polled_at'));
  assert.equal(ws2UsageOp?.txId, ws2Locks[0].txId);
  assert.equal(ws2PollOp?.txId, ws2Locks[0].txId);

  // Deleting the connector row during the outside call writes nothing and records no error.
  connectors.delete(c1.id);
  start = pg.ops.length;
  const skipped = await runHqUsageCollection(pg.db, {
    env: encEnv,
    now,
    collectors: {
      anthropic: async () => {
        connectors.delete(c2.id);
        return [{ day: '2026-12-26', tokensIn: 99, tokensOut: 1, costUsd: 0, errors: 0 }];
      },
    } as never,
  });
  assert.equal(skipped.connectors, 1);
  assert.equal(skipped.rows, 0);
  assert.equal(skipped.failures.length, 0);
  assert.equal(pg.ops.slice(start).some((op) => /^(INSERT|UPDATE|DELETE)\s+(?:INTO\s+)?hq_/i.test(op.sql)), false);
});

test('[UPM-HQ-02] pending approvals list covers workspace capacity while keeping the history limit at 100', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agent } = await setupAgent(hq.base);
    const agentIds = [agent.id as string];
    for (let i = 1; i < 6; i += 1) {
      agentIds.push((await call('POST', `/workspaces/${wsId}/agents`, { displayName: `AI ${i}`, toolKind: 'claude' })).json.agent.id as string);
    }
    const baseMs = Date.parse('2026-12-26T00:00:00.000Z');
    const insert = hq.db.prepare(
      'INSERT INTO hq_approvals (id, workspace_id, agent_id, title, status, created_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (let a = 0; a < agentIds.length; a += 1) {
      for (let i = 0; i < 20; i += 1) {
        const at = new Date(baseMs + (a * 20 + i) * 1000).toISOString();
        await insert.run(`apr_p_${a}_${i}`, wsId, agentIds[a], `Pending ${a}-${i}`, 'pending', at, null);
      }
    }
    for (let i = 0; i < 105; i += 1) {
      const at = new Date(baseMs + (200 + i) * 1000).toISOString();
      await insert.run(`apr_d_${i}`, wsId, agentIds[0], `Done ${i}`, 'approved', at, at);
    }

    assert.equal((await call('GET', `/workspaces/${wsId}/approvals?status=pending`)).json.approvals.length, 120);
    assert.equal((await call('GET', `/workspaces/${wsId}/approvals?status=approved`)).json.approvals.length, 100);
    assert.equal((await call('GET', `/workspaces/${wsId}/approvals`)).json.approvals.length, 100);

    await hq.db.prepare('UPDATE hq_entitlements SET max_agents = 7 WHERE workspace_id = ?').run(wsId);
    for (let i = 0; i < 20; i += 1) {
      const at = new Date(baseMs + (400 + i) * 1000).toISOString();
      await insert.run(`apr_p_6_${i}`, wsId, 'agt_7', `Pending 6-${i}`, 'pending', at, null);
    }
    assert.equal((await call('GET', `/workspaces/${wsId}/approvals?status=pending`)).json.approvals.length, 140);
  } finally {
    await hq.close();
  }
});

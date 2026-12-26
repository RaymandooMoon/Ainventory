// [UPM-HQ-02] Exercise MCP and the Connect summary on the same SQLite database.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { listHqWorkLog, setHqAgentStatus } from '../../server/hq/hqAgentStatus.js';
import { issueHqAgentToken } from '../../server/hq/hqAgentTokens.js';
import { createHqMcpHandler, listHqMcpTools } from '../../server/hq/hqMcp.js';
import { upsertHqUser } from '../../server/hq/hqUserStore.js';
import { createAgent, createWorkspace, listAgents } from '../../server/hq/hqWorkspaceService.js';
import { toolCall, type Json } from './hqTestHarness.ts';

const look = { body: 'skin-2', outfit: 'hoodie', hair: 'curly', accessory: 'headphones' };

async function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hq-reports-'));
  const { db, closeAndFlush } = await createDatabaseAdapter({ databaseUrl: '', dbPath: join(dir, 'hq.db') });
  t.after(() => {
    closeAndFlush();
    rmSync(dir, { recursive: true, force: true });
  });
  const { user } = await upsertHqUser(db, { provider: 'github', subject: 'owner' });
  assert.ok(user);
  const { id: workspaceId } = await createWorkspace(db, user.id);
  const { id: agentId } = await createAgent(db, workspaceId);
  const token = await issueHqAgentToken(db, workspaceId, agentId);
  const events: unknown[] = [];
  const publish = async (...args: unknown[]) => {
    events.push(args);
    return true;
  };
  const batch = async (calls: Json[], bearer = token, adapter = db): Promise<Json[]> => {
    const body = calls.map((params, id) => ({ jsonrpc: '2.0', id, method: 'tools/call', params }));
    const req = { headers: { authorization: `Bearer ${bearer}` }, body };
    const handler = createHqMcpHandler(adapter, { publish });
    const replies = await handler(req, { json: (payload: Json[]) => payload }, (err: unknown) => { throw err; });
    const hash = createHash('sha256').update(bearer).digest('hex');
    const output = JSON.stringify([replies, events, await listAgents(db, workspaceId)]);
    assert.ok(!output.includes(hash) && !output.includes(bearer));
    return replies;
  };
  const status = async (input: Json) => (await batch([toolCall('office_set_status', input)]))[0].result.structuredContent;
  const summary = async () => (await listAgents(db, workspaceId)).find((a: Json) => a.id === agentId);
  return { db, workspaceId, agentId, token, events, batch, status, summary, user };
}

test('rotation after authentication rejects all four writes without side effects', async (t) => {
  const { db, workspaceId, agentId, token, events, batch, summary } = await setup(t);
  // Rotate before the first transaction following the initial lookup.
  const rotating = {
    ...db,
    async transaction(fn: Parameters<typeof db.transaction>[0]) {
      rotating.transaction = db.transaction;
      await issueHqAgentToken(db, workspaceId, agentId);
      return db.transaction(fn);
    },
  };
  const replies = await batch([
    toolCall('office_set_status', { status: 'working' }),
    toolCall('office_choose_appearance', { appearance: look, reason: 'Testing' }),
    toolCall('office_report_usage', { tokensIn: 1, tokensOut: 2 }),
    toolCall('office_request_approval', { title: 'Test' }),
  ], token, rotating);
  assert.deepEqual(replies.map((r) => r.result.isError && r.result.content[0].text), Array(4).fill('HQ_AGENT_KEY_REPLACED'));
  assert.deepEqual(events, []);
  for (const table of ['hq_agent_status', 'hq_agent_work_log', 'hq_agent_progress', 'hq_usage_daily', 'hq_approvals', 'hq_audit_log']) {
    assert.equal((await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).n, 0, table);
  }
  assert.equal((await summary()).appearanceProposal, null);
});

test('a late stop can fill its own empty result once, without closing the next run or publishing', async (t) => {
  const { db, workspaceId, agentId, events, status, summary, user } = await setup(t);
  const log = () => listHqWorkLog(db, workspaceId, { agentId });
  const a = await status({ status: 'working', note: 'A' });
  assert.equal(a.runId, (await log())[0].id);
  assert.equal((await status({ status: 'working' })).runId, a.runId);
  const b = await status({ status: 'working', note: 'B' });
  const [open, ended] = await log();
  assert.equal(b.runId, open.id);
  const current = (await summary()).reportedStatus;
  const count = events.length;
  const late = await status({ status: 'break', runId: a.runId, result: '  A result  ' });
  assert.equal(late.applied, false);
  assert.equal(late.reason, 'RUN_NOT_CURRENT');
  assert.deepEqual(await status({ status: 'blocked', runId: a.runId, result: 'duplicate' }), late);
  const unknown = await status({ status: 'break', runId: 'wrk_unknown' });
  assert.deepEqual(unknown, late);
  for (const ws of [workspaceId, (await createWorkspace(db, user.id)).id]) {
    const other = { workspaceId: ws, agentId: (await createAgent(db, ws)).id };
    await setHqAgentStatus(db, other, { status: 'working' });
    await setHqAgentStatus(db, other, { status: 'break' });
    const [row] = await listHqWorkLog(db, ws, { agentId: other.agentId });
    assert.deepEqual(await status({ status: 'blocked', runId: row.id, result: 'wrong' }), unknown);
    assert.deepEqual(await listHqWorkLog(db, ws, { agentId: other.agentId }), [row]);
  }
  assert.equal(events.length, count);
  assert.deepEqual((await summary()).reportedStatus, current);
  assert.deepEqual(await log(), [open, { ...ended, result: 'A result', resultReportedByAi: true }]);
  await status({ status: 'blocked', runId: b.runId, result: 'B result' });
  assert.equal((await log())[0].endStatus, 'blocked');
  assert.equal((await status({ status: 'break', runId: b.runId })).applied, true, 'blocked, then break, on the newest run');
  assert.equal((await summary()).reportedStatus.status, 'break');
  assert.equal((await log())[0].endStatus, 'blocked');
  assert.equal(events.length, count + 2);
  await status({ status: 'working', note: 'C' });
  await status({ status: 'break' });
  assert.equal((await log())[0].endStatus, 'stopped');
  const tool = listHqMcpTools().find(tool => tool.name === 'office_set_status') as Json;
  assert.equal(tool.inputSchema.properties.runId.type, 'string');
  assert.ok(!tool.inputSchema.required.includes('runId'));
  assert.match(tool.description, /runId/);
});

test('Connect counts only status or progress received after the current key was issued', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { db, workspaceId, agentId, batch, status, summary } = await setup(t);
  assert.equal((await summary()).checkedInWithCurrentKey, false);
  t.mock.timers.tick(1);
  await batch([toolCall('office_choose_appearance', { appearance: look, reason: 'Testing' })]);
  assert.equal((await summary()).checkedInWithCurrentKey, true);
  await status({ status: 'working' });
  const second = await issueHqAgentToken(db, workspaceId, agentId);
  const rotated = await summary();
  assert.equal(rotated.checkedInWithCurrentKey, false, 'an equal timestamp is not later');
  assert.ok(rotated.appearanceProposal && rotated.progress.lastActiveDay && rotated.reportedStatus);
  t.mock.timers.tick(1);
  await batch([toolCall('office_report_usage', { tokensIn: 2, tokensOut: 1 })], second);
  assert.equal((await summary()).checkedInWithCurrentKey, true);
  t.mock.timers.tick(1);
  const third = await issueHqAgentToken(db, workspaceId, agentId);
  assert.equal((await summary()).checkedInWithCurrentKey, false);
  t.mock.timers.tick(1);
  await batch([toolCall('office_set_status', { status: 'break' })], third);
  assert.equal((await summary()).checkedInWithCurrentKey, true);
});

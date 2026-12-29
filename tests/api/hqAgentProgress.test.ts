// [UPM-HQ-04] Per-AI progress counter: level and streak survive the 7-day audit retention
import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteOwnAccount, hqClient, mcpClient, startHqServer, toolCall } from './hqTestHarness.ts';
import type { Json } from './hqTestHarness.ts';
import { recordHqAgentActivity } from '../../server/hq/hqAgentProgress.js';

async function setupAgent(base: string) {
  const call = hqClient(base);
  const wsId = (await call('POST', '/auth/mock', { subject: 'owner' })).json.workspace.id as string;
  const agent = (await call('POST', `/workspaces/${wsId}/agents`, { displayName: 'Claude', toolKind: 'claude' })).json.agent;
  const token = (await call('POST', `/workspaces/${wsId}/agents/${agent.id}/token`, {})).json.token;
  return { call, wsId, agentId: agent.id as string, mcp: mcpClient(base, token) };
}

const progressOf = async (call: ReturnType<typeof hqClient>, wsId: string) =>
  ((await call('GET', `/workspaces/${wsId}/agents`)).json.agents as Json[])[0].progress;

test('[UPM-HQ-04] approval requests count as tasks; usage reports mark an active day; status does not', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, mcp } = await setupAgent(hq.base);
    assert.deepEqual(await progressOf(call, wsId), { tasksTotal: 0, streakDays: 0, bestStreak: 0, lastActiveDay: null });

    await mcp('tools/call', toolCall('office_set_status', { status: 'working' }));
    assert.equal((await progressOf(call, wsId)).lastActiveDay, null, 'a status update is not activity');

    await mcp('tools/call', toolCall('office_report_usage', { tokensIn: 10, tokensOut: 5 }));
    const afterUsage = await progressOf(call, wsId);
    assert.equal(afterUsage.tasksTotal, 0);
    assert.equal(afterUsage.streakDays, 1);

    await mcp('tools/call', toolCall('office_request_approval', { title: 'Deploy?' }));
    await mcp('tools/call', toolCall('office_request_approval', { title: 'Merge?' }));
    const bad = await mcp('tools/call', toolCall('office_request_approval', { title: '' }));
    assert.equal(bad.json.result.isError, true);
    const after = await progressOf(call, wsId);
    assert.equal(after.tasksTotal, 2, 'only successful calls count');
    assert.equal(after.streakDays, 1);
    assert.match(after.lastActiveDay, /^\d{4}-\d{2}-\d{2}$/);

    const exported = (await call('GET', '/account/export')).json;
    const ws = exported.export?.workspaces?.[0] ?? exported.workspaces?.[0];
    assert.equal(ws.agentProgress[0].tasks_total, 2);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-04] agent progress rolls over at midnight in Seoul and stays put at 09:00', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T14:59:59.000Z') });
  const hq = await startHqServer();
  try {
    const { call, wsId, mcp } = await setupAgent(hq.base);
    for (const [at, day, streak] of [
      ['2026-12-31T14:59:59.999Z', '2026-12-31', 1],
      ['2026-12-31T15:00:00.000Z', '2027-01-01', 2],
      ['2026-12-31T23:59:59.999Z', '2027-01-01', 2],
      ['2027-01-01T00:00:00.000Z', '2027-01-01', 2],
    ] as const) {
      t.mock.timers.setTime(Date.parse(at));
      const report = await mcp('tools/call', toolCall('office_report_usage', { tokensIn: 1 }));
      assert.equal(report.json.result.structuredContent.status, 'recorded');
      const progress = await progressOf(call, wsId);
      assert.equal(progress.lastActiveDay, day, at);
      assert.equal(progress.streakDays, streak, at);
      assert.equal(progress.bestStreak, streak, at);
    }
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-04] the streak grows on consecutive days, resets after a gap and keeps the best', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agentId } = await setupAgent(hq.base);
    const at = (day: string) => new Date(`${day}T12:00:00.000Z`);
    const record = (day: string, task = true) => recordHqAgentActivity(hq.db, { workspaceId: wsId, agentId, task }, at(day));

    await record('2026-12-01');
    await record('2026-12-01');
    await record('2026-12-02', false);
    await record('2026-12-03');
    let p = await progressOf(call, wsId);
    assert.deepEqual(p, { tasksTotal: 3, streakDays: 3, bestStreak: 3, lastActiveDay: '2026-12-03' });

    await record('2026-12-02');
    p = await progressOf(call, wsId);
    assert.equal(p.streakDays, 3, 'a late, older event never breaks the streak');
    assert.equal(p.lastActiveDay, '2026-12-03');
    assert.equal(p.tasksTotal, 4);

    await record('2026-12-10');
    p = await progressOf(call, wsId);
    assert.deepEqual(p, { tasksTotal: 5, streakDays: 1, bestStreak: 3, lastActiveDay: '2026-12-10' });
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-04] a row that still holds a UTC day neither gains nor loses a streak day', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agentId } = await setupAgent(hq.base);
    // 08:30 on 29 December in Seoul, stored as 28 December before the switch.
    await recordHqAgentActivity(hq.db, { workspaceId: wsId, agentId, task: true }, new Date('2026-12-28T23:30:00.000Z'));
    await hq.db.prepare("UPDATE hq_agent_progress SET last_active_day = '2026-12-28', streak_days = 4, best_streak = 4 WHERE agent_id = ?").run(agentId);
    assert.equal((await progressOf(call, wsId)).lastActiveDay, '2026-12-29');
    for (const [at, streak] of [['2026-12-29T00:30:00.000Z', 4], ['2026-12-29T15:30:00.000Z', 5]] as const) {
      await recordHqAgentActivity(hq.db, { workspaceId: wsId, agentId, task: true }, new Date(at));
      assert.equal((await progressOf(call, wsId)).streakDays, streak, at);
    }
    // Straight from the old row to the next Seoul day.
    await hq.db.prepare("UPDATE hq_agent_progress SET last_active_day = '2026-12-28', updated_at = '2026-12-28T23:30:00.000Z', streak_days = 4 WHERE agent_id = ?").run(agentId);
    await recordHqAgentActivity(hq.db, { workspaceId: wsId, agentId, task: true }, new Date('2026-12-30T01:00:00.000Z'));
    assert.equal((await progressOf(call, wsId)).streakDays, 5);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-04] a counter never moves to another workspace and is removed with the account', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agentId } = await setupAgent(hq.base);
    await recordHqAgentActivity(hq.db, { workspaceId: wsId, agentId, task: true });
    await recordHqAgentActivity(hq.db, { workspaceId: 'ws_other', agentId, task: true });
    assert.equal((await progressOf(call, wsId)).tasksTotal, 1);

    assert.equal((await deleteOwnAccount(call)).status, 200);
    const left = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_agent_progress').get();
    assert.equal(Number(left.n), 0);
  } finally {
    await hq.close();
  }
});

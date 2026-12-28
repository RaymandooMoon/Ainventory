// [UPM-HQ-02] office_set_status: an AI tells the office what it is doing (decision D9)
import test from 'node:test';
import assert from 'node:assert/strict';
import { setHqAgentStatus } from '../../server/hq/hqAgentStatus.js';
import { purgeExpiredHqData } from '../../server/hq/hqRetention.js';
import { deleteOwnAccount, hqClient, mcpClient, startHqServer, toolCall } from './hqTestHarness.ts';
import type { Json } from './hqTestHarness.ts';

const DAY_MS = 86_400_000;

async function setupAgent(base: string) {
  const call = hqClient(base);
  const wsId = (await call('POST', '/auth/mock', { subject: 'owner' })).json.workspace.id;
  const agent = (await call('POST', `/workspaces/${wsId}/agents`, { displayName: 'Claude', toolKind: 'claude' })).json.agent;
  const token = (await call('POST', `/workspaces/${wsId}/agents/${agent.id}/token`, {})).json.token;
  return { call, wsId, agent, mcp: mcpClient(base, token) };
}

const agentsOf = async (call: ReturnType<typeof hqClient>, wsId: string) => (await call('GET', `/workspaces/${wsId}/agents`)).json.agents as Json[];

test('[UPM-HQ-02] office_set_status stores one current status per AI with a short note', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agent, mcp } = await setupAgent(hq.base);
    assert.equal((await agentsOf(call, wsId))[0].reportedStatus, null);

    const res = await mcp('tools/call', toolCall('office_set_status', { status: 'working', note: '  Running the test suite\u0007  ' }));
    assert.equal(res.json.result.structuredContent.status, 'working');
    await mcp('tools/call', toolCall('office_set_status', { status: 'blocked', note: 'x'.repeat(200) }));

    const [listed] = await agentsOf(call, wsId);
    assert.equal(listed.id, agent.id);
    assert.equal(listed.reportedStatus.status, 'blocked');
    assert.equal(listed.reportedStatus.note.length, 80);
    assert.match(listed.reportedStatus.updatedAt, /^\d{4}-\d{2}-\d{2}T/);

    await mcp('tools/call', toolCall('office_set_status', { status: 'working', note: `\u0085${'😀'.repeat(81)}` }));
    const emoji = (await agentsOf(call, wsId))[0].reportedStatus.note as string;
    assert.equal(Array.from(emoji).length, 80, 'C1 controls dropped, cut on code points');
    assert.equal(emoji, '😀'.repeat(80));

    await mcp('tools/call', toolCall('office_set_status', { status: 'break' }));
    assert.deepEqual({ ...(await agentsOf(call, wsId))[0].reportedStatus, updatedAt: 'x' }, { status: 'break', note: null, updatedAt: 'x' });
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] office_set_status refuses unknown states and is not written to the audit log', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, mcp } = await setupAgent(hq.base);
    const bad = await mcp('tools/call', toolCall('office_set_status', { status: 'sleeping' }));
    assert.equal(bad.json.result.isError, true);
    assert.equal(bad.json.result.content[0].text, 'HQ_STATUS_INVALID');
    await mcp('tools/call', toolCall('office_set_status', { status: 'working' }));
    const audit = (await call('GET', `/workspaces/${wsId}/audit?limit=200`)).json.entries as Json[];
    assert.equal(audit.some((e) => String(e.action).startsWith('status')), false, 'status pings would flood the 7-day audit log');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] work log tracks start, same/empty note, next run, break with result, blocked and break without run', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agent, mcp } = await setupAgent(hq.base);
    const listWorkLog = async () => (await call('GET', `/workspaces/${wsId}/work-log`)).json.entries as Json[];

    // No open run: break and blocked only change status.
    await mcp('tools/call', toolCall('office_set_status', { status: 'break', note: 'Coffee' }));
    await mcp('tools/call', toolCall('office_set_status', { status: 'blocked', note: 'Still idle' }));
    assert.equal((await listWorkLog()).length, 0);

    // Start, then same note and empty note keep the same open run.
    await mcp('tools/call', toolCall('office_set_status', { status: 'working', note: 'Build API' }));
    const first = (await listWorkLog())[0];
    assert.equal(first.agentId, agent.id);
    assert.equal(first.agentName, 'Claude');
    assert.equal(first.note, 'Build API');
    assert.equal(first.endedAt, null);
    assert.equal(first.endStatus, null);
    assert.equal(first.result, null);
    assert.equal(first.resultReportedByAi, false);

    await mcp('tools/call', toolCall('office_set_status', { status: 'working', note: 'Build API' }));
    await mcp('tools/call', toolCall('office_set_status', { status: 'working' }));
    const kept = await listWorkLog();
    assert.equal(kept.length, 1);
    assert.equal(kept[0].id, first.id);
    assert.equal(kept[0].startedAt, first.startedAt);

    // New note closes the open run with end_status 'next' and opens a new one.
    await mcp('tools/call', toolCall('office_set_status', { status: 'working', note: 'Write tests' }));
    const afterNext = await listWorkLog();
    assert.equal(afterNext.length, 2);
    const closedNext = afterNext.find((r) => r.id === first.id) as Json;
    const openTests = afterNext.find((r) => r.id !== first.id) as Json;
    assert.equal(closedNext.endStatus, 'next');
    assert.ok(closedNext.endedAt);
    assert.equal(closedNext.result, null);
    assert.equal(openTests.note, 'Write tests');
    assert.equal(openTests.endedAt, null);

    // Break with explicit result closes with end_status 'stopped'.
    await mcp('tools/call', toolCall('office_set_status', { status: 'break', note: 'Done', result: 'All checks green' }));
    const afterBreak = (await listWorkLog()).find((r) => r.id === openTests.id) as Json;
    assert.equal(afterBreak.endStatus, 'stopped');
    assert.ok(afterBreak.endedAt);
    assert.equal(afterBreak.result, 'All checks green');
    assert.equal(afterBreak.resultReportedByAi, true);

    // Break without a result stores none: the note is not a result.
    await mcp('tools/call', toolCall('office_set_status', { status: 'working', note: 'Refactor' }));
    await mcp('tools/call', toolCall('office_set_status', { status: 'break', note: 'Split helper' }));
    const refactored = (await listWorkLog()).find((r) => r.note === 'Refactor') as Json;
    assert.equal(refactored.result, null);
    assert.equal(refactored.resultReportedByAi, false);

    // Blocked closes with end_status 'blocked'.
    await mcp('tools/call', toolCall('office_set_status', { status: 'working', note: 'Deploy' }));
    await mcp('tools/call', toolCall('office_set_status', { status: 'blocked', result: 'Waiting on credentials' }));
    const blocked = (await listWorkLog()).find((r) => r.note === 'Deploy') as Json;
    assert.equal(blocked.endStatus, 'blocked');
    assert.equal(blocked.result, 'Waiting on credentials');
    assert.equal(blocked.resultReportedByAi, true);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] office_set_status advertises optional result (200) and cuts and cleans it', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, mcp } = await setupAgent(hq.base);
    const tool = ((await mcp('tools/list')).json.result.tools as Json[]).find((t) => t.name === 'office_set_status') as Json;
    assert.deepEqual(tool.inputSchema.properties.result, { type: 'string', maxLength: 200 });
    assert.equal((tool.inputSchema.required as string[]).includes('result'), false);
    assert.match(String(tool.description), /90 days/i);
    assert.match(String(tool.description), /secrets|private data/i);

    await mcp('tools/call', toolCall('office_set_status', { status: 'working', note: 'Emojis' }));
    await mcp('tools/call', toolCall('office_set_status', { status: 'break', result: `\u0085${'😀'.repeat(201)}` }));
    const emojiRow = ((await call('GET', `/workspaces/${wsId}/work-log`)).json.entries as Json[]).find((r) => r.note === 'Emojis') as Json;
    assert.equal(Array.from(emojiRow.result as string).length, 200);
    assert.equal(emojiRow.result, '😀'.repeat(200));

    await mcp('tools/call', toolCall('office_set_status', { status: 'working', note: 'Controls' }));
    await mcp('tools/call', toolCall('office_set_status', { status: 'break', result: '  Merge \u202Eevil\u202C PR\u0007\n  done  ' }));
    const cleanRow = ((await call('GET', `/workspaces/${wsId}/work-log`)).json.entries as Json[]).find((r) => r.note === 'Controls') as Json;
    assert.equal(cleanRow.result, 'Merge evil PR done');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] two parallel working calls leave exactly one open run', async () => {
  const hq = await startHqServer();
  try {
    const { agent, mcp } = await setupAgent(hq.base);
    await Promise.all([
      mcp('tools/call', toolCall('office_set_status', { status: 'working', note: 'Task A' })),
      mcp('tools/call', toolCall('office_set_status', { status: 'working', note: 'Task B' })),
    ]);
    const rows = (await hq.db.prepare('SELECT id, ended_at, end_status, result FROM hq_agent_work_log WHERE agent_id = ?').all(agent.id)) as Json[];
    assert.equal(rows.length, 2);
    const open = rows.filter((r) => r.ended_at === null);
    const closed = rows.filter((r) => r.ended_at !== null);
    assert.equal(open.length, 1);
    assert.equal(closed.length, 1);
    assert.equal(closed[0].end_status, 'next');
    assert.equal(closed[0].result, null);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] work-log list isolates tenants, allows viewers, and supports limit/before', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agent } = await setupAgent(hq.base);
    const baseMs = Date.parse('2026-12-26T01:00:00.000Z');
    const insert = hq.db.prepare(
      'INSERT INTO hq_agent_work_log (id, workspace_id, agent_id, note, started_at, ended_at, end_status, result) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (let i = 1; i <= 5; i += 1) {
      const at = new Date(baseMs + i * 60_000).toISOString();
      await insert.run(`wrk_${i}`, wsId, agent.id, `Task ${i}`, at, at, 'stopped', `Result ${i}`);
    }
    await insert.run('wrk_other', 'ws_other', 'agt_other', 'Secret', new Date(baseMs + 9 * 60_000).toISOString(), null, null, null);

    const all = (await call('GET', `/workspaces/${wsId}/work-log`)).json.entries as Json[];
    assert.deepEqual(all.map((r) => r.id), ['wrk_5', 'wrk_4', 'wrk_3', 'wrk_2', 'wrk_1']);

    const page1 = (await call('GET', `/workspaces/${wsId}/work-log?limit=2`)).json.entries as Json[];
    assert.deepEqual(page1.map((r) => r.id), ['wrk_5', 'wrk_4']);
    const page2 = (await call('GET', `/workspaces/${wsId}/work-log?before=${encodeURIComponent(page1[1].startedAt as string)}&limit=2`)).json.entries as Json[];
    assert.deepEqual(page2.map((r) => r.id), ['wrk_3', 'wrk_2']);
    assert.equal(((await call('GET', `/workspaces/${wsId}/work-log?limit=-1`)).json.entries as Json[]).length, 1);
    assert.equal(((await call('GET', `/workspaces/${wsId}/work-log?limit=500`)).json.entries as Json[]).length, 5);
    assert.equal((await call('GET', `/workspaces/${wsId}/work-log?before=not-a-date`)).status, 400);

    const viewer = hqClient(hq.base);
    const viewerId = (await viewer('POST', '/auth/mock', { subject: 'viewer' })).json.user.id as string;
    await hq.db
      .prepare('INSERT INTO hq_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)')
      .run(wsId, viewerId, 'viewer', new Date().toISOString());
    assert.equal((await viewer('GET', `/workspaces/${wsId}/work-log`)).status, 200);

    const intruder = hqClient(hq.base);
    await intruder('POST', '/auth/mock', { subject: 'intruder' });
    assert.equal((await intruder('GET', `/workspaces/${wsId}/work-log`)).status, 404);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] work-log filters by agentId within the same workspace and returns empty for unknown or other-workspace AIs', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agent } = await setupAgent(hq.base);
    const quiet = (await call('POST', `/workspaces/${wsId}/agents`, { displayName: 'Quiet', toolKind: 'cursor' })).json.agent as Json;
    const other = hqClient(hq.base);
    const otherWsId = (await other('POST', '/auth/mock', { subject: 'other' })).json.workspace.id as string;
    const otherAgent = (await other('POST', `/workspaces/${otherWsId}/agents`, { displayName: 'Other', toolKind: 'claude' })).json.agent as Json;

    const baseMs = Date.parse('2026-12-26T01:00:00.000Z');
    const insert = hq.db.prepare(
      'INSERT INTO hq_agent_work_log (id, workspace_id, agent_id, note, started_at, ended_at, end_status, result) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    await insert.run('wrk_quiet', wsId, quiet.id, 'Old task', new Date(baseMs).toISOString(), new Date(baseMs).toISOString(), 'stopped', 'Done');
    for (let i = 1; i <= 3; i += 1) {
      const at = new Date(baseMs + i * 60_000).toISOString();
      await insert.run(`wrk_busy_${i}`, wsId, agent.id, `Busy ${i}`, at, at, 'stopped', `Result ${i}`);
    }
    const otherAt = new Date(baseMs + 9 * 60_000).toISOString();
    await insert.run('wrk_other_ws', otherWsId, otherAgent.id, 'Secret', otherAt, otherAt, 'stopped', 'Private');

    const recent = (await call('GET', `/workspaces/${wsId}/work-log?limit=2`)).json.entries as Json[];
    assert.deepEqual(recent.map((r) => r.id), ['wrk_busy_3', 'wrk_busy_2']);

    const quietRes = await call('GET', `/workspaces/${wsId}/work-log?agentId=${encodeURIComponent(quiet.id as string)}&limit=10`);
    assert.equal(quietRes.status, 200);
    assert.deepEqual((quietRes.json.entries as Json[]).map((r) => r.id), ['wrk_quiet']);
    assert.equal((quietRes.json.entries as Json[])[0].agentName, 'Quiet');

    const busyRes = await call('GET', `/workspaces/${wsId}/work-log?agentId=${encodeURIComponent(agent.id as string)}&limit=2`);
    assert.equal(busyRes.status, 200);
    assert.deepEqual((busyRes.json.entries as Json[]).map((r) => r.id), ['wrk_busy_3', 'wrk_busy_2']);

    const beforeRes = await call(
      'GET',
      `/workspaces/${wsId}/work-log?agentId=${encodeURIComponent(agent.id as string)}&before=${encodeURIComponent((busyRes.json.entries as Json[])[1].startedAt as string)}&limit=2`
    );
    assert.equal(beforeRes.status, 200);
    assert.deepEqual((beforeRes.json.entries as Json[]).map((r) => r.id), ['wrk_busy_1']);

    const unknownRes = await call('GET', `/workspaces/${wsId}/work-log?agentId=agt_unknown`);
    assert.equal(unknownRes.status, 200);
    assert.deepEqual(unknownRes.json.entries, []);

    const otherWsRes = await call('GET', `/workspaces/${wsId}/work-log?agentId=${encodeURIComponent(otherAgent.id as string)}`);
    assert.equal(otherWsRes.status, 200);
    assert.deepEqual(otherWsRes.json.entries, []);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] work log is exported, deleted with the account, and kept 90 days independently of 7-day retention', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agent, mcp } = await setupAgent(hq.base);
    await mcp('tools/call', toolCall('office_set_status', { status: 'working', note: 'Ship' }));
    await mcp('tools/call', toolCall('office_set_status', { status: 'break', result: 'Shipped' }));

    const exported = (await call('GET', '/account/export')).json as Json;
    assert.equal(exported.workspaces[0].agentWorkLog.length, 1);
    assert.equal(exported.workspaces[0].agentWorkLog[0].result, 'Shipped');

    const now = Date.now();
    const iso = (days: number) => new Date(now - days * DAY_MS).toISOString();
    const insert = hq.db.prepare(
      'INSERT INTO hq_agent_work_log (id, workspace_id, agent_id, note, started_at, ended_at, end_status, result) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    await insert.run('wrk_closed_89', wsId, agent.id, 'old start recent end', iso(95), iso(89), 'stopped', 'ok');
    await insert.run('wrk_closed_91', wsId, agent.id, 'old end', iso(95), iso(91), 'stopped', 'ok');
    await insert.run('wrk_open_89', wsId, agent.id, 'open 89', iso(89), null, null, null);
    await insert.run('wrk_open_91', wsId, agent.id, 'open 91', iso(91), null, null, null);

    const dry = await purgeExpiredHqData(hq.db, new Date(now), { dryRun: true });
    assert.equal(dry.workLogRows, 2);
    const beforeCount = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_agent_work_log WHERE workspace_id = ?').get(wsId);
    assert.equal(Number(beforeCount.n), 5);

    // The audit rules run first: their failure must not keep the work log past its 90 days.
    const failing = Object.create(hq.db, {
      prepare: {
        value: (sql: string) => {
          if (sql.startsWith('DELETE FROM hq_audit_log')) throw new Error('AUDIT_LOCKED');
          return hq.db.prepare(sql);
        },
      },
    });
    const undo = await hq.db.prepare("SELECT * FROM hq_agent_work_log WHERE id IN ('wrk_closed_91', 'wrk_open_91')").all() as Json[];
    await assert.rejects(purgeExpiredHqData(failing, new Date(now)), /AUDIT_LOCKED/, 'the pass still fails');
    const left = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_agent_work_log WHERE workspace_id = ?').get(wsId);
    assert.equal(Number(left.n), 3);
    for (const row of undo) await insert.run(row.id, row.workspace_id, row.agent_id, row.note, row.started_at, row.ended_at, row.end_status, row.result);

    const real = await purgeExpiredHqData(hq.db, new Date(now));
    assert.deepEqual({ ...real, dryRun: true }, dry);
    const keptIds = ((await hq.db.prepare('SELECT id FROM hq_agent_work_log WHERE workspace_id = ? ORDER BY id').all(wsId)) as Array<{ id: string }>)
      .map((r) => r.id)
      .filter((id) => id.startsWith('wrk_closed_') || id.startsWith('wrk_open_'));
    assert.deepEqual(keptIds, ['wrk_closed_89', 'wrk_open_89']);

    assert.equal((await deleteOwnAccount(call)).status, 200);
    const afterDelete = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_agent_work_log WHERE workspace_id = ?').get(wsId);
    assert.equal(Number(afterDelete.n), 0);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-02] a late report after the account is gone writes nothing, and time never goes back', async () => {
  const hq = await startHqServer();
  try {
    const { wsId, agent } = await setupAgent(hq.base);
    const who = { agentId: agent.id, workspaceId: wsId };
    await setHqAgentStatus(hq.db, who, { status: 'working', note: 'A' }, new Date('2026-12-01T10:00:05.000Z'));
    await setHqAgentStatus(hq.db, who, { status: 'working', note: 'B' }, new Date('2026-12-01T10:00:01.000Z'));
    const rows = (await hq.db.prepare('SELECT note, started_at, ended_at FROM hq_agent_work_log WHERE agent_id = ? ORDER BY note').all(agent.id)) as Json[];
    assert.equal(rows[0].ended_at, '2026-12-01T10:00:05.001Z');
    assert.equal(rows[1].started_at, '2026-12-01T10:00:05.001Z', 'never the same time twice, so paging by time skips nothing');
    for (const table of ['hq_agent_work_log', 'hq_agent_status', 'hq_agents']) await hq.db.prepare(`DELETE FROM ${table} WHERE workspace_id = ?`).run(wsId);
    await assert.rejects(setHqAgentStatus(hq.db, who, { status: 'working', note: 'C' }), (e: Error & { code?: string }) => e.code === 'HQ_AGENT_NOT_FOUND');
    const left = (await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_agent_work_log WHERE workspace_id = ?').get(wsId)) as Json;
    assert.equal(Number(left.n), 0);
  } finally {
    await hq.close();
  }
});

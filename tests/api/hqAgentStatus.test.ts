// [UPM-HQ-02] office_set_status: an AI tells the office what it is doing (decision D9)
import test from 'node:test';
import assert from 'node:assert/strict';
import { hqClient, mcpClient, startHqServer, toolCall } from './hqTestHarness.ts';
import type { Json } from './hqTestHarness.ts';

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

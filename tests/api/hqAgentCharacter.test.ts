// [UPM-HQ-06] An owner picks which crew character an AI appears as in the Mooncrew office
import test from 'node:test';
import assert from 'node:assert/strict';
import { hqClient, startHqServer } from './hqTestHarness.ts';

async function setup(base: string) {
  const call = hqClient(base);
  const login = (await call('POST', '/auth/mock', { subject: 'owner' })).json;
  const wsId = login.workspace.id as string;
  const agent = (await call('POST', `/workspaces/${wsId}/agents`, { displayName: 'Claude', toolKind: 'claude' })).json.agent;
  return { call, wsId, agentId: agent.id as string, userId: login.user.id as string };
}

test('[UPM-HQ-06] an owner sets, changes and resets the character; it is listed, audited and exported', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agentId } = await setup(hq.base);
    const listed = async () => (await call('GET', `/workspaces/${wsId}/agents`)).json.agents[0].character;
    assert.equal(await listed(), null);

    const set = await call('PUT', `/workspaces/${wsId}/agents/${agentId}/character`, { character: 'pulse' });
    assert.equal(set.status, 200);
    assert.equal(set.json.character, 'pulse');
    assert.equal(await listed(), 'pulse');
    await call('PUT', `/workspaces/${wsId}/agents/${agentId}/character`, { character: 'vault' });
    assert.equal(await listed(), 'vault');

    const exported = (await call('GET', '/account/export')).json;
    const ws = exported.export?.workspaces?.[0] ?? exported.workspaces?.[0];
    assert.deepEqual(ws.agentCharacters.map((r: { character_key: string }) => r.character_key), ['vault']);

    assert.equal((await call('PUT', `/workspaces/${wsId}/agents/${agentId}/character`, { character: null })).json.character, null);
    assert.equal(await listed(), null);

    const audit = (await call('GET', `/workspaces/${wsId}/audit?limit=50`)).json.entries.filter((e: { action: string }) => e.action === 'agent.character');
    assert.equal(audit.length, 3);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-06] executives, unknown names and other workspaces are refused', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agentId } = await setup(hq.base);
    for (const character of ['anchor', 'forge', 'nobody', '', 42]) {
      const res = await call('PUT', `/workspaces/${wsId}/agents/${agentId}/character`, { character });
      assert.equal(res.status, 400, String(character));
      assert.equal(res.json.error, 'HQ_CHARACTER_INVALID');
    }
    assert.equal((await call('PUT', `/workspaces/${wsId}/agents/agt_missing/character`, { character: 'pulse' })).status, 404);

    const other = hqClient(hq.base);
    await other('POST', '/auth/mock', { subject: 'stranger' });
    assert.equal((await other('PUT', `/workspaces/${wsId}/agents/${agentId}/character`, { character: 'pulse' })).status, 404);
    assert.equal((await call('PUT', `/workspaces/${wsId}/agents/${agentId}/character`, { character: 'pulse' }, { 'x-hq-request': '' })).status, 403);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-06] a viewer cannot change characters and deleting the account removes them', async () => {
  const hq = await startHqServer();
  try {
    const { call, wsId, agentId } = await setup(hq.base);
    const viewer = hqClient(hq.base);
    const viewerId = (await viewer('POST', '/auth/mock', { subject: 'viewer' })).json.user.id;
    await hq.db
      .prepare('INSERT INTO hq_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)')
      .run(wsId, viewerId, 'viewer', new Date().toISOString());
    const denied = await viewer('PUT', `/workspaces/${wsId}/agents/${agentId}/character`, { character: 'pulse' });
    assert.equal(denied.status, 403);
    assert.equal(denied.json.error, 'HQ_ROLE_REQUIRED');

    await call('PUT', `/workspaces/${wsId}/agents/${agentId}/character`, { character: 'pulse' });
    assert.equal((await call('DELETE', '/account', { confirm: 'DELETE' })).status, 200);
    const left = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_agent_character WHERE workspace_id = ?').get(wsId);
    assert.equal(Number(left.n), 0);
  } finally {
    await hq.close();
  }
});

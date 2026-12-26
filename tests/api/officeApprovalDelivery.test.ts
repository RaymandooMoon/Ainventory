// [UPM-OPS-06] Exercise the office router in process, including its actual SQLite writes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';
import type { Json } from './hqTestHarness.ts';

async function setup(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-approval-'));
  const { db, closeAndFlush } = await createDatabaseAdapter({ databaseUrl: '', dbPath: path.join(dir, 'office.db') });
  t.after(() => {
    closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const callbacks: Json[] = [];
  const router = createOfficePlatformRouter({
    db,
    env: {},
    outboundDispatcher: async (_url: string, payload: string) => { callbacks.push(JSON.parse(payload)); },
  });
  const call = (route: string, body?: Json, query = {}) =>
    new Promise<{ status: number; json: Json }>((resolve, reject) => {
      const req = { method: body ? 'POST' : 'GET', url: `/tenants/test-hq/${route}`, headers: {}, body, query };
      const res = {
        statusCode: 200,
        setHeader() {},
        status(code: number) { this.statusCode = code; return this; },
        json(json: Json) { resolve({ status: this.statusCode, json }); },
      };
      router(req as never, res as never, reject);
    });
  const agentId = 'external-agent';
  const request = await call('events', {
    action: 'APPROVAL_REQUEST', agentId, title: 'Review draft', callbackUrl: 'https://agent.example/decision',
  });
  assert.equal(request.status, 202);
  return { db, call, callbacks, agentId, approvalId: request.json.approval.id as string };
}

for (const [write, trigger] of [
  ['tenant', "BEFORE UPDATE ON office_platform_tenants BEGIN SELECT RAISE(ABORT, 'write failed'); END"],
  ['command', "BEFORE INSERT ON office_platform_commands BEGIN SELECT RAISE(ABORT, 'write failed'); END"],
  ['zero command rows', 'BEFORE INSERT ON office_platform_commands BEGIN SELECT RAISE(IGNORE); END'],
  ['claim', "BEFORE UPDATE ON office_platform_approval_claims BEGIN SELECT RAISE(ABORT, 'write failed'); END"],
  ['zero tenant rows', 'BEFORE UPDATE ON office_platform_tenants BEGIN SELECT RAISE(IGNORE); END'],
]) {
  test(`[UPM-OPS-06] failed approval save (${write}) leaves no command and allows a retry`, async (t) => {
    const { db, call, callbacks, approvalId } = await setup(t);
    await db.exec(`CREATE TRIGGER fail_write ${trigger};`);
    const reject = () => call('commands', { kind: 'reject', approvalId });
    const failed = await reject();
    assert.equal(failed.status, 503);
    assert.equal(failed.json.ok, false);
    assert.equal(callbacks.length, 0);
    assert.deepEqual((await call('commands')).json.commands, [], 'no command in cache');
    const state = (await call('state')).json;
    assert.equal(state.approvals[0].status, 'pending');
    assert.deepEqual(state.commands, []);
    assert.deepEqual(await db.all('SELECT status FROM office_platform_approval_claims'), []);
    await db.exec('DROP TRIGGER fail_write');
    assert.equal((await reject()).status, 200);
    assert.equal((await reject()).status, 409);
    const saved = (await call('state')).json;
    assert.equal(saved.approvals[0].status, 'rejected');
    assert.deepEqual(saved.commands.map((cmd: Json) => cmd.approvalId), [approvalId]);
    assert.equal(callbacks.length, 1);
  });
}

test('[UPM-OPS-06] inbox confirmation delivers one plain approval to the original requester', async (t) => {
  const { call, approvalId, callbacks, agentId } = await setup(t);
  const confirm = () => call(`approvals/${approvalId}/execute`, {
    confirm: true, actionType: 'standard', note: 'Use the draft', agentId: 'other-agent',
  });
  const response = await confirm();
  assert.equal(response.status, 200);
  assert.equal(response.json.approval.status, 'approved');
  assert.equal(response.json.execution.actionType, 'standard');
  assert.equal((await confirm()).status, 409);
  const poll = await call('mcp', {
    method: 'tools/call', params: { name: 'office_poll_commands', arguments: { agentId } },
  });
  const { commands } = JSON.parse(poll.json.result.content[0].text);
  assert.equal(commands.length, 1);
  assert.equal(commands[0].kind, 'approve');
  assert.equal(commands[0].approvalId, approvalId);
  assert.match(commands[0].note, /Use the draft/);
  assert.equal(callbacks.length, 1);
  assert.equal(callbacks[0].agentId, agentId);
  assert.equal(callbacks[0].commandId, commands[0].id);
});

test('[UPM-OPS-06] a failed save from the inbox is reported, delivers nothing and can be confirmed again', async (t) => {
  const { db, call, callbacks, approvalId } = await setup(t);
  const confirm = () => call(`approvals/${approvalId}/execute`, { confirm: true, actionType: 'standard' });
  await db.exec("CREATE TRIGGER fail_write BEFORE INSERT ON office_platform_commands BEGIN SELECT RAISE(ABORT, 'write failed'); END;");
  // The claim cannot be released either: the answer must still be the plain save failure.
  await db.exec("CREATE TRIGGER fail_release BEFORE DELETE ON office_platform_approval_claims BEGIN SELECT RAISE(ABORT, 'write failed'); END;");
  const failed = await confirm();
  assert.equal(failed.status, 503);
  assert.equal(failed.json.code, 'APPROVAL_SAVE_FAILED');
  assert.equal(callbacks.length, 0);
  assert.equal((await call('state')).json.approvals[0].status, 'pending');

  await db.exec('DROP TRIGGER fail_write');
  await db.exec('DROP TRIGGER fail_release');
  const stuck = await confirm();
  assert.equal(stuck.status, 409);
  assert.equal(stuck.json.code, 'EXECUTION_IN_PROGRESS');
  await db.exec("UPDATE office_platform_approval_claims SET claimed_at = '2000-01-01T00:00:00.000Z'");
  assert.equal((await confirm()).status, 200, 'an old claim can be taken again');
  assert.equal((await call('state')).json.commands.length, 1);
  assert.equal(callbacks.length, 1);
});

test('[UPM-OPS-06] two confirmations at the same moment deliver one command', async (t) => {
  const { call, callbacks, approvalId } = await setup(t);
  const answers = await Promise.all([
    call(`approvals/${approvalId}/execute`, { confirm: true, actionType: 'standard' }),
    call('commands', { kind: 'approve', approvalId }),
  ]);
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409]);
  assert.equal((await call('state')).json.commands.length, 1);
  assert.equal(callbacks.length, 1);
});

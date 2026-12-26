// [UPM-OPS-06] Two office servers on one database: decisions, syncs and worker reports that meet each other.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';
import { createOfficeWorkerCoordinator } from '../../server/officeWorkerCoordinator.js';
import type { Json } from './hqTestHarness.ts';

const REPO = 'acme/app';
const sha = (letter: string) => letter.repeat(40);

async function setup(t: TestContext, options: Json = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-races-'));
  const { db, closeAndFlush } = await createDatabaseAdapter({ databaseUrl: '', dbPath: path.join(dir, 'office.db') });
  t.after(() => {
    closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const office = (extra: Json = {}) => {
    const router = createOfficePlatformRouter({
      db, env: { GITHUB_TOKEN: 'test-token' }, githubRepo: REPO, outboundDispatcher: async () => {}, ...options, ...extra,
    });
    return (route: string, body?: Json, headers: Json = {}) =>
      new Promise<{ status: number; json: Json }>((resolve, reject) => {
        const req = { method: body ? 'POST' : 'GET', url: `/tenants/invtry-hq/${route}`, headers, body, query: {} };
        const res = {
          statusCode: 200,
          setHeader() {},
          status(code: number) { this.statusCode = code; return this; },
          json(json: Json) { resolve({ status: this.statusCode, json }); },
        };
        router(req as never, res as never, reject);
      });
  };
  return { db, office };
}

const ask = async (call: (route: string, body?: Json) => Promise<{ status: number; json: Json }>, title = 'Review') =>
  (await call('events', { action: 'APPROVAL_REQUEST', agentId: 'exec-cto', title })).json.approval.id as string;

test('[UPM-OPS-06] a decision reaches the command list even when it already holds 40 commands', async (t) => {
  const { office } = await setup(t);
  const call = office();
  for (let i = 0; i < 40; i += 1) assert.equal((await call('commands', { kind: 'message', note: `일 ${i}` })).status, 200);
  const approvalId = await ask(call);
  const decided = await call('commands', { kind: 'approve', approvalId });
  assert.equal(decided.status, 200);
  const poll = await call('commands');
  assert.equal(poll.json.commands[0].id, decided.json.command.id, 'polled at once, before any /state read');
});

test('[UPM-OPS-06] a server that lost its claim while saving cannot add a second decision', async (t) => {
  const { db, office } = await setup(t);
  const [a, b] = [office(), office()];
  const approvalId = await ask(a);
  // Server A pauses inside its save; its claim grows old and server B takes it over and decides.
  let taken = false;
  const slowDb = new Proxy(db, {
    get(target, key) {
      if (key === 'transaction') {
        return async (work: () => Promise<void>) => {
          if (!taken) {
            taken = true;
            await db.exec("UPDATE office_platform_approval_claims SET claimed_at = '2000-01-01T00:00:00.000Z'");
            assert.equal((await b('commands', { kind: 'reject', approvalId })).status, 200);
          }
          return target.transaction(work);
        };
      }
      const value = target[key as keyof typeof target] as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const slow = office({ db: slowDb });
  assert.equal((await slow('commands', { kind: 'approve', approvalId })).status, 503);
  const state = (await office()('state')).json;
  assert.equal(state.approvals[0].status, 'rejected');
  assert.deepEqual(state.commands.map((c: Json) => c.kind), ['reject']);
  const claims = await db.all('SELECT status FROM office_platform_approval_claims');
  assert.deepEqual(claims.map((c: Json) => c.status), ['executed'], "the loser leaves the winner's claim alone");
});

test('[UPM-OPS-06] two servers syncing a moved PR keep one request for the new commit', async (t) => {
  const head = { sha: sha('a') };
  const fetchImpl = async () => Response.json([{ number: 7, title: 'Fix', head: { ref: 'fix', sha: head.sha }, base: { ref: 'main' } }]);
  const { office } = await setup(t, { fetchImpl });
  const [a, b] = [office(), office()];
  const sync = (call: typeof a) => call('sync-live-approvals', { includeCbt: false });
  assert.equal((await sync(a)).json.addedCount, 1);
  await b('state');
  head.sha = sha('b');
  await Promise.all([sync(a), sync(b)]);
  const { approvals } = (await office()('state')).json;
  const waiting = approvals.filter((x: Json) => x.status === 'pending');
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0].meta.headSha, sha('b'));
  assert.equal(approvals.filter((x: Json) => x.meta.headSha === sha('a') && x.status === 'rejected').length, 1);
});

test('[UPM-OPS-06] a sync that cannot be saved says so and leaves the old request open to decide', async (t) => {
  const head = { sha: sha('a') };
  const fetchImpl = async () => Response.json([{ number: 7, title: 'Fix', head: { ref: 'fix', sha: head.sha }, base: { ref: 'main' } }]);
  const { db, office } = await setup(t, { fetchImpl });
  const call = office();
  const first = (await call('sync-live-approvals', { includeCbt: false })).json.added[0];
  head.sha = sha('b');
  await db.exec("CREATE TRIGGER fail BEFORE UPDATE ON office_platform_tenants BEGIN SELECT RAISE(ABORT, 'write failed'); END;");
  const failed = await call('sync-live-approvals', { includeCbt: false });
  assert.equal(failed.status, 503);
  assert.equal(failed.json.code, 'APPROVALS_NOT_SAVED');
  await db.exec('DROP TRIGGER fail');
  assert.equal((await call('commands', { kind: 'reject', approvalId: first.id })).status, 200);
});

test('[UPM-OPS-06] a run that was cut off is never repeated, and a rejection can close it', async (t) => {
  let merges = 0;
  const fetchImpl = async (url: string) => {
    if (String(url).includes('/merge')) { merges += 1; return Response.json({ merged: true, sha: sha('d') }); }
    return Response.json([{ number: 7, title: 'Fix', head: { ref: 'fix', sha: sha('a') }, base: { ref: 'main' } }]);
  };
  const { db, office } = await setup(t, { fetchImpl });
  const call = office();
  const { id } = (await call('sync-live-approvals', { includeCbt: false })).json.added[0];
  const claim = (at: string) =>
    db.prepare("INSERT OR REPLACE INTO office_platform_approval_claims (approval_id, tenant_id, status, claimed_at) VALUES (?, 'invtry-hq', 'executing', ?)").run(id, at);
  await claim(new Date().toISOString());
  const run = () => call(`approvals/${id}/execute`, { confirm: true, actionType: 'github_merge' });
  assert.equal((await run()).json.code, 'EXECUTION_IN_PROGRESS');
  assert.equal((await call('commands', { kind: 'reject', approvalId: id })).status, 409, 'still running elsewhere');
  await claim('2000-01-01T00:00:00.000Z');
  assert.equal((await run()).json.code, 'EXECUTION_OUTCOME_UNKNOWN');
  assert.equal((await call('commands', { kind: 'approve', approvalId: id })).status, 409);
  assert.equal((await call('commands', { kind: 'reject', approvalId: id })).status, 200);
  assert.equal(merges, 0);
});

test('[UPM-OPS-06] a late "running" report does not reopen a finished command', async (t) => {
  const { office } = await setup(t);
  const [a, b] = [office(), office()];
  const { id } = (await a('commands', { kind: 'message', note: '정리해 줘' })).json.command;
  await b('state');
  assert.equal((await b(`commands/${id}/ack`, { status: 'completed', summary: '끝냈어요' })).status, 200);
  const late = await a(`commands/${id}/ack`, { status: 'running', summary: '하는 중' });
  assert.equal(late.json.command.status, 'completed');
  assert.equal(late.json.command.ackResult, '끝냈어요');
  assert.equal((await office()('state')).json.commands.find((c: Json) => c.id === id).ackResult, '끝냈어요');
});

test('[UPM-OPS-06] a command or a report that was not saved is not reported as accepted', async (t) => {
  const { db, office } = await setup(t);
  const call = office();
  const { id } = (await call('commands', { kind: 'message', note: '정리해 줘' })).json.command;
  await db.exec("CREATE TRIGGER fail_i BEFORE INSERT ON office_platform_commands BEGIN SELECT RAISE(ABORT, 'write failed'); END;");
  await db.exec("CREATE TRIGGER fail_u BEFORE UPDATE ON office_platform_commands BEGIN SELECT RAISE(ABORT, 'write failed'); END;");
  const refused = await call('commands', { kind: 'message', note: '하나 더' });
  assert.equal(refused.status, 503);
  assert.equal(refused.json.code, 'COMMAND_NOT_SAVED');
  assert.equal((await call(`commands/${id}/ack`, { status: 'completed', summary: '끝' })).status, 503);
  assert.deepEqual((await call('commands')).json.commands.map((c: Json) => c.id), [id], 'still waiting, and only that one');
});

test('[UPM-OPS-06] a save that keeps losing its turn never overwrites a decision from another server', async (t) => {
  const { db, office } = await setup(t);
  const b = office();
  const approvalId = await ask(b);
  let decided = false;
  // Every state write of server A finds a newer version; before its last one, server B decides.
  const busyDb = new Proxy(db, {
    get(target, key) {
      if (key === 'prepare') {
        return (sql: string) => {
          const statement = target.prepare(sql);
          if (!/UPDATE office_platform_tenants SET state_json/.test(sql)) return statement;
          return {
            ...statement,
            run: async (...args: unknown[]) => {
              if (!decided) { decided = true; assert.equal((await b('commands', { kind: 'reject', approvalId })).status, 200); }
              await db.exec("UPDATE office_platform_tenants SET updated_at = updated_at || 'x'");
              return statement.run(...(args as never[]));
            },
          };
        };
      }
      const value = target[key as keyof typeof target] as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const a = office({ db: busyDb });
  await a('events', { action: 'WORKING', agentId: 'exec-cto', title: '작업 중' });
  assert.equal(decided, true);
  assert.equal((await office()('state')).json.approvals[0].status, 'rejected');
});

test('[UPM-OPS-06] a PR that goes back to an earlier commit is asked about again', async (t) => {
  const head = { sha: sha('a') };
  const fetchImpl = async () => Response.json([{ number: 7, title: 'Fix', head: { ref: 'fix', sha: head.sha }, base: { ref: 'main' } }]);
  const { office } = await setup(t, { fetchImpl });
  const call = office();
  for (const letter of ['a', 'b', 'a']) {
    head.sha = sha(letter);
    assert.equal((await call('sync-live-approvals', { includeCbt: false })).json.addedCount, 1, letter);
  }
  const waiting = (await office()('state')).json.approvals.filter((x: Json) => x.status === 'pending');
  assert.deepEqual(waiting.map((x: Json) => x.meta.headSha), [sha('a')]);
});

test('[UPM-OPS-06] a merge whose result was not saved is not run again', async (t) => {
  let merges = 0;
  const fetchImpl = async (url: string) => {
    if (String(url).includes('/merge')) { merges += 1; return Response.json({ merged: true, sha: sha('d') }); }
    return Response.json([{ number: 7, title: 'Fix', head: { ref: 'fix', sha: sha('a') }, base: { ref: 'main' } }]);
  };
  const { db, office } = await setup(t, { fetchImpl });
  const { id } = (await office()('sync-live-approvals', { includeCbt: false })).json.added[0];
  await db.exec("CREATE TRIGGER fail BEFORE UPDATE ON office_platform_tenants BEGIN SELECT RAISE(ABORT, 'write failed'); END;");
  const run = (call: ReturnType<typeof office>) => call(`approvals/${id}/execute`, { confirm: true, actionType: 'github_merge' });
  const first = await run(office());
  assert.equal(first.json.saved, false);
  assert.match(first.json.execution.summary, /저장하지 못해/);
  await db.exec('DROP TRIGGER fail');
  assert.equal((await run(office())).status, 409);
  await db.exec("UPDATE office_platform_approval_claims SET claimed_at = '2000-01-01T00:00:00.000Z'");
  assert.equal((await run(office())).json.code, 'EXECUTION_OUTCOME_UNKNOWN');
  assert.equal(merges, 1);
});

test('[UPM-OPS-06] a run that got no clear answer is not started a second time', async (t) => {
  let calls = 0;
  let answer = () => Promise.reject(new Error('timeout'));
  const fetchImpl = async () => { calls += 1; return answer() as Promise<Response>; };
  const { office } = await setup(t, { fetchImpl });
  const call = office();
  const request = async () =>
    (await call('events', { action: 'APPROVAL_REQUEST', agentId: 'exec-cto', title: 'Deploy', actionType: 'github_workflow', meta: { workflowFile: 'deploy.yml' } })).json.approval.id;
  const run = (id: string) => call(`approvals/${id}/execute`, { confirm: true, actionType: 'github_workflow' });
  const id = await request();
  assert.equal((await run(id)).json.code, 'GITHUB_DISPATCH_NETWORK_ERROR');
  assert.equal((await run(id)).status, 409);
  assert.equal(calls, 1);
  // A clear refusal ran nothing, so the owner may try again.
  answer = async () => Response.json({ message: 'no such workflow' }, { status: 404 }) as never;
  const refused = await request();
  assert.equal((await run(refused)).status, 422);
  assert.equal((await run(refused)).status, 422);
  assert.equal(calls, 3);
});

test('[UPM-OPS-06] two servers give the same request the same id, so it is decided once', async (t) => {
  const fetchImpl = async () => Response.json([{ number: 7, title: 'Fix', head: { ref: 'fix', sha: sha('a') }, base: { ref: 'main' } }]);
  const { office } = await setup(t, { fetchImpl });
  const [a, b] = [office(), office()];
  const synced = await Promise.all([a, b].map((call) => call('sync-live-approvals', { includeCbt: false })));
  const ids = new Set(synced.flatMap((r) => r.json.added.map((x: Json) => x.id)));
  assert.equal(ids.size, 1);
  const [id] = ids;
  const decided = await Promise.all([a, b].map((call) => call('commands', { kind: 'reject', approvalId: id })));
  assert.equal(decided.filter((r) => r.status === 200).length, 1);
});

test('[UPM-OPS-06] an event that was not saved is not accepted', async (t) => {
  const { db, office } = await setup(t);
  const call = office();
  await ask(call);
  await db.exec("CREATE TRIGGER fail BEFORE UPDATE ON office_platform_tenants BEGIN SELECT RAISE(ABORT, 'write failed'); END;");
  assert.equal((await call('events', { action: 'APPROVAL_REQUEST', agentId: 'exec-cto', title: 'Lost' })).status, 503);
  const { approvals } = (await call('state')).json;
  assert.equal(approvals.some((x: Json) => x.title === 'Lost'), false);
});

test('[UPM-OPS-06] a worker report that could not be saved is complete after it is sent again', async (t) => {
  const workerToken = 'worker-test-'.repeat(3);
  const { db, office } = await setup(t, { workerToken });
  const jobs = createOfficeWorkerCoordinator({ db: db as never });
  const headers = { 'x-dev-hq-worker-token': workerToken };
  const call = office();
  await ask(call);
  const job = await jobs.createJob({ tenantId: 'invtry-hq', kind: 'dev', roomId: 'dev', agentId: 'exec-cto', assignedEngine: 'opencode', promptText: 'fix', payload: {} });
  await jobs.claimNextJob('invtry-hq', 'mac-1');
  const send = (route: string, body: Json) => call(`worker/jobs/${job.id}/${route}`, { workerId: 'mac-1', ...body }, headers);
  const breakSaves = () => db.exec("CREATE TRIGGER fail BEFORE UPDATE ON office_platform_tenants BEGIN SELECT RAISE(ABORT, 'write failed'); END;");
  await breakSaves();
  assert.equal((await send('progress', { bodyKo: '하는 중' })).status, 503);
  // Only a request for approval, and no reply.
  const result = { approvalRequest: { actionType: 'github_merge', pullNumber: 9, headSha: sha('c'), title: 'Merge 9' } };
  assert.equal((await send('complete', { result })).status, 503);
  await db.exec('DROP TRIGGER fail');
  assert.equal((await send('complete', { result: {} })).json.approval.title, 'Merge 9', 'the first report counts');
  assert.equal((await send('complete', { result })).json.approval, null, 'and only once');
  const { approvals, events } = (await office()('state')).json;
  assert.equal(approvals.filter((x: Json) => x.title === 'Merge 9').length, 1);
  assert.equal(events.filter((x: Json) => x.id.startsWith('evt_wdone_')).length, 1);
});

test('[UPM-OPS-06] two reports of one finished job at the same moment leave one of each line', async (t) => {
  const workerToken = 'worker-test-'.repeat(3);
  const { db, office } = await setup(t, { workerToken });
  const jobs = createOfficeWorkerCoordinator({ db: db as never });
  const [a, b] = [office(), office()];
  // A full event list: the new line must not be the one that drops out.
  for (let i = 0; i < 60; i += 1) await a('events', { action: 'WORKING', agentId: 'exec-cto', title: `일 ${i}` });
  const job = await jobs.createJob({ tenantId: 'invtry-hq', kind: 'dev', roomId: 'dev', agentId: 'exec-cto', assignedEngine: 'opencode', promptText: 'fix', payload: {} });
  await jobs.claimNextJob('invtry-hq', 'mac-1');
  const body = { workerId: 'mac-1', result: { replyKo: '끝냈어요', approvalRequest: { pullNumber: 9, headSha: sha('c'), title: 'Merge 9' } } };
  const send = (call: typeof a) => call(`worker/jobs/${job.id}/complete`, body, { 'x-dev-hq-worker-token': workerToken });
  assert.deepEqual((await Promise.all([send(a), send(b), a('events', { action: 'WORKING', agentId: 'exec-cto', title: '사이' })])).map((r) => r.status), [200, 200, 202]);
  const state = (await office()('state')).json;
  assert.equal(state.approvals.filter((x: Json) => x.title === 'Merge 9').length, 1);
  assert.equal(state.events.filter((x: Json) => x.id === `evt_wdone_${job.id}`).length, 1);
  assert.equal(state.activityLog.filter((x: Json) => x.targetRef === job.id).length, 1);
});

test('[UPM-OPS-06] a rejection that fails does not make a cut-off run possible again', async (t) => {
  let calls = 0;
  const { db, office } = await setup(t, { fetchImpl: async () => { calls += 1; throw new Error('timeout'); } });
  const call = office();
  const { id } = (await call('events', { action: 'APPROVAL_REQUEST', agentId: 'exec-cto', title: 'Deploy', actionType: 'github_workflow', meta: { workflowFile: 'deploy.yml' } })).json.approval;
  const run = () => call(`approvals/${id}/execute`, { confirm: true, actionType: 'github_workflow' });
  await run();
  await db.exec("UPDATE office_platform_approval_claims SET claimed_at = '2000-01-01T00:00:00.000Z'");
  await db.exec("CREATE TRIGGER fail BEFORE UPDATE ON office_platform_tenants BEGIN SELECT RAISE(ABORT, 'write failed'); END;");
  assert.equal((await call('commands', { kind: 'reject', approvalId: id })).status, 503);
  await db.exec('DROP TRIGGER fail');
  assert.equal((await run()).json.code, 'EXECUTION_OUTCOME_UNKNOWN');
  assert.equal(calls, 1);
  assert.equal((await call('commands', { kind: 'reject', approvalId: id })).status, 200);
});

test('[UPM-OPS-06] a finished job is recorded once even when its mark could not be saved the first time', async (t) => {
  const workerToken = 'worker-test-'.repeat(3);
  const { db, office } = await setup(t, { workerToken });
  const jobs = createOfficeWorkerCoordinator({ db: db as never });
  const call = office();
  const job = await jobs.createJob({ tenantId: 'invtry-hq', kind: 'dev', roomId: 'dev', agentId: 'exec-cto', assignedEngine: 'opencode', promptText: 'fix', payload: {} });
  await jobs.claimNextJob('invtry-hq', 'mac-1');
  // The worker cannot set the mark itself.
  const result = { recordedAtMs: 1, approvalRequest: { pullNumber: 9, headSha: sha('c'), title: 'Merge 9' } };
  const send = () => call(`worker/jobs/${job.id}/complete`, { workerId: 'mac-1', result }, { 'x-dev-hq-worker-token': workerToken });
  await db.exec("CREATE TRIGGER fail BEFORE UPDATE ON office_platform_worker_jobs WHEN NEW.result_json LIKE '%recordedAtMs%' BEGIN SELECT RAISE(ABORT, 'write failed'); END;");
  assert.equal((await send()).status, 503);
  await db.exec('DROP TRIGGER fail');
  const again = await send();
  assert.equal(again.status, 200);
  const { id } = again.json.approval;
  assert.equal((await call('commands', { kind: 'reject', approvalId: id })).status, 200);
  assert.equal((await send()).json.approval, null);
  assert.deepEqual((await office()('state')).json.approvals.map((x: Json) => [x.id, x.status]), [[id, 'rejected']]);
});

test('[UPM-OPS-06] a local office without any key decides without a sign-in; one key or production ends that', async (t) => {
  const { db, office } = await setup(t, { resolveOperatorSession: async () => ({ ok: false }) });
  const id = await ask(office());
  const reject = (extra: Json, headers: Json = {}) => office(extra)('commands', { kind: 'reject', approvalId: id }, headers);
  const apiKey = crypto.randomUUID();
  assert.equal((await reject({ apiKey }, { 'x-office-api-key': apiKey })).status, 403);
  assert.equal((await reject({ readToken: crypto.randomUUID() })).status, 403, 'a key for reading counts');
  assert.equal((await reject({ tenantTokens: { 'other-co': crypto.randomUUID() } })).status, 403, 'and the key of another office');
  assert.equal((await reject({ env: { K_SERVICE: 'preview' } })).status, 403, 'a hosted preview is not a local office');
  assert.equal((await reject({ failClosedInProduction: true })).status, 503);
  const unreadable = new Proxy(db, {
    get: (target, key) =>
      key === 'prepare'
        ? (sql: string) => {
            if (sql.includes('FROM office_platform_packs')) throw new Error('read failed');
            return target.prepare(sql);
          }
        : Reflect.get(target, key),
  });
  assert.equal((await reject({ db: unreadable })).status, 403, 'keys that could not be read');
  assert.equal((await reject({})).status, 200);
});

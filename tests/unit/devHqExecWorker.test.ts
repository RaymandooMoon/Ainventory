import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Script } from 'node:vm';
import * as helpers from '../../scripts/dev-hq-exec-worker-lib.mjs';
import * as guard from '../../scripts/public-text-guard.mjs';
import { classifyAinTalkIntent, evaluateAutoMergePolicy } from '../../server/officeWorkerCoordinator.js';

// The CLI starts polling on import. Run its job handlers with in-memory I/O instead.
const source = readFileSync(new URL('../../scripts/dev-hq-exec-worker.mjs', import.meta.url), 'utf8');
const handlers = new Script(source.slice(source.indexOf('function runGitNoHooks'), source.indexOf('let pendingCrashReport')) +
  '\n({ handleDevJob, handleChatOrReviewJob })');

const job = { id: 'wjob_42', agentId: 'exec-cto', kind: 'dev', roomId: 'product', promptText: 'sample directive' };
type Completion = {
  status: string;
  result: { replyKo: string; replyEn: string; approvalRequest?: { aroVerdict: string } };
};

function worker({ enabled = true, prOnly = false, auditCode = 0, replyOk = true, mergeOk = true, prUrl = '/pull/42', diff = '+updated', auditFindings = [] as string[], knownText = false } = {}) {
  const commands: string[][] = [];
  const completions: Completion[] = [];
  let heartbeats = 0;
  const noop = () => {};
  const { handleDevJob, handleChatOrReviewJob } = handlers.runInNewContext({
    ...helpers, ...guard, evaluateAutoMergePolicy, path, setInterval, clearInterval,
    FLAGS: {}, ENABLE_DEV_JOBS: enabled, CODER_USER: 'coder', PR_ONLY: prOnly, DRY_RUN: false,
    REPO_ROOT: '/repo', WORKER_ID: 'worker', jobTelemetry: null, emitAgentPulse: noop,
    os: { tmpdir: () => '/tmp' }, process: { env: { PRIVATE_NAMES: 'Jane Roe' } },
    fs: { existsSync: () => false, mkdirSync: noop, chmodSync: noop, unlinkSync: noop, writeFileSync: noop },
    probeLocalAuthAndQuota: () => ({}),
    createSessionLogStreamer: () => ({ emitStatus: noop, flush: async () => {} }),
    sendHeartbeat: async () => { heartbeats++; },
    workerApi: async (route: string, body: Completion) => {
      if (route.endsWith('/complete')) completions.push(body);
    },
    runTriQuotaEngine: async (_spec: unknown, { mode }: { mode: string }) => {
      if (mode === 'audit') {
        const text = JSON.stringify({ verdict: 'PASS', diffSha256: helpers.computeSha256(diff), summaryKo: 'audit echo', findings: auditFindings });
        return { ok: auditCode === 0, code: auditCode, text };
      }
      return { ok: replyOk, text: 'implementation echo', stderr: '' };
    },
    runCommandAsync: async (cmd: string, args: string[]) => {
      commands.push([cmd, ...args]);
      const stdout = cmd === 'gh' ? prUrl
        : args.includes('--name-only') ? 'src/view.ts\0'
        : args.includes('--no-textconv') ? diff
        : args.includes('rev-parse') ? 'a'.repeat(40)
        : args.includes('get-url') ? 'origin' : '';
      const ok = args.includes('grep') ? knownText : mergeOk || args[1] !== 'merge';
      return { ok, stdout, stderr: '' };
    },
  });

  return {
    heartbeats: () => heartbeats,
    reply: (kind: string) => handleChatOrReviewJob({ ...job, kind }, {}),
    async dev(autoMergeRequested?: unknown, roomId: string | null = job.roomId, promptText = job.promptText) {
      await handleDevJob({ ...job, roomId, promptText, payload: { autoMergeRequested } }, {});
      assert.equal(completions.length, 1);
      return {
        ...completions[0],
        commits: commands.filter(args => args.includes('commit')),
        push: commands.find(args => args.includes('push')),
        pr: commands.find(args => args[0] === 'gh' && args[2] === 'create'),
        merge: commands.find(args => args[0] === 'gh' && args[2] === 'merge'),
      };
    },
  };
}

test('only an explicit merge request can merge a passing PR, subject to the worker setting', async () => {
  for (const request of [classifyAinTalkIntent('/pr update').autoMergeRequested, undefined, 'true']) {
    const run = await worker().dev(request);
    assert.ok(run.pr);
    assert.equal(run.merge, undefined);
    assert.equal(run.result.approvalRequest?.aroVerdict, 'PASS');
  }
  assert.ok((await worker().dev(classifyAinTalkIntent('/ship update').autoMergeRequested)).merge);
  assert.equal((await worker({ prOnly: true }).dev(true)).merge, undefined);
});

test('an unread PR number cannot trigger a merge or an approval request', async () => {
  const run = await worker({ prUrl: '' }).dev(true);
  assert.equal(run.merge, undefined);
  assert.equal(run.result.approvalRequest, undefined);
  assert.match(run.result.replyKo, /#–/);
  assert.match(run.result.replyEn, /#–/);
});

test('no room puts the directive or a model summary in the commit, PR title or PR body', async () => {
  for (const room of ['product', 'all-hands', 'design', 'ceo-dm', 'finance', 'audit', 'unknown', null]) {
    const { commits, pr } = await worker().dev(false, room);
    assert.ok(pr);
    assert.equal(commits.length, 1);
    for (const args of [...commits, pr]) {
      assert.match(args.join(' '), /wjob_42/);
      assert.doesNotMatch(args.join(' '), /sample directive|audit echo|implementation echo/);
    }
  }
});

test('the reply says why the merge was held back; the audit summary stays in private rooms', async () => {
  const held = await worker().dev(false, 'product');
  assert.match(held.result.replyKo, /auto_merge_disabled_by_policy/);
  assert.match(held.result.replyEn, /auto_merge_disabled_by_policy/);
  assert.doesNotMatch(held.result.replyKo + held.result.replyEn, /audit echo/);
  assert.match((await worker().dev(false, 'ceo-dm')).result.replyKo, /audit echo/);

  const refused = await worker({ mergeOk: false }).dev(true);
  assert.ok(refused.merge);
  assert.match(refused.result.replyKo, /merge_command_failed/);
  assert.ok(refused.result.approvalRequest);
});

for (const auditCode of [1, 124]) {
  test(`audit exit ${auditCode} blocks a matching PASS and sends the PR for approval`, async () => {
    const run = await worker({ auditCode }).dev(true);
    assert.equal(run.merge, undefined);
    assert.equal(run.result.approvalRequest?.aroVerdict, 'REQUEST_CHANGES');
    assert.ok(run.pr);
    assert.doesNotMatch(run.pr.join(' '), /audit echo/);
  });
}

test('a patch that copies the directive or an address is not pushed, and the reply does not repeat it', async () => {
  const promptText = '의장 지시: 신규 투자자 미팅 일정에 맞춰 첫 화면 문구를 바꿔 주세요';
  const added = (line: string) => `diff --git a/src/view.ts b/src/view.ts\n--- a/src/view.ts\n+++ b/src/view.ts\n@@ -1 +1,2 @@\n a\n+${line}\n`;
  for (const line of ['// 신규 투자자 미팅 일정에 맞춰 첫 화면 문구를', "const owner = 'hong@private-mail.kr';", '// roe, jane']) {
    const run = await worker({ diff: added(line) }).dev(true, 'product', promptText);
    assert.equal(run.push, undefined, line);
    assert.equal(run.pr, undefined);
    assert.equal(run.status, 'failed');
    assert.ok(run.result.replyKo && run.result.replyEn);
    assert.doesNotMatch(JSON.stringify(run.result), /투자자|hong@|roe/);
  }
  assert.ok((await worker({ diff: added("const title = '새 문구';") }).dev(true, 'product', promptText)).push);
  assert.ok((await worker({ diff: added("const owner = 'hong@private-mail.kr';"), knownText: true }).dev(true)).push);
});

test('a PASS that lists findings cannot merge', async () => {
  const run = await worker({ auditFindings: ['open issue'] }).dev(true);
  assert.equal(run.merge, undefined);
  assert.equal(run.result.approvalRequest?.aroVerdict, 'REQUEST_CHANGES');
});

test('a worker with development disabled reports failure without starting work', async () => {
  const run = await worker({ enabled: false }).dev(true);
  assert.equal(run.status, 'failed');
  assert.ok(run.result.replyKo && run.result.replyEn);
  assert.equal(run.commits.length, 0);
  assert.equal(run.pr, undefined);
});

for (const kind of ['chat', 'review']) {
  test(`${kind} renews the worker heartbeat every 20 seconds and stops on exit`, async t => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const session = worker({ replyOk: kind === 'chat' });
    const pending = session.reply(kind);
    t.mock.timers.tick(50_000);
    assert.equal(session.heartbeats(), 2);
    await pending;
    t.mock.timers.tick(60_000);
    assert.equal(session.heartbeats(), 2);
  });
}

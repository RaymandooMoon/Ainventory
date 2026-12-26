// [UPM-OPS-06] /dev live development board: GitHub reads, honest gaps, deploy state per merge
import test from 'node:test';
import assert from 'node:assert/strict';
import { BOARD_DEPLOY_TARGETS, createDevBoardService, deployStateFor, failingOnMain, summarizeChecks } from '../../server/devBoardService.js';
import { DEPLOY_ENVIRONMENTS, DEPLOY_TARGET_PATHS } from '../../scripts/verify-deploy-gate.mjs';
import { boardCounts, formatOpenPrCount, deployTextKo, isDevBoardDto, seoulTime, type DevBoardDto } from '../../src/dev-hq/exec-slice/devLiveBoardModel.ts';

const T0 = Date.parse('2026-12-21T21:00:00Z');
const run = (id: number, name: string, status: string, conclusion: string | null, extra: object = {}) => ({
  id, name, status, conclusion, head_sha: 'aaa', event: 'push', html_url: `https://github.com/o/r/actions/runs/${id}`,
  updated_at: '2026-12-21T20:50:00Z', created_at: '2026-12-21T20:40:00Z', ...extra,
});

test('[UPM-OPS-06] the board uses the same deploy paths and environments as the release gate', () => {
  const web = BOARD_DEPLOY_TARGETS.find((t) => t.id === 'web');
  const api = BOARD_DEPLOY_TARGETS.find((t) => t.id === 'api');
  assert.deepEqual([...(web?.paths ?? [])].sort(), [...DEPLOY_TARGET_PATHS.workers].sort());
  assert.deepEqual([...(api?.paths ?? [])].sort(), [...DEPLOY_TARGET_PATHS['cloud-run']].sort());
  assert.equal(web?.environment, DEPLOY_ENVIRONMENTS.workers);
  assert.equal(api?.environment, DEPLOY_ENVIRONMENTS['cloud-run']);
});

test('[UPM-OPS-06] checks: the newest run of each workflow decides, skipped runs do not count', () => {
  assert.equal(summarizeChecks([]).state, 'none');
  assert.equal(summarizeChecks([run(2, 'CI', 'completed', 'success'), run(1, 'CI', 'completed', 'failure')]).state, 'passed');
  assert.equal(summarizeChecks([run(2, 'CI', 'in_progress', null), run(3, 'Mail', 'completed', 'success')]).state, 'running');
  assert.equal(summarizeChecks([run(2, 'CI', 'completed', 'action_required')]).state, 'unknown', 'only a real success counts as passed');
  assert.deepEqual(summarizeChecks([run(2, 'CI', 'completed', 'failure'), run(3, 'Mail', 'completed', 'skipped')]).failed, ['CI']);
});

test('[UPM-OPS-06] main failures: a later pass clears one, a run in progress marks it as retrying', () => {
  assert.deepEqual(failingOnMain([run(2, 'CI', 'completed', 'success'), run(1, 'CI', 'completed', 'failure')]), []);
  const [row] = failingOnMain([run(3, 'CI', 'in_progress', null), run(2, 'CI', 'completed', 'cancelled'), run(1, 'CI', 'completed', 'failure')]);
  assert.equal(row.name, 'CI');
  assert.equal(row.retrying, true);
});

test('[UPM-OPS-06] a merge is live, waiting, not deployable or unknown, never guessed', () => {
  const order = new Map([['new', 0], ['live', 1], ['old', 2]]);
  const base = { order, liveSha: 'live', paths: ['server/', 'Dockerfile'] };
  assert.equal(deployStateFor({ ...base, sha: 'old', files: null }), 'live');
  assert.equal(deployStateFor({ ...base, sha: 'new', files: ['server/api.js'] }), 'waiting');
  assert.equal(deployStateFor({ ...base, sha: 'new', files: ['docs/a.md'] }), 'not_needed');
  assert.equal(deployStateFor({ ...base, sha: 'new', files: null }), 'unknown');
  assert.equal(deployStateFor({ ...base, sha: 'not on main', files: null }), 'unknown');
  assert.equal(deployStateFor({ ...base, sha: 'new', liveSha: 'gone', files: ['server/api.js'] }), 'unknown');
});

type Reply = { status: number; body?: unknown; link?: string; remaining?: string };
function fakeGithub(answer: (path: string, authed: boolean) => Reply) {
  const calls: Array<{ path: string; authed: boolean }> = [];
  const fetchImpl = (async (url: string, init?: { headers?: Record<string, string> }) => {
    const path = String(url).replace('https://api.github.com', '');
    const authed = Boolean(init?.headers?.Authorization);
    calls.push({ path, authed });
    const r = answer(path, authed);
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status, headers: r.link ? { link: r.link } : r.remaining ? { 'x-ratelimit-remaining': r.remaining } : {} });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

const REPOS = [{ id: 'invtry', repo: 'o/r', labelKo: 'iNVTRY' }];
function goodAnswer(path: string): Reply {
  if (path.includes('state=open')) return { status: 200, body: [{ number: 7, title: 'Open', html_url: 'https://github.com/o/r/pull/7', head: { sha: 'pr7' }, updated_at: '2026-12-21T20:00:00Z' }] };
  if (path.includes('state=closed')) return { status: 200, body: [{ number: 6, title: 'Merged', html_url: 'https://evil.example/x', merged_at: '2026-12-21T19:00:00Z', merge_commit_sha: 'c0' }, { number: 5, title: 'Closed only', merged_at: null }] };
  if (path.includes('event=pull_request')) return { status: 200, body: { workflow_runs: [run(9, 'CI', 'completed', 'failure', { head_sha: 'pr7' })] } };
  if (path.includes('branch=main')) return { status: 200, body: { workflow_runs: [run(8, 'CI', 'completed', 'success', { head_sha: 'c0' })] } };
  if (path.includes('/commits?')) return { status: 200, body: [{ sha: 'c0', commit: { message: 'newest\n\nbody' } }, { sha: 'c1', commit: { message: 'live one' } }] };
  if (path.includes('/commits/c0')) return { status: 200, body: { files: [{ filename: 'server/api.js' }] } };
  if (path.includes('/deployments/11/statuses')) return { status: 200, body: [{ state: 'failure' }] };
  if (path.includes('/deployments/10/statuses')) return { status: 200, body: [{ state: 'success' }] };
  if (path.includes('/deployments?')) return { status: 200, body: [{ id: 11, sha: 'c0', created_at: '2026-12-21T18:30:00Z' }, { id: 10, sha: 'c1', created_at: '2026-12-21T18:00:00Z' }] };
  return { status: 404 };
}

test('[UPM-OPS-06] a readable repository gives PRs, failing checks, merges and what is live, with the time it was measured', async () => {
  const gh = fakeGithub(goodAnswer);
  const service = createDevBoardService({ env: { GITHUB_DEV_BOARD_TOKEN: 't' }, fetchImpl: gh.fetchImpl, now: () => T0, repos: REPOS });
  const { repos, refreshSeconds } = await service.getGithubBoard();
  const [repo] = repos;
  assert.equal(repo.measuredAtIso, new Date(T0).toISOString());
  assert.equal(refreshSeconds, 45);
  assert.equal(repo.openPrs[0].checks.state, 'failed');
  assert.deepEqual(repo.failures.map((f: { where: string }) => f.where), ['PR #7']);
  assert.deepEqual(repo.merged.map((m: { number: number }) => m.number), [6]);
  assert.equal(repo.merged[0].url, null, 'only github.com links pass');
  assert.deepEqual(repo.merged[0].deploy.map((d: { state: string }) => d.state), ['not_needed', 'waiting']);
  assert.equal(repo.production[0].title, 'live one', 'a deployment that did not succeed is not called live');
  const before = gh.calls.length;
  await service.getGithubBoard({ force: true });
  assert.equal(gh.calls.length, before, 'refresh within ten seconds is served from the cache');
});

test('[UPM-OPS-06] a private repository the token cannot read says so; a token gap on a public one falls back to open reads', async () => {
  const closed = fakeGithub(() => ({ status: 404 }));
  const one = await createDevBoardService({ env: { GITHUB_TOKEN: 't' }, fetchImpl: closed.fetchImpl, now: () => T0, repos: REPOS }).getGithubBoard();
  assert.equal(one.repos[0].status, 'error');
  assert.equal(one.repos[0].reason, 'NO_ACCESS');
  assert.equal(one.repos[0].openPrs, undefined, 'no empty list that could read as zero');

  const none = await createDevBoardService({ env: {}, fetchImpl: closed.fetchImpl, now: () => T0, repos: REPOS }).getGithubBoard();
  assert.equal(none.repos[0].reason, 'TOKEN_NEEDED');

  const open = fakeGithub((path, authed) => (authed ? { status: 403 } : goodAnswer(path)));
  const two = await createDevBoardService({ env: { GITHUB_TOKEN: 't' }, fetchImpl: open.fetchImpl, now: () => T0, repos: REPOS }).getGithubBoard();
  assert.equal(two.repos[0].status, 'ok');
  assert.equal(two.refreshSeconds, 600, 'open reads are limited per hour, so they are cached longer');
});

test('[UPM-OPS-06] a deploy record that cannot be read shows as unknown on every merge, not as nothing to deploy', async () => {
  const gh = fakeGithub((path) => (path.includes('/deployments') ? { status: 500 } : goodAnswer(path)));
  const { repos } = await createDevBoardService({ env: { GITHUB_TOKEN: 't' }, fetchImpl: gh.fetchImpl, now: () => T0, repos: REPOS }).getGithubBoard();
  assert.equal(repos[0].production[0].reason, 'GITHUB_ERROR');
  assert.deepEqual(repos[0].merged[0].deploy.map((d: { state: string }) => d.state), ['unknown', 'unknown']);
});

test('[UPM-OPS-06] when GitHub stops answering, the last numbers stay with their own measured time', async () => {
  let clock = T0;
  let down = false;
  const gh = fakeGithub((path) => (down ? { status: 403, remaining: '0' } : goodAnswer(path)));
  const service = createDevBoardService({ env: { GITHUB_TOKEN: 't' }, fetchImpl: gh.fetchImpl, now: () => clock, repos: REPOS });
  await service.getGithubBoard();
  down = true;
  clock += 60_000;
  const { repos } = await service.getGithubBoard();
  assert.equal(repos[0].stale, true);
  assert.equal(repos[0].reason, 'RATE_LIMITED');
  assert.equal(repos[0].measuredAtIso, new Date(T0).toISOString());
});

test('[UPM-OPS-06] unread values are null, not zero, and times are Seoul time', () => {
  const board = {
    ok: true,
    generatedAtIso: '2026-12-21T21:00:00Z',
    github: { auth: 'token', refreshSeconds: 45, repos: [{ id: 'chemi', labelKo: '케미', status: 'error', reason: 'NO_ACCESS', measuredAtIso: '2026-12-21T21:00:00Z' }] },
    approvals: { measuredAtIso: '2026-12-21T21:00:00Z', count: 2, items: [] },
  } as unknown as DevBoardDto;
  assert.equal(isDevBoardDto(board), true);
  assert.equal(isDevBoardDto({ ok: true }), false);
  assert.deepEqual(boardCounts(board), { working: null, needsYou: null, openPrs: null, failing: null, missingRepos: ['케미'], missingReasons: ['케미: 등록된 토큰에 이 저장소의 검사 기록을 읽을 권한이 없어요'] });
  assert.equal(seoulTime('2026-12-21T21:41:00Z', T0), '06:41');
  assert.equal(seoulTime('2026-12-21T14:59:00Z', T0), '12/21 23:59');
  assert.equal(seoulTime(null), '시각 없음');
  assert.deepEqual(deployTextKo([{ labelKo: '웹', state: 'waiting' }, { labelKo: '서버', state: 'live' }]), { text: '웹 배포 대기', waiting: true });
  assert.equal(deployTextKo([{ labelKo: '웹', state: 'live' }, { labelKo: '서버', state: 'not_needed' }]).text, '라이브');
});

test('open PR totals distinguish exactly 30 from a first page with more results', async () => {
  for (const more of [false, true]) {
    const link = more ? '<page2>; rel="next", <page3>; rel="last"' : '<page1>; rel="first"';
    const gh = fakeGithub(path => path.includes('state=open')
      ? { status: 200, body: Array.from({ length: 30 }, (_, i) => ({ number: i + 1 })), link }
      : goodAnswer(path));
    const github = await createDevBoardService({ env: {}, fetchImpl: gh.fetchImpl, repos: REPOS }).getGithubBoard();
    assert.equal(github.repos[0].openPrsTruncated, more);
    const counts = boardCounts({ github } as DevBoardDto);
    assert.equal(formatOpenPrCount(counts, 'ko'), more ? '30건 이상' : '30');
    assert.equal(formatOpenPrCount(counts, 'en'), more ? '30 or more' : '30');
    github.repos.push({ status: 'error' });
    assert.equal(formatOpenPrCount(boardCounts({ github } as DevBoardDto), 'en'), '30 or more');
  }
});

test('a missing open PR list is unread, not zero', () => {
  const board = { github: { repos: [{ status: 'ok' }] } } as unknown as DevBoardDto;
  assert.equal(formatOpenPrCount(boardCounts(board), 'ko'), '–');
});

test('[UPM-OPS-06] a failed read keeps the old open PRs on the card but out of the current total', async () => {
  let down: string | null = null;
  let clock = T0;
  const names = ['one', 'two'];
  const gh = fakeGithub((path) => {
    if (down && (down === 'all' || path.includes(down))) return { status: 500 };
    return path.includes('state=open') ? { status: 200, body: [{ number: 1 }, { number: 2 }] } : goodAnswer(path);
  });
  const service = createDevBoardService({
    env: { GITHUB_TOKEN: 't' }, fetchImpl: gh.fetchImpl, now: () => clock,
    repos: names.map((id) => ({ ...REPOS[0], id, repo: `o/${id}` })),
  });
  const total = async (locale: 'ko' | 'en') =>
    formatOpenPrCount(boardCounts({ github: await service.getGithubBoard() } as DevBoardDto), locale);
  assert.equal(await total('ko'), '4');
  down = 'o/two';
  clock += 3_600_000;
  assert.equal(await total('ko'), '2건 이상');
  assert.equal(await total('en'), '2 or more');
  const { repos } = await service.getGithubBoard();
  assert.equal(repos[1].stale, true);
  assert.equal(repos[1].openPrs.length, 2);
  down = 'all';
  clock += 3_600_000;
  assert.equal(await total('ko'), '–');
});

test('[UPM-OPS-06] stale repos are excluded from failing counts and listed in missingRepos', () => {
  const board = {
    ok: true,
    generatedAtIso: new Date(T0).toISOString(),
    github: {
      auth: 'token',
      refreshSeconds: 45,
      repos: [
        {
          id: 'fresh',
          labelKo: 'iNVTRY',
          status: 'ok',
          reason: null,
          measuredAtIso: new Date(T0).toISOString(),
          openPrs: [],
          failures: [{ name: 'CI', where: 'main', url: null, failedAtIso: new Date(T0).toISOString(), retrying: false }],
        },
        {
          id: 'stale',
          labelKo: '케미',
          status: 'ok',
          stale: true,
          reason: 'RATE_LIMITED',
          measuredAtIso: new Date(T0 - 60_000).toISOString(),
          openPrs: [{ number: 1, title: 'old', url: null, draft: false, updatedAtIso: null, checks: { state: 'failed', failed: ['CI'], atIso: null } }],
          failures: [
            { name: 'Old CI 1', where: 'main', url: null, failedAtIso: null, retrying: false },
            { name: 'Old CI 2', where: 'PR #1', url: null, failedAtIso: null, retrying: false },
          ],
        },
      ],
    },
    approvals: { measuredAtIso: new Date(T0).toISOString(), count: 0, items: [] },
  } as unknown as DevBoardDto;

  const partial = boardCounts(board);
  assert.equal(partial.failing, 1);
  assert.deepEqual(partial.missingRepos, ['케미']);
  assert.deepEqual(partial.missingReasons, ['케미: GitHub 호출 한도에 걸려 잠시 뒤 다시 읽어요']);

  const allStale = boardCounts({
    ...board,
    github: { ...board.github, repos: [board.github.repos[1]] },
  });
  assert.equal(allStale.failing, null);
  assert.deepEqual(allStale.missingRepos, ['케미']);
});

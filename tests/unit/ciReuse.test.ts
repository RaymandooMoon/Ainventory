import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import {
  ALL_CHECKS_JOB_NAME,
  CI_WORKFLOW_PATH,
  REQUIRED_CI_JOBS,
  REUSE_JOB_NAME,
  claimsReuse,
  findReusableRun,
  testedTreeArtifactName,
} from '../../scripts/ci-reuse.mjs';
import { evaluateDeployGate, resolveCiJobsForTarget } from '../../scripts/verify-deploy-gate.mjs';

const REPO = 'owner/app';
const MAIN = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const TREE = 'c'.repeat(40);
const OTHER = 'd'.repeat(40);
const green = (names: readonly string[] = REQUIRED_CI_JOBS) =>
  names.map((name) => ({ name, status: 'completed', conclusion: 'success' }));
/** What GitHub lists for a push run that tested nothing itself (a skipped matrix is one job). */
const reusedPushJobs = [
  { name: REUSE_JOB_NAME, conclusion: 'success' },
  { name: 'Web Build', conclusion: 'skipped' },
  { name: 'Web Lint, Typecheck & Unit/API Tests', conclusion: 'skipped' },
  { name: 'Playwright E2E (${{ matrix.project }} shard ${{ matrix.shard }})', conclusion: 'skipped' },
  { name: ALL_CHECKS_JOB_NAME, conclusion: 'success' },
];

type World = {
  artifacts: Array<Record<string, unknown>>;
  run: Record<string, unknown>;
  headTree: string;
  jobs: Array<Record<string, unknown>>;
  builds: Array<Record<string, unknown>>;
  pushJobs: Array<Record<string, unknown>>;
  broken?: string;
};
const world = (change: Partial<World> = {}): World => ({
  artifacts: [{ name: testedTreeArtifactName(TREE), expired: false, workflow_run: { id: 77 } }],
  run: {
    event: 'pull_request',
    path: CI_WORKFLOW_PATH,
    status: 'completed',
    conclusion: 'success',
    head_sha: HEAD,
    repository: { full_name: REPO },
    head_repository: { full_name: REPO },
  },
  headTree: TREE,
  jobs: green(),
  builds: [{ name: 'web-dist', expired: false }],
  pushJobs: reusedPushJobs,
  ...change,
});
const github = (w: World) =>
  (async (input: string | URL | Request) => {
    const url = String(input);
    if (w.broken && url.includes(w.broken)) return new Response('{}', { status: 500 });
    const body = url.includes(`/git/commits/${MAIN}`)
      ? { tree: { sha: TREE } }
      : url.includes(`/git/commits/${HEAD}`)
        ? { tree: { sha: w.headTree } }
        : url.includes('/actions/runs/77/jobs')
          ? { jobs: w.jobs }
          : url.includes('/actions/runs/88/jobs')
            ? { jobs: w.pushJobs }
            : url.includes('/actions/runs/77/artifacts')
              ? { artifacts: w.builds }
              : url.includes('/actions/runs/77')
                ? w.run
                : url.includes('/actions/artifacts?name=')
                  ? { artifacts: w.artifacts }
                  : null;
    return body ? Response.json(body) : new Response('{}', { status: 404 });
  }) as typeof fetch;
const find = (change: Partial<World> = {}) =>
  findReusableRun({ repo: REPO, sha: MAIN, token: 't', fetchImpl: github(world(change)) });

describe('reusing the checks of a pull request on main', () => {
  it('reuses a green run of this repository that tested the same tree', async () => {
    assert.deepEqual(await find(), { runId: '77', reason: 'SAME_TREE_TESTED', tree: TREE });
  });

  it('tests everything when the tree is another one or nobody wrote it down', async () => {
    assert.equal((await find({ artifacts: [] })).runId, '');
    assert.equal((await find({ headTree: OTHER })).reason, 'HEAD_TREE_DIFFERS');
    // GitHub answers with a record of another name, or one that is gone.
    assert.equal((await find({ artifacts: [{ name: testedTreeArtifactName(OTHER), workflow_run: { id: 77 } }] })).runId, '');
    assert.equal(
      (await find({ artifacts: [{ name: testedTreeArtifactName(TREE), expired: true, workflow_run: { id: 77 } }] })).runId,
      ''
    );
  });

  it('never reuses a cancelled, failed, unfinished, forked, foreign or pushed run', async () => {
    const run = world().run;
    for (const change of [
      { conclusion: 'cancelled' },
      { conclusion: 'failure' },
      { conclusion: null },
      { status: 'in_progress' },
      { head_repository: { full_name: 'someone/app' } },
      { head_repository: null },
      { repository: { full_name: 'someone/app' } },
      { event: 'push' },
      { event: 'pull_request_target' },
      { path: '.github/workflows/other.yml' },
    ]) {
      assert.equal((await find({ run: { ...run, ...change } })).runId, '', JSON.stringify(change));
    }
  });

  it('needs every test job of that run, and its build', async () => {
    for (const name of REQUIRED_CI_JOBS) {
      assert.equal((await find({ jobs: green(REQUIRED_CI_JOBS.filter((job) => job !== name)) })).runId, '', name);
      const jobs = green().map((job) => (job.name === name ? { ...job, conclusion: 'skipped' } : job));
      assert.equal((await find({ jobs })).reason, 'REQUIRED_JOBS_INCOMPLETE', name);
    }
    assert.equal((await find({ builds: [{ name: 'web-dist', expired: true }] })).reason, 'BUILD_EXPIRED');
  });

  it('tests everything when GitHub does not answer or an input is missing', async () => {
    for (const broken of ['/git/commits/', '/actions/artifacts', '/actions/runs/77', '/jobs', '/runs/77/artifacts']) {
      const found = await find({ broken });
      assert.equal(found.runId, '', broken);
      assert.match(found.reason, /LOOKUP_FAILED/);
    }
    assert.equal((await findReusableRun({ repo: REPO, sha: MAIN, token: '' })).runId, '');
    assert.equal((await findReusableRun({ repo: REPO, sha: 'main', token: 't' })).runId, '');
  });
});

describe('the deploy gate and a reused run', () => {
  const gate = async (change: Partial<World> = {}) => {
    const runJobs = await resolveCiJobsForTarget({
      repo: REPO,
      token: 't',
      ciRunId: '88',
      targetSha: MAIN,
      fetchImpl: github(world(change)),
    });
    return evaluateDeployGate({
      eventName: 'workflow_run',
      repo: REPO,
      target: 'workers',
      targetSha: MAIN,
      workflowRun: { event: 'push', head_repo: REPO, head_branch: 'main', conclusion: 'success' },
      runJobs,
    });
  };

  it('deploys on a reused run only after looking at that run itself', async () => {
    assert.equal((await gate()).allow, true);
    const run = world().run;
    for (const change of [
      { run: { ...run, conclusion: 'cancelled' } },
      { run: { ...run, head_repository: { full_name: 'someone/app' } } },
      { headTree: OTHER },
      { artifacts: [] },
      { jobs: green().map((job, i) => (i === 1 ? { ...job, conclusion: 'failure' } : job)) },
      { jobs: green().map((job, i) => (i === 5 ? { ...job, conclusion: 'failure' } : job)) },
      { broken: '/actions/artifacts' },
    ] as Array<Partial<World>>) {
      const decision = await gate(change);
      assert.equal(decision.allow, false, JSON.stringify(change).slice(0, 90));
      assert.equal(decision.reason, 'REQUIRED_JOBS_INCOMPLETE');
    }
  });

  it('a push run that tested something stands on its own results', async () => {
    assert.equal((await gate({ pushJobs: green() })).allow, true);
    const failedUnit = green().map((job) =>
      job.name.startsWith('Web Lint') || job.name === ALL_CHECKS_JOB_NAME ? { ...job, conclusion: 'failure' } : job
    );
    assert.equal((await gate({ pushJobs: [{ name: REUSE_JOB_NAME, conclusion: 'success' }, ...failedUnit] })).allow, false);
    // Green at the end, but one part never ran and nothing was reused.
    assert.equal((await gate({ pushJobs: green(REQUIRED_CI_JOBS.slice(0, -2)) })).allow, false);
    assert.equal(claimsReuse(reusedPushJobs), true);
    assert.equal(claimsReuse([...reusedPushJobs, { name: REQUIRED_CI_JOBS[3], conclusion: 'failure' }]), false);
    assert.equal(claimsReuse(reusedPushJobs.filter((job) => job.name !== ALL_CHECKS_JOB_NAME)), false);
    assert.equal(claimsReuse([]), false);
  });
});

describe('the workflow', () => {
  const ci = fs.readFileSync(CI_WORKFLOW_PATH, 'utf8');
  const job = (id: string) => ci.split(`\n  ${id}:\n`)[1].split(/\n {2}[a-z][a-z0-9-]*:\n/)[0];

  it('has the job names that the scripts look for', () => {
    assert.ok(job('reuse').includes(`name: ${REUSE_JOB_NAME}`));
    assert.ok(job('all-checks').includes(`name: ${ALL_CHECKS_JOB_NAME}`));
  });

  it('still runs lint, types, unit and API tests, on the build, and every E2E part', () => {
    const verify = job('web-verify');
    for (const command of ['npx oxlint src server tests', 'npx tsc --noEmit', 'npm run typecheck:js', 'npm run test ', 'test -f dist/index.html']) {
      assert.ok(verify.includes(command), command);
    }
    assert.match(job('web-e2e'), /shard: \['1\/4', '2\/4', '3\/4', '4\/4'\]/);
    assert.doesNotMatch(ci.replace(/continue-on-error: true\n +timeout-minutes: 3/, ''), /npm run test[^\n]*\|\| true/);
  });

  it('is green at the end only when every test job is, and writes the tested tree down on pull requests only', () => {
    const last = job('all-checks');
    assert.match(last, /needs: \[reuse, web-build, web-verify, web-e2e\]\n {4}if: always\(\)/);
    assert.match(last, /"success success success" && -z "\$\{REUSED_RUN\}"/);
    assert.match(last, /"skipped skipped skipped" && "\$\{REUSED_RUN\}" =~/);
    assert.equal(last.match(/if: github\.event_name == 'pull_request'/g)?.length, 3);
    assert.match(job('reuse'), /if: github\.event_name == 'push'/);
  });
});

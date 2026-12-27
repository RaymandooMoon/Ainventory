import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import {
  ALL_CHECKS_JOB_NAME,
  CI_WORKFLOW_PATH,
  REQUIRED_CI_JOBS,
  REUSE_JOB_NAME,
  TEST_STEPS,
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
const PARENT = 'e'.repeat(40);
const stepOf = (name: string) =>
  TEST_STEPS[Object.keys(TEST_STEPS).find((kind) => name.startsWith(kind)) as keyof typeof TEST_STEPS];
const green = (names: readonly string[] = REQUIRED_CI_JOBS) =>
  names.map((name) => ({
    name,
    status: 'completed',
    conclusion: 'success',
    steps: [
      { name: 'Checkout repository', conclusion: 'success' },
      { name: stepOf(name), conclusion: 'success' },
    ],
  }));
/** What GitHub lists for a push run that tested nothing itself (a skipped matrix is one job). */
const reusedPushJobs = [
  { name: REUSE_JOB_NAME, conclusion: 'success' },
  { name: 'Web Build', conclusion: 'skipped' },
  { name: 'Web Lint, Typecheck & Unit/API Tests', conclusion: 'skipped' },
  {
    name: 'Playwright E2E (${{ matrix.project }} shard ${{ matrix.shard }})',
    conclusion: 'skipped',
  },
  { name: ALL_CHECKS_JOB_NAME, conclusion: 'success' },
];

type World = {
  commit: Record<string, unknown>;
  pull: Record<string, unknown>;
  files: Array<Record<string, string>>;
  artifacts: Array<Record<string, unknown>>;
  run: Record<string, unknown>;
  headTree: string;
  jobs: Array<Record<string, unknown>>;
  builds: Array<Record<string, unknown>>;
  pushJobs: Array<Record<string, unknown>>;
  broken?: string;
};
const world = (change: Partial<World> = {}): World => ({
  commit: {
    commit: { tree: { sha: TREE } },
    parents: [{ sha: PARENT }],
    files: [{ filename: 'src/App.jsx' }],
  },
  pull: {
    number: 9,
    merged: true,
    merged_at: '2026-12-26T00:00:00Z',
    merge_commit_sha: MAIN,
    changed_files: 1,
    head: { sha: HEAD, repo: { full_name: REPO } },
  },
  files: [{ filename: 'src/App.jsx' }],
  artifacts: [
    {
      name: testedTreeArtifactName(TREE),
      expired: false,
      workflow_run: { id: 77, head_sha: HEAD },
    },
  ],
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
  builds: [{ id: 501, name: 'web-dist', expired: false }],
  pushJobs: reusedPushJobs,
  ...change,
});
const github = (w: World) =>
  (async (input: string | URL | Request) => {
    const url = String(input);
    if (w.broken && url.includes(w.broken)) return new Response('{}', { status: 500 });
    const body = url.includes(`/commits/${MAIN}/pulls`)
      ? [w.pull]
      : url.includes('/pulls/9/files')
        ? w.files
        : url.includes('/pulls/9')
          ? w.pull
          : url.includes(`/commits/${MAIN}`)
            ? w.commit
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
  findReusableRun({
    repo: REPO,
    sha: MAIN,
    token: 't',
    fetchImpl: github(world(change)),
  });

describe('reusing the checks of a pull request on main', () => {
  it('reuses a green run of this repository that tested the same tree', async () => {
    assert.deepEqual(await find(), {
      runId: '77',
      reason: 'SAME_TREE_TESTED',
      tree: TREE,
      buildId: '501',
    });
  });

  it('tests everything when the tree is another one or nobody wrote it down', async () => {
    assert.equal((await find({ artifacts: [] })).runId, '');
    assert.equal((await find({ headTree: OTHER })).reason, 'HEAD_TREE_DIFFERS');
    // GitHub answers with a record of another name, or one that is gone.
    assert.equal(
      (
        await find({
          artifacts: [
            {
              name: testedTreeArtifactName(OTHER),
              workflow_run: { id: 77, head_sha: HEAD },
            },
          ],
        })
      ).runId,
      ''
    );
    assert.equal(
      (
        await find({
          artifacts: [
            {
              name: testedTreeArtifactName(TREE),
              expired: true,
              workflow_run: { id: 77, head_sha: HEAD },
            },
          ],
        })
      ).runId,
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

  it('tests everything when the commit changes how things are tested, or is not the only new one', async () => {
    const { commit, pull } = world();
    const touching = (files: Array<Record<string, string>>) =>
      find({
        commit: { ...commit, files },
        files,
        pull: { ...pull, changed_files: files.length },
      });
    for (const filename of [
      '.github/workflows/ci-verify-ftl.yml',
      '.github/workflows/deploy-cloud-run.yml',
      'scripts/ci-reuse.mjs',
      'scripts/verify-deploy-gate.mjs',
      'package.json',
      'package-lock.json',
      'playwright.config.ts',
      'tsconfig.json',
    ]) {
      assert.equal(
        (await touching([{ filename: 'src/App.jsx' }, { filename }])).reason,
        'CHECKS_CHANGED',
        filename
      );
      const moved = await touching([{ filename: 'docs/old.txt', previous_filename: filename }]);
      assert.equal(moved.reason, 'CHECKS_CHANGED', filename);
    }
    assert.equal((await touching([])).reason, 'UNKNOWN_FILES');
    assert.equal((await touching(Array(100).fill({ filename: 'src/a.ts' }))).reason, 'UNKNOWN_FILES');
    // The two lists of files have to agree: a push of more than the merge, or a list that was cut.
    const other = [{ filename: 'src/App.jsx' }, { filename: 'src/b.ts' }];
    assert.equal((await find({ files: other })).reason, 'UNKNOWN_FILES');
    assert.equal((await find({ commit: { ...commit, files: other } })).reason, 'UNKNOWN_FILES');
    assert.equal((await find({ files: [{ filename: 'package.json' }] })).reason, 'CHECKS_CHANGED');
    for (const change of [
      { merged_at: null },
      { merged: false },
      { merge_commit_sha: OTHER },
      { head: { sha: HEAD, repo: { full_name: 'someone/app' } } },
      { head: { sha: HEAD, repo: null } },
    ]) {
      assert.equal((await find({ pull: { ...pull, ...change } })).reason, 'NOT_A_MERGED_PULL_REQUEST');
    }
    // The run tested another commit of the pull request than the last one.
    assert.equal(
      (
        await find({
          pull: { ...pull, head: { sha: OTHER, repo: { full_name: REPO } } },
        })
      ).runId,
      ''
    );
    assert.equal((await find({ commit: { ...commit, parents: [] } })).reason, 'NOT_ONE_NEW_COMMIT');
    const two = { ...commit, parents: [{ sha: PARENT }, { sha: OTHER }] };
    assert.equal((await find({ commit: two })).reason, 'NOT_ONE_NEW_COMMIT');
    const pushedAfter = (before: string) =>
      findReusableRun({
        repo: REPO,
        sha: MAIN,
        token: 't',
        before,
        fetchImpl: github(world()),
      });
    assert.equal((await pushedAfter(PARENT)).runId, '77');
    assert.equal((await pushedAfter(OTHER)).reason, 'NOT_ONE_NEW_COMMIT');
    assert.equal((await pushedAfter('0'.repeat(40))).reason, 'NOT_ONE_NEW_COMMIT');
  });

  it('needs the testing step itself, not only a green job', async () => {
    for (const name of REQUIRED_CI_JOBS) {
      for (const steps of [
        undefined,
        [],
        [{ name: stepOf(name), conclusion: 'skipped' }],
        [{ name: 'Another step', conclusion: 'success' }],
      ]) {
        const jobs = green().map((job) => (job.name === name ? { ...job, steps } : job));
        assert.equal((await find({ jobs })).reason, 'REQUIRED_JOBS_INCOMPLETE', name);
      }
      const twice = [...green(), ...green([name])];
      assert.equal((await find({ jobs: twice })).reason, 'REQUIRED_JOBS_INCOMPLETE', name);
    }
  });

  it('needs every test job of that run, and its build', async () => {
    for (const name of REQUIRED_CI_JOBS) {
      assert.equal(
        (
          await find({
            jobs: green(REQUIRED_CI_JOBS.filter((job) => job !== name)),
          })
        ).runId,
        '',
        name
      );
      const jobs = green().map((job) => (job.name === name ? { ...job, conclusion: 'skipped' } : job));
      assert.equal((await find({ jobs })).reason, 'REQUIRED_JOBS_INCOMPLETE', name);
    }
    const build = { id: 501, name: 'web-dist', expired: false };
    for (const builds of [
      [],
      [{ ...build, expired: true }],
      [{ ...build, id: 0 }],
      [build, { ...build, id: 502 }],
    ]) {
      assert.equal((await find({ builds })).reason, 'BUILD_MISSING');
    }
  });

  it('tests everything when GitHub does not answer or an input is missing', async () => {
    for (const broken of [
      `/commits/${MAIN}`,
      `/commits/${MAIN}/pulls`,
      '/pulls/9',
      '/pulls/9/files',
      '/git/commits/',
      '/actions/artifacts',
      '/actions/runs/77',
      '/jobs',
      '/runs/77/artifacts',
    ]) {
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
      workflowRun: {
        event: 'push',
        head_repo: REPO,
        head_branch: 'main',
        conclusion: 'success',
      },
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
      {
        jobs: green().map((job, i) => (i === 1 ? { ...job, conclusion: 'failure' } : job)),
      },
      {
        jobs: green().map((job, i) => (i === 5 ? { ...job, conclusion: 'failure' } : job)),
      },
      { broken: '/actions/artifacts' },
    ] as Array<Partial<World>>) {
      const decision = await gate(change);
      assert.equal(decision.allow, false, JSON.stringify(change).slice(0, 90));
      assert.equal(decision.reason, 'REQUIRED_JOBS_INCOMPLETE');
    }
  });

  it('a deploy by hand never takes the word of a pull request run', async () => {
    const runs = (event: string) =>
      (async (input: string | URL | Request) =>
        String(input).includes('/actions/workflows/')
          ? Response.json({
              workflow_runs: [{ id: 88, conclusion: 'success', event }],
            })
          : Response.json({ jobs: green() })) as typeof fetch;
    const jobsFor = (event: string) =>
      resolveCiJobsForTarget({
        repo: REPO,
        token: 't',
        ciRunId: '',
        targetSha: MAIN,
        fetchImpl: runs(event),
      });
    assert.equal((await jobsFor('push')).length, REQUIRED_CI_JOBS.length);
    assert.equal((await jobsFor('pull_request')).length, 0);
  });

  it('a push run that tested something stands on its own results', async () => {
    assert.equal((await gate({ pushJobs: green() })).allow, true);
    const failedUnit = green().map((job) =>
      job.name.startsWith('Web Lint') || job.name === ALL_CHECKS_JOB_NAME
        ? { ...job, conclusion: 'failure' }
        : job
    );
    assert.equal(
      (
        await gate({
          pushJobs: [{ name: REUSE_JOB_NAME, conclusion: 'success' }, ...failedUnit],
        })
      ).allow,
      false
    );
    // Green at the end, but one part never ran and nothing was reused.
    assert.equal((await gate({ pushJobs: green(REQUIRED_CI_JOBS.slice(0, -2)) })).allow, false);
    assert.equal(claimsReuse(reusedPushJobs), true);
    assert.equal(
      claimsReuse([...reusedPushJobs, { name: REQUIRED_CI_JOBS[3], conclusion: 'failure' }]),
      false
    );
    assert.equal(claimsReuse(reusedPushJobs.filter((job) => job.name !== ALL_CHECKS_JOB_NAME)), false);
    assert.equal(claimsReuse(reusedPushJobs.filter((job) => !job.name.startsWith('Playwright'))), false);
    assert.equal(claimsReuse(reusedPushJobs.map((job) => ({ ...job, conclusion: 'success' }))), false);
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
    for (const command of [
      'npx oxlint src server tests',
      'npx tsc --noEmit',
      'npm run typecheck:js',
      'npm run test ',
      'test -f dist/index.html',
    ]) {
      assert.ok(verify.includes(command), command);
    }
    assert.match(job('web-e2e'), /shard: \['1\/4', '2\/4', '3\/4', '4\/4'\]/);
    assert.doesNotMatch(
      ci.replace(/continue-on-error: true\n +timeout-minutes: 3/, ''),
      /npm run test[^\n]*\|\| true/
    );
  });

  it('splits the three slow spec files across every E2E shard and keeps every run enforced', () => {
    const e2eStep = job('web-e2e')
      .split(`      - name: ${TEST_STEPS['Playwright E2E']}\n`)[1]
      .split('\n      - ')[0];
    const grepMatch = e2eStep.match(
      /npx playwright test[\s\S]*?--project="\$\{\{ matrix\.project \}\}"[\s\S]*?--shard="\$\{\{ matrix\.shard \}\}"[\s\S]*?--grep-invert '([^']+)' \|\| other_status=\$\?/
    );
    assert.ok(grepMatch, 'expected first Playwright command with --grep-invert');
    const firstCmd = e2eStep.slice(0, (grepMatch.index ?? 0) + grepMatch[0].length);
    assert.doesNotMatch(firstCmd, /--pass-with-no-tests/);
    assert.match(e2eStep, /echo "exit code \(other\): \$\{other_status\}"/);

    const listMatch = e2eStep.match(/slow_specs=\(([\s\S]*?)\)/);
    assert.ok(listMatch, 'expected slow_specs list');
    const slowSpecs = listMatch[1]
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'));
    assert.ok(slowSpecs.length >= 3, 'expected all three slow spec files in slow_specs');

    assert.match(
      e2eStep,
      /if \[\[ ! "\$\{shard_index\}" =~ \^\[1-4\]\$ \|\| "\$\{shard_total\}" != "4" \]\]; then[\s\S]*?exit 1[\s\S]*?fi/
    );
    const sharesMatch = e2eStep.match(
      /shares=\("\$\{shard_index\}" "\$\(\((\d+) - shard_index\)\)"\)/
    );
    assert.ok(sharesMatch, 'expected paired shares=(k, 9-k) computation from matrix.shard');
    const shardDenomMatch = e2eStep.match(/--shard="\$\{share\}\/(\d+)"/);
    assert.ok(shardDenomMatch, 'expected --shard="${share}/8" in slow spec loop');
    const pairSum = Number(sharesMatch[1]);
    const shareTotal = Number(shardDenomMatch[1]);
    assert.equal(shareTotal, 8);
    const shareCounts = new Map<number, number>();
    for (let k = 1; k <= 4; k += 1) {
      for (const share of [k, pairSum - k]) {
        shareCounts.set(share, (shareCounts.get(share) ?? 0) + 1);
      }
    }
    assert.equal(shareCounts.size, 8);
    assert.deepEqual(
      Array.from({ length: 8 }, (_, idx) => shareCounts.get(idx + 1)),
      [1, 1, 1, 1, 1, 1, 1, 1],
      'across groups 1..4, shares 1..8 must each run exactly once'
    );

    assert.match(
      e2eStep,
      /for spec in "\$\{slow_specs\[@\]\}"; do[\s\S]*?if \[\[ "\$\{spec\}" == "tests\/e2e\/first-screen-pictures\.spec\.ts" && "\$\{\{ matrix\.project \}\}" == "android-foldable" \]\]; then[\s\S]*?continue[\s\S]*?fi[\s\S]*?for share in "\$\{shares\[@\]\}"; do[\s\S]*?npx playwright test "\$\{spec\}"[\s\S]*?--project="\$\{\{ matrix\.project \}\}"[\s\S]*?--shard="\$\{share\}\/8"[\s\S]*?--output="test-results\/pw-\$\{spec_name\}-s\$\{share\}"[\s\S]*?--pass-with-no-tests \|\| spec_status=\$\?[\s\S]*?echo "exit code \(\$\{spec\} \$\{share\}\/8\): \$\{spec_status\}"[\s\S]*?if \(\( spec_status != 0 \)\); then\n\s+failed=1\n\s+fi[\s\S]*?done[\s\S]*?done/
    );
    assert.match(e2eStep, /if \(\( failed != 0 \)\); then\n\s+exit 1\n\s+fi/);

    const escapeRegExp = (raw: string) => raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rawInvertParts = grepMatch[1].split('|');
    const invertRegex = new RegExp(grepMatch[1]);
    assert.equal(
      rawInvertParts.length,
      slowSpecs.length,
      'each --grep-invert entry must match one slow spec'
    );
    for (const spec of slowSpecs) {
      assert.match(spec, /^tests\/e2e\/.+\.spec\.ts$/);
      assert.ok(fs.existsSync(spec), `missing slow spec: ${spec}`);
      const specSrc = fs.readFileSync(spec, 'utf8');
      const describeMatch = specSrc.match(/^test\.describe\('([^']+)'/m);
      assert.ok(describeMatch, `missing test.describe title in ${spec}`);
      const title = describeMatch[1];
      const escapedTitle = escapeRegExp(title);
      assert.equal(
        rawInvertParts.filter((part) => part === escapedTitle).length,
        1,
        `expected escaped "${escapedTitle}" in --grep-invert exactly once`
      );
      assert.ok(invertRegex.test(title), `--grep-invert must match "${title}"`);
    }
  });

  it('has the testing steps by the names that a reuse looks for, with no condition on the step or on the event', () => {
    const steps: Array<[string, string]> = [
      ['web-build', TEST_STEPS['Web Build']],
      ['web-verify', TEST_STEPS['Web Lint, Typecheck & Unit/API Tests']],
      ['web-e2e', TEST_STEPS['Playwright E2E']],
      ['all-checks', TEST_STEPS[ALL_CHECKS_JOB_NAME]],
    ];
    for (const [id, step] of steps) {
      const at = job(id).split(`      - name: ${step}\n`);
      assert.equal(at.length, 2, step);
      assert.doesNotMatch(at[1].split('\n      - ')[0], /^ {8}(if|continue-on-error):/m, step);
    }
    // What is tested may not depend on where the run comes from.
    for (const id of ['web-build', 'web-verify', 'web-e2e']) {
      assert.doesNotMatch(job(id).split('steps:')[0], /event_name|head_ref/, id);
    }
  });

  it('gives the Android job the checked build by its number, and only its folders', () => {
    const android = job('firebase-test-lab');
    assert.match(
      android,
      /artifact-ids: \$\{\{ needs\.reuse\.outputs\.build_id \}\}\n {10}path: \/tmp\/reused-build/
    );
    assert.match(android, /name: web-dist\n[\s\S]{0,120}path: \./);
  });

  it('is green at the end only when every test job is, and writes the tested tree down on pull requests only', () => {
    const last = job('all-checks');
    assert.match(last, /needs: \[reuse, web-build, web-verify, web-e2e\]\n {4}if: always\(\)/);
    assert.match(last, /"success success success" && -z "\$\{REUSED_RUN\}"/);
    assert.match(last, /"skipped skipped skipped" && "\$\{REUSE\}" == "success" && "\$\{REUSED_RUN\}" =~/);
    assert.equal(last.match(/if: github\.event_name == 'pull_request'/g)?.length, 3);
    assert.match(job('reuse'), /if: github\.event_name == 'push'/);
  });
});

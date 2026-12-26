#!/usr/bin/env node
/**
 * scripts/ci-reuse.mjs
 * ---------------------------------------------------------------------------
 * Finds a finished pull request run of the same workflow that tested exactly the files of a commit, so that
 * a push to main does not test them a second time.
 *
 * A run counts only when all of this holds, checked against GitHub each time:
 *   1. The run itself wrote down the tree it tested (artifact `tested-tree-<tree>`, uploaded by its last job after
 *      every other job had passed), and it is the tree of the commit.
 *   2. The tree of the pull request's own last commit is that tree too, so the workflow file that ran is the one
 *      in the commit, and a record from another branch can't stand in.
 *   3. It is a `pull_request` run of this workflow, of a branch in this repository (never a fork), finished as `success`.
 *   4. Every required job of it is `success`, and so is the step in it that runs the tests: a cancelled, failed or
 *      skipped one doesn't count.
 *   5. Its build (artifact `web-dist`) can still be downloaded, because the Android job needs it. The job takes it by
 *      its number, which can't be given to another build.
 *   6. The commit is the merge of one pull request of this repository, that run tested the pull request's last commit,
 *      and nothing in it decides how things are tested (CHECK_FILES). Otherwise a workflow that tests less on pull
 *      requests could also silence the push that would have shown it.
 * Anything else, a missing answer and an API error included, means: no reuse, test everything.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CI_WORKFLOW_PATH = '.github/workflows/ci-verify-ftl.yml';
export const REUSE_JOB_NAME = 'Reuse Checks of the Merged Pull Request';
export const ALL_CHECKS_JOB_NAME = 'All Checks Passed';
export const BUILD_ARTIFACT_NAME = 'web-dist';

/** The jobs that test a commit. All of them have to be green before anything is deployed. */
export const REQUIRED_CI_JOBS = Object.freeze([
  'Web Build',
  'Web Lint, Typecheck & Unit/API Tests',
  'Playwright E2E (ios-notch shard 1/4)',
  'Playwright E2E (ios-notch shard 2/4)',
  'Playwright E2E (ios-notch shard 3/4)',
  'Playwright E2E (ios-notch shard 4/4)',
  'Playwright E2E (android-foldable shard 1/4)',
  'Playwright E2E (android-foldable shard 2/4)',
  'Playwright E2E (android-foldable shard 3/4)',
  'Playwright E2E (android-foldable shard 4/4)',
  ALL_CHECKS_JOB_NAME,
]);

/** The step that does the testing in each kind of job. */
export const TEST_STEPS = Object.freeze({
  'Web Build': 'Build the app and the site',
  'Web Lint, Typecheck & Unit/API Tests': 'Install, lint, typecheck and test',
  'Playwright E2E': 'Run sharded Playwright Chromium E2E',
  [ALL_CHECKS_JOB_NAME]: 'Require every test job, or a reused run',
});

/** Files and folders that decide what is tested and how. A commit that touches one is always tested in full. */
export const CHECK_FILES = Object.freeze([
  '.github/',
  '.oxlintrc.json',
  'package.json',
  'package-lock.json',
  'playwright.config.ts',
  'tsconfig.json',
  'tsconfig.checkjs.json',
  'vite.config.ts',
  'vite.site.config.ts',
  'scripts/check-js-types.mjs',
  'scripts/ci-reuse.mjs',
  'scripts/verify-deploy-gate.mjs',
  'scripts/deploy-recovery.mjs',
]);

const SHA_RE = /^[0-9a-f]{40}$/;

export function testedTreeArtifactName(tree) {
  return `tested-tree-${tree}`;
}

/**
 * @param {Array<{ name?: string, status?: string, conclusion?: string }>} [runJobs]
 */
export function inspectRequiredCiJobs(runJobs = []) {
  const byName = new Map();
  for (const job of Array.isArray(runJobs) ? runJobs : []) {
    if (!job?.name) continue;
    byName.set(String(job.name), job);
  }
  const missingOrFailed = [];
  for (const requiredName of REQUIRED_CI_JOBS) {
    const job = byName.get(requiredName);
    if (!job) {
      missingOrFailed.push({
        name: requiredName,
        status: 'missing',
        conclusion: 'missing',
      });
    } else if (String(job.conclusion || '').toLowerCase() !== 'success') {
      missingOrFailed.push({
        name: requiredName,
        status: String(job.status || 'unknown'),
        conclusion: String(job.conclusion || 'unknown'),
      });
    }
  }
  return { ok: missingOrFailed.length === 0, missingOrFailed };
}

/** True when the testing step itself ran and passed in every required job. */
export function ranEveryTestStep(runJobs = []) {
  const jobs = Array.isArray(runJobs) ? runJobs : [];
  return REQUIRED_CI_JOBS.every((name) => {
    const kind = Object.keys(TEST_STEPS).find((key) => name.startsWith(key));
    const steps = jobs.filter((job) => job?.name === name).map((job) => job.steps);
    return (
      steps.length === 1 &&
      Array.isArray(steps[0]) &&
      steps[0].filter((step) => step?.name === TEST_STEPS[kind] && step.conclusion === 'success').length === 1
    );
  });
}

/**
 * True when a push run tested nothing itself because it reused a pull request run: both jobs of the reuse are green
 * and the testing jobs are all listed as skipped (GitHub lists a skipped matrix as one job).
 * @param {Array<{ name?: string, conclusion?: string }>} [runJobs]
 */
export function claimsReuse(runJobs = []) {
  const jobs = Array.isArray(runJobs) ? runJobs : [];
  const all = (kind, conclusion) => {
    const found = jobs.filter((job) => String(job?.name || '').startsWith(kind));
    return (
      found.length > 0 && found.every((job) => String(job.conclusion || '').toLowerCase() === conclusion)
    );
  };
  return (
    all(REUSE_JOB_NAME, 'success') &&
    all(ALL_CHECKS_JOB_NAME, 'success') &&
    all('Web Build', 'skipped') &&
    all('Web Lint, Typecheck & Unit/API Tests', 'skipped') &&
    all('Playwright E2E', 'skipped')
  );
}

async function getJson(apiPath, token, fetchImpl) {
  const res = await fetchImpl(`https://api.github.com${apiPath}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'ainventory-ci-reuse',
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${apiPath.split('?')[0]}`);
  return res.json();
}

const sameRepo = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();

/**
 * @param {{ repo: string, sha: string, token: string, before?: string, fetchImpl?: typeof fetch }} params
 *   before = the commit that the branch was on before the push, where the caller knows it
 * @returns {Promise<{ runId: string, reason: string, tree?: string, buildId?: string }>} runId '' = test everything
 */
export async function findReusableRun({ repo, sha, token, before = '', fetchImpl = fetch }) {
  const none = (reason, tree) => ({
    runId: '',
    reason,
    ...(tree ? { tree } : {}),
  });
  if (!token || !repo || !SHA_RE.test(String(sha || ''))) return none('MISSING_INPUT');
  try {
    const commit = await getJson(`/repos/${repo}/commits/${sha}`, token, fetchImpl);
    const tree = String(commit?.commit?.tree?.sha || '');
    if (!SHA_RE.test(tree)) return none('UNKNOWN_TREE');
    const parent = String(commit?.parents?.[0]?.sha || '');
    if (commit?.parents?.length !== 1 || !SHA_RE.test(parent) || (before && before !== parent)) {
      return none('NOT_ONE_NEW_COMMIT', tree);
    }
    // Read from the merged pull request, so that the deploy gate can check the same thing without knowing the push.
    const pulls = await getJson(`/repos/${repo}/commits/${sha}/pulls?per_page=100`, token, fetchImpl);
    const number = (Array.isArray(pulls) ? pulls : []).filter(
      (pull) => pull?.merged_at && pull.merge_commit_sha === sha
    )[0]?.number;
    if (!number) return none('NOT_A_MERGED_PULL_REQUEST', tree);
    const pull = await getJson(`/repos/${repo}/pulls/${number}`, token, fetchImpl);
    const pullHead = String(pull?.head?.sha || '');
    if (
      pull?.merged !== true ||
      pull.merge_commit_sha !== sha ||
      !SHA_RE.test(pullHead) ||
      !sameRepo(pull.head?.repo?.full_name, repo)
    ) {
      return none('NOT_A_MERGED_PULL_REQUEST', tree);
    }
    // More than a page of files, or two lists that don't agree, means that not every changed file is known here.
    const files = await getJson(`/repos/${repo}/pulls/${number}/files?per_page=100`, token, fetchImpl);
    const count = Number(pull.changed_files);
    if (
      !(count > 0 && count < 100) ||
      !Array.isArray(files) ||
      files.length !== count ||
      !Array.isArray(commit.files) ||
      commit.files.length !== count
    ) {
      return none('UNKNOWN_FILES', tree);
    }
    const names = [...files, ...commit.files].flatMap((file) =>
      [file?.filename, file?.previous_filename].filter(Boolean)
    );
    if (
      names.some((name) =>
        CHECK_FILES.some((guard) => name === guard || (guard.endsWith('/') && name.startsWith(guard)))
      )
    ) {
      return none('CHECKS_CHANGED', tree);
    }

    const listed = await getJson(
      `/repos/${repo}/actions/artifacts?name=${testedTreeArtifactName(tree)}&per_page=20`,
      token,
      fetchImpl
    );
    const records = (Array.isArray(listed?.artifacts) ? listed.artifacts : []).filter(
      (artifact) =>
        artifact?.name === testedTreeArtifactName(tree) && !artifact.expired && artifact.workflow_run?.id
    );
    if (records.length === 0) return none('NO_RECORD', tree);

    let reason = 'NO_VALID_RUN';
    for (const runId of [...new Set(records.map((artifact) => String(artifact.workflow_run.id)))]) {
      const run = await getJson(`/repos/${repo}/actions/runs/${runId}`, token, fetchImpl);
      const workflowPath = String(run?.path || '').split('@')[0];
      if (
        run?.event !== 'pull_request' ||
        workflowPath !== CI_WORKFLOW_PATH ||
        run?.status !== 'completed' ||
        run?.conclusion !== 'success' ||
        !sameRepo(run?.repository?.full_name, repo) ||
        !sameRepo(run?.head_repository?.full_name, repo) ||
        run?.head_sha !== pullHead ||
        !records.some(
          (artifact) =>
            String(artifact.workflow_run.id) === runId && artifact.workflow_run.head_sha === run.head_sha
        )
      ) {
        continue;
      }
      const head = await getJson(`/repos/${repo}/git/commits/${run.head_sha}`, token, fetchImpl);
      if (head?.tree?.sha !== tree) {
        reason = 'HEAD_TREE_DIFFERS';
        continue;
      }
      const jobs = await getJson(`/repos/${repo}/actions/runs/${runId}/jobs?per_page=100`, token, fetchImpl);
      if (!inspectRequiredCiJobs(jobs?.jobs).ok || !ranEveryTestStep(jobs?.jobs)) {
        reason = 'REQUIRED_JOBS_INCOMPLETE';
        continue;
      }
      const builds = await getJson(
        `/repos/${repo}/actions/runs/${runId}/artifacts?name=${BUILD_ARTIFACT_NAME}&per_page=10`,
        token,
        fetchImpl
      );
      const usable = (Array.isArray(builds?.artifacts) ? builds.artifacts : []).filter(
        (artifact) => artifact?.name === BUILD_ARTIFACT_NAME && !artifact.expired && artifact.id
      );
      if (usable.length !== 1) {
        reason = 'BUILD_MISSING';
        continue;
      }
      return {
        runId,
        reason: 'SAME_TREE_TESTED',
        tree,
        buildId: String(usable[0].id),
      };
    }
    return none(reason, tree);
  } catch (err) {
    return none(`LOOKUP_FAILED: ${err?.message || err}`);
  }
}

async function main() {
  const repo = String(process.env.GITHUB_REPOSITORY || '');
  const found = await findReusableRun({
    repo,
    sha: String(process.env.GITHUB_SHA || ''),
    token: String(process.env.GITHUB_TOKEN || '').trim(),
    before: String(process.env.PUSH_BEFORE || ''),
  });
  if (process.env.GITHUB_OUTPUT)
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      `run_id=${found.runId}\nbuild_id=${found.buildId || ''}\n`,
      'utf8'
    );
  const text = found.runId
    ? `Same files as pull request run ${found.runId} (https://github.com/${repo}/actions/runs/${found.runId}), which passed every check. Nothing is tested twice.`
    : `No reusable run (${found.reason}). Everything is tested.`;
  if (process.env.GITHUB_STEP_SUMMARY)
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`, 'utf8');
  console.log(text);
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCliEntry) await main();

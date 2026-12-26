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
 *   4. Every required job of it is `success`: a cancelled, failed or skipped job doesn't count.
 *   5. Its build (artifact `web-dist`) can still be downloaded, because the Android job needs it.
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
      missingOrFailed.push({ name: requiredName, status: 'missing', conclusion: 'missing' });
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

/**
 * True when a push run tested nothing itself because it reused a pull request run: both jobs of the reuse are green
 * and not one of the testing jobs ran. A run in which any of them started has to stand on its own results.
 * @param {Array<{ name?: string, conclusion?: string }>} [runJobs]
 */
export function claimsReuse(runJobs = []) {
  const jobs = Array.isArray(runJobs) ? runJobs : [];
  const conclusionOf = (name) => String(jobs.find((job) => job?.name === name)?.conclusion || '').toLowerCase();
  if (conclusionOf(REUSE_JOB_NAME) !== 'success' || conclusionOf(ALL_CHECKS_JOB_NAME) !== 'success') return false;
  return REQUIRED_CI_JOBS.filter((name) => name !== ALL_CHECKS_JOB_NAME).every((name) =>
    ['', 'skipped'].includes(conclusionOf(name))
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
 * @param {{ repo: string, sha: string, token: string, fetchImpl?: typeof fetch }} params
 * @returns {Promise<{ runId: string, reason: string, tree?: string }>} runId '' = test everything
 */
export async function findReusableRun({ repo, sha, token, fetchImpl = fetch }) {
  const none = (reason, tree) => ({ runId: '', reason, ...(tree ? { tree } : {}) });
  if (!token || !repo || !SHA_RE.test(String(sha || ''))) return none('MISSING_INPUT');
  try {
    const commit = await getJson(`/repos/${repo}/git/commits/${sha}`, token, fetchImpl);
    const tree = String(commit?.tree?.sha || '');
    if (!SHA_RE.test(tree)) return none('UNKNOWN_TREE');

    const listed = await getJson(
      `/repos/${repo}/actions/artifacts?name=${testedTreeArtifactName(tree)}&per_page=20`,
      token,
      fetchImpl
    );
    const records = (Array.isArray(listed?.artifacts) ? listed.artifacts : []).filter(
      (artifact) => artifact?.name === testedTreeArtifactName(tree) && !artifact.expired && artifact.workflow_run?.id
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
        !SHA_RE.test(String(run?.head_sha || ''))
      ) {
        continue;
      }
      const head = await getJson(`/repos/${repo}/git/commits/${run.head_sha}`, token, fetchImpl);
      if (head?.tree?.sha !== tree) {
        reason = 'HEAD_TREE_DIFFERS';
        continue;
      }
      const jobs = await getJson(`/repos/${repo}/actions/runs/${runId}/jobs?per_page=100`, token, fetchImpl);
      if (!inspectRequiredCiJobs(jobs?.jobs).ok) {
        reason = 'REQUIRED_JOBS_INCOMPLETE';
        continue;
      }
      const builds = await getJson(
        `/repos/${repo}/actions/runs/${runId}/artifacts?name=${BUILD_ARTIFACT_NAME}&per_page=10`,
        token,
        fetchImpl
      );
      const build = (Array.isArray(builds?.artifacts) ? builds.artifacts : []).find(
        (artifact) => artifact?.name === BUILD_ARTIFACT_NAME && !artifact.expired
      );
      if (!build) {
        reason = 'BUILD_EXPIRED';
        continue;
      }
      return { runId, reason: 'SAME_TREE_TESTED', tree };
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
  });
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run_id=${found.runId}\n`, 'utf8');
  const text = found.runId
    ? `Same files as pull request run ${found.runId} (https://github.com/${repo}/actions/runs/${found.runId}), which passed every check. Nothing is tested twice.`
    : `No reusable run (${found.reason}). Everything is tested.`;
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`, 'utf8');
  console.log(text);
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCliEntry) await main();

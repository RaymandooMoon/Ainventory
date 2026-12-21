#!/usr/bin/env node
/**
 * scripts/deploy-recovery.mjs
 * ---------------------------------------------------------------------------
 * Keeps production deploys from being skipped without anyone noticing.
 *
 * Two entry points, both driven by `.github/workflows/deploy-recovery.yml`:
 *
 *   --mode ci-retry   (workflow_run: CI completed on main)
 *     When the CI run for the newest verified main commit ends `cancelled`,
 *     `failure`, `timed_out` or `startup_failure`, re-run it automatically
 *     (cancelled: up to 3 attempts, failure: 1 retry for flaky E2E).
 *     When the retries are used up, open a `deploy-drift` issue and email.
 *
 *   --mode watchdog   (schedule + workflow_dispatch)
 *     Compares the newest main commit that CI ran on with the last successful
 *     GitHub Deployment of each production target (Workers, Cloud Run).
 *     Relevant changes that stay undeployed past the grace window, with no
 *     CI or deploy still running, open (or update) one `deploy-drift` issue
 *     and send one alert email. A later clean check closes the issue.
 *
 * Pure decision functions are exported for unit tests; the CLI only does I/O.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CI_WORKFLOW_NAME,
  DEPLOY_ENVIRONMENTS,
  DEPLOY_TARGET_PATHS,
  matchesDeployPaths,
} from './verify-deploy-gate.mjs';

export const CI_WORKFLOW_FILE = 'ci-verify-ftl.yml';
export const DEPLOY_WORKFLOW_FILES = Object.freeze({
  workers: 'deploy-cloudflare-workers.yml',
  'cloud-run': 'deploy-cloud-run.yml',
});
export const DRIFT_ISSUE_LABEL = 'deploy-drift';
export const DRIFT_MARKER_PREFIX = '<!-- deploy-drift:';
export const RETRYABLE_CONCLUSIONS = Object.freeze([
  'cancelled',
  'failure',
  'timed_out',
  'startup_failure',
]);
/** Attempts allowed per conclusion, counting the first run. */
export const MAX_ATTEMPTS = Object.freeze({
  cancelled: 3,
  startup_failure: 3,
  timed_out: 2,
  failure: 2,
});
export const DEFAULT_GRACE_MINUTES = 60;

const ACTIVE_RUN_STATUSES = new Set(['queued', 'in_progress', 'waiting', 'requested', 'pending']);

/**
 * Decide what to do after a CI run on main completes.
 * @param {{
 *   conclusion?: string,
 *   runAttempt?: number,
 *   event?: string,
 *   headBranch?: string,
 *   headSha?: string,
 *   mainTipSha?: string,
 * }} params
 * @returns {{ action: 'none' | 'rerun' | 'rerun-failed' | 'alert', reason: string }}
 */
export function decideCiRetry({
  conclusion = '',
  runAttempt = 1,
  event = 'push',
  headBranch = 'main',
  headSha = '',
  mainTipSha = '',
} = {}) {
  const c = String(conclusion || '').toLowerCase();
  if (String(event) !== 'push' || String(headBranch) !== 'main') {
    return { action: 'none', reason: 'NOT_MAIN_PUSH' };
  }
  if (c === 'success') return { action: 'none', reason: 'CI_SUCCEEDED' };
  if (!RETRYABLE_CONCLUSIONS.includes(c)) return { action: 'none', reason: `NOT_RETRYABLE_${c || 'unknown'}` };
  const sha = String(headSha || '').trim();
  const tip = String(mainTipSha || '').trim();
  if (sha && tip && sha !== tip) {
    // A newer main commit has its own CI run; its deploy carries this commit's changes.
    return { action: 'none', reason: 'SUPERSEDED_BY_NEWER_COMMIT' };
  }
  const attempt = Number(runAttempt) || 1;
  const maxAttempts = MAX_ATTEMPTS[c] ?? 1;
  if (attempt < maxAttempts) {
    return { action: c === 'cancelled' ? 'rerun' : 'rerun-failed', reason: `RETRY_${c.toUpperCase()}` };
  }
  return { action: 'alert', reason: `RETRIES_EXHAUSTED_${c.toUpperCase()}` };
}

/**
 * Decide whether one production target is behind the newest CI-verified main commit.
 * @param {{
 *   target: string,
 *   tipSha: string,
 *   tipAgeMinutes: number,
 *   lastDeployedSha?: string | null,
 *   changedFiles?: readonly string[] | null,
 *   ciActive?: boolean,
 *   deployActive?: boolean,
 *   graceMinutes?: number,
 * }} params
 * @returns {{ target: string, status: 'ok' | 'pending' | 'drift', reason: string }}
 */
export function evaluateTargetDrift({
  target,
  tipSha,
  tipAgeMinutes,
  lastDeployedSha = null,
  changedFiles = null,
  ciActive = false,
  deployActive = false,
  graceMinutes = DEFAULT_GRACE_MINUTES,
}) {
  if (!tipSha) return { target, status: 'ok', reason: 'NO_VERIFIED_TIP' };
  // Without a recorded deployment there is no baseline to compare; the release gate deploys in that case.
  if (!lastDeployedSha) return { target, status: 'ok', reason: 'NO_DEPLOY_HISTORY' };
  if (lastDeployedSha === tipSha) return { target, status: 'ok', reason: 'UP_TO_DATE' };
  if (Array.isArray(changedFiles)) {
    const rules = DEPLOY_TARGET_PATHS[target] || [];
    if (!matchesDeployPaths(changedFiles, rules)) {
      return { target, status: 'ok', reason: 'NO_RELEVANT_CHANGES' };
    }
  }
  if (ciActive || deployActive) return { target, status: 'pending', reason: 'PIPELINE_RUNNING' };
  if (Number(tipAgeMinutes) < graceMinutes) return { target, status: 'pending', reason: 'WITHIN_GRACE' };
  return { target, status: 'drift', reason: 'UNDEPLOYED_CHANGES' };
}

/** @param {string} sha */
export function buildDriftMarker(sha) {
  return `${DRIFT_MARKER_PREFIX}${String(sha || '').slice(0, 40)} -->`;
}

/**
 * Decide what to do with the tracking issue for the current watchdog result.
 * @param {{
 *   drifts: Array<{ target: string, status: string }>,
 *   tipSha: string,
 *   openIssue?: { number: number, body?: string, comments?: string[] } | null,
 * }} params
 * @returns {{ action: 'none' | 'open' | 'comment' | 'close', notify: boolean }}
 */
export function planDriftIssue({ drifts, tipSha, openIssue = null }) {
  const anyDrift = drifts.some((d) => d.status === 'drift');
  const anyPending = drifts.some((d) => d.status === 'pending');
  if (!anyDrift) {
    if (openIssue && !anyPending) return { action: 'close', notify: false };
    return { action: 'none', notify: false };
  }
  if (!openIssue) return { action: 'open', notify: true };
  const marker = buildDriftMarker(tipSha);
  const seen = [openIssue.body || '', ...(openIssue.comments || [])].some((t) => t.includes(marker));
  return seen ? { action: 'none', notify: false } : { action: 'comment', notify: true };
}

/**
 * @param {{ drifts: Array<{ target: string, status: string, reason: string }>, tipSha: string, ciConclusion?: string, runUrl?: string }} params
 */
export function renderDriftReport({ drifts, tipSha, ciConclusion = '', runUrl = '' }) {
  const short = String(tipSha || '').slice(0, 7);
  const rows = drifts
    .filter((d) => d.status === 'drift')
    .map((d) => `- **${d.target}**: \`${d.reason}\``);
  return [
    buildDriftMarker(tipSha),
    `main의 최신 검증 커밋 \`${short}\`이 아직 운영에 배포되지 않았습니다.`,
    '',
    ...rows,
    '',
    `- CI 결과: \`${ciConclusion || 'unknown'}\``,
    runUrl ? `- 확인한 실행: ${runUrl}` : '',
    '',
    '복구 방법: CI를 다시 실행해 통과시키거나, Actions에서 해당 배포 워크플로를 수동 실행(workflow_dispatch)하세요. 배포가 끝나면 이 이슈는 자동으로 닫힙니다.',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// I/O
// ---------------------------------------------------------------------------

async function gh(apiPath, { method = 'GET', body } = {}) {
  const token = String(process.env.GITHUB_TOKEN || '').trim();
  if (!token) throw new Error('GITHUB_TOKEN is required');
  const res = await fetch(`https://api.github.com${apiPath}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'ainventory-deploy-recovery',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`GitHub API ${method} ${apiPath} failed: HTTP ${res.status}`);
  }
  if (res.status === 204) return null;
  // Re-run endpoints answer 201 with an empty body.
  return res.json().catch(() => null);
}

async function getMainTipSha(repo) {
  const data = await gh(`/repos/${repo}/commits/main`);
  return String(data?.sha || '');
}

async function listWorkflowRuns(repo, file, query = '') {
  const data = await gh(`/repos/${repo}/actions/workflows/${file}/runs?branch=main&per_page=20${query}`);
  return Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
}

async function lastSuccessfulDeploymentSha(repo, environment) {
  const list = await gh(`/repos/${repo}/deployments?environment=${encodeURIComponent(environment)}&per_page=10`);
  for (const dep of Array.isArray(list) ? list : []) {
    const statuses = await gh(`/repos/${repo}/deployments/${dep.id}/statuses?per_page=1`);
    if (String(statuses?.[0]?.state || '').toLowerCase() === 'success') return String(dep.sha);
  }
  return null;
}

async function findOpenDriftIssue(repo) {
  const issues = await gh(`/repos/${repo}/issues?state=open&labels=${DRIFT_ISSUE_LABEL}&per_page=5`);
  const issue = (Array.isArray(issues) ? issues : []).find((i) => !i.pull_request);
  if (!issue) return null;
  const comments = await gh(`/repos/${repo}/issues/${issue.number}/comments?per_page=100`);
  return {
    number: issue.number,
    html_url: issue.html_url,
    body: String(issue.body || ''),
    comments: (Array.isArray(comments) ? comments : []).map((c) => String(c.body || '')),
  };
}

function changedFilesBetween(baseSha, headSha) {
  if (!baseSha) return null;
  try {
    execFileSync('git', ['fetch', '--quiet', '--depth=200', 'origin', 'main'], { stdio: 'ignore' });
  } catch {
    // Use whatever history the checkout already has.
  }
  try {
    const out = execFileSync('git', ['diff', '--name-only', `${baseSha}..${headSha}`], { encoding: 'utf8' });
    return out.split('\n').map((l) => l.trim()).filter(Boolean);
  } catch {
    return null;
  }
}

function writeOutputs(entries) {
  const out = process.env.GITHUB_OUTPUT;
  const lines = Object.entries(entries).map(([k, v]) => `${k}=${String(v ?? '').replace(/\r?\n/g, ' ')}`);
  if (out) fs.appendFileSync(out, `${lines.join('\n')}\n`, 'utf8');
  console.log(lines.join('\n'));
}

function appendSummary(md) {
  const p = process.env.GITHUB_STEP_SUMMARY;
  if (p) fs.appendFileSync(p, `${md}\n`, 'utf8');
}

async function upsertDriftIssue({ repo, plan, report, openIssue, tipSha }) {
  if (plan.action === 'open') {
    const created = await gh(`/repos/${repo}/issues`, {
      method: 'POST',
      body: {
        title: `운영 배포 누락: main ${String(tipSha).slice(0, 7)}`,
        body: report,
        labels: [DRIFT_ISSUE_LABEL],
      },
    });
    return created?.html_url || '';
  }
  if (plan.action === 'comment' && openIssue) {
    await gh(`/repos/${repo}/issues/${openIssue.number}/comments`, { method: 'POST', body: { body: report } });
    return openIssue.html_url;
  }
  if (plan.action === 'close' && openIssue) {
    await gh(`/repos/${repo}/issues/${openIssue.number}/comments`, {
      method: 'POST',
      body: { body: '모든 운영 대상이 main의 최신 검증 커밋까지 배포되어 이 이슈를 닫습니다.' },
    });
    await gh(`/repos/${repo}/issues/${openIssue.number}`, { method: 'PATCH', body: { state: 'closed', state_reason: 'completed' } });
    return openIssue.html_url;
  }
  return openIssue?.html_url || '';
}

async function runCiRetry(args, repo) {
  const runId = String(args['run-id'] || '').trim();
  const mainTipSha = await getMainTipSha(repo);
  // The tip can be a `[skip ci]` bot commit; compare against the newest commit CI actually ran on.
  const runs = await listWorkflowRuns(repo, CI_WORKFLOW_FILE, '&event=push');
  const newestCiSha = String(runs[0]?.head_sha || mainTipSha);
  const decision = decideCiRetry({
    conclusion: args.conclusion,
    runAttempt: Number(args['run-attempt'] || 1),
    event: args.event,
    headBranch: args['head-branch'],
    headSha: args['head-sha'],
    mainTipSha: newestCiSha,
  });
  appendSummary(`## Deploy recovery (ci-retry)\n\n- Run: \`${runId}\`\n- Decision: \`${decision.action}\` (${decision.reason})`);
  if (decision.action === 'rerun' || decision.action === 'rerun-failed') {
    const endpoint = decision.action === 'rerun' ? 'rerun' : 'rerun-failed-jobs';
    await gh(`/repos/${repo}/actions/runs/${runId}/${endpoint}`, { method: 'POST', body: {} });
  }
  let issueUrl = '';
  let notify = false;
  if (decision.action === 'alert') {
    const sha = String(args['head-sha'] || '');
    const drifts = [{ target: 'ci', status: 'drift', reason: decision.reason }];
    const openIssue = await findOpenDriftIssue(repo);
    const plan = planDriftIssue({ drifts, tipSha: sha, openIssue });
    const report = renderDriftReport({
      drifts,
      tipSha: sha,
      ciConclusion: String(args.conclusion || ''),
      runUrl: `https://github.com/${repo}/actions/runs/${runId}`,
    });
    issueUrl = await upsertDriftIssue({ repo, plan, report, openIssue, tipSha: sha });
    notify = plan.notify;
  }
  writeOutputs({ action: decision.action, reason: decision.reason, notify: notify ? 'true' : 'false', issue_url: issueUrl });
}

async function runWatchdog(args, repo) {
  const graceMinutes = Number(args['grace-minutes'] || DEFAULT_GRACE_MINUTES);
  const ciRuns = await listWorkflowRuns(repo, CI_WORKFLOW_FILE, '&event=push');
  const tipRun = ciRuns[0];
  const tipSha = String(tipRun?.head_sha || '');
  const tipCreated = Date.parse(tipRun?.created_at || '') || Date.now();
  const tipAgeMinutes = (Date.now() - tipCreated) / 60_000;
  const ciActive = ciRuns.some((r) => ACTIVE_RUN_STATUSES.has(String(r.status)));

  const drifts = [];
  for (const target of Object.keys(DEPLOY_WORKFLOW_FILES)) {
    const deployRuns = await listWorkflowRuns(repo, DEPLOY_WORKFLOW_FILES[target]);
    // Cloud Run is opt-in through repository variables; no run history means the target is not in use.
    if (deployRuns.length === 0) continue;
    const deployActive = deployRuns.some((r) => ACTIVE_RUN_STATUSES.has(String(r.status)));
    const lastDeployedSha = await lastSuccessfulDeploymentSha(repo, DEPLOY_ENVIRONMENTS[target]);
    const changedFiles = changedFilesBetween(lastDeployedSha, tipSha);
    drifts.push(
      evaluateTargetDrift({ target, tipSha, tipAgeMinutes, lastDeployedSha, changedFiles, ciActive, deployActive, graceMinutes })
    );
  }

  const openIssue = await findOpenDriftIssue(repo);
  const plan = planDriftIssue({ drifts, tipSha, openIssue });
  const report = renderDriftReport({
    drifts,
    tipSha,
    ciConclusion: String(tipRun?.conclusion || tipRun?.status || ''),
    runUrl: tipRun?.html_url || '',
  });
  const issueUrl = await upsertDriftIssue({ repo, plan, report, openIssue, tipSha });

  // Self-heal: a cancelled tip CI run that the ci-retry path missed gets one more attempt.
  let rerun = 'false';
  const tipConclusion = String(tipRun?.conclusion || '').toLowerCase();
  if (drifts.some((d) => d.status === 'drift') && tipRun && tipConclusion === 'cancelled' && !ciActive) {
    const decision = decideCiRetry({ conclusion: tipConclusion, runAttempt: tipRun.run_attempt, headSha: tipSha, mainTipSha: tipSha });
    if (decision.action === 'rerun') {
      await gh(`/repos/${repo}/actions/runs/${tipRun.id}/rerun`, { method: 'POST', body: {} });
      rerun = 'true';
    }
  }

  appendSummary(
    [
      '## Deploy recovery (watchdog)',
      '',
      `- Newest CI-verified main commit: \`${tipSha.slice(0, 7) || 'none'}\` (${Math.round(tipAgeMinutes)} min old)`,
      ...drifts.map((d) => `- ${d.target}: **${d.status}** (${d.reason})`),
      `- Issue: \`${plan.action}\`${issueUrl ? ` ${issueUrl}` : ''}`,
    ].join('\n')
  );
  writeOutputs({
    drift: drifts.some((d) => d.status === 'drift') ? 'true' : 'false',
    notify: plan.notify ? 'true' : 'false',
    issue_action: plan.action,
    issue_url: issueUrl,
    rerun,
    tip_sha: tipSha,
  });
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const next = argv[i + 1];
    out[a.slice(2)] = next !== undefined && !next.startsWith('--') ? argv[++i] : 'true';
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const repo = String(args.repo || process.env.GITHUB_REPOSITORY || 'RaymandooMoon/Ainventory');
  if (args.mode === 'ci-retry') return runCiRetry(args, repo);
  if (args.mode === 'watchdog') return runWatchdog(args, repo);
  throw new Error(`Unknown --mode ${args.mode || '(none)'}; expected ci-retry or watchdog (CI: ${CI_WORKFLOW_NAME})`);
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCliEntry) {
  main().catch((err) => {
    console.error('[deploy-recovery] fatal:', err?.message || err);
    process.exit(1);
  });
}

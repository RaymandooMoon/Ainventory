#!/usr/bin/env node
/**
 * scripts/verify-deploy-gate.mjs
 * ---------------------------------------------------------------------------
 * Release gate & GitHub Deployment recorder for production deployments
 * (Cloudflare Workers & GCP Cloud Run).
 * Guarantees:
 *   1. Exact verified `head_sha` from a first-party `push` run of
 *      `CI Verify & Firebase Test Lab Robo` on `main` (blocks fork PRs).
 *   2. Web verify + ALL 8 mandatory Playwright Mobile WebGL E2E shards concluded
 *      `success` (blocks on failure, cancelled, skipped, or missing shard).
 *   3. Accurate deployed-SHA tracking via GitHub Deployments API (only real
 *      successful deployments count for diff base and supersede checks; fails
 *      closed on API error; allows explicit emergency rollback via skip_ci_gate).
 *   4. Relevant path check against changed files since the last successful deploy
 *      (missing baseline defaults to deploy).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CI_WORKFLOW_NAME = 'CI Verify & Firebase Test Lab Robo';

export const DEPLOY_ENVIRONMENTS = Object.freeze({
  workers: 'production-workers',
  'cloud-run': 'production-cloud-run',
});

export const REQUIRED_CI_JOBS = Object.freeze([
  'Web Lint, Typecheck, Unit/API Tests & Build',
  'Playwright E2E (ios-notch shard 1/4)',
  'Playwright E2E (ios-notch shard 2/4)',
  'Playwright E2E (ios-notch shard 3/4)',
  'Playwright E2E (ios-notch shard 4/4)',
  'Playwright E2E (android-foldable shard 1/4)',
  'Playwright E2E (android-foldable shard 2/4)',
  'Playwright E2E (android-foldable shard 3/4)',
  'Playwright E2E (android-foldable shard 4/4)',
]);

export const DEPLOY_TARGET_PATHS = Object.freeze({
  workers: Object.freeze([
    'src/',
    'site/',
    'public/',
    'worker/',
    'index.html',
    'vite.site.config.ts',
    'wrangler.jsonc',
    'scripts/sync-site-seo.mjs',
    'scripts/verify-deploy-gate.mjs',
    'package.json',
    'package-lock.json',
    '.github/workflows/deploy-cloudflare-workers.yml',
  ]),
  'cloud-run': Object.freeze([
    'Dockerfile',
    'package.json',
    'package-lock.json',
    'server/',
    'src/contracts/',
    'src/services/',
    'src/shared/',
    'src/utils/',
    'scripts/resolve-cloud-run-secrets.mjs',
    'scripts/send-founder-briefing-email.mjs',
    'scripts/setup-gcp-scheduler.sh',
    'scripts/verify-deploy-gate.mjs',
    'docs/PRODUCTION_SECRETS_CHECKLIST.json',
    'docs/user-process-map.summary.json',
    '.github/workflows/deploy-cloud-run.yml',
  ]),
});

export function matchesDeployPaths(changedFiles, pathRules) {
  if (!Array.isArray(pathRules) || pathRules.length === 0) return true;
  if (!Array.isArray(changedFiles) || changedFiles.length === 0) return false;
  return changedFiles.some((rawFile) => {
    const file = String(rawFile || '').trim().replace(/^\/+/, '');
    if (!file) return false;
    return pathRules.some((rule) =>
      rule.endsWith('/') ? file.startsWith(rule) : file === rule
    );
  });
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

function findSupersedingDeploySha(targetSha, priorDeployRuns, isAncestorFn) {
  const cleanTarget = String(targetSha || '').trim();
  if (!cleanTarget || typeof isAncestorFn !== 'function') return null;
  for (const run of Array.isArray(priorDeployRuns) ? priorDeployRuns : []) {
    const candidateSha = String(run?.sha || run?.head_sha || '').trim();
    if (!candidateSha || candidateSha === cleanTarget) continue;
    const status = String(run?.state || run?.conclusion || '').toLowerCase();
    if (status && status !== 'success') continue;
    if (isAncestorFn(cleanTarget, candidateSha)) {
      return candidateSha;
    }
  }
  return null;
}

function validateWorkflowRunSource(workflowRun, repo, cleanSha) {
  const runEvent = String(workflowRun?.event || '').trim().toLowerCase();
  if (runEvent && runEvent !== 'push') {
    return {
      allow: false,
      notifyBlocked: false,
      reason: 'NON_PUSH_WORKFLOW_RUN',
      detail: `push 이벤트가 아닌 CI 실행(${runEvent})은 프로덕션 배포 대상에서 제외됩니다.`,
    };
  }
  const headRepo = String(
    workflowRun?.head_repository?.full_name || workflowRun?.head_repo || ''
  ).trim();
  if (repo && headRepo && headRepo.toLowerCase() !== String(repo).trim().toLowerCase()) {
    return {
      allow: false,
      notifyBlocked: false,
      reason: 'FORK_REPOSITORY_BLOCKED',
      detail: `외부 포크 저장소(${headRepo})의 실행은 프로덕션 배포를 트리거할 수 없습니다.`,
    };
  }
  const branch = String(workflowRun?.head_branch || '').trim();
  if (branch !== 'main') {
    return {
      allow: false,
      notifyBlocked: false,
      reason: 'NON_MAIN_BRANCH',
      detail: `main 브랜치가 아닌 실행(${branch || 'unknown'})입니다.`,
    };
  }
  const conclusion = String(workflowRun?.conclusion || 'unknown').toLowerCase();
  if (conclusion !== 'success') {
    return {
      allow: false,
      notifyBlocked: true,
      reason: 'CI_NOT_SUCCESS',
      detail: `동일 커밋(${cleanSha.slice(0, 7)})의 CI 워크플로우 결과가 '${conclusion}'이므로 배포를 차단했습니다.`,
    };
  }
  return null;
}

/**
 * @param {{
 *   eventName?: string,
 *   repo?: string,
 *   target?: string,
 *   targetSha?: string,
 *   workflowRun?: {
 *     name?: string,
 *     event?: string,
 *     head_repo?: string,
 *     head_repository?: { full_name?: string },
 *     head_branch?: string,
 *     head_sha?: string,
 *     status?: string,
 *     conclusion?: string,
 *   } | null,
 *   runJobs?: Array<{ name?: string, status?: string, conclusion?: string }>,
 *   priorDeployRuns?: Array<{ sha?: string, head_sha?: string, state?: string, conclusion?: string }> | null,
 *   changedFiles?: readonly string[] | null,
 *   pathRules?: readonly string[] | null,
 *   isAncestorFn?: ((olderSha: string, newerSha: string) => boolean) | null,
 *   forceSkipGate?: boolean,
 *   deployHistoryLookupFailed?: boolean,
 * }} [params]
 * @returns {{
 *   allow: boolean,
 *   notifyBlocked: boolean,
 *   reason: string,
 *   detail: string,
 *   targetSha?: string,
 *   newerSha?: string,
 *   missingOrFailed?: Array<{ name: string, status: string, conclusion: string }>,
 * }}
 */
export function evaluateDeployGate({
  eventName = 'workflow_run',
  repo = '',
  target = 'workers',
  targetSha = '',
  workflowRun = null,
  runJobs = [],
  priorDeployRuns = [],
  changedFiles = null,
  pathRules = null,
  isAncestorFn = null,
  forceSkipGate = false,
  deployHistoryLookupFailed = false,
} = {}) {
  const cleanSha = String(targetSha || workflowRun?.head_sha || '').trim();
  if (!cleanSha) {
    return { allow: false, notifyBlocked: true, reason: 'MISSING_TARGET_SHA', detail: '배포 대상 커밋 SHA를 확인할 수 없습니다.' };
  }
  if (eventName === 'workflow_run') {
    const sourceViolation = validateWorkflowRunSource(workflowRun, repo, cleanSha);
    if (sourceViolation) return sourceViolation;
  }
  if (!forceSkipGate) {
    if (deployHistoryLookupFailed) {
      return {
        allow: false,
        notifyBlocked: true,
        reason: 'DEPLOYMENT_HISTORY_UNAVAILABLE',
        detail: 'GitHub Deployments 이력을 조회하지 못해 안전하게 배포를 보류했습니다.',
      };
    }
    const jobCheck = inspectRequiredCiJobs(runJobs);
    if (!jobCheck.ok) {
      const summary = jobCheck.missingOrFailed.map((j) => `${j.name}=${j.conclusion}`).join(', ');
      return {
        allow: false,
        notifyBlocked: true,
        reason: 'REQUIRED_JOBS_INCOMPLETE',
        detail: `필수 검증(웹 검증 + E2E 4개 샤드)이 모두 성공하지 않아 배포를 차단했습니다: ${summary}`,
        missingOrFailed: jobCheck.missingOrFailed,
      };
    }
    const newerSha = findSupersedingDeploySha(cleanSha, priorDeployRuns || [], isAncestorFn);
    if (newerSha) {
      return {
        allow: false,
        notifyBlocked: false,
        reason: 'SUPERSEDED_BY_NEWER_DEPLOY',
        detail: `더 최신 커밋(${newerSha.slice(0, 7)})이 이미 배포되어 역순 배포(${cleanSha.slice(0, 7)})를 건너뜁니다.`,
        newerSha,
      };
    }
  }
  const effectiveRules = pathRules ?? DEPLOY_TARGET_PATHS[target] ?? [];
  if (eventName !== 'workflow_dispatch' && Array.isArray(changedFiles)) {
    if (!matchesDeployPaths(changedFiles, effectiveRules)) {
      return {
        allow: false,
        notifyBlocked: false,
        reason: 'NO_RELEVANT_CHANGES',
        detail: `대상(${target}) 경로에 변경이 없어 배포를 건너뜁니다.`,
      };
    }
  }
  return {
    allow: true,
    notifyBlocked: false,
    reason: forceSkipGate ? 'MANUAL_OVERRIDE' : 'VERIFIED',
    targetSha: cleanSha,
    detail: `커밋 ${cleanSha.slice(0, 7)}의 웹 검증 + Playwright E2E 4개 샤드 통과를 확인했습니다.`,
  };
}

/**
 * @param {string[]} argv
 * @returns {Record<string, string>}
 */
export function parseCliArgs(argv) {
  /** @type {Record<string, string>} */
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    const val = next !== undefined && !next.startsWith('--') ? argv[++i] : 'true';
    out[key] = val;
  }
  return out;
}

async function callGitHubApi(apiPath, token, { method = 'GET', body = undefined, fetchImpl = fetch } = {}) {
  if (!token) return { ok: false, status: 0, data: null };
  const res = await fetchImpl(`https://api.github.com${apiPath}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'ainventory-deploy-gate',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return { ok: false, status: res.status, data: null };
  const data = await res.json().catch(() => null);
  return { ok: true, status: res.status, data };
}

export async function listSuccessfulDeployments({ repo, token, environment, fetchImpl = fetch }) {
  const listRes = await callGitHubApi(
    `/repos/${repo}/deployments?environment=${encodeURIComponent(environment)}&per_page=10`,
    token,
    { fetchImpl }
  );
  if (!listRes.ok || !Array.isArray(listRes.data)) {
    return { ok: false, deployments: [] };
  }
  const verified = [];
  for (const dep of listRes.data) {
    if (!dep?.id || !dep?.sha) continue;
    const statusRes = await callGitHubApi(
      `/repos/${repo}/deployments/${dep.id}/statuses?per_page=1`,
      token,
      { fetchImpl }
    );
    if (!statusRes.ok || !Array.isArray(statusRes.data)) {
      return { ok: false, deployments: [] };
    }
    const latestState = String(statusRes.data[0]?.state || '').toLowerCase();
    if (latestState === 'success') {
      verified.push({ id: dep.id, sha: String(dep.sha), state: 'success' });
    }
  }
  return { ok: true, deployments: verified };
}

export async function recordSuccessfulDeployment({ repo, token, target, sha, fetchImpl = fetch }) {
  const environment = DEPLOY_ENVIRONMENTS[target] || `production-${target}`;
  const createRes = await callGitHubApi(`/repos/${repo}/deployments`, token, {
    method: 'POST',
    fetchImpl,
    body: {
      ref: sha,
      environment,
      auto_merge: false,
      required_contexts: [],
      description: `Verified ${target} deployment for ${sha.slice(0, 7)}`,
    },
  });
  if (!createRes.ok || !createRes.data?.id) {
    throw new Error(`Failed to create GitHub deployment for ${environment} (HTTP ${createRes.status})`);
  }
  const statusRes = await callGitHubApi(
    `/repos/${repo}/deployments/${createRes.data.id}/statuses`,
    token,
    {
      method: 'POST',
      fetchImpl,
      body: { state: 'success', environment, description: `Deployed ${sha.slice(0, 7)}` },
    }
  );
  if (!statusRes.ok) {
    throw new Error(`Failed to mark GitHub deployment ${createRes.data.id} success (HTTP ${statusRes.status})`);
  }
  return { deploymentId: createRes.data.id, environment, sha };
}

function isGitAncestor(olderSha, newerSha) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', olderSha, newerSha], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function listChangedFilesSince(baseSha, targetSha) {
  if (!baseSha) return null; // Missing baseline -> always deploy
  try {
    const out = execFileSync('git', ['diff', '--name-only', `${baseSha}..${targetSha}`], {
      encoding: 'utf8',
    });
    return out.split('\n').map((line) => line.trim()).filter(Boolean);
  } catch {
    return null;
  }
}

function writeGithubOutput(entries) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  const lines = Object.entries(entries).map(([k, v]) => `${k}=${String(v ?? '').replace(/\r?\n/g, ' ')}`);
  fs.appendFileSync(outputPath, `${lines.join('\n')}\n`, 'utf8');
}

function writeStepSummary(target, decision, targetSha) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  const badge = decision.allow ? 'PASS (Deploy Allowed)' : decision.notifyBlocked ? 'BLOCKED (CI Gate Failed)' : 'SKIPPED';
  const md = [
    `## Release Gate — \`${target}\`: ${badge}`,
    '',
    `- **Target Commit:** \`${targetSha || 'unknown'}\``,
    `- **Decision:** \`${decision.reason}\``,
    `- **Detail:** ${decision.detail}`,
    '',
  ].join('\n');
  fs.appendFileSync(summaryPath, md, 'utf8');
}

async function resolveCiJobsForTarget({ repo, token, ciRunId, targetSha }) {
  let resolvedRunId = String(ciRunId || '').trim();
  if (!resolvedRunId && targetSha && token) {
    const runs = await callGitHubApi(
      `/repos/${repo}/actions/workflows/ci-verify-ftl.yml/runs?head_sha=${encodeURIComponent(targetSha)}&per_page=10`,
      token
    );
    const matching = (runs.data?.workflow_runs || []).find(
      (r) => String(r.conclusion || '').toLowerCase() === 'success'
    );
    resolvedRunId = matching?.id ? String(matching.id) : '';
  }
  if (!resolvedRunId) return [];
  const data = await callGitHubApi(`/repos/${repo}/actions/runs/${resolvedRunId}/jobs?per_page=100`, token);
  return Array.isArray(data.data?.jobs) ? data.data.jobs : [];
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const target = String(args.target || 'workers');
  const repo = String(args.repo || process.env.GITHUB_REPOSITORY || 'RaymandooMoon/Ainventory');
  const token = String(process.env.GITHUB_TOKEN || '').trim();
  const targetSha = String(args.sha || process.env.GITHUB_SHA || '').trim();

  if (args['record-deployment'] === 'true') {
    const rec = await recordSuccessfulDeployment({ repo, token, target, sha: targetSha });
    console.log(JSON.stringify({ ok: true, recorded: rec }));
    return;
  }

  const eventName = String(args['event-name'] || process.env.GITHUB_EVENT_NAME || 'workflow_run');
  const forceSkipGate = String(args['skip-ci-gate'] || '').toLowerCase() === 'true';
  const environment = DEPLOY_ENVIRONMENTS[target] || `production-${target}`;
  const workflowRun =
    eventName === 'workflow_run'
      ? {
          id: args['ci-run-id'] || '',
          event: String(args['ci-event'] || 'push'),
          head_repo: String(args['head-repo'] || repo),
          head_sha: targetSha,
          head_branch: String(args['head-branch'] || 'main'),
          conclusion: String(args['ci-conclusion'] || ''),
        }
      : null;

  const [runJobs, deployHistory] = await Promise.all([
    forceSkipGate
      ? Promise.resolve([])
      : resolveCiJobsForTarget({ repo, token, ciRunId: args['ci-run-id'] || '', targetSha }),
    forceSkipGate || !token
      ? Promise.resolve({ ok: true, deployments: [] })
      : listSuccessfulDeployments({ repo, token, environment }),
  ]);

  const priorDeployRuns = deployHistory.deployments;
  const lastDeployed = priorDeployRuns.find(
    (d) => d.sha && d.sha !== targetSha && isGitAncestor(d.sha, targetSha)
  );
  const changedFiles =
    eventName === 'workflow_run' ? listChangedFilesSince(lastDeployed?.sha || '', targetSha) : null;

  const decision = evaluateDeployGate({
    eventName,
    repo,
    target,
    targetSha,
    workflowRun,
    runJobs,
    priorDeployRuns,
    changedFiles,
    isAncestorFn: isGitAncestor,
    forceSkipGate,
    deployHistoryLookupFailed: Boolean(token && !forceSkipGate && !deployHistory.ok),
  });

  writeGithubOutput({
    should_deploy: decision.allow ? 'true' : 'false',
    notify_blocked: decision.notifyBlocked ? 'true' : 'false',
    target_sha: decision.targetSha || targetSha,
    block_reason: decision.reason,
    block_detail: decision.detail,
  });
  writeStepSummary(target, decision, targetSha);
  console.log(JSON.stringify({ target, eventName, targetSha, ...decision }));
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCliEntry) {
  main().catch((err) => {
    console.error('[verify-deploy-gate] fatal:', err?.message || err);
    process.exit(1);
  });
}

#!/usr/bin/env node
/**
 * scripts/send-founder-briefing-email.mjs
 * ---------------------------------------------------------------------------
 * Unified Founder Executive Reporting & Immediate Critical Incident Alerter.
 *
 * Modes:
 *   1) `--mode briefing` (Scheduled 08:00 KST & 18:00 KST):
 *      Collects live production endpoint health, recent GitHub Actions deploys/CI,
 *      recent `main` commits, open PRs/critical issues, optional live CBT metrics,
 *      and pending production secrets count, then sends a monochrome Apple HIG
 *      executive briefing to `raymond@ainvtry.com` via Resend API.
 *
 *   2) `--mode critical-alert` (Triggered immediately on severe events):
 *      Sends an immediate high-priority alert email for:
 *      - `workflow_failure`: Cloud Run Seoul / GitHub Pages / CI Verify failure on `main`
 *      - `outage`: Live production health check failure after retries
 *      - `recovery`: Live production endpoint recovered back to 200 OK
 *      - `critical_issue`: GitHub issue labeled `critical` / `sev-0` / `security` / `p0-bug` / `outage`
 *
 *   3) `--mode watchdog` (Scheduled every 15 minutes):
 *      Probes live production endpoints with cold-start retry. Uses a GitHub Issue
 *      labeled `prod-incident` to prevent repeated spam during an ongoing outage,
 *      sending 1 immediate outage alert when down and 1 immediate recovery email
 *      as soon as service returns to normal.
 *
 * Security:
 *   - Never prints, logs, or embeds actual secret values or API keys.
 *   - Uses already-registered `RESEND_API_KEY` (verified `ainvtry.com` domain) + built-in `GITHUB_TOKEN`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const SECRETS_JSON_PATH = path.join(REPO_ROOT, 'docs', 'PRODUCTION_SECRETS_CHECKLIST.json');
const UPM_SUMMARY_JSON_PATH = path.join(REPO_ROOT, 'docs', 'user-process-map.summary.json');

const RESEND_API_URL = 'https://api.resend.com/emails';
const DEFAULT_RECIPIENT = 'raymond@ainvtry.com';
const DEFAULT_FROM_EMAIL = 'iNVTRY Ops <newsletter@ainvtry.com>';
const DEFAULT_REPO = 'RaymandooMoon/Ainventory';
const DEFAULT_SITE_ORIGIN = 'https://ainvtry.com';
const PROD_INCIDENT_LABEL = 'prod-incident';

export const CRITICAL_ISSUE_LABELS = new Set([
  'critical',
  'sev-0',
  'sev0',
  'security',
  'p0-bug',
  'p0',
  'outage',
  'urgent',
]);

export const DEFAULT_HEALTH_ENDPOINTS = Object.freeze([
  { id: 'api_build', label: 'Cloud Run API (Seoul)', path: '/api/build-info', critical: true },
  { id: 'api_auth', label: 'Auth · DB 설정 API', path: '/api/auth/config', critical: true },
  { id: 'site_home', label: '공식 홈페이지 (ainvtry.com)', path: '/', critical: true },
  { id: 'web_app', label: '웹 앱 (/app)', path: '/app', critical: false },
]);

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function maskEmail(email) {
  const s = String(email || '').trim();
  const at = s.indexOf('@');
  if (at <= 1) return '***';
  return `${s.slice(0, Math.min(2, at))}***${s.slice(at)}`;
}

export function parseRecipients(raw, fallback = DEFAULT_RECIPIENT) {
  const list = String(raw || '')
    .split(/[,\n;]+/)
    .map((s) => s.trim())
    .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
  return list.length > 0 ? Array.from(new Set(list)) : [fallback];
}

export function getKstNowParts(date = new Date()) {
  const kstMs = date.getTime() + 9 * 60 * 60 * 1000;
  const k = new Date(kstMs);
  const year = k.getUTCFullYear();
  const month = String(k.getUTCMonth() + 1).padStart(2, '0');
  const day = String(k.getUTCDate()).padStart(2, '0');
  const hour = k.getUTCHours();
  const minute = String(k.getUTCMinutes()).padStart(2, '0');
  return {
    dateStr: `${year}-${month}-${day}`,
    timeStr: `${String(hour).padStart(2, '0')}:${minute}`,
    fullStr: `${year}-${month}-${day} ${String(hour).padStart(2, '0')}:${minute} KST`,
    hour,
  };
}

export function resolveBriefingSlot(rawSlot = 'auto', date = new Date()) {
  const normalized = String(rawSlot || 'auto').trim().toLowerCase();
  if (normalized === 'morning' || normalized === 'am') return 'morning';
  if (normalized === 'evening' || normalized === 'pm') return 'evening';
  const { hour } = getKstNowParts(date);
  return hour < 13 ? 'morning' : 'evening';
}

export async function probeHealthEndpoints({
  siteOrigin = DEFAULT_SITE_ORIGIN,
  endpoints = DEFAULT_HEALTH_ENDPOINTS,
  retries = 2,
  retryDelayMs = 4000,
  timeoutMs = 15000,
  fetchImpl = fetch,
  sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const base = String(siteOrigin || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '');
  const results = [];

  for (const ep of endpoints) {
    const url = `${base}${ep.path}`;
    let lastAttempt = {
      id: ep.id,
      label: ep.label,
      url,
      critical: Boolean(ep.critical),
      ok: false,
      status: 0,
      latencyMs: 0,
      error: '',
      attempts: 0,
    };

    const maxAttempts = Math.max(1, Number(retries) + 1);
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const started = Date.now();
      try {
        const res = await fetchImpl(url, {
          method: 'GET',
          headers: {
            Accept: 'application/json,text/html,*/*',
            'User-Agent': 'iNVTRY-HealthMonitor/1.0 (+https://ainvtry.com)',
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(timeoutMs),
        });
        const latencyMs = Math.max(1, Date.now() - started);
        const ok = res.status >= 200 && res.status < 400;
        lastAttempt = {
          id: ep.id,
          label: ep.label,
          url,
          critical: Boolean(ep.critical),
          ok,
          status: res.status,
          latencyMs,
          error: ok ? '' : `HTTP ${res.status}`,
          attempts: attempt,
        };
        if (ok) break;
      } catch (err) {
        const latencyMs = Math.max(1, Date.now() - started);
        lastAttempt = {
          id: ep.id,
          label: ep.label,
          url,
          critical: Boolean(ep.critical),
          ok: false,
          status: 0,
          latencyMs,
          error: String(err?.message || '연결 시간 초과').slice(0, 140),
          attempts: attempt,
        };
      }
      if (attempt < maxAttempts && retryDelayMs > 0) {
        await sleepImpl(retryDelayMs);
      }
    }
    results.push(lastAttempt);
  }

  const criticalFailures = results.filter((r) => r.critical && !r.ok);
  const anyFailures = results.filter((r) => !r.ok);
  return {
    allHealthy: anyFailures.length === 0,
    criticalHealthy: criticalFailures.length === 0,
    criticalFailures,
    anyFailures,
    checks: results,
  };
}

export function loadPendingSecretsSummary(jsonPath = SECRETS_JSON_PATH) {
  try {
    const raw = fs.readFileSync(jsonPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.items)) throw new Error('Missing checklist items');
    const items = parsed.items;
    const pending = items.filter((item) => String(item?.status || 'pending') === 'pending');
    const byPriority = { P0: 0, P1: 0, P2: 0, P3: 0 };
    for (const item of pending) {
      const p = String(item?.priority || 'P2').toUpperCase();
      if (p in byPriority) byPriority[p] += 1;
    }
    const topPriorityItems = pending
      .filter((item) => ['P0', 'P1'].includes(String(item?.priority || '').toUpperCase()))
      .slice(0, 5)
      .map((item) => ({
        key: String(item.key || ''),
        priority: String(item.priority || 'P1'),
        feature: String(item.feature || item.category || '').trim(),
        target: Array.isArray(item.targets)
          ? item.targets.map((t) => String(t || '').trim()).filter(Boolean).join(', ')
          : String(item.target || '').trim(),
      }));
    return {
      totalCount: items.length,
      pendingCount: pending.length,
      byPriority,
      topPriorityItems,
    };
  } catch {
    return {
      totalCount: null,
      pendingCount: null,
      byPriority: { P0: null, P1: null, P2: null, P3: null },
      topPriorityItems: [],
    };
  }
}

export function loadUserProcessMapSummary(jsonPath = UPM_SUMMARY_JSON_PATH) {
  try {
    const raw = fs.readFileSync(jsonPath, 'utf8');
    const parsed = JSON.parse(raw);
    const total = Number(parsed?.total || 0);
    const e2eCovered = Number(parsed?.e2eCovered || 0);
    const apiOrUnitCovered = Number(parsed?.apiOrUnitCovered || 0);
    const e2ePct = Number(parsed?.e2ePct || 0);
    const p0Total = Number(parsed?.p0Total || 0);
    const p0E2eCovered = Number(parsed?.p0E2eCovered || 0);
    const uncoveredE2eIds = Array.isArray(parsed?.uncoveredE2eIds)
      ? parsed.uncoveredE2eIds.map(String)
      : [];
    return {
      available: total > 0,
      total,
      e2eCovered,
      apiOrUnitCovered,
      e2ePct,
      p0Total,
      p0E2eCovered,
      uncoveredE2eIds,
    };
  } catch {
    return {
      available: false,
      total: 0,
      e2eCovered: 0,
      apiOrUnitCovered: 0,
      e2ePct: 0,
      p0Total: 0,
      p0E2eCovered: 0,
      uncoveredE2eIds: [],
    };
  }
}

async function fetchGitHubJson(url, token, fetchImpl = fetch) {
  try {
    const headers = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'iNVTRY-FounderBriefing/1.0',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetchImpl(url, {
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function collectGitHubOperationalSnapshot({
  repo = DEFAULT_REPO,
  githubToken = '',
  lookbackHours = 14,
  now = new Date(),
  fetchImpl = fetch,
} = {}) {
  const sinceIso = new Date(now.getTime() - lookbackHours * 60 * 60 * 1000).toISOString();
  const apiBase = `https://api.github.com/repos/${repo}`;

  const [runsData, commitsData, prsData, issuesData] = await Promise.all([
    fetchGitHubJson(`${apiBase}/actions/runs?branch=main&per_page=30`, githubToken, fetchImpl),
    fetchGitHubJson(`${apiBase}/commits?sha=main&per_page=10`, githubToken, fetchImpl),
    fetchGitHubJson(`${apiBase}/pulls?state=open&per_page=10`, githubToken, fetchImpl),
    fetchGitHubJson(`${apiBase}/issues?state=open&per_page=25`, githubToken, fetchImpl),
  ]);

  const runs = Array.isArray(runsData?.workflow_runs) ? runsData.workflow_runs : [];
  const trackedNames = [
    'Deploy Ainventory API to GCP Cloud Run (Seoul)',
    'Deploy Ainventory to GitHub Pages',
    'CI Verify & Firebase Test Lab Robo',
    'Sync Living IR Business Plan Deck',
  ];
  const latestByName = new Map();
  for (const run of runs) {
    if (!run?.name) continue;
    if (trackedNames.includes(run.name) && !latestByName.has(run.name)) {
      latestByName.set(run.name, {
        name: run.name,
        status: run.status,
        conclusion: run.conclusion || run.status || 'unknown',
        htmlUrl: run.html_url || '',
        createdAt: run.created_at || '',
        headSha: String(run.head_sha || '').slice(0, 7),
      });
    }
  }
  const latestWorkflows = trackedNames
    .map((n) => latestByName.get(n))
    .filter(Boolean);

  const degradedLatestWorkflows = latestWorkflows.filter((w) =>
    ['failure', 'timed_out', 'cancelled'].includes(String(w.conclusion || ''))
  );

  const failedRunsRecent = runs
    .filter(
      (r) =>
        r?.created_at &&
        r.created_at >= sinceIso &&
        ['failure', 'timed_out'].includes(String(r.conclusion || ''))
    )
    .slice(0, 5)
    .map((r) => ({
      name: r.name,
      conclusion: r.conclusion,
      htmlUrl: r.html_url || '',
      headSha: String(r.head_sha || '').slice(0, 7),
      createdAt: r.created_at,
    }));

  const commits = Array.isArray(commitsData) ? commitsData : [];
  const commitsInWindow = commits.filter(
    (c) => c?.commit?.author?.date && c.commit.author.date >= sinceIso
  );
  const chosenCommits = (commitsInWindow.length > 0 ? commitsInWindow : commits.slice(0, 5)).slice(0, 8);
  const recentCommits = chosenCommits.map((c) => ({
    sha: String(c.sha || '').slice(0, 7),
    message: String(c.commit?.message || '').split('\n')[0].slice(0, 110),
    author: String(c.commit?.author?.name || c.author?.login || 'team'),
    date: c.commit?.author?.date || '',
    htmlUrl: c.html_url || `https://github.com/${repo}/commit/${c.sha}`,
    inWindow: Boolean(c?.commit?.author?.date && c.commit.author.date >= sinceIso),
  }));

  const openPrs = (Array.isArray(prsData) ? prsData : []).slice(0, 5).map((pr) => ({
    number: pr.number,
    title: String(pr.title || '').slice(0, 90),
    htmlUrl: pr.html_url || '',
  }));

  const pureIssues = (Array.isArray(issuesData) ? issuesData : []).filter((it) => !it?.pull_request);
  const criticalOpenIssues = pureIssues
    .filter((it) => {
      const labels = Array.isArray(it.labels)
        ? it.labels.map((l) => String(typeof l === 'string' ? l : l?.name || '').toLowerCase())
        : [];
      return labels.some((l) => CRITICAL_ISSUE_LABELS.has(l) || l === PROD_INCIDENT_LABEL);
    })
    .slice(0, 5)
    .map((it) => ({
      number: it.number,
      title: String(it.title || '').slice(0, 90),
      htmlUrl: it.html_url || '',
    }));

  return {
    available: Boolean(runsData || commitsData || prsData || issuesData),
    recentCommits,
    commitsInWindowCount: commitsInWindow.length,
    latestWorkflows,
    degradedLatestWorkflows,
    failedRunsRecent,
    openPrCount: Array.isArray(prsData) ? prsData.length : 0,
    openPrs,
    openIssuesCount: pureIssues.length,
    criticalOpenIssues,
  };
}

export function formatCbtHealthStats(rawStats) {
  if (!rawStats || typeof rawStats !== 'object') {
    return { available: false, reason: 'unavailable' };
  }
  const stats = rawStats.stats || rawStats.healthStats || rawStats;
  const users = stats.users || {};
  const count = (value) => value != null && Number.isFinite(Number(value)) ? Number(value) : '–';
  return {
    available: true,
    totalUsers: count(stats.totalUsers ?? stats.usersTotal ?? users.totalUsers),
    newUsers24h: count(stats.newUsers24h ?? stats.usersLast24h ?? users.newUsersSince),
    newFeedback24h: count(stats.newFeedback24h ?? stats.feedbackLast24h ?? stats.totalReportsSince),
    openCriticalFeedback: count(stats.openCritical ?? stats.criticalOpen),
  };
}

export async function collectOptionalCbtHealth({
  apiBaseUrl = DEFAULT_SITE_ORIGIN,
  batchToken = '',
  fetchImpl = fetch,
} = {}) {
  if (!batchToken) {
    return { available: false, reason: 'missing_cbt_batch_token' };
  }
  const base = String(apiBaseUrl || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '');
  try {
    const res = await fetchImpl(`${base}/api/admin/cbt-feedback/daily-health`, {
      headers: {
        Authorization: `Bearer ${batchToken}`,
        'X-CBT-Batch-Token': batchToken,
        Accept: 'application/json',
        'User-Agent': 'iNVTRY-FounderBriefing/1.0',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      return { available: false, reason: `http_${res.status}` };
    }
    const body = await res.json();
    return formatCbtHealthStats(body);
  } catch {
    return { available: false, reason: 'network_error' };
  }
}

export async function fetchFailedWorkflowStepDetails({
  repo = DEFAULT_REPO,
  runId = '',
  githubToken = '',
  fetchImpl = fetch,
} = {}) {
  if (!runId) return [];
  const data = await fetchGitHubJson(
    `https://api.github.com/repos/${repo}/actions/runs/${runId}/jobs?per_page=20`,
    githubToken,
    fetchImpl
  );
  const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
  const details = [];
  for (const job of jobs) {
    if (['failure', 'timed_out', 'cancelled'].includes(String(job?.conclusion || ''))) {
      const failedSteps = (Array.isArray(job.steps) ? job.steps : [])
        .filter((s) => s?.conclusion === 'failure')
        .map((s) => s.name);
      details.push({
        jobName: String(job.name || 'Job'),
        conclusion: String(job.conclusion || 'failure'),
        failedSteps,
        htmlUrl: String(job.html_url || ''),
      });
    }
  }
  return details;
}

export function buildExecutiveActionItems({ health, github, secrets, cbt }) {
  const actions = [];
  if (!health.criticalHealthy) {
    for (const fail of health.criticalFailures) {
      actions.push({
        level: 'critical',
        text: `[서비스 점검 필요] ${fail.label} 응답 이상 (${fail.error || `HTTP ${fail.status}`})`,
      });
    }
  }
  const latestDegraded = Array.isArray(github?.degradedLatestWorkflows)
    ? github.degradedLatestWorkflows
    : (Array.isArray(github?.latestWorkflows) ? github.latestWorkflows : []).filter((w) =>
        ['failure', 'timed_out', 'cancelled'].includes(String(w?.conclusion || ''))
      );
  const problemWorkflowNames = Array.from(
    new Set([
      ...(Array.isArray(github?.failedRunsRecent) ? github.failedRunsRecent.map((r) => r.name) : []),
      ...latestDegraded.map((w) => w.name),
    ])
  ).filter(Boolean);
  if (problemWorkflowNames.length > 0) {
    actions.push({
      level: 'high',
      text: `[배포·CI 점검] 최신 실행이 실패 또는 시간 초과(취소)된 워크플로우: ${problemWorkflowNames.join(', ')}`,
    });
  }
  if (github?.criticalOpenIssues?.length > 0) {
    actions.push({
      level: 'high',
      text: `[긴급 이슈] 미해결 긴급/보안 이슈 ${github.criticalOpenIssues.length}건 확인 필요`,
    });
  }
  if (cbt?.available && cbt.openCriticalFeedback > 0) {
    actions.push({
      level: 'high',
      text: `[CBT 피드백] 미해결 주요 버그 리포트 ${cbt.openCriticalFeedback}건`,
    });
  }
  if (github?.openPrCount > 0) {
    actions.push({
      level: 'normal',
      text: `[PR 검토] 리뷰 대기 중인 Pull Request ${github.openPrCount}건`,
    });
  }
  if (secrets?.pendingCount == null) {
    actions.push({ level: 'normal', text: '운영 시크릿 등록 현황 확인 전 / Registration status not checked' });
  } else if (secrets?.byPriority?.P0 > 0) {
    actions.push({
      level: 'normal',
      text: `[운영 시크릿 P0] 미등록 P0 항목 ${secrets.byPriority.P0}건 (전체 ${secrets.pendingCount}건 대기 중)`,
    });
  }
  if (actions.length === 0) {
    actions.push({
      level: 'ok',
      text: '라이브 서비스·배포·CI 모두 정상 운영 중이며 즉시 조치가 필요한 긴급 이슈가 없습니다.',
    });
  }
  return actions;
}

/**
 * @param {{
 *   slot?: string,
 *   now?: Date,
 *   repo?: string,
 *   health: any,
 *   github: any,
 *   secrets: any,
 *   cbt: any,
 *   upm?: ReturnType<typeof loadUserProcessMapSummary>,
 * }} options
 */
export function renderFounderBriefingEmail({
  slot = 'morning',
  now = new Date(),
  repo = DEFAULT_REPO,
  health,
  github,
  secrets,
  cbt,
  upm = loadUserProcessMapSummary(),
}) {
  const kst = getKstNowParts(now);
  const slotTitle = slot === 'morning' ? '모닝 리포트 (오전 08:00)' : '이브닝 리포트 (오후 18:00)';
  const slotShort = slot === 'morning' ? '모닝 리포트' : '이브닝 리포트';
  const actions = buildExecutiveActionItems({ health, github, secrets, cbt });
  const hasCritical = actions.some((a) => a.level === 'critical');
  const hasHigh = actions.some((a) => a.level === 'high');

  const prefix = hasCritical ? '[iNVTRY 긴급]' : hasHigh ? '[iNVTRY 주의]' : '[iNVTRY]';
  const statusTag = hasCritical
    ? '장애 점검 필요'
    : hasHigh
      ? `확인 필요 ${actions.filter((a) => a.level === 'high').length}건`
      : '정상 운영';
  const subject = `${prefix} ${slotShort} · ${kst.dateStr} (${statusTag})`;

  const statusBadgeColor = hasCritical ? '#DC2626' : hasHigh ? '#D97706' : '#1D1D1F';

  const actionRowsHtml = actions
    .map((a) => {
      const dotColor =
        a.level === 'critical'
          ? '#DC2626'
          : a.level === 'high'
            ? '#D97706'
            : a.level === 'ok'
              ? '#16A34A'
              : '#1D1D1F';
      return `<li style="margin:0 0 8px 0;padding:0;list-style:none;font-size:13.5px;line-height:1.55;color:#1D1D1F;">
        <span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:${dotColor};margin-right:8px;vertical-align:1px;"></span>
        ${escapeHtml(a.text)}
      </li>`;
    })
    .join('');

  const healthRowsHtml = (health?.checks || [])
    .map((c) => {
      const pillBg = c.ok ? '#1D1D1F' : '#DC2626';
      const pillText = c.ok ? `${c.status} OK` : c.error || 'DOWN';
      return `<tr>
        <td style="padding:9px 10px;border-bottom:1px solid #EAEAEF;font-size:13px;font-weight:600;color:#1D1D1F;">${escapeHtml(c.label)}</td>
        <td style="padding:9px 10px;border-bottom:1px solid #EAEAEF;text-align:right;font-variant-numeric:tabular-nums;font-size:12px;color:#6E6E73;">${c.latencyMs}ms</td>
        <td style="padding:9px 10px;border-bottom:1px solid #EAEAEF;text-align:right;">
          <span style="display:inline-block;padding:2px 8px;border-radius:999px;background:${pillBg};color:#FFFFFF;font-size:11px;font-weight:700;">${escapeHtml(pillText)}</span>
        </td>
      </tr>`;
    })
    .join('');

  const formatWorkflowStatus = (conclusion) => {
    const normalized = String(conclusion || '').toLowerCase();
    if (normalized === 'success') {
      return { label: '성공', pillBg: '#F2F2F7', pillFg: '#1D1D1F' };
    }
    if (['in_progress', 'queued', 'waiting', 'pending', 'requested'].includes(normalized)) {
      return { label: '진행 중', pillBg: '#E5E5EA', pillFg: '#1D1D1F' };
    }
    if (normalized === 'cancelled') {
      return { label: '시간 초과·취소', pillBg: '#D97706', pillFg: '#FFFFFF' };
    }
    if (normalized === 'timed_out') {
      return { label: '시간 초과', pillBg: '#DC2626', pillFg: '#FFFFFF' };
    }
    if (normalized === 'failure') {
      return { label: '실패', pillBg: '#DC2626', pillFg: '#FFFFFF' };
    }
    return { label: normalized || '확인', pillBg: '#DC2626', pillFg: '#FFFFFF' };
  };

  const workflowRowsHtml =
    github?.latestWorkflows?.length > 0
      ? github.latestWorkflows
          .map((w) => {
            const { label, pillBg, pillFg } = formatWorkflowStatus(w.conclusion);
            return `<tr>
              <td style="padding:8px 10px;border-bottom:1px solid #EAEAEF;font-size:12.5px;color:#1D1D1F;">
                <a href="${escapeHtml(w.htmlUrl)}" style="color:#1D1D1F;text-decoration:none;font-weight:600;">${escapeHtml(w.name)}</a>
                <span style="color:#86868B;font-size:11px;margin-left:6px;font-family:monospace;">${escapeHtml(w.headSha)}</span>
              </td>
              <td style="padding:8px 10px;border-bottom:1px solid #EAEAEF;text-align:right;">
                <span style="display:inline-block;padding:2px 8px;border-radius:999px;background:${pillBg};color:${pillFg};font-size:11px;font-weight:700;">${escapeHtml(label)}</span>
              </td>
            </tr>`;
          })
          .join('')
      : `<tr><td colspan="2" style="padding:10px;font-size:12.5px;color:#6E6E73;">GitHub Actions 이력을 불러오지 못했습니다.</td></tr>`;

  const commitRowsHtml =
    github?.recentCommits?.length > 0
      ? github.recentCommits
          .map(
            (c) => `<li style="margin:0 0 6px 0;font-size:12.5px;line-height:1.5;color:#1D1D1F;">
              <a href="${escapeHtml(c.htmlUrl)}" style="font-family:monospace;color:#1D1D1F;font-weight:700;text-decoration:none;">${escapeHtml(c.sha)}</a>
              <span style="margin-left:6px;">${escapeHtml(c.message)}</span>
              <span style="color:#86868B;font-size:11px;margin-left:6px;">(${escapeHtml(c.author)})</span>
            </li>`
          )
          .join('')
      : `<li style="font-size:12.5px;color:#6E6E73;">조회된 최근 커밋이 없습니다.</li>`;

  const cbtSectionHtml = cbt?.available
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
        <tr>
          <td style="width:25%;padding:10px;background:#F5F5F7;border-radius:10px;text-align:center;">
            <div style="font-size:11px;color:#6E6E73;">누적 회원</div>
            <div style="font-size:18px;font-weight:700;color:#1D1D1F;margin-top:3px;">${cbt.totalUsers}</div>
          </td>
          <td style="width:6px;"></td>
          <td style="width:25%;padding:10px;background:#F5F5F7;border-radius:10px;text-align:center;">
            <div style="font-size:11px;color:#6E6E73;">24h 신규</div>
            <div style="font-size:18px;font-weight:700;color:#1D1D1F;margin-top:3px;">${cbt.newUsers24h === '–' ? '–' : '+' + cbt.newUsers24h}</div>
          </td>
          <td style="width:6px;"></td>
          <td style="width:25%;padding:10px;background:#F5F5F7;border-radius:10px;text-align:center;">
            <div style="font-size:11px;color:#6E6E73;">24h 피드백</div>
            <div style="font-size:18px;font-weight:700;color:#1D1D1F;margin-top:3px;">${cbt.newFeedback24h}</div>
          </td>
          <td style="width:6px;"></td>
          <td style="width:25%;padding:10px;background:#F5F5F7;border-radius:10px;text-align:center;">
            <div style="font-size:11px;color:#6E6E73;">주요 미해결</div>
            <div style="font-size:18px;font-weight:700;color:${cbt.openCriticalFeedback > 0 ? '#DC2626' : '#1D1D1F'};margin-top:3px;">${cbt.openCriticalFeedback}</div>
          </td>
        </tr>
      </table>`
    : `<p style="margin:0;font-size:12.5px;line-height:1.55;color:#6E6E73;">CBT 수치 – / CBT data unavailable</p>`;

  const secretsTopHtml =
    secrets?.topPriorityItems?.length > 0
      ? `<ul style="margin:8px 0 0 0;padding-left:18px;font-size:12px;line-height:1.6;color:#3A3A3C;">
          ${secrets.topPriorityItems
            .map((s) => {
              const featureSuffix = s.feature ? ` · ${escapeHtml(s.feature)}` : '';
              return `<li><strong>[${escapeHtml(s.priority)}]</strong> <code>${escapeHtml(s.key)}</code>${featureSuffix}</li>`;
            })
            .join('')}
        </ul>`
      : '';

  const upmSectionHtml = upm?.available
    ? `<h3 style="margin:22px 0 10px 0;font-size:14px;font-weight:700;color:#1D1D1F;">6. 실행형 유저 프로세스 맵 커버리지</h3>
      <div style="padding:12px 14px;border:1px solid #EAEAEF;border-radius:12px;font-size:12.5px;color:#1D1D1F;line-height:1.6;">
        <div>
          <strong>전체 여정:</strong> ${upm.total}개 ·
          <strong>E2E:</strong> ${upm.e2eCovered}/${upm.total} (${upm.e2ePct}%) ·
          <strong>P0 E2E:</strong> ${upm.p0E2eCovered}/${upm.p0Total} ·
          <strong>API·단위:</strong> ${upm.apiOrUnitCovered}/${upm.total}
        </div>
        ${
          upm.uncoveredE2eIds.length > 0
            ? `<div style="margin-top:5px;font-size:11.5px;color:#6E6E73;">E2E 보강 후보: ${upm.uncoveredE2eIds.map((id) => `<code>${escapeHtml(id)}</code>`).join(', ')}</div>`
            : ''
        }
      </div>`
    : '';

  const html = `<!doctype html>
<html lang="ko">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#F5F5F7;font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Pretendard','Segoe UI',sans-serif;color:#1D1D1F;">
  <div style="max-width:640px;margin:0 auto;background:#FFFFFF;border:1px solid #E5E5EA;border-radius:20px;overflow:hidden;">
    <div style="padding:24px 26px;background:#1D1D1F;color:#FFFFFF;">
      <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;opacity:0.72;">iNVTRY · FOUNDER BRIEFING</div>
      <div style="margin-top:8px;font-size:21px;font-weight:700;letter-spacing:-0.02em;">${escapeHtml(slotTitle)}</div>
      <div style="margin-top:8px;font-size:12.5px;opacity:0.84;">
        <span>${escapeHtml(kst.fullStr)}</span>
        <span style="display:inline-block;margin-left:10px;padding:2px 9px;border-radius:999px;background:${statusBadgeColor};border:1px solid rgba(255,255,255,0.28);color:#FFFFFF;font-size:11px;font-weight:700;">${escapeHtml(statusTag)}</span>
      </div>
    </div>

    <div style="padding:22px 26px;">
      <div style="padding:14px 16px;background:#F5F5F7;border-radius:14px;border:1px solid #E5E5EA;">
        <div style="font-size:12px;font-weight:700;color:#6E6E73;margin-bottom:8px;">대표님 핵심 확인 사항</div>
        <ul style="margin:0;padding:0;">${actionRowsHtml}</ul>
      </div>

      <h3 style="margin:22px 0 10px 0;font-size:14px;font-weight:700;color:#1D1D1F;">1. 라이브 서비스 상태</h3>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #EAEAEF;border-radius:12px;overflow:hidden;">
        ${healthRowsHtml}
      </table>

      <h3 style="margin:22px 0 10px 0;font-size:14px;font-weight:700;color:#1D1D1F;">2. 최근 배포 · CI 파이프라인</h3>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #EAEAEF;border-radius:12px;overflow:hidden;">
        ${workflowRowsHtml}
      </table>

      <h3 style="margin:22px 0 10px 0;font-size:14px;font-weight:700;color:#1D1D1F;">3. 최근 main 반영 커밋 (${github?.commitsInWindowCount ?? 0}건 신규) · PR ${github?.openPrCount ?? 0} · 이슈 ${github?.openIssuesCount ?? 0}</h3>
      <ul style="margin:0;padding-left:16px;">${commitRowsHtml}</ul>

      <h3 style="margin:22px 0 10px 0;font-size:14px;font-weight:700;color:#1D1D1F;">4. CBT 사용자 · 피드백 요약</h3>
      ${cbtSectionHtml}

      <h3 style="margin:22px 0 10px 0;font-size:14px;font-weight:700;color:#1D1D1F;">5. 미등록 운영 시크릿 현황 (총 ${secrets?.pendingCount ?? '–'}건)</h3>
      <div style="padding:12px 14px;border:1px solid #EAEAEF;border-radius:12px;font-size:12.5px;color:#1D1D1F;">
        <div>
          <strong>P0:</strong> ${secrets?.byPriority?.P0 ?? '–'}건 ·
          <strong>P1:</strong> ${secrets?.byPriority?.P1 ?? '–'}건 ·
          <strong>P2:</strong> ${secrets?.byPriority?.P2 ?? '–'}건 ·
          <strong>P3:</strong> ${secrets?.byPriority?.P3 ?? '–'}건
        </div>
        ${secretsTopHtml}
      </div>

      ${upmSectionHtml}

      <div style="margin-top:22px;padding-top:16px;border-top:1px solid #EAEAEF;font-size:11.5px;color:#86868B;line-height:1.6;">
        매일 오전 08:00 · 오후 18:00 KST 정기 보고되며, 배포 실패·서비스 장애·긴급 보안 이슈는 즉시 별도 알림 메일이 발송됩니다.<br/>
        <a href="https://github.com/${escapeHtml(repo)}/actions" style="color:#1D1D1F;">GitHub Actions 보기</a> ·
        <a href="https://github.com/${escapeHtml(repo)}/blob/main/docs/USER_PROCESS_MAP.md" style="color:#1D1D1F;">유저 프로세스 맵</a> ·
        <a href="https://github.com/${escapeHtml(repo)}/blob/main/docs/PRODUCTION_SECRETS_CHECKLIST.md" style="color:#1D1D1F;">운영 시크릿 체크리스트</a> ·
        <a href="https://ainvtry.com" style="color:#1D1D1F;">ainvtry.com</a>
      </div>
    </div>
  </div>
</body>
</html>`;

  const textLines = [
    `${subject}`,
    `발송 시각: ${kst.fullStr}`,
    '',
    '[대표님 핵심 확인 사항]',
    ...actions.map((a) => `- ${a.text}`),
    '',
    '[1. 라이브 서비스 상태]',
    ...(health?.checks || []).map(
      (c) => `- ${c.label}: ${c.ok ? `${c.status} OK` : c.error || 'DOWN'} (${c.latencyMs}ms)`
    ),
    '',
    '[2. 최근 배포 · CI]',
    ...(github?.latestWorkflows || []).map(
      (w) => `- ${w.name}: ${formatWorkflowStatus(w.conclusion).label} (${w.headSha})`
    ),
    '',
    `[3. 최근 커밋 (${github?.commitsInWindowCount ?? 0}건 신규) · PR ${github?.openPrCount ?? 0} · 이슈 ${github?.openIssuesCount ?? 0}]`,
    ...(github?.recentCommits || []).map((c) => `- ${c.sha} ${c.message} (${c.author})`),
    '',
    cbt?.available
      ? `[4. CBT 사용자 · 피드백] 누적 회원 ${cbt.totalUsers}명 · 24h 신규 ${cbt.newUsers24h === '–' ? '–' : '+' + cbt.newUsers24h}명 · 24h 피드백 ${cbt.newFeedback24h}건 · 주요 미해결 ${cbt.openCriticalFeedback}건`
      : '[4. CBT 사용자 · 피드백] CBT 수치 – / CBT data unavailable',
    `[5. 미등록 운영 시크릿] 총 ${secrets?.pendingCount ?? '–'}건 (P0:${secrets?.byPriority?.P0 ?? '–'}, P1:${secrets?.byPriority?.P1 ?? '–'}, P2:${secrets?.byPriority?.P2 ?? '–'}, P3:${secrets?.byPriority?.P3 ?? '–'})`,
    ...(upm?.available
      ? [
          `[6. 실행형 유저 프로세스 맵] 전체 ${upm.total}개 · E2E ${upm.e2eCovered}/${upm.total} (${upm.e2ePct}%) · P0 E2E ${upm.p0E2eCovered}/${upm.p0Total}`,
        ]
      : []),
    `Actions: https://github.com/${repo}/actions`,
  ];

  return {
    subject,
    html,
    text: textLines.join('\n'),
    hasCritical,
    hasHigh,
    actionCount: actions.length,
  };
}

/**
 * @param {{
 *   kind?: string,
 *   title?: string,
 *   summary?: string,
 *   details?: Array<{ label: string, value: string }>,
 *   actionUrl?: string,
 *   actionLabel?: string,
 *   recommendedSteps?: string[],
 *   repo?: string,
 *   now?: Date,
 * }} [options]
 */
export function renderCriticalAlertEmail({
  kind = 'outage',
  title = '',
  summary = '',
  details = [],
  actionUrl = '',
  actionLabel = '상세 로그 바로 열기',
  recommendedSteps = [],
  repo = DEFAULT_REPO,
  now = new Date(),
} = {}) {
  const kst = getKstNowParts(now);
  const isRecovery = kind === 'recovery';
  const badgeText = isRecovery ? '정상 복구' : '즉시 확인 필요';
  const accentColor = isRecovery ? '#16A34A' : '#DC2626';
  const subjectPrefix = isRecovery ? '[iNVTRY 정상 복구]' : '[iNVTRY 긴급 알림]';
  const resolvedTitle =
    title ||
    (kind === 'workflow_failure'
      ? '프로덕션 배포 · CI 실패 감지'
      : kind === 'recovery'
        ? '라이브 서비스가 정상 복구되었습니다'
        : kind === 'critical_issue'
          ? '긴급 보안 · P0 이슈가 등록되었습니다'
          : '라이브 서비스 응답 장애 감지');
  const subject = `${subjectPrefix} ${resolvedTitle}`;

  const detailRowsHtml = (Array.isArray(details) ? details : [])
    .map(
      (d) => `<tr>
        <td style="padding:8px 10px;border-bottom:1px solid #EAEAEF;width:32%;font-size:12.5px;font-weight:700;color:#6E6E73;">${escapeHtml(d.label)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #EAEAEF;font-size:13px;color:#1D1D1F;word-break:break-word;">${escapeHtml(d.value)}</td>
      </tr>`
    )
    .join('');

  const stepsHtml =
    Array.isArray(recommendedSteps) && recommendedSteps.length > 0
      ? `<div style="margin-top:18px;padding:14px 16px;background:#F5F5F7;border-radius:12px;">
          <div style="font-size:12px;font-weight:700;color:#6E6E73;margin-bottom:6px;">권장 확인 순서</div>
          <ol style="margin:0;padding-left:18px;font-size:13px;line-height:1.6;color:#1D1D1F;">
            ${recommendedSteps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}
          </ol>
        </div>`
      : '';

  const ctaHtml = actionUrl
    ? `<div style="margin-top:20px;">
        <a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:11px 18px;border-radius:999px;background:#1D1D1F;color:#FFFFFF;font-size:13px;font-weight:700;text-decoration:none;">${escapeHtml(actionLabel)}</a>
      </div>`
    : '';

  const html = `<!doctype html>
<html lang="ko">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#F5F5F7;font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Pretendard','Segoe UI',sans-serif;color:#1D1D1F;">
  <div style="max-width:620px;margin:0 auto;background:#FFFFFF;border:1px solid #E5E5EA;border-radius:20px;overflow:hidden;">
    <div style="padding:22px 26px;background:#1D1D1F;color:#FFFFFF;border-bottom:4px solid ${accentColor};">
      <div style="display:inline-block;padding:3px 10px;border-radius:999px;background:${accentColor};color:#FFFFFF;font-size:11px;font-weight:700;">${escapeHtml(badgeText)}</div>
      <div style="margin-top:10px;font-size:20px;font-weight:700;letter-spacing:-0.02em;">${escapeHtml(resolvedTitle)}</div>
      <div style="margin-top:6px;font-size:12px;opacity:0.8;">감지 시각: ${escapeHtml(kst.fullStr)}</div>
    </div>

    <div style="padding:22px 26px;">
      ${summary ? `<p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#1D1D1F;">${escapeHtml(summary)}</p>` : ''}
      ${
        detailRowsHtml
          ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #EAEAEF;border-radius:12px;overflow:hidden;">${detailRowsHtml}</table>`
          : ''
      }
      ${stepsHtml}
      ${ctaHtml}

      <div style="margin-top:22px;padding-top:14px;border-top:1px solid #EAEAEF;font-size:11.5px;color:#86868B;">
        iNVTRY 실시간 중대 장애 감지 알림 · <a href="https://github.com/${escapeHtml(repo)}/actions" style="color:#1D1D1F;">GitHub Actions</a>
      </div>
    </div>
  </div>
</body>
</html>`;

  const text = [
    subject,
    `감지 시각: ${kst.fullStr}`,
    '',
    summary,
    ...(Array.isArray(details) ? details.map((d) => `- ${d.label}: ${d.value}`) : []),
    ...(recommendedSteps.length > 0 ? ['', '권장 확인 순서:', ...recommendedSteps.map((s, i) => `${i + 1}. ${s}`)] : []),
    actionUrl ? `\n바로가기: ${actionUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return { subject, html, text };
}

export async function deliverResendEmail({
  subject,
  html,
  text,
  toEmail = '',
  fromEmail = '',
  resendApiKey = '',
  dryRun = false,
  outHtmlPath = '',
  fetchImpl = fetch,
}) {
  if (outHtmlPath) {
    fs.mkdirSync(path.dirname(path.resolve(outHtmlPath)), { recursive: true });
    fs.writeFileSync(path.resolve(outHtmlPath), html, 'utf8');
  }

  const recipients = parseRecipients(toEmail, DEFAULT_RECIPIENT);
  const resolvedFrom = String(fromEmail || DEFAULT_FROM_EMAIL).trim() || DEFAULT_FROM_EMAIL;
  const key = String(resendApiKey || '').trim();

  if (dryRun) {
    return {
      sent: false,
      dryRun: true,
      skipped: false,
      subject,
      recipients: recipients.map(maskEmail),
    };
  }

  if (!key) {
    return {
      sent: false,
      dryRun: false,
      skipped: true,
      skipReason: 'missing_resend_api_key',
      subject,
      recipients: recipients.map(maskEmail),
    };
  }

  const attemptSend = async (sender) => {
    const res = await fetchImpl(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'User-Agent': 'ainventory-ops/1.0',
      },
      body: JSON.stringify({
        from: sender,
        to: recipients,
        subject,
        text,
        html,
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (res.ok) return { ok: true, status: res.status, message: '' };
    let detail = '';
    try {
      const body = await res.json();
      detail = String(body?.message || body?.name || '').slice(0, 240);
    } catch {
      detail = '';
    }
    return { ok: false, status: res.status, message: detail };
  };

  let delivery = await attemptSend(resolvedFrom);
  let usedFrom = resolvedFrom;
  if (
    !delivery.ok &&
    delivery.status === 403 &&
    !resolvedFrom.toLowerCase().includes('onboarding@resend.dev') &&
    /domain|verify|verified/i.test(delivery.message)
  ) {
    usedFrom = 'iNVTRY Ops <onboarding@resend.dev>';
    delivery = await attemptSend(usedFrom);
  }

  if (!delivery.ok) {
    throw new Error(
      `Resend API delivery failed with HTTP ${delivery.status}${delivery.message ? `: ${delivery.message}` : ''}`
    );
  }

  return {
    sent: true,
    dryRun: false,
    skipped: false,
    usedFrom,
    subject,
    recipients: recipients.map(maskEmail),
  };
}

export async function runWatchdogWithDedup({
  siteOrigin = DEFAULT_SITE_ORIGIN,
  repo = DEFAULT_REPO,
  githubToken = '',
  resendApiKey = '',
  toEmail = DEFAULT_RECIPIENT,
  fromEmail = DEFAULT_FROM_EMAIL,
  dryRun = false,
  outHtmlPath = '',
  now = new Date(),
  fetchImpl = fetch,
  sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const health = await probeHealthEndpoints({
    siteOrigin,
    endpoints: DEFAULT_HEALTH_ENDPOINTS.filter((e) => e.critical),
    retries: 2,
    retryDelayMs: 4000,
    fetchImpl,
    sleepImpl,
  });

  const apiBase = `https://api.github.com/repos/${repo}`;
  const openIncidents = githubToken
    ? await fetchGitHubJson(
        `${apiBase}/issues?state=open&labels=${encodeURIComponent(PROD_INCIDENT_LABEL)}&per_page=5`,
        githubToken,
        fetchImpl
      )
    : [];
  const activeIncident = Array.isArray(openIncidents) ? openIncidents[0] || null : null;

  // Case 1: All critical endpoints healthy & no active incident -> silent OK
  if (health.criticalHealthy && !activeIncident) {
    return { status: 'healthy', emailSent: false, action: 'none', health };
  }

  // Case 2: Critical endpoint DOWN & already have an open incident -> deduplicate (no spam)
  if (!health.criticalHealthy && activeIncident) {
    return {
      status: 'outage_ongoing',
      emailSent: false,
      action: 'dedup_skipped',
      incidentNumber: activeIncident.number,
      health,
    };
  }

  // Case 3: New critical outage detected -> open incident issue + send immediate email
  if (!health.criticalHealthy && !activeIncident) {
    let issueUrl = `https://github.com/${repo}/issues`;
    let issueNumber = null;
    const failedSummary = health.criticalFailures
      .map((f) => `${f.label} (${f.error || `HTTP ${f.status}`})`)
      .join(', ');

    if (githubToken && !dryRun) {
      try {
        const res = await fetchImpl(`${apiBase}/issues`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${githubToken}`,
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'iNVTRY-HealthMonitor/1.0',
          },
          body: JSON.stringify({
            title: `[자동 감지] 라이브 서비스 응답 장애 (${getKstNowParts(now).fullStr})`,
            labels: [PROD_INCIDENT_LABEL],
            body: `실시간 헬스체크 3회 연속 실패가 감지되었습니다.\n\n- 장애 대상: ${failedSummary}\n- 복구 시 자동으로 닫히며 복구 완료 이메일이 발송됩니다.`,
          }),
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) {
          const created = await res.json();
          issueUrl = created.html_url || issueUrl;
          issueNumber = created.number ?? null;
        }
      } catch {
        // Proceed with email even if GitHub Issue creation fails
      }
    }

    const rendered = renderCriticalAlertEmail({
      kind: 'outage',
      title: '라이브 서비스 응답 장애 감지',
      summary: `실시간 모니터링에서 핵심 엔드포인트 응답 실패(3회 재시도 포함)가 감지되었습니다. 즉시 확인이 필요합니다.`,
      details: health.criticalFailures.map((f) => ({
        label: f.label,
        value: `${f.error || `HTTP ${f.status}`} (${f.url})`,
      })),
      actionUrl: issueUrl,
      actionLabel: '장애 이슈 및 로그 확인',
      recommendedSteps: [
        'GCP Cloud Run (서울 asia-northeast3) 서비스 로그에서 5xx / DB 연결 오류를 확인하세요.',
        'Cloudflare Workers(ainvtry.com) 상태 및 최근 배포 버전을 점검하세요.',
        '서비스가 200 OK로 돌아오면 자동으로 복구 완료 알림 메일이 발송됩니다.',
      ],
      repo,
      now,
    });

    const delivery = await deliverResendEmail({
      ...rendered,
      toEmail,
      fromEmail,
      resendApiKey,
      dryRun,
      outHtmlPath,
      fetchImpl,
    });

    return {
      status: 'outage_alerted',
      emailSent: delivery.sent,
      action: 'alert_sent',
      incidentNumber: issueNumber,
      delivery,
      health,
    };
  }

  // Case 4: Service recovered while incident issue was open -> close issue + send recovery email
  if (githubToken && activeIncident && !dryRun) {
    try {
      await fetchImpl(`${apiBase}/issues/${activeIncident.number}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${githubToken}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'iNVTRY-HealthMonitor/1.0',
        },
        body: JSON.stringify({ state: 'closed' }),
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      // Non-blocking
    }
  }

  const rendered = renderCriticalAlertEmail({
    kind: 'recovery',
    title: '라이브 서비스가 정상 복구되었습니다',
    summary: '이전에 감지되었던 핵심 프로덕션 엔드포인트가 모두 200 OK 정상 응답으로 복구되었습니다.',
    details: health.checks.map((c) => ({
      label: c.label,
      value: `${c.status} OK (${c.latencyMs}ms)`,
    })),
    actionUrl: activeIncident?.html_url || `https://ainvtry.com`,
    actionLabel: '복구된 이슈 확인',
    repo,
    now,
  });

  const delivery = await deliverResendEmail({
    ...rendered,
    toEmail,
    fromEmail,
    resendApiKey,
    dryRun,
    outHtmlPath,
    fetchImpl,
  });

  return {
    status: 'recovered',
    emailSent: delivery.sent,
    action: 'recovery_sent',
    incidentNumber: activeIncident?.number ?? null,
    delivery,
    health,
  };
}

export function parseCliArgs(argv = []) {
  const args = {
    mode: 'briefing',
    slot: 'auto',
    alertKind: 'workflow_failure',
    title: '',
    summary: '',
    actionUrl: '',
    workflowName: '',
    runId: '',
    headSha: '',
    issueNumber: '',
    issueLabel: '',
    dryRun: false,
    outHtmlPath: '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--mode') args.mode = String(argv[++i] || 'briefing');
    else if (a === '--slot') args.slot = String(argv[++i] || 'auto');
    else if (a === '--alert-kind') args.alertKind = String(argv[++i] || 'workflow_failure');
    else if (a === '--title') args.title = String(argv[++i] || '');
    else if (a === '--summary') args.summary = String(argv[++i] || '');
    else if (a === '--action-url') args.actionUrl = String(argv[++i] || '');
    else if (a === '--workflow-name') args.workflowName = String(argv[++i] || '');
    else if (a === '--run-id') args.runId = String(argv[++i] || '');
    else if (a === '--head-sha') args.headSha = String(argv[++i] || '');
    else if (a === '--issue-number') args.issueNumber = String(argv[++i] || '');
    else if (a === '--issue-label') args.issueLabel = String(argv[++i] || '');
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--out-html') args.outHtmlPath = String(argv[++i] || '');
  }
  return args;
}

export async function executeFounderBriefing({
  slot: rawSlot = 'auto',
  siteOrigin = DEFAULT_SITE_ORIGIN,
  repo = DEFAULT_REPO,
  githubToken = '',
  batchToken = '',
  cbtOverride = null,
  resendApiKey = '',
  toEmail = DEFAULT_RECIPIENT,
  fromEmail = DEFAULT_FROM_EMAIL,
  dryRun = false,
  outHtmlPath = '',
  now = new Date(),
  fetchImpl = fetch,
} = {}) {
  const slot = resolveBriefingSlot(rawSlot, now);
  const lookbackHours = slot === 'morning' ? 14 : 10;
  const [health, github, cbt] = await Promise.all([
    probeHealthEndpoints({ siteOrigin, retries: 1, retryDelayMs: 2500, fetchImpl }),
    collectGitHubOperationalSnapshot({ repo, githubToken, lookbackHours, now, fetchImpl }),
    cbtOverride
      ? Promise.resolve(formatCbtHealthStats(cbtOverride))
      : collectOptionalCbtHealth({ apiBaseUrl: siteOrigin, batchToken, fetchImpl }),
  ]);
  const secrets = loadPendingSecretsSummary();
  const upm = loadUserProcessMapSummary();

  const rendered = renderFounderBriefingEmail({
    slot,
    now,
    repo,
    health,
    github,
    secrets,
    cbt,
    upm,
  });

  const outcome = await deliverResendEmail({
    ...rendered,
    toEmail,
    fromEmail,
    resendApiKey,
    dryRun,
    outHtmlPath,
    fetchImpl,
  });

  return {
    slot,
    kst: getKstNowParts(now),
    health,
    github,
    cbt,
    secrets,
    upm,
    rendered,
    outcome,
  };
}

// The Actions log is public: print counts and fixed states, never a subject, a title or an address.
async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const env = process.env;
  const repo = String(env.GITHUB_REPOSITORY || DEFAULT_REPO).trim() || DEFAULT_REPO;
  const siteOrigin = String(env.CBT_API_BASE_URL || env.APP_PUBLIC_ORIGIN || DEFAULT_SITE_ORIGIN).trim();
  const githubToken = String(env.GITHUB_TOKEN || '').trim();
  const resendApiKey = String(env.RESEND_API_KEY || '').trim();
  const toEmail = env.CBT_FOUNDER_EMAIL || env.NOTIFY_TO_EMAIL || DEFAULT_RECIPIENT;
  const fromEmail = env.RESEND_FROM_EMAIL || DEFAULT_FROM_EMAIL;

  if (args.mode === 'watchdog') {
    const result = await runWatchdogWithDedup({
      siteOrigin,
      repo,
      githubToken,
      resendApiKey,
      toEmail,
      fromEmail,
      dryRun: args.dryRun,
      outHtmlPath: args.outHtmlPath,
    });
    console.log(
      `[founder-watchdog] status=${result.status} action=${result.action} emailSent=${result.emailSent}`
    );
    return;
  }

  if (args.mode === 'critical-alert') {
    let details = [];
    let recommendedSteps = [];
    let title = args.title;
    let summary = args.summary;
    let actionUrl = args.actionUrl || `https://github.com/${repo}/actions`;

    if (args.alertKind === 'workflow_failure') {
      const failedJobs = await fetchFailedWorkflowStepDetails({
        repo,
        runId: args.runId,
        githubToken,
      });
      title = title || `${args.workflowName || '핵심 파이프라인'} 실행 실패`;
      summary =
        summary ||
        `main 브랜치 핵심 배포/검증 워크플로우(${args.workflowName || 'Workflow'})가 실패하여 즉시 알려드립니다.`;
      details = [
        { label: '워크플로우', value: args.workflowName || 'Unknown Workflow' },
        { label: '커밋 SHA', value: (args.headSha || 'main').slice(0, 10) },
        ...(failedJobs.length > 0
          ? failedJobs.map((j) => ({
              label: `실패 Job (${j.jobName})`,
              value:
                j.failedSteps.length > 0
                  ? `실패 스텝: ${j.failedSteps.join(' → ')}`
                  : `상태: ${j.conclusion}`,
            }))
          : []),
      ];
      recommendedSteps = [
        '아래 버튼으로 실패한 GitHub Actions 스텝 로그를 확인하세요.',
        'Cloud Run 배포 실패인 경우 이전 정상 리비전이 트래픽을 유지하므로 원인을 수정 후 재푸시하세요.',
      ];
    } else if (args.alertKind === 'critical_issue') {
      title = title || `긴급 이슈 #${args.issueNumber || ''} 등록`;
      summary = summary || `긴급 라벨(${args.issueLabel || 'critical'})이 부여된 이슈가 등록되었습니다.`;
      details = [
        { label: '이슈 번호', value: `#${args.issueNumber || '-'}` },
        { label: '라벨', value: args.issueLabel || 'critical' },
        { label: '제목', value: args.title || '-' },
      ];
      recommendedSteps = ['아래 링크에서 이슈 상세 내용과 재현 경로를 확인하세요.'];
    }

    const rendered = renderCriticalAlertEmail({
      kind: args.alertKind,
      title,
      summary,
      details,
      actionUrl,
      recommendedSteps,
      repo,
    });

    const outcome = await deliverResendEmail({
      ...rendered,
      toEmail,
      fromEmail,
      resendApiKey,
      dryRun: args.dryRun,
      outHtmlPath: args.outHtmlPath,
    });

    if (outcome.dryRun) {
      console.log(`[founder-critical-alert] DRY-RUN kind=${args.alertKind}`);
    } else if (outcome.skipped) {
      console.log(`[founder-critical-alert] Skipped (${outcome.skipReason})`);
    } else {
      console.log(
        `[founder-critical-alert] Sent kind=${args.alertKind} recipients=${outcome.recipients.length}`
      );
    }
    return;
  }

  // Default: Twice-Daily Founder Executive Briefing (08:00 KST / 18:00 KST)
  const { slot, outcome } = await executeFounderBriefing({
    slot: args.slot,
    siteOrigin,
    repo,
    githubToken,
    batchToken: String(env.CBT_BATCH_API_TOKEN || '').trim(),
    resendApiKey,
    toEmail,
    fromEmail,
    dryRun: args.dryRun,
    outHtmlPath: args.outHtmlPath,
  });

  if (outcome.dryRun) {
    console.log(
      `[founder-briefing] DRY-RUN slot=${slot} recipients=${outcome.recipients.length}`
    );
  } else if (outcome.skipped) {
    console.log(`[founder-briefing] Skipped slot=${slot} (${outcome.skipReason})`);
  } else {
    console.log(
      `[founder-briefing] Sent slot=${slot} recipients=${outcome.recipients.length}`
    );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((err) => {
    // The mail service can repeat an address in its error text.
    console.error('[founder-briefing] Fatal error:', err?.code || /\bHTTP \d{3}\b/.exec(String(err?.message))?.[0] || err?.name || 'UNKNOWN');
    process.exitCode = 1;
  });
}

/**
 * server/cbtApprovalService.js
 * ---------------------------------------------------------------------------
 * Founder 1-click approval confirmation page + GitHub Actions dispatch
 * bridge for CBT feedback reports -> Antigravity autonomous dev & deploy.
 *
 * Security model:
 *  - Email button links to read-only GET /api/admin/cbt-feedback/:id/approve?sig=...&exp=...
 *    so Gmail link prefetchers and email scanners can NEVER trigger a build/deploy.
 *  - Execution happens strictly on POST /api/admin/cbt-feedback/:id/approve after
 *    verifying either the 7-day HMAC token (`cbt-fb-approve-v1`) or an authenticated
 *    Admin RBAC session.
 *  - Zero inline `<script>` tags so the HTML confirmation page passes the server's
 *    strict `script-src 'self'` Content-Security-Policy cleanly.
 */

import express from 'express';
import {
  buildSignedFeedbackApprovalUrl,
  buildSignedFeedbackAttachmentUrls,
  buildSignedFeedbackScreenshotUrl,
  getFeedbackById,
  normalizeImprovementPlan,
  updateFeedbackTriage,
  verifyFeedbackApprovalToken,
} from './cbtFeedbackService.js';
import { createServerLogger } from './serverLogger.js';

const serverLog = createServerLogger('cbtApprovalService');

const GITHUB_API_BASE = 'https://api.github.com';
const DEFAULT_GITHUB_REPO = 'RaymandooMoon/Ainventory';
const DEFAULT_DEV_WORKFLOW_FILE = 'cbt-approved-dev-deploy.yml';
const REQUEST_TIMEOUT_MS = 12000;

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHttpUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function sanitizeRepoSlug(raw) {
  const trimmed = String(raw || '').trim();
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed) ? trimmed : DEFAULT_GITHUB_REPO;
}

function extractGithubIssueNumber(issueUrl) {
  const safe = sanitizeHttpUrl(issueUrl);
  if (!safe) return null;
  const match = safe.match(/https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/(\d+)(?:[/?#]|$)/i);
  return match ? Number(match[1]) : null;
}

function formatCategoryKo(category) {
  const key = String(category || '').trim().toLowerCase();
  const labels = {
    bug: '버그',
    improvement: '개선 제안',
    crash: '크래시',
    feature: '기능 제안',
    ui: '화면·UX',
    ux: '화면·UX',
    policy: '정책·요금',
    other: '기타',
  };
  return labels[key] || (category ? String(category) : '일반');
}

function formatRiskBadge(riskLevel) {
  const key = String(riskLevel || 'medium').trim().toLowerCase();
  if (key === 'low') {
    return { label: '리스크 낮음', bg: '#f0fdf4', fg: '#166534', border: '#bbf7d0' };
  }
  if (key === 'high') {
    return { label: '리스크 높음', bg: '#fef2f2', fg: '#991b1b', border: '#fecaca' };
  }
  return { label: '리스크 보통', bg: '#f4f4f5', fg: '#3f3f46', border: '#e4e4e7' };
}

function formatApprovalStateBadge(status) {
  const key = String(status || '').trim().toLowerCase();
  const map = {
    approved: { label: '승인 완료 · 실행 대기', bg: '#f0fdf4', fg: '#166534', border: '#bbf7d0' },
    running: { label: '안티 개발·검증 진행 중', bg: '#eff6ff', fg: '#1d4ed8', border: '#bfdbfe' },
    pr_opened: { label: 'PR 생성 완료', bg: '#ecfdf5', fg: '#065f46', border: '#a7f3d0' },
    deployed: { label: '개발 및 배포 완료', bg: '#f0fdf4', fg: '#166534', border: '#86efac' },
    rejected: { label: '보류됨', bg: '#f4f4f5', fg: '#52525b', border: '#d4d4d8' },
    failed: { label: '자동 처리 실패 · 수동 확인 필요', bg: '#fef2f2', fg: '#991b1b', border: '#fecaca' },
  };
  return map[key] || null;
}

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

const DEFAULT_TRIAGE_WORKFLOW_FILE = 'cbt-daily-triage.yml';

/**
 * Trigger `.github/workflows/cbt-daily-triage.yml` immediately for a single newly
 * submitted CBT feedback report so the founder receives the codebase-grounded
 * improvement plan + 1-click approval button within ~30 seconds.
 *
 * Non-fatal & safe: skips cleanly in tests, when disabled via
 * `CBT_INSTANT_TRIAGE_ON_SUBMIT=false`, or when no dispatch token is configured.
 *
 * @param {{
 *   reportId: number | string,
 *   env?: NodeJS.ProcessEnv,
 *   fetchImpl?: typeof fetch,
 * }} params
 */
export async function dispatchCbtInstantTriageWorkflow({
  reportId,
  env = process.env,
  fetchImpl = fetch,
}) {
  const idNum = Number(reportId);
  if (!Number.isInteger(idNum) || idNum <= 0) {
    return { dispatched: false, reason: 'invalid_report_id' };
  }
  const flag = String(env.CBT_INSTANT_TRIAGE_ON_SUBMIT ?? 'true').trim().toLowerCase();
  if (flag === 'false' || flag === '0' || flag === 'off') {
    return { dispatched: false, reason: 'instant_triage_disabled' };
  }
  if (String(env.NODE_ENV || '').trim().toLowerCase() === 'test' && flag !== 'force') {
    return { dispatched: false, reason: 'skipped_in_test_env' };
  }

  const dispatchToken = String(
    env.GITHUB_ACTIONS_DISPATCH_TOKEN || env.GITHUB_TOKEN || ''
  ).trim();
  if (!dispatchToken) {
    return { dispatched: false, reason: 'missing_github_dispatch_token' };
  }

  const repoSlug = sanitizeRepoSlug(env.GITHUB_REPOSITORY || DEFAULT_GITHUB_REPO);
  const workflowFile =
    String(env.CBT_TRIAGE_WORKFLOW_FILE || DEFAULT_TRIAGE_WORKFLOW_FILE).trim() ||
    DEFAULT_TRIAGE_WORKFLOW_FILE;
  const ref = String(env.CBT_DEV_WORKFLOW_REF || 'main').trim() || 'main';

  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      `${GITHUB_API_BASE}/repos/${repoSlug}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${dispatchToken}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'iNVTRY-CBT-Instant-Trigger/1.0',
        },
        body: JSON.stringify({
          ref,
          inputs: {
            report_id: String(idNum),
            dry_run: 'false',
          },
        }),
      }
    );
    if (res.ok || res.status === 204) {
      return { dispatched: true, reason: null, repoSlug, reportId: idNum };
    }
    return { dispatched: false, reason: `github_dispatch_http_${res.status}`, repoSlug, reportId: idNum };
  } catch (err) {
    return {
      dispatched: false,
      reason: err?.name === 'AbortError' ? 'github_dispatch_timeout' : 'github_dispatch_network_error',
      repoSlug,
      reportId: idNum,
    };
  }
}

/**
 * Dispatch `.github/workflows/cbt-approved-dev-deploy.yml` via GitHub Actions REST API
 * and mirror the approval label/comment onto the linked GitHub Issue if available.
 *
 * @param {{
 *   report: Record<string, any>,
 *   approvalMode: 'auto_deploy' | 'pr_only',
 *   founderNote?: string | null,
 *   approvedBy?: string,
 *   env?: NodeJS.ProcessEnv,
 *   fetchImpl?: typeof fetch,
 * }} params
 */
export async function dispatchAntigravityDevWorkflow({
  report,
  approvalMode = 'auto_deploy',
  founderNote = '',
  approvedBy = 'founder-email',
  env = process.env,
  fetchImpl = fetch,
}) {
  const repoSlug = sanitizeRepoSlug(env.GITHUB_REPOSITORY || DEFAULT_GITHUB_REPO);
  const workflowFile =
    String(env.CBT_DEV_WORKFLOW_FILE || DEFAULT_DEV_WORKFLOW_FILE).trim() ||
    DEFAULT_DEV_WORKFLOW_FILE;
  const dispatchToken = String(
    env.GITHUB_ACTIONS_DISPATCH_TOKEN || env.GITHUB_TOKEN || ''
  ).trim();
  const actionsUrl = `https://github.com/${repoSlug}/actions/workflows/${encodeURIComponent(workflowFile)}`;

  if (!dispatchToken) {
    return {
      dispatched: false,
      reason: 'missing_github_dispatch_token',
      repoSlug,
      actionsUrl,
      issueLabeled: false,
    };
  }

  const ghHeaders = {
    Authorization: `Bearer ${dispatchToken}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'iNVTRY-CBT-Approval-Bridge/1.0',
  };

  let dispatched = false;
  let dispatchError = null;
  try {
    const dispatchRes = await fetchWithTimeout(
      fetchImpl,
      `${GITHUB_API_BASE}/repos/${repoSlug}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`,
      {
        method: 'POST',
        headers: ghHeaders,
        body: JSON.stringify({
          ref: String(env.CBT_DEV_WORKFLOW_REF || 'main').trim() || 'main',
          inputs: {
            report_id: String(report.id),
            approval_mode: approvalMode === 'pr_only' ? 'pr_only' : 'auto_deploy',
            founder_note: String(founderNote || '').trim().slice(0, 600),
          },
        }),
      }
    );
    if (dispatchRes.ok || dispatchRes.status === 204) {
      dispatched = true;
    } else {
      dispatchError = `github_dispatch_http_${dispatchRes.status}`;
    }
  } catch (err) {
    dispatchError = err?.name === 'AbortError' ? 'github_dispatch_timeout' : 'github_dispatch_network_error';
  }

  // Best-effort: label & comment on the linked GitHub Issue for full audit trail
  // Uses non-triggering `antigravity:dispatched` label so mirroring never triggers a duplicate `issues: [labeled]` run.
  let issueLabeled = false;
  const issueNumber = extractGithubIssueNumber(report?.github_issue_url || report?.githubIssueUrl);
  if (issueNumber) {
    try {
      const labelRes = await fetchWithTimeout(
        fetchImpl,
        `${GITHUB_API_BASE}/repos/${repoSlug}/issues/${issueNumber}/labels`,
        {
          method: 'POST',
          headers: ghHeaders,
          body: JSON.stringify({ labels: ['antigravity:dispatched'] }),
        }
      );
      issueLabeled = labelRes.ok;
    } catch {
      issueLabeled = false;
    }

    try {
      const modeText =
        approvalMode === 'pr_only'
          ? 'PR 생성 전용 (`pr_only`)'
          : '검증 통과 시 자동 병합·프로덕션 배포 (`auto_deploy`)';
      const commentBody = [
        `### 대표님 승인 완료 · 안티그라비티 개발 파이프라인 실행`,
        `- **승인 주체**: \`${approvedBy}\``,
        `- **실행 모드**: ${modeText}`,
        founderNote ? `- **추가 지시사항**: ${String(founderNote).trim().slice(0, 600)}` : '',
        `- **실행 상태**: ${dispatched ? `GitHub Actions 워크플로우 실행 요청됨 ([실행 목록 보기](${actionsUrl}))` : `워크플로우 자동 호출 대기 (${dispatchError || 'token_check'})`}`,
      ]
        .filter(Boolean)
        .join('\n');

      await fetchWithTimeout(
        fetchImpl,
        `${GITHUB_API_BASE}/repos/${repoSlug}/issues/${issueNumber}/comments`,
        {
          method: 'POST',
          headers: ghHeaders,
          body: JSON.stringify({ body: commentBody }),
        }
      );
    } catch (err) {
      serverLog.warn('audit_comment_failed', err);
      // Non-fatal audit comment error
    }
  }

  return {
    dispatched,
    reason: dispatched ? null : dispatchError || 'dispatch_failed',
    repoSlug,
    actionsUrl,
    issueLabeled,
  };
}

/**
 * Pure Apple HIG monochrome HTML renderer for the mobile-first CBT approval confirmation page.
 * Uses semantic HTML `<form method="POST">` with zero inline JavaScript (CSP-clean).
 */
export function renderApprovalLandingPageHtml({
  report,
  sig = '',
  exp = '',
  statusBanner = null,
  dispatchOutcome = null,
  repoSlug = DEFAULT_GITHUB_REPO,
  screenshotUrl = null,
  attachmentUrls = [],
}) {
  const safeRepo = sanitizeRepoSlug(repoSlug);
  const plan = normalizeImprovementPlan(report?.triagePlan || report?.triage_plan || report?.triage_plan_json);
  const risk = formatRiskBadge(plan?.riskLevel);
  const approvalBadge = formatApprovalStateBadge(report?.approval_status || report?.approvalStatus);
  const currentApprovalStatus = String(report?.approval_status || report?.approvalStatus || '').trim();
  const isLockedInProgress =
    currentApprovalStatus === 'approved' ||
    currentApprovalStatus === 'running' ||
    currentApprovalStatus === 'deployed';

  const issueUrl = sanitizeHttpUrl(report?.github_issue_url || report?.githubIssueUrl);
  const prUrl = sanitizeHttpUrl(report?.github_pr_url || report?.githubPrUrl);
  const runUrl = sanitizeHttpUrl(report?.workflow_run_url || report?.workflowRunUrl);
  const safeShot = sanitizeHttpUrl(screenshotUrl);
  const safeAttachments = Array.isArray(attachmentUrls)
    ? attachmentUrls.map(sanitizeHttpUrl).filter(Boolean)
    : [];

  const stepsHtml =
    plan && plan.implementationSteps.length > 0
      ? `<ol style="margin:6px 0 0;padding-left:18px;font-size:13px;line-height:1.6;color:var(--ink-secondary);">${plan.implementationSteps
          .map((s) => `<li style="margin-bottom:4px;">${escapeHtml(s)}</li>`)
          .join('')}</ol>`
      : '';

  const filesHtml =
    plan && plan.targetFiles.length > 0
      ? `<div style="margin-top:8px;font-size:12px;color:var(--ink-muted);">예상 수정 파일 · ${plan.targetFiles
          .map((f) => `<code class="mono-chip">${escapeHtml(f)}</code>`)
          .join(' ')}</div>`
      : '';

  const bannerHtml = statusBanner
    ? `<div class="banner ${statusBanner.tone === 'error' ? 'banner-err' : statusBanner.tone === 'warn' ? 'banner-warn' : 'banner-ok'}">
        <div style="font-weight:700;font-size:14px;margin-bottom:4px;">${escapeHtml(statusBanner.title)}</div>
        <div style="font-size:13px;line-height:1.55;">${escapeHtml(statusBanner.body)}</div>
        ${
          dispatchOutcome?.actionsUrl
            ? `<div style="margin-top:10px;"><a class="btn-outline" href="${escapeHtml(dispatchOutcome.actionsUrl)}" target="_blank" rel="noopener noreferrer">GitHub Actions 실행 현황 보기</a></div>`
            : ''
        }
      </div>`
    : '';

  const links = [];
  if (safeShot) {
    links.push(`<a class="btn-outline" href="${escapeHtml(safeShot)}" target="_blank" rel="noopener noreferrer">스크린샷 보기</a>`);
  }
  safeAttachments.forEach((url, idx) => {
    links.push(`<a class="btn-outline" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">추가 이미지 ${idx + 1}</a>`);
  });
  if (issueUrl) {
    links.push(`<a class="btn-outline" href="${escapeHtml(issueUrl)}" target="_blank" rel="noopener noreferrer">GitHub 이슈</a>`);
  }
  if (prUrl) {
    links.push(`<a class="btn-outline" href="${escapeHtml(prUrl)}" target="_blank" rel="noopener noreferrer">GitHub PR</a>`);
  }
  if (runUrl) {
    links.push(`<a class="btn-outline" href="${escapeHtml(runUrl)}" target="_blank" rel="noopener noreferrer">안티 실행 로그</a>`);
  }

  const defaultMode = report?.approval_mode === 'pr_only' ? 'pr_only' : 'auto_deploy';
  const existingNote = String(report?.founder_note || report?.founderNote || '');

  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <meta name="color-scheme" content="light dark" />
  <title>CBT #${escapeHtml(report.id)} 승인 · iNVTRY Antigravity</title>
  <style>
    :root {
      --bg: #f5f5f7;
      --surface: #ffffff;
      --surface-subtle: #fafafa;
      --border: #e4e4e7;
      --ink-primary: #111114;
      --ink-secondary: #27272a;
      --ink-muted: #52525b;
      --btn-bg: #111114;
      --btn-fg: #ffffff;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #09090b;
        --surface: #111114;
        --surface-subtle: #18181b;
        --border: #27272a;
        --ink-primary: #f5f5f7;
        --ink-secondary: #e4e4e7;
        --ink-muted: #a1a1aa;
        --btn-bg: #f5f5f7;
        --btn-fg: #111114;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px 14px 40px;
      background: var(--bg);
      color: var(--ink-primary);
      font-family: -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Pretendard', 'Noto Sans KR', sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .shell {
      max-width: 620px;
      margin: 0 auto;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      overflow: hidden;
    }
    .head { padding: 22px 22px 18px; border-bottom: 1px solid var(--border); }
    .eyebrow { font-size: 11px; font-weight: 700; letter-spacing: 0.11em; text-transform: uppercase; color: #8e734b; margin-bottom: 8px; }
    h1 { margin: 0 0 8px; font-size: 19px; line-height: 1.38; font-weight: 700; }
    .body { padding: 20px 22px 24px; display: flex; flex-direction: column; gap: 16px; }
    .card { background: var(--surface-subtle); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; }
    .pill { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 11px; font-weight: 600; margin-right: 6px; font-variant-numeric: tabular-nums; border: 1px solid var(--border); }
    .pill-dark { background: var(--btn-bg); color: var(--btn-fg); border-color: transparent; }
    .quote { padding: 10px 12px; background: var(--surface); border-left: 3px solid var(--ink-primary); border-radius: 6px; font-size: 13px; line-height: 1.6; color: var(--ink-secondary); white-space: pre-wrap; }
    .mono-chip { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; padding: 1px 6px; border-radius: 6px; border: 1px solid var(--border); background: var(--surface); }
    .links { display: flex; flex-wrap: wrap; gap: 8px; }
    .btn-outline { display: inline-block; padding: 8px 13px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface); color: var(--ink-primary); font-size: 12px; font-weight: 600; text-decoration: none; }
    .btn-primary { width: 100%; padding: 13px 16px; border: 0; border-radius: 999px; background: var(--btn-bg); color: var(--btn-fg); font-size: 14px; font-weight: 700; cursor: pointer; }
    .btn-secondary { width: 100%; padding: 11px 16px; border: 1px solid var(--border); border-radius: 999px; background: transparent; color: var(--ink-muted); font-size: 13px; font-weight: 600; cursor: pointer; }
    .radio-row { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); margin-bottom: 8px; cursor: pointer; }
    textarea { width: 100%; min-height: 78px; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); color: var(--ink-primary); font: inherit; font-size: 13px; line-height: 1.5; resize: vertical; }
    .banner { border-radius: 12px; padding: 14px 16px; border: 1px solid var(--border); }
    .banner-ok { background: #f0fdf4; border-color: #bbf7d0; color: #166534; }
    .banner-warn { background: #fffbeb; border-color: #fde68a; color: #92400e; }
    .banner-err { background: #fef2f2; border-color: #fecaca; color: #991b1b; }
    @media (prefers-color-scheme: dark) {
      .banner-ok { background: #052e16; border-color: #166534; color: #bbf7d0; }
      .banner-warn { background: #451a03; border-color: #92400e; color: #fde68a; }
      .banner-err { background: #450a0a; border-color: #991b1b; color: #fecaca; }
    }
    .foot { padding: 14px 22px; border-top: 1px solid var(--border); font-size: 12px; color: var(--ink-muted); line-height: 1.55; }
  </style>
</head>
<body>
  <main class="shell">
    <header class="head">
      <div class="eyebrow">iNVTRY ANTIGRAVITY · CBT APPROVAL GATE</div>
      <div style="margin-bottom:8px;">
        <span class="pill pill-dark">#${escapeHtml(report.id)}</span>
        <span class="pill">${escapeHtml(formatCategoryKo(report.category))}</span>
        ${
          approvalBadge
            ? `<span class="pill" style="background:${approvalBadge.bg};color:${approvalBadge.fg};border-color:${approvalBadge.border};">${escapeHtml(approvalBadge.label)}</span>`
            : ''
        }
      </div>
      <h1>${escapeHtml(report.triage_summary || report.triageSummary || `CBT 제보 #${report.id} 개선 승인`)}</h1>
      <div style="font-size:12px;color:var(--ink-muted);font-variant-numeric:tabular-nums;">
        제보자 ${escapeHtml(report.user_display_name || '익명 테스터')} · 화면 <code class="mono-chip">${escapeHtml(report.route || '-')}</code> · v${escapeHtml(report.app_version || '-')}
      </div>
    </header>

    <section class="body">
      ${bannerHtml}

      <div class="card">
        <div style="font-size:12px;font-weight:700;color:var(--ink-muted);margin-bottom:8px;">테스터 제보 원문</div>
        <div class="quote">${escapeHtml(report.message || '(내용 없음)')}</div>
        ${links.length > 0 ? `<div class="links" style="margin-top:12px;">${links.join('')}</div>` : ''}
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <span style="font-size:13px;font-weight:700;">안티 개선 방안 (제안)</span>
          <span class="pill" style="margin:0;background:${risk.bg};color:${risk.fg};border-color:${risk.border};">${escapeHtml(risk.label)}</span>
        </div>
        ${
          plan
            ? `
              ${plan.rootCauseKo ? `<div style="font-size:13px;line-height:1.55;margin-bottom:8px;"><strong>원인 추정</strong> · ${escapeHtml(plan.rootCauseKo)}</div>` : ''}
              ${plan.proposedFixKo ? `<div style="font-size:13px;line-height:1.55;margin-bottom:6px;"><strong>수정 방안</strong> · ${escapeHtml(plan.proposedFixKo)}</div>` : ''}
              ${stepsHtml}
              ${filesHtml}
              ${plan.deployImpactKo ? `<div style="margin-top:8px;font-size:12px;color:var(--ink-muted);">배포 영향 · ${escapeHtml(plan.deployImpactKo)}</div>` : ''}
            `
            : `<div style="font-size:13px;line-height:1.55;color:var(--ink-secondary);">${escapeHtml(report.triage_recommendation || '승인 시 안티그라비티가 관련 소스를 분석해 최소 변경으로 수정·검증합니다.')}</div>`
        }
      </div>

      ${
        isLockedInProgress
          ? `<div class="card" style="font-size:13px;line-height:1.6;color:var(--ink-secondary);">
              <strong>이미 승인되어 처리 중이거나 배포가 완료된 항목입니다.</strong><br />
              상태: <code class="mono-chip">${escapeHtml(currentApprovalStatus)}</code>
              ${report.deploy_commit_sha ? ` · 커밋 <code class="mono-chip">${escapeHtml(String(report.deploy_commit_sha).slice(0, 7))}</code>` : ''}
            </div>`
          : `<form method="POST" action="/api/admin/cbt-feedback/${encodeURIComponent(String(report.id))}/approve" style="display:flex;flex-direction:column;gap:14px;">
              <input type="hidden" name="sig" value="${escapeHtml(sig)}" />
              <input type="hidden" name="exp" value="${escapeHtml(exp)}" />

              <div>
                <div style="font-size:12px;font-weight:700;color:var(--ink-muted);margin-bottom:8px;">실행 범위 선택</div>
                <label class="radio-row">
                  <input type="radio" name="mode" value="auto_deploy" ${defaultMode === 'auto_deploy' ? 'checked' : ''} style="margin-top:3px;" />
                  <div>
                    <div style="font-size:13px;font-weight:700;">안티 개발 · 검증 통과 시 자동 병합 및 프로덕션 배포</div>
                    <div style="font-size:12px;color:var(--ink-muted);margin-top:2px;">lint · typecheck · unit test · build 전체 통과 시에만 main 병합 후 자동 배포합니다.</div>
                  </div>
                </label>
                <label class="radio-row">
                  <input type="radio" name="mode" value="pr_only" ${defaultMode === 'pr_only' ? 'checked' : ''} style="margin-top:3px;" />
                  <div>
                    <div style="font-size:13px;font-weight:700;">안티 개발 · 검증 후 PR만 생성 (병합은 직접 확인)</div>
                    <div style="font-size:12px;color:var(--ink-muted);margin-top:2px;">수정 코드와 테스트 결과를 PR로 올리고 프로덕션 반영은 보류합니다.</div>
                  </div>
                </label>
              </div>

              <div>
                <label for="founderNote" style="display:block;font-size:12px;font-weight:700;color:var(--ink-muted);margin-bottom:6px;">대표님 추가 지시사항 (선택)</label>
                <textarea id="founderNote" name="founderNote" maxlength="1000" placeholder="예: 바지 인치는 24~38인치 1단위 슬라이더로 적용해 주세요.">${escapeHtml(existingNote)}</textarea>
              </div>

              <div style="display:flex;flex-direction:column;gap:8px;">
                <button type="submit" name="decision" value="approve" class="btn-primary">승인 · 안티 개발 및 배포 실행</button>
                <button type="submit" name="decision" value="reject" class="btn-secondary">보류 (이번에는 진행 안 함)</button>
              </div>
            </form>`
      }
    </section>

    <footer class="foot">
      승인 버튼을 눌러야만 안티그라비티 개발·배포가 실행됩니다 (이메일 단순 열람·미리보기로는 실행되지 않습니다).<br />
      <a href="https://github.com/${escapeHtml(safeRepo)}/actions/workflows/${encodeURIComponent(DEFAULT_DEV_WORKFLOW_FILE)}" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:underline;">Antigravity 자동 개발·배포 로그</a>
    </footer>
  </main>
</body>
</html>`;
}

function renderApprovalErrorPageHtml(title, message) {
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <title>${escapeHtml(title)} · iNVTRY</title>
  <style>
    body { margin:0; padding:32px 16px; background:#f5f5f7; color:#111114; font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Pretendard',sans-serif; }
    .box { max-width:480px; margin:0 auto; background:#fff; border:1px solid #e4e4e7; border-radius:16px; padding:24px; }
    @media (prefers-color-scheme: dark) {
      body { background:#09090b; color:#f5f5f7; }
      .box { background:#111114; border-color:#27272a; }
    }
  </style>
</head>
<body>
  <main class="box">
    <h1 style="margin:0 0 8px;font-size:18px;">${escapeHtml(title)}</h1>
    <p style="margin:0;font-size:14px;line-height:1.6;opacity:0.85;">${escapeHtml(message)}</p>
  </main>
</body>
</html>`;
}

function wantsJsonResponse(req) {
  const accept = String(req.headers?.accept || '').toLowerCase();
  const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
  return contentType.includes('application/json') || (accept.includes('application/json') && !accept.includes('text/html'));
}

/**
 * Mount single-report fetch & founder approval routes on the Express API router.
 *
 * @param {import('express').Router} router
 * @param {{
 *   db: any,
 *   resolvePublicOrigin: (req: any) => string,
 *   requireAdminOrBatchToken: any,
 *   authenticateAdminSession?: (req: any) => Promise<{ ok: boolean, email?: string }>,
 *   env?: NodeJS.ProcessEnv,
 *   fetchImpl?: typeof fetch,
 * }} deps
 */
export function registerCbtApprovalRoutes(
  router,
  {
    db,
    resolvePublicOrigin,
    requireAdminOrBatchToken,
    authenticateAdminSession = async () => ({ ok: false }),
    env = process.env,
    fetchImpl = fetch,
  }
) {
  const formParser = express.urlencoded({ extended: false, limit: '32kb' });

  function enrichReportUrls(req, report) {
    const publicOrigin = resolvePublicOrigin(req);
    const screenshotUrl = report.screenshot_key
      ? buildSignedFeedbackScreenshotUrl(publicOrigin, report.id, undefined, env)
      : null;
    const attachmentCount = Array.isArray(report.attachment_keys) ? report.attachment_keys.length : 0;
    const attachmentUrls =
      attachmentCount > 0
        ? buildSignedFeedbackAttachmentUrls(publicOrigin, report.id, attachmentCount, undefined, env)
        : [];
    const approvalUrl = buildSignedFeedbackApprovalUrl(publicOrigin, report.id, undefined, env);
    return { screenshotUrl, attachmentUrls, attachmentCount, approvalUrl };
  }

  async function verifyApprovalAccess(req, reportId) {
    const sig = String(req.body?.sig || req.query?.sig || '').trim();
    const exp = String(req.body?.exp || req.query?.exp || '').trim();
    if (sig && exp && verifyFeedbackApprovalToken(reportId, sig, exp, env)) {
      return { ok: true, actor: 'founder-email-link', sig, exp };
    }
    const adminSession = await authenticateAdminSession(req);
    if (adminSession?.ok) {
      return { ok: true, actor: adminSession.email || 'admin-console', sig, exp };
    }
    return { ok: false, actor: '', sig, exp };
  }

  // 1. Single CBT feedback report detail (Admin RBAC OR CBT_BATCH_API_TOKEN — used by Antigravity dev runner)
  router.get('/admin/cbt-feedback/:id', requireAdminOrBatchToken, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const report = await getFeedbackById(db, req.params.id);
    if (!report) {
      return res.status(404).json({
        ok: false,
        error: '피드백 리포트를 찾을 수 없습니다.',
        code: 'NOT_FOUND',
      });
    }
    const urls = enrichReportUrls(req, report);
    return res.json({
      ok: true,
      report: {
        ...report,
        screenshotUrl: urls.screenshotUrl,
        screenshotSignedUrl: urls.screenshotUrl,
        attachmentCount: urls.attachmentCount,
        attachmentUrls: urls.attachmentUrls,
        attachmentSignedUrls: urls.attachmentUrls,
        approvalUrl: urls.approvalUrl,
      },
    });
  });

  function applyStrictApprovalPageHeaders(res) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
    );
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
  }

  // 2. Read-only confirmation page (safe against Gmail link prefetching)
  router.get('/admin/cbt-feedback/:id/approve', async (req, res) => {
    applyStrictApprovalPageHeaders(res);
    const access = await verifyApprovalAccess(req, req.params.id);
    if (!access.ok) {
      return res
        .status(401)
        .type('text/html; charset=utf-8')
        .send(
          renderApprovalErrorPageHtml(
            '승인 링크가 만료되었거나 유효하지 않습니다',
            '보안을 위해 이메일 승인 링크는 7일간만 유효합니다. 최신 브리핑 이메일 또는 관리자 CBT 피드백함에서 다시 열어 주세요.'
          )
        );
    }

    const report = await getFeedbackById(db, req.params.id);
    if (!report) {
      return res
        .status(404)
        .type('text/html; charset=utf-8')
        .send(
          renderApprovalErrorPageHtml(
            '피드백 항목을 찾을 수 없습니다',
            '요청한 CBT 피드백 번호가 존재하지 않거나 삭제되었습니다.'
          )
        );
    }

    const urls = enrichReportUrls(req, report);
    return res
      .status(200)
      .type('text/html; charset=utf-8')
      .send(
        renderApprovalLandingPageHtml({
          report,
          sig: access.sig,
          exp: access.exp,
          repoSlug: env.GITHUB_REPOSITORY || DEFAULT_GITHUB_REPO,
          screenshotUrl: urls.screenshotUrl,
          attachmentUrls: urls.attachmentUrls,
        })
      );
  });

  // 3. Execute approval or hold (HTML form POST or JSON API from Admin Console)
  router.post('/admin/cbt-feedback/:id/approve', formParser, async (req, res) => {
    applyStrictApprovalPageHeaders(res);
    const asJson = wantsJsonResponse(req);
    const access = await verifyApprovalAccess(req, req.params.id);
    if (!access.ok) {
      if (asJson) {
        return res.status(401).json({
          ok: false,
          error: '승인 권한이 없거나 링크가 만료되었습니다.',
          code: 'APPROVAL_UNAUTHORIZED',
        });
      }
      return res
        .status(401)
        .type('text/html; charset=utf-8')
        .send(
          renderApprovalErrorPageHtml(
            '승인 권한이 없거나 링크가 만료되었습니다',
            '유효한 승인 링크나 관리자 세션이 필요합니다.'
          )
        );
    }

    const report = await getFeedbackById(db, req.params.id);
    if (!report) {
      if (asJson) {
        return res.status(404).json({ ok: false, error: '피드백 리포트를 찾을 수 없습니다.', code: 'NOT_FOUND' });
      }
      return res
        .status(404)
        .type('text/html; charset=utf-8')
        .send(renderApprovalErrorPageHtml('피드백 항목을 찾을 수 없습니다', '유효한 리포트 번호가 아닙니다.'));
    }

    const rawDecision = String(req.body?.decision || 'approve').trim().toLowerCase();
    const decision = rawDecision === 'reject' || rawDecision === 'hold' ? 'reject' : 'approve';
    const rawMode = String(req.body?.mode || req.body?.approvalMode || 'auto_deploy').trim().toLowerCase();
    const approvalMode = rawMode === 'pr_only' ? 'pr_only' : 'auto_deploy';
    const founderNote = String(req.body?.founderNote ?? req.body?.founder_note ?? '').trim().slice(0, 1000);
    const requestedForceRetry =
      req.body?.forceRetry === true || String(req.body?.forceRetry || '') === 'true';

    if (decision === 'reject') {
      const updated = await updateFeedbackTriage(db, report.id, {
        status: 'dismissed',
        approvalStatus: 'rejected',
        approvedAt: new Date().toISOString(),
        approvedBy: access.actor,
        founderNote: founderNote || report.founder_note || null,
      });
      const finalReport = updated.report || report;
      if (asJson) {
        return res.json({ ok: true, decision: 'reject', dispatched: false, report: finalReport });
      }
      const urls = enrichReportUrls(req, finalReport);
      return res
        .status(200)
        .type('text/html; charset=utf-8')
        .send(
          renderApprovalLandingPageHtml({
            report: finalReport,
            sig: access.sig,
            exp: access.exp,
            statusBanner: {
              tone: 'warn',
              title: `CBT #${report.id} 항목을 보류 처리했습니다.`,
              body: '개발·배포 파이프라인을 실행하지 않았습니다. 필요할 때 언제든 다시 승인할 수 있습니다.',
            },
            repoSlug: env.GITHUB_REPOSITORY || DEFAULT_GITHUB_REPO,
            screenshotUrl: urls.screenshotUrl,
            attachmentUrls: urls.attachmentUrls,
          })
        );
    }

    // Idempotency guard: prevent duplicate concurrent triggers.
    // `forceRetry` is strictly restricted to authenticated Admin RBAC sessions (never 7-day email links).
    const currentStatus = String(report.approval_status || '').trim();
    const canForceRetry = requestedForceRetry && access.actor !== 'founder-email-link';
    if (
      !canForceRetry &&
      (currentStatus === 'approved' || currentStatus === 'running' || currentStatus === 'deployed')
    ) {
      if (asJson) {
        return res.json({
          ok: true,
          decision: 'approve',
          alreadyApproved: true,
          dispatched: false,
          report,
        });
      }
      const urls = enrichReportUrls(req, report);
      return res
        .status(200)
        .type('text/html; charset=utf-8')
        .send(
          renderApprovalLandingPageHtml({
            report,
            sig: access.sig,
            exp: access.exp,
            statusBanner: {
              tone: 'ok',
              title: `CBT #${report.id} 항목은 이미 승인되어 처리 중입니다.`,
              body: '중복 실행을 방지하기 위해 새 워크플로우를 추가로 띄우지 않았습니다.',
            },
            repoSlug: env.GITHUB_REPOSITORY || DEFAULT_GITHUB_REPO,
            screenshotUrl: urls.screenshotUrl,
            attachmentUrls: urls.attachmentUrls,
          })
        );
    }

    const updated = await updateFeedbackTriage(db, report.id, {
      status: 'approved_for_dev',
      approvalStatus: 'approved',
      approvalMode,
      approvedAt: new Date().toISOString(),
      approvedBy: access.actor,
      founderNote: founderNote || null,
    });
    const approvedReport = updated.report || report;

    const dispatchOutcome = await dispatchAntigravityDevWorkflow({
      report: approvedReport,
      approvalMode,
      founderNote,
      approvedBy: access.actor,
      env,
      fetchImpl,
    });

    let finalApprovedReport = approvedReport;
    const isMissingToken = dispatchOutcome.reason === 'missing_github_dispatch_token';
    if (!dispatchOutcome.dispatched && !isMissingToken) {
      const failedUpdate = await updateFeedbackTriage(db, report.id, {
        status: 'approved_for_dev',
        approvalStatus: 'failed',
        approvalMode,
        approvedAt: new Date().toISOString(),
        approvedBy: access.actor,
        founderNote: founderNote || null,
      });
      finalApprovedReport = failedUpdate.report || approvedReport;
    }

    if (asJson) {
      return res.json({
        ok: true,
        decision: 'approve',
        alreadyApproved: false,
        dispatched: dispatchOutcome.dispatched,
        dispatchReason: dispatchOutcome.reason,
        actionsUrl: dispatchOutcome.actionsUrl,
        issueLabeled: dispatchOutcome.issueLabeled,
        report: finalApprovedReport,
      });
    }

    const urls = enrichReportUrls(req, finalApprovedReport);
    const banner = dispatchOutcome.dispatched
      ? {
          tone: 'ok',
          title: `승인 완료 — 안티그라비티가 #${report.id} 개발·배포를 시작했습니다.`,
          body:
            approvalMode === 'auto_deploy'
              ? '코드 수정 후 lint·typecheck·unit test·build를 모두 통과하면 main에 자동 병합하고 프로덕션에 배포한 뒤 결과 메일을 보내드립니다.'
              : '코드 수정 및 검증을 마친 뒤 리뷰용 PR을 생성하고 결과 메일을 보내드립니다.',
        }
      : isMissingToken
        ? {
            tone: 'warn',
            title: '승인이 기록되었습니다 (GitHub 자동 호출 시크릿 미설정).',
            body: `Cloud Run에 GITHUB_ACTIONS_DISPATCH_TOKEN이 아직 연결되지 않아 자동 호출을 건너뛰었습니다 (${dispatchOutcome.reason}). 아래 버튼에서 워크플로우를 바로 실행하거나 시크릿을 등록해 주세요.`,
          }
        : {
            tone: 'warn',
            title: '승인이 기록되었으나 GitHub Actions 자동 호출에 실패했습니다.',
            body: `GitHub 워크플로우 실행 요청 중 오류가 발생했습니다 (${dispatchOutcome.reason || 'dispatch_failed'}). 잠시 후 이 페이지에서 다시 승인 버튼을 누르거나 아래 버튼에서 워크플로우 상태를 확인해 주세요.`,
          };

    return res
      .status(200)
      .type('text/html; charset=utf-8')
      .send(
        renderApprovalLandingPageHtml({
          report: finalApprovedReport,
          sig: access.sig,
          exp: access.exp,
          statusBanner: banner,
          dispatchOutcome,
          repoSlug: dispatchOutcome.repoSlug,
          screenshotUrl: urls.screenshotUrl,
          attachmentUrls: urls.attachmentUrls,
        })
      );
  });
}

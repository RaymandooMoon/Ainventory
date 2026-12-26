#!/usr/bin/env node
/**
 * scripts/cbt-daily-digest.mjs
 * ---------------------------------------------------------------------------
 * Daily 08:00 KST CBT Founder Briefing Email Renderer & Dispatcher for iNVTRY.
 *
 * Responsibilities:
 *  1. Consumes structured triage JSON produced by `scripts/cbt-triage-batch.mjs`.
 *  2. Always renders a crisp Apple HIG monochrome briefing email (dark/light safe
 *     inline CSS) — including a 1-screen daily health summary even when 0 new
 *     CBT reports arrived (Founder Choice #4).
 *  3. Delivers via Resend HTTPS API (`RESEND_API_KEY`) to `CBT_FOUNDER_EMAIL ||
 *     NOTIFY_TO_EMAIL || 'raymond@ainvtry.com'`.
 *  4. After successful delivery (skipped in `--dry-run`), marks every included
 *     report with `markDigestSent: true` via `PATCH /api/admin/cbt-feedback/:id/triage`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const RESEND_API_URL = 'https://api.resend.com/emails';
const DEFAULT_IN_PATH = '/tmp/cbt-triage-result.json';
const DEFAULT_FROM_EMAIL = 'iNVTRY CBT <newsletter@ainvtry.com>';
const DEFAULT_FOUNDER_EMAIL = 'raymond@ainvtry.com';
const DEFAULT_REPO_URL = 'https://github.com/RaymandooMoon/Ainventory';
const REQUEST_TIMEOUT_MS = 12000;

/**
 * Escape untrusted text for safe HTML interpolation.
 * @param {unknown} raw
 * @returns {string}
 */
export function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Sanitize external HTTP(S) URLs (rejects javascript:, data:, etc.).
 * @param {string | null | undefined} rawUrl
 * @returns {string | null}
 */
export function sanitizeHttpUrl(rawUrl) {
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

/**
 * Sanitize an array of external HTTP(S) URLs (deduplicated, bounded).
 * @param {unknown} rawUrls
 * @returns {string[]}
 */
function sanitizeHttpUrlArray(rawUrls) {
  if (!Array.isArray(rawUrls)) return [];
  const out = [];
  for (const entry of rawUrls) {
    const safe = sanitizeHttpUrl(entry);
    if (safe && !out.includes(safe)) {
      out.push(safe);
    }
    if (out.length >= 5) break;
  }
  return out;
}

/**
 * Mask email addresses before writing to CI logs or step summaries.
 * @param {string} addr
 * @returns {string}
 */
export function maskEmail(addr) {
  const cleaned = String(addr || '').trim();
  const atIndex = cleaned.indexOf('@');
  if (atIndex === -1) return '***';
  const local = cleaned.slice(0, atIndex);
  const domain = cleaned.slice(atIndex + 1);
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

/**
 * Parse comma/semicolon-separated recipient list with fallback.
 * @param {string} rawTo
 * @param {string} [fallback]
 * @returns {string[]}
 */
export function parseRecipients(rawTo, fallback = DEFAULT_FOUNDER_EMAIL) {
  const source = String(rawTo || '').trim() || fallback;
  const recipients = [];
  for (const part of source.replace(/;/g, ',').split(',')) {
    const cleaned = part.trim();
    if (cleaned && cleaned.includes('@') && !recipients.includes(cleaned)) {
      recipients.push(cleaned);
    }
  }
  return recipients;
}

/**
 * Format Date as YYYY-MM-DD in KST (UTC+9).
 * @param {Date} [date]
 * @returns {string}
 */
export function formatKstDate(date = new Date()) {
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  const yyyy = kst.getUTCFullYear();
  const mm = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(kst.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Map raw feedback category to natural Korean label.
 * @param {string | undefined | null} category
 * @returns {string}
 */
function formatCategoryLabel(category) {
  const key = String(category || '').trim().toLowerCase();
  const map = {
    bug: '버그',
    crash: '크래시',
    improvement: '개선 제안',
    ui: '화면·UX',
    ux: '화면·UX',
    feature: '기능 제안',
    feature_request: '기능 제안',
    idea: '기능 제안',
    suggestion: '개선 제안',
    policy: '정책·요금',
    pricing: '정책·요금',
    billing: '결제·요금',
    account: '계정·보안',
    privacy: '개인정보',
    security: '보안',
    performance: '속도·성능',
    other: '기타',
  };
  return map[key] || (category ? String(category) : '일반');
}

/**
 * Map raw severity value to Korean badge label and restrained color styling.
 * @param {string | undefined | null} severity
 */
function formatSeverityBadge(severity) {
  const key = String(severity || 'normal').trim().toLowerCase();
  if (key === 'critical' || key === 'blocker' || key === 'p0_crash') {
    return { label: '긴급', bg: '#fef2f2', fg: '#991b1b', border: '#fecaca' };
  }
  if (key === 'high') {
    return { label: '높음', bg: '#fff7ed', fg: '#9a3412', border: '#fed7aa' };
  }
  if (key === 'low') {
    return { label: '낮음', bg: '#f4f4f5', fg: '#52525b', border: '#e4e4e7' };
  }
  return { label: '보통', bg: '#f4f4f5', fg: '#3f3f46', border: '#e4e4e7' };
}

/**
 * Format risk level badge for improvement plans.
 * @param {string | undefined | null} riskLevel
 */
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

/**
 * Normalize structured improvement plan payload safely.
 * @param {unknown} rawPlan
 */
function resolveItemPlan(item) {
  const raw = item?.triagePlan || item?.triage_plan || item?.improvementPlan;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rootCauseKo = String(raw.rootCauseKo ?? raw.root_cause_ko ?? '').trim();
  const proposedFixKo = String(raw.proposedFixKo ?? raw.proposed_fix_ko ?? '').trim();
  const deployImpactKo = String(raw.deployImpactKo ?? raw.deploy_impact_ko ?? '').trim();
  const steps = Array.isArray(raw.implementationSteps ?? raw.implementation_steps)
    ? (raw.implementationSteps ?? raw.implementation_steps)
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .slice(0, 4)
    : [];
  const files = Array.isArray(raw.targetFiles ?? raw.target_files)
    ? (raw.targetFiles ?? raw.target_files)
        .map((f) => String(f || '').trim())
        .filter(Boolean)
        .slice(0, 4)
    : [];
  const riskLevel = String(raw.riskLevel ?? raw.risk_level ?? 'medium').trim().toLowerCase();
  if (!rootCauseKo && !proposedFixKo && steps.length === 0) return null;
  return { rootCauseKo, proposedFixKo, deployImpactKo, steps, files, riskLevel };
}

/**
 * Render structured improvement plan block inside an email card.
 * @param {ReturnType<typeof resolveItemPlan>} plan
 * @returns {string}
 */
function renderImprovementPlanHtml(plan) {
  if (!plan) return '';
  const risk = formatRiskBadge(plan.riskLevel);
  const stepsHtml =
    plan.steps.length > 0
      ? `<ol style="margin:6px 0 0;padding-left:18px;font-size:12px;line-height:1.55;color:#27272a;" class="text-secondary">${plan.steps
          .map((step) => `<li style="margin-bottom:3px;">${escapeHtml(step)}</li>`)
          .join('')}</ol>`
      : '';
  const filesLine =
    plan.files.length > 0
      ? `<div class="text-muted" style="margin-top:6px;font-size:11px;line-height:1.5;color:#52525b;">예상 수정 파일 · <code style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">${plan.files
          .map(escapeHtml)
          .join(', ')}</code></div>`
      : '';
  const impactLine = plan.deployImpactKo
    ? `<div class="text-muted" style="margin-top:4px;font-size:11px;line-height:1.5;color:#52525b;">배포 영향 · ${escapeHtml(plan.deployImpactKo)}</div>`
    : '';

  return `<div class="plan-box" style="margin:0 0 12px;padding:11px 13px;background:#ffffff;border:1px solid #e4e4e7;border-radius:10px;">
    <div style="margin-bottom:6px;">
      <strong class="text-primary" style="font-size:12px;color:#111114;margin-right:6px;">개선 방안 (안티 제안)</strong>
      <span style="display:inline-block;padding:1px 7px;border-radius:999px;background:${risk.bg};color:${risk.fg};border:1px solid ${risk.border};font-size:10px;font-weight:600;">${escapeHtml(risk.label)}</span>
    </div>
    ${
      plan.rootCauseKo
        ? `<div class="text-secondary" style="font-size:12px;line-height:1.55;color:#27272a;margin-bottom:4px;"><strong class="text-primary" style="color:#111114;">원인 추정</strong> · ${escapeHtml(plan.rootCauseKo)}</div>`
        : ''
    }
    ${
      plan.proposedFixKo
        ? `<div class="text-secondary" style="font-size:12px;line-height:1.55;color:#27272a;margin-bottom:4px;"><strong class="text-primary" style="color:#111114;">수정 방향</strong> · ${escapeHtml(plan.proposedFixKo)}</div>`
        : ''
    }
    ${stepsHtml}
    ${filesLine}
    ${impactLine}
  </div>`;
}

/**
 * Map AI feature telemetry key to readable Korean label.
 * @param {string} featureKey
 * @returns {string}
 */
function formatAiFeatureName(featureKey) {
  if (featureKey === 'vton_synthesize') return '가상 피팅 (vton_synthesize)';
  if (featureKey === 'garment_vision') return '의류 분석 (garment_vision)';
  return featureKey;
}

/**
 * Normalize healthStats payload safely.
 * @param {Record<string, any> | undefined | null} rawStats
 */
function normalizeHealth(rawStats) {
  const ai = rawStats?.aiUsage || {};
  const byFeature =
    ai.byFeature && typeof ai.byFeature === 'object' && !Array.isArray(ai.byFeature)
      ? ai.byFeature
      : {};
  const totalCalls = Number(ai.totalCalls ?? 0) || 0;
  const uniqueUsers = Number(ai.uniqueUsers ?? 0) || 0;
  const avgCallsPerUser = uniqueUsers > 0 ? (totalCalls / uniqueUsers).toFixed(1) : '0.0';
  return {
    totalReports24h: Number(rawStats?.totalReports24h ?? 0) || 0,
    crashCount24h: Number(rawStats?.crashCount24h ?? 0) || 0,
    activeTesters24h: Number(rawStats?.activeTesters24h ?? 0) || 0,
    aiUsage: {
      totalCalls,
      byFeature,
      uniqueUsers,
      avgCallsPerUser,
      vtonCalls: Number(byFeature.vton_synthesize ?? 0) || 0,
      visionCalls: Number(byFeature.garment_vision ?? 0) || 0,
    },
  };
}

/**
 * Deduplicate PR items and queued agent_auto items safely by report id.
 * @param {Array<Record<string, any>>} prItems
 * @param {Array<Record<string, any>>} agentAutoItems
 */
function partitionAgentItems(prItems, agentAutoItems) {
  const normalizedPrs = Array.isArray(prItems) ? [...prItems] : [];
  const prIds = new Set(normalizedPrs.map((item) => item?.id).filter((id) => id !== undefined && id !== null));
  const queued = [];

  for (const item of Array.isArray(agentAutoItems) ? agentAutoItems : []) {
    if (item?.id !== undefined && item?.id !== null && prIds.has(item.id)) {
      continue;
    }
    if (sanitizeHttpUrl(item?.githubPrUrl)) {
      normalizedPrs.push(item);
      if (item?.id !== undefined && item?.id !== null) prIds.add(item.id);
    } else {
      queued.push(item);
    }
  }

  return { resolvedPrItems: normalizedPrs, queuedAgentItems: queued };
}

/**
 * Render a single founder-required item card in Apple HIG monochrome HTML.
 * @param {Record<string, any>} item
 * @returns {string}
 */
function renderFounderCardHtml(item) {
  const categoryLabel = escapeHtml(formatCategoryLabel(item.category));
  const sev = formatSeverityBadge(item.severity);
  const message = escapeHtml(item.message || '(내용 없음)');
  const summary = escapeHtml(item.triageSummary || '');
  const recommendation = escapeHtml(
    item.triageRecommendation || '개선 방안을 검토한 뒤 승인 여부를 결정해 주세요.'
  );
  const plan = resolveItemPlan(item);
  const planHtml = renderImprovementPlanHtml(plan);
  const route = escapeHtml(item.route || '-');
  const viewport = escapeHtml(item.viewport || '-');
  const deviceInfo = escapeHtml(item.deviceInfo || '-');
  const appVersion = escapeHtml(item.appVersion || '-');
  const reporter = escapeHtml(item.userDisplayName || '익명 테스터');
  const screenshotUrl = sanitizeHttpUrl(item.screenshotSignedUrl || item.screenshotUrl);
  const attachmentUrls = sanitizeHttpUrlArray(item.attachmentSignedUrls || item.attachmentUrls);
  const issueUrl = sanitizeHttpUrl(item.githubIssueUrl);
  const approvalUrl = sanitizeHttpUrl(item.approvalUrl);

  const actionButtons = [];
  if (approvalUrl) {
    actionButtons.push(
      `<a href="${escapeHtml(approvalUrl)}" class="btn-approve" style="display:inline-block;margin:0 8px 6px 0;padding:9px 15px;border-radius:999px;background:#166534;color:#ffffff;font-size:12px;font-weight:700;text-decoration:none;">✓ 승인 · 안티 개발·배포</a>`
    );
  }
  if (screenshotUrl) {
    actionButtons.push(
      `<a href="${escapeHtml(screenshotUrl)}" style="display:inline-block;margin:0 8px 6px 0;padding:8px 14px;border-radius:999px;background:#111114;color:#ffffff;font-size:12px;font-weight:600;text-decoration:none;">스크린샷 보기 (7일 만료)</a>`
    );
  }
  attachmentUrls.forEach((attUrl, idx) => {
    actionButtons.push(
      `<a href="${escapeHtml(attUrl)}" class="btn-secondary" style="display:inline-block;margin:0 8px 6px 0;padding:8px 14px;border-radius:999px;background:#f4f4f5;color:#18181b;border:1px solid #d4d4d8;font-size:12px;font-weight:600;text-decoration:none;">추가 이미지 ${idx + 1} 보기</a>`
    );
  });
  if (issueUrl) {
    actionButtons.push(
      `<a href="${escapeHtml(issueUrl)}" class="btn-secondary" style="display:inline-block;margin:0 8px 6px 0;padding:8px 14px;border-radius:999px;background:#f4f4f5;color:#18181b;border:1px solid #d4d4d8;font-size:12px;font-weight:600;text-decoration:none;">GitHub 이슈 보기</a>`
    );
  }

  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="item-card" style="margin-bottom:12px;background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;">
    <tr>
      <td style="padding:16px 18px;">
        <div style="margin-bottom:8px;">
          <span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#18181b;color:#ffffff;font-size:11px;font-weight:600;font-variant-numeric:tabular-nums;margin-right:6px;">#${escapeHtml(item.id)}</span>
          <span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#ffffff;color:#27272a;border:1px solid #d4d4d8;font-size:11px;font-weight:600;margin-right:6px;">${categoryLabel}</span>
          <span style="display:inline-block;padding:2px 8px;border-radius:999px;background:${sev.bg};color:${sev.fg};border:1px solid ${sev.border};font-size:11px;font-weight:600;">${escapeHtml(sev.label)}</span>
        </div>
        ${
          summary
            ? `<div class="text-primary" style="font-size:14px;font-weight:700;color:#111114;line-height:1.45;margin-bottom:6px;">${summary}</div>`
            : ''
        }
        <div class="quote-box" style="margin:8px 0 10px;padding:10px 12px;background:#ffffff;border-left:3px solid #18181b;border-radius:6px;font-size:13px;line-height:1.6;color:#27272a;">
          ${message}
        </div>
        <div class="text-muted" style="font-size:12px;line-height:1.55;color:#52525b;margin-bottom:8px;">
          제보자 ${reporter} · 화면 <code style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;">${route}</code> · ${deviceInfo} (${viewport}) · v${appVersion}
        </div>
        <div class="hint-box" style="padding:9px 12px;background:#f4f4f5;border-radius:8px;font-size:12px;line-height:1.55;color:#27272a;margin-bottom:${planHtml || actionButtons.length > 0 ? '10px' : '0'};">
          <strong class="text-primary" style="color:#111114;">판단 포인트</strong> · ${recommendation}
        </div>
        ${planHtml}
        ${actionButtons.length > 0 ? `<div>${actionButtons.join('')}</div>` : ''}
      </td>
    </tr>
  </table>`;
}

/**
 * Render a single agent-handled or queued item card in Apple HIG monochrome HTML.
 * @param {Record<string, any>} item
 * @param {boolean} hasPr
 * @returns {string}
 */
function renderAgentCardHtml(item, hasPr) {
  const summary = escapeHtml(item.triageSummary || item.message || '(요약 없음)');
  const recommendation = escapeHtml(item.triageRecommendation || '');
  const plan = resolveItemPlan(item);
  const planHtml = renderImprovementPlanHtml(plan);
  const route = escapeHtml(item.route || '-');
  const prUrl = sanitizeHttpUrl(item.githubPrUrl);
  const issueUrl = sanitizeHttpUrl(item.githubIssueUrl);
  const approvalUrl = sanitizeHttpUrl(item.approvalUrl);
  const attachmentUrls = sanitizeHttpUrlArray(item.attachmentSignedUrls || item.attachmentUrls);
  const suspectedFiles = Array.isArray(item.suspectedFiles)
    ? item.suspectedFiles.slice(0, 3).map((f) => escapeHtml(f))
    : [];

  const statusBadge = hasPr
    ? `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#f0fdf4;color:#166534;border:1px solid #bbf7d0;font-size:11px;font-weight:600;margin-right:6px;">PR 열림 · 검증 통과</span>`
    : `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#f4f4f5;color:#3f3f46;border:1px solid #d4d4d8;font-size:11px;font-weight:600;margin-right:6px;">이슈 등록 · 승인 대기</span>`;

  const verifyBadge =
    hasPr || item.verificationPassed
      ? `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0;font-size:11px;font-weight:600;">Lint · Typecheck · Unit · Build 통과</span>`
      : '';

  const buttons = [];
  if (!hasPr && approvalUrl) {
    buttons.push(
      `<a href="${escapeHtml(approvalUrl)}" class="btn-approve" style="display:inline-block;margin:0 8px 6px 0;padding:9px 15px;border-radius:999px;background:#166534;color:#ffffff;font-size:12px;font-weight:700;text-decoration:none;">✓ 승인 · 안티 개발·배포</a>`
    );
  }
  if (prUrl) {
    buttons.push(
      `<a href="${escapeHtml(prUrl)}" style="display:inline-block;margin:0 8px 6px 0;padding:8px 14px;border-radius:999px;background:#111114;color:#ffffff;font-size:12px;font-weight:600;text-decoration:none;">PR 바로가기</a>`
    );
  }
  attachmentUrls.forEach((attUrl, idx) => {
    buttons.push(
      `<a href="${escapeHtml(attUrl)}" class="btn-secondary" style="display:inline-block;margin:0 8px 6px 0;padding:8px 14px;border-radius:999px;background:#f4f4f5;color:#18181b;border:1px solid #d4d4d8;font-size:12px;font-weight:600;text-decoration:none;">추가 이미지 ${idx + 1} 보기</a>`
    );
  });
  if (issueUrl) {
    buttons.push(
      `<a href="${escapeHtml(issueUrl)}" class="btn-secondary" style="display:inline-block;margin:0 8px 6px 0;padding:8px 14px;border-radius:999px;background:#f4f4f5;color:#18181b;border:1px solid #d4d4d8;font-size:12px;font-weight:600;text-decoration:none;">GitHub 이슈 보기</a>`
    );
  }

  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="item-card" style="margin-bottom:10px;background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;">
    <tr>
      <td style="padding:14px 16px;">
        <div style="margin-bottom:8px;">
          <span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#18181b;color:#ffffff;font-size:11px;font-weight:600;font-variant-numeric:tabular-nums;margin-right:6px;">#${escapeHtml(item.id)}</span>
          ${statusBadge}
          ${verifyBadge}
        </div>
        <div class="text-primary" style="font-size:14px;font-weight:700;color:#111114;line-height:1.45;margin-bottom:6px;">${summary}</div>
        ${
          recommendation
            ? `<div class="text-muted" style="font-size:12px;line-height:1.55;color:#52525b;margin-bottom:6px;">${recommendation}</div>`
            : ''
        }
        <div class="text-muted" style="font-size:12px;line-height:1.55;color:#71717a;margin-bottom:${planHtml || buttons.length > 0 ? '10px' : '0'};">
          화면 <code style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;">${route}</code>${
            suspectedFiles.length > 0
              ? ` · 의심 파일 <code style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;">${suspectedFiles.join(', ')}</code>`
              : ''
          }
        </div>
        ${planHtml}
        ${buttons.length > 0 ? `<div>${buttons.join('')}</div>` : ''}
      </td>
    </tr>
  </table>`;
}

/**
 * Render the 24-hour CBT health & AI cost guard section in HTML.
 * @param {ReturnType<typeof normalizeHealth>} health
 * @returns {string}
 */
function renderHealthSectionHtml(health) {
  const featureEntries = Object.entries(health.aiUsage.byFeature);
  const featureRows =
    featureEntries.length > 0
      ? featureEntries
          .map(
            ([key, count]) => `<tr>
              <td class="text-muted" style="padding:7px 0;border-bottom:1px solid #ececef;font-size:13px;color:#52525b;">${escapeHtml(formatAiFeatureName(key))}</td>
              <td class="text-primary" style="padding:7px 0;border-bottom:1px solid #ececef;font-size:13px;font-weight:600;color:#111114;text-align:right;font-variant-numeric:tabular-nums;">${escapeHtml(Number(count) || 0)}회</td>
            </tr>`
          )
          .join('')
      : `<tr>
          <td class="text-muted" style="padding:7px 0;border-bottom:1px solid #ececef;font-size:13px;color:#52525b;">가상 피팅 / 의류 분석 호출</td>
          <td class="text-primary" style="padding:7px 0;border-bottom:1px solid #ececef;font-size:13px;font-weight:600;color:#111114;text-align:right;font-variant-numeric:tabular-nums;">0회</td>
        </tr>`;

  const serverStatusLabel =
    health.crashCount24h === 0 ? '정상 운영 (크래시 0건)' : `주의 필요 (크래시 ${health.crashCount24h}건)`;
  const serverStatusColor = health.crashCount24h === 0 ? '#166534' : '#991b1b';

  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="item-card" style="background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;">
    <tr>
      <td style="padding:16px 18px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
          <tr>
            <td class="text-muted" style="padding:7px 0;border-bottom:1px solid #ececef;font-size:13px;color:#52525b;">서버 상태</td>
            <td style="padding:7px 0;border-bottom:1px solid #ececef;font-size:13px;font-weight:700;color:${serverStatusColor};text-align:right;font-variant-numeric:tabular-nums;">${escapeHtml(serverStatusLabel)}</td>
          </tr>
          <tr>
            <td class="text-muted" style="padding:7px 0;border-bottom:1px solid #ececef;font-size:13px;color:#52525b;">최근 24시간 활성 테스터</td>
            <td class="text-primary" style="padding:7px 0;border-bottom:1px solid #ececef;font-size:13px;font-weight:600;color:#111114;text-align:right;font-variant-numeric:tabular-nums;">${health.activeTesters24h}명</td>
          </tr>
          <tr>
            <td class="text-muted" style="padding:7px 0;border-bottom:1px solid #ececef;font-size:13px;color:#52525b;">전일 AI 총 호출량 (이용자 ${health.aiUsage.uniqueUsers}명)</td>
            <td class="text-primary" style="padding:7px 0;border-bottom:1px solid #ececef;font-size:13px;font-weight:700;color:#111114;text-align:right;font-variant-numeric:tabular-nums;">${health.aiUsage.totalCalls}회 (1인 평균 ${health.aiUsage.avgCallsPerUser}회)</td>
          </tr>
          ${featureRows}
        </table>
      </td>
    </tr>
  </table>`;
}

/**
 * Wrap body HTML in dark/light-safe Apple HIG monochrome email shell.
 * @param {{
 *   dateKst: string,
 *   title: string,
 *   lead: string,
 *   bodyHtml: string,
 *   repoUrl: string,
 *   eyebrow?: string,
 *   docTitle?: string,
 *   footerNote?: string
 * }} params
 * @returns {string}
 */
function wrapEmailHtml({
  dateKst,
  title,
  lead,
  bodyHtml,
  repoUrl,
  eyebrow,
  docTitle,
  footerNote,
}) {
  const safeRepoUrl = sanitizeHttpUrl(repoUrl) || DEFAULT_REPO_URL;
  const resolvedEyebrow = eyebrow || `iNVTRY CBT · 08:00 KST BRIEFING · ${dateKst}`;
  const resolvedDocTitle = docTitle || `iNVTRY CBT 일일 브리핑 (${dateKst})`;
  const resolvedFooterNote =
    footerNote ||
    '매일 오전 8시(KST) 자동 발송 · 각 카드의 승인 버튼을 누르면 확인 화면을 거쳐 안티그라비티가 개발·검증·배포를 진행합니다.';
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="color-scheme" content="light dark" />
  <meta name="supported-color-schemes" content="light dark" />
  <title>${escapeHtml(resolvedDocTitle)}</title>
  <style>
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    @media (prefers-color-scheme: dark) {
      body, .email-bg { background-color: #09090b !important; color: #f5f5f7 !important; }
      .email-shell { background-color: #111114 !important; border-color: #27272a !important; }
      .item-card, .kpi-cell { background-color: #18181b !important; border-color: #27272a !important; }
      .quote-box { background-color: #111114 !important; color: #e4e4e7 !important; border-left-color: #d6b889 !important; }
      .hint-box { background-color: #27272a !important; color: #e4e4e7 !important; }
      .plan-box { background-color: #111114 !important; border-color: #27272a !important; }
      .text-primary { color: #f5f5f7 !important; }
      .text-secondary { color: #d4d4d8 !important; }
      .text-muted { color: #a1a1aa !important; }
      .btn-approve { background-color: #15803d !important; color: #ffffff !important; }
      .btn-secondary { background-color: #27272a !important; color: #f5f5f7 !important; border-color: #3f3f46 !important; }
      .divider { border-color: #27272a !important; }
    }
  </style>
</head>
<body class="email-bg" style="margin:0;padding:24px 12px;background:#f5f5f7;color:#1d1d1f;font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Pretendard','Noto Sans KR',sans-serif;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="email-shell" style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e5e5ea;border-radius:16px;overflow:hidden;">
    <tr>
      <td style="padding:26px 26px 20px;border-bottom:1px solid #e5e5ea;" class="divider">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#8e734b;margin-bottom:8px;">${escapeHtml(resolvedEyebrow)}</div>
        <h1 class="text-primary" style="margin:0 0 8px;font-size:20px;line-height:1.35;font-weight:700;color:#111114;">${escapeHtml(title)}</h1>
        <p class="text-muted" style="margin:0;font-size:14px;line-height:1.6;color:#52525b;">${escapeHtml(lead)}</p>
      </td>
    </tr>
    <tr>
      <td style="padding:22px 26px;">
        ${bodyHtml}
      </td>
    </tr>
    <tr>
      <td style="padding:16px 26px;border-top:1px solid #e5e5ea;font-size:12px;line-height:1.55;color:#71717a;" class="divider text-muted">
        ${escapeHtml(resolvedFooterNote)}<br />
        <a href="${escapeHtml(safeRepoUrl)}/issues?q=is%3Aissue+label%3Acbt-feedback" style="color:#52525b;text-decoration:underline;">CBT 이슈 목록</a> ·
        <a href="${escapeHtml(safeRepoUrl)}/pulls" style="color:#52525b;text-decoration:underline;">열린 PR 확인</a>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function renderRetentionSummaryHtml(retentionSummary) {
  if (!retentionSummary || typeof retentionSummary !== 'object') return '';
  const kpi = retentionSummary.kpis || retentionSummary.kpi || {};
  const funnel = Array.isArray(retentionSummary.funnel) ? retentionSummary.funnel.slice(0, 7) : [];
  const totalUsers = Number(kpi.totalRegisteredUsers ?? kpi.totalMembers ?? 0);
  const wau = Number(kpi.activeUsers7d ?? kpi.wau ?? 0);
  const d7 = Number(kpi.d7RetentionPct ?? 0).toFixed(1);
  const avgItems = Number(kpi.avgWardrobeItems ?? 0).toFixed(1);

  const funnelRows = funnel
    .map((step) => {
      const pct = Math.max(0, Math.min(100, Number(step.pct || 0)));
      const cnt = Number(step.count ?? step.users ?? 0);
      return `<tr>
        <td style="padding:5px 0;font-size:12px;color:#3f3f46;width:44%;">${escapeHtml(step.labelKo || step.key || '')}</td>
        <td style="padding:5px 8px;width:36%;">
          <div style="height:6px;background:#e4e4e7;border-radius:999px;overflow:hidden;">
            <div style="height:100%;width:${pct}%;background:#18181b;border-radius:999px;"></div>
          </div>
        </td>
        <td style="padding:5px 0;font-size:12px;font-weight:600;color:#111114;text-align:right;font-variant-numeric:tabular-nums;">${cnt}명 (${pct.toFixed(0)}%)</td>
      </tr>`;
    })
    .join('');

  return `<div class="text-primary" style="font-size:15px;font-weight:700;color:#111114;margin:22px 0 10px;">📈 CBT 활성화 · 리텐션 요약 (최근 30일)</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="item-card" style="margin-bottom:16px;background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;">
    <tr>
      <td style="padding:14px 16px;">
        <div style="font-size:12px;color:#3f3f46;margin-bottom:10px;font-variant-numeric:tabular-nums;">
          가입 <strong style="color:#111114;">${totalUsers}명</strong> · 7일 활성(WAU) <strong style="color:#111114;">${wau}명</strong> · 7일 이후 재방문 <strong style="color:#111114;">${d7}%</strong> · 1인 평균 옷 <strong style="color:#111114;">${avgItems}벌</strong>
        </div>
        ${
          funnelRows
            ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${funnelRows}</table>`
            : ''
        }
      </td>
    </tr>
  </table>`;
}

function renderRetentionSummaryText(retentionSummary) {
  if (!retentionSummary || typeof retentionSummary !== 'object') return [];
  const kpi = retentionSummary.kpis || retentionSummary.kpi || {};
  const funnel = Array.isArray(retentionSummary.funnel) ? retentionSummary.funnel.slice(0, 7) : [];
  const lines = [
    '',
    '[CBT 활성화 · 리텐션 요약 (최근 30일)]',
    `- 가입: ${Number(kpi.totalRegisteredUsers ?? kpi.totalMembers ?? 0)}명 | 7일 활성(WAU): ${Number(kpi.activeUsers7d ?? kpi.wau ?? 0)}명 | 7일 이후 재방문: ${Number(kpi.d7RetentionPct ?? 0).toFixed(1)}% | 1인 평균 옷: ${Number(kpi.avgWardrobeItems ?? 0).toFixed(1)}벌`,
  ];
  for (const step of funnel) {
    lines.push(
      `  · ${step.labelKo || step.key}: ${Number(step.count ?? step.users ?? 0)}명 (${Number(step.pct || 0).toFixed(0)}%)`
    );
  }
  return lines;
}

/**
 * Pure renderer for both the daily 08:00 KST CBT founder digest email and the
 * per-report instant alert email (`mode: 'instant'`).
 * Always produces a valid `{ subject, html, text }` payload — including a clean
 * 1-screen health summary when 0 new items arrived in daily mode.
 *
 * @param {{
 *   mode?: 'daily' | 'instant',
 *   dateKst?: string,
 *   founderItems?: Array<Record<string, any>>,
 *   agentAutoItems?: Array<Record<string, any>>,
 *   prItems?: Array<Record<string, any>>,
 *   healthStats?: Record<string, any>,
 *   retentionSummary?: Record<string, any> | null,
 *   repoUrl?: string
 * }} [params]
 * @returns {{ subject: string, html: string, text: string }}
 */
export function renderDailyDigestEmail({
  mode = 'daily',
  dateKst = formatKstDate(),
  founderItems = [],
  agentAutoItems = [],
  prItems = [],
  healthStats = {},
  retentionSummary = null,
  repoUrl = DEFAULT_REPO_URL,
} = {}) {
  const resolvedMode = mode === 'instant' ? 'instant' : 'daily';
  const safeFounderItems = Array.isArray(founderItems) ? founderItems : [];
  const { resolvedPrItems, queuedAgentItems } = partitionAgentItems(prItems, agentAutoItems);
  const founderCount = safeFounderItems.length;
  const agentCount = resolvedPrItems.length + queuedAgentItems.length;
  const total = founderCount + agentCount;
  const health = normalizeHealth(healthStats);
  const safeRepoUrl = sanitizeHttpUrl(repoUrl) || DEFAULT_REPO_URL;
  const retentionHtml = renderRetentionSummaryHtml(retentionSummary);
  const retentionTextLines = renderRetentionSummaryText(retentionSummary);

  // Case 0: Instant per-report alert -> crisp single-card layout with improvement plan + 1-click approval CTA
  if (resolvedMode === 'instant' && total > 0) {
    const allInstantItems = [...safeFounderItems, ...resolvedPrItems, ...queuedAgentItems];
    const primaryItem = allInstantItems[0];
    const rawSummary = String(primaryItem.triageSummary || primaryItem.message || '')
      .replace(/\s+/g, ' ')
      .trim();
    const shortSummary =
      rawSummary.length > 48 ? `${rawSummary.slice(0, 47)}…` : rawSummary || '새 제보 접수';
    const subject = `[iNVTRY CBT 즉시 제보] #${primaryItem.id} ${formatCategoryLabel(primaryItem.category)} · ${shortSummary}`;
    const title = `새 CBT 제보 #${primaryItem.id}이 접수되었습니다.`;
    const lead =
      '안티그라비티가 원인과 개선 방안을 정리했습니다. 확인 후 승인 버튼을 누르면 바로 개발·검증·배포를 진행합니다.';

    const bodyHtml = allInstantItems
      .map((item) =>
        sanitizeHttpUrl(item?.githubPrUrl)
          ? renderAgentCardHtml(item, true)
          : renderFounderCardHtml(item)
      )
      .join('\n');

    const html = wrapEmailHtml({
      dateKst,
      title,
      lead,
      bodyHtml,
      repoUrl: safeRepoUrl,
      eyebrow: `iNVTRY CBT · INSTANT REPORT · ${dateKst}`,
      docTitle: `iNVTRY CBT 즉시 제보 #${primaryItem.id}`,
      footerNote:
        'CBT 제보 접수 시 즉시 발송됩니다 · 승인 버튼을 누르면 확인 화면을 거쳐 안티그라비티가 개발·검증·배포를 진행하며, 이미 발송된 건은 오전 8시 요약에서 중복 발송되지 않습니다.',
    });

    const textLines = [
      subject,
      '============================================================',
      title,
      lead,
      '',
    ];
    for (const item of allInstantItems) {
      textLines.push(
        `#${item.id} [${formatCategoryLabel(item.category)}] ${item.triageSummary || item.message}`
      );
      textLines.push(`원문: ${item.message}`);
      textLines.push(
        `환경: ${item.route || '-'} | ${item.deviceInfo || '-'} (${item.viewport || '-'}) | v${item.appVersion || '-'}`
      );
      if (item.triageRecommendation) {
        textLines.push(`판단 포인트: ${item.triageRecommendation}`);
      }
      const plan = resolveItemPlan(item);
      if (plan) {
        if (plan.rootCauseKo) textLines.push(`원인 추정: ${plan.rootCauseKo}`);
        if (plan.proposedFixKo) textLines.push(`개선 방안: ${plan.proposedFixKo}`);
        plan.steps.forEach((step, idx) => {
          textLines.push(`  ${idx + 1}. ${step}`);
        });
        if (plan.files.length > 0) {
          textLines.push(`예상 수정 파일: ${plan.files.join(', ')}`);
        }
        if (plan.deployImpactKo) textLines.push(`배포 영향: ${plan.deployImpactKo}`);
      }
      const approval = sanitizeHttpUrl(item.approvalUrl);
      if (approval) textLines.push(`승인 · 안티 개발·배포: ${approval}`);
      const shot = sanitizeHttpUrl(item.screenshotSignedUrl || item.screenshotUrl);
      if (shot) textLines.push(`스크린샷(7일 만료): ${shot}`);
      const extraAttachments = sanitizeHttpUrlArray(
        item.attachmentSignedUrls || item.attachmentUrls
      );
      extraAttachments.forEach((attUrl, idx) => {
        textLines.push(`추가 이미지 ${idx + 1} 보기: ${attUrl}`);
      });
      const pr = sanitizeHttpUrl(item.githubPrUrl);
      if (pr) textLines.push(`PR 바로가기: ${pr}`);
      const issue = sanitizeHttpUrl(item.githubIssueUrl);
      if (issue) textLines.push(`GitHub 이슈: ${issue}`);
      textLines.push('');
    }

    return { subject, html, text: textLines.join('\n').trimEnd() };
  }

  // Case 1: 0 new reports -> 1-screen daily health summary (Founder Choice #4)
  if (total === 0) {
    const subject = `[iNVTRY CBT] ${dateKst} 오전 8시 브리핑 · 신규 제보 0건 (정상)`;
    const title =
      health.crashCount24h === 0
        ? '지난 24시간 신규 제보가 없습니다.'
        : `신규 제보는 없지만 크래시 ${health.crashCount24h}건이 확인되었습니다.`;
    const lead =
      health.crashCount24h === 0
        ? '밤사이 들어온 신규 제보는 없고, 서버와 AI 기능도 이상 없이 동작했습니다.'
        : '밤사이 신규 테스터 제보는 없었으나 크래시 로그가 기록되었습니다. 아래 헬스 요약을 확인해 주세요.';

    const kpiRowHtml = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:18px;border-collapse:separate;border-spacing:6px 0;">
      <tr>
        <td class="kpi-cell" width="25%" style="padding:12px 10px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;text-align:center;">
          <div class="text-muted" style="font-size:11px;color:#71717a;margin-bottom:4px;">신규 제보</div>
          <div class="text-primary" style="font-size:20px;font-weight:700;color:#111114;font-variant-numeric:tabular-nums;">0건</div>
        </td>
        <td class="kpi-cell" width="25%" style="padding:12px 10px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;text-align:center;">
          <div class="text-muted" style="font-size:11px;color:#71717a;margin-bottom:4px;">크래시</div>
          <div style="font-size:20px;font-weight:700;color:${health.crashCount24h === 0 ? '#166534' : '#991b1b'};font-variant-numeric:tabular-nums;">${health.crashCount24h}건</div>
        </td>
        <td class="kpi-cell" width="25%" style="padding:12px 10px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;text-align:center;">
          <div class="text-muted" style="font-size:11px;color:#71717a;margin-bottom:4px;">활성 테스터</div>
          <div class="text-primary" style="font-size:20px;font-weight:700;color:#111114;font-variant-numeric:tabular-nums;">${health.activeTesters24h}명</div>
        </td>
        <td class="kpi-cell" width="25%" style="padding:12px 10px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;text-align:center;">
          <div class="text-muted" style="font-size:11px;color:#71717a;margin-bottom:4px;">AI 호출량</div>
          <div class="text-primary" style="font-size:20px;font-weight:700;color:#111114;font-variant-numeric:tabular-nums;">${health.aiUsage.totalCalls}회</div>
        </td>
      </tr>
    </table>`;

    const bodyHtml = [
      kpiRowHtml,
      `<div class="text-primary" style="font-size:14px;font-weight:700;color:#111114;margin:0 0 10px;">📊 전일 CBT 헬스 &amp; AI 비용 가드 요약</div>`,
      renderHealthSectionHtml(health),
      retentionHtml,
    ]
      .filter(Boolean)
      .join('\n');

    const html = wrapEmailHtml({ dateKst, title, lead, bodyHtml, repoUrl: safeRepoUrl });

    const textLines = [
      subject,
      '============================================================',
      title,
      lead,
      '',
      '[전일 CBT 헬스 & AI 비용 가드 요약]',
      `- 서버 상태: ${health.crashCount24h === 0 ? '정상 운영 (크래시 0건)' : `주의 필요 (크래시 ${health.crashCount24h}건)`}`,
      `- 신규 제보: 0건`,
      `- 최근 24시간 활성 테스터: ${health.activeTesters24h}명`,
      `- 전일 AI 총 호출량: ${health.aiUsage.totalCalls}회 (이용자 ${health.aiUsage.uniqueUsers}명 · 1인 평균 ${health.aiUsage.avgCallsPerUser}회)`,
      `- 가상 피팅 (vton_synthesize): ${health.aiUsage.vtonCalls}회`,
      `- 의류 분석 (garment_vision): ${health.aiUsage.visionCalls}회`,
      ...retentionTextLines,
      '',
      `CBT 이슈 목록: ${safeRepoUrl}/issues?q=is%3Aissue+label%3Acbt-feedback`,
    ];

    return { subject, html, text: textLines.join('\n') };
  }

  // Case 2: 1+ new reports -> full structured founder briefing
  const subject = `[iNVTRY CBT] ${dateKst} 오전 8시 브리핑 · 대표님 확인 ${founderCount}건 · 안티 처리 ${agentCount}건`;
  const title = `어제 들어온 CBT 제보 ${total}건을 정리했습니다.`;
  const lead =
    founderCount > 0 && agentCount > 0
      ? `대표님 판단이 필요한 ${founderCount}건과 안티가 처리했거나 바로 고칠 수 있는 ${agentCount}건으로 분류했습니다.`
      : founderCount > 0
        ? `접수된 ${founderCount}건 모두 대표님 확인이 필요한 항목입니다. 아래 순서대로 검토해 주세요.`
        : `대표님 결정이 시급한 항목은 없고, 안티 처리 대상 ${agentCount}건만 정리되었습니다.`;

  // 1. Summary KPI strip
  const summaryStripHtml = `<div class="text-primary" style="font-size:13px;font-weight:700;color:#111114;margin:0 0 10px;">한눈에 보는 요약</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:22px;border-collapse:separate;border-spacing:6px 0;">
    <tr>
      <td class="kpi-cell" width="20%" style="padding:11px 6px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;text-align:center;">
        <div class="text-muted" style="font-size:11px;color:#71717a;margin-bottom:4px;">신규 제보</div>
        <div class="text-primary" style="font-size:18px;font-weight:700;color:#111114;font-variant-numeric:tabular-nums;">${total}건</div>
      </td>
      <td class="kpi-cell" width="20%" style="padding:11px 6px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;text-align:center;">
        <div class="text-muted" style="font-size:11px;color:#71717a;margin-bottom:4px;">대표님 확인</div>
        <div style="font-size:18px;font-weight:700;color:${founderCount > 0 ? '#b91c1c' : '#111114'};font-variant-numeric:tabular-nums;">${founderCount}건</div>
      </td>
      <td class="kpi-cell" width="20%" style="padding:11px 6px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;text-align:center;">
        <div class="text-muted" style="font-size:11px;color:#71717a;margin-bottom:4px;">안티 처리·PR</div>
        <div class="text-primary" style="font-size:18px;font-weight:700;color:#111114;font-variant-numeric:tabular-nums;">${agentCount}건</div>
        <div class="text-muted" style="font-size:10px;color:#71717a;margin-top:2px;font-variant-numeric:tabular-nums;">PR ${resolvedPrItems.length}건</div>
      </td>
      <td class="kpi-cell" width="20%" style="padding:11px 6px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;text-align:center;">
        <div class="text-muted" style="font-size:11px;color:#71717a;margin-bottom:4px;">크래시</div>
        <div style="font-size:18px;font-weight:700;color:${health.crashCount24h === 0 ? '#166534' : '#991b1b'};font-variant-numeric:tabular-nums;">${health.crashCount24h}건</div>
      </td>
      <td class="kpi-cell" width="20%" style="padding:11px 6px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;text-align:center;">
        <div class="text-muted" style="font-size:11px;color:#71717a;margin-bottom:4px;">AI 호출량</div>
        <div class="text-primary" style="font-size:18px;font-weight:700;color:#111114;font-variant-numeric:tabular-nums;">${health.aiUsage.totalCalls}회</div>
      </td>
    </tr>
  </table>`;

  // 2. Founder-required section
  const founderSectionHtml = [
    `<div class="text-primary" style="font-size:15px;font-weight:700;color:#111114;margin:0 0 10px;">🔴 대표님 확인·결정 필요 항목 (${founderCount}건)</div>`,
    founderCount > 0
      ? safeFounderItems.map(renderFounderCardHtml).join('\n')
      : `<div class="item-card text-muted" style="padding:14px 16px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;font-size:13px;color:#71717a;margin-bottom:18px;">대표님 확인이 필요한 항목은 없습니다.</div>`,
  ].join('\n');

  // 3. Agent-auto / PR section
  const agentCardsHtml = [
    ...resolvedPrItems.map((item) => renderAgentCardHtml(item, true)),
    ...queuedAgentItems.map((item) => renderAgentCardHtml(item, false)),
  ].join('\n');

  const agentSectionHtml = [
    `<div class="text-primary" style="font-size:15px;font-weight:700;color:#111114;margin:20px 0 10px;">🤖 안티 처리·대기 항목 (${agentCount}건)</div>`,
    agentCount > 0
      ? agentCardsHtml
      : `<div class="item-card text-muted" style="padding:14px 16px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;font-size:13px;color:#71717a;margin-bottom:18px;">안티 자동 처리 후보 항목은 없습니다.</div>`,
  ].join('\n');

  // 4. Health & AI cost guard section
  const healthSectionHtml = [
    `<div class="text-primary" style="font-size:15px;font-weight:700;color:#111114;margin:22px 0 10px;">📊 전일 CBT 헬스 &amp; AI 비용 가드 요약</div>`,
    renderHealthSectionHtml(health),
  ].join('\n');

  const bodyHtml = [
    summaryStripHtml,
    founderSectionHtml,
    agentSectionHtml,
    healthSectionHtml,
    retentionHtml,
  ]
    .filter(Boolean)
    .join('\n');
  const html = wrapEmailHtml({ dateKst, title, lead, bodyHtml, repoUrl: safeRepoUrl });

  // Plain-text twin
  const textLines = [
    subject,
    '============================================================',
    title,
    lead,
    '',
    `[한눈에 보는 요약] 신규 ${total}건 | 대표님 확인 ${founderCount}건 | 안티 처리·PR ${agentCount}건 (PR ${resolvedPrItems.length}건) | 크래시 ${health.crashCount24h}건 | AI 호출 ${health.aiUsage.totalCalls}회`,
    '',
    `[대표님 확인·결정 필요 항목 (${founderCount}건)]`,
  ];

  if (founderCount === 0) {
    textLines.push('  - 대표님 확인이 필요한 항목은 없습니다.');
  } else {
    for (const item of safeFounderItems) {
      textLines.push(
        `  #${item.id} [${formatCategoryLabel(item.category)}] ${item.triageSummary || item.message}`
      );
      textLines.push(`    원문: ${item.message}`);
      textLines.push(
        `    환경: ${item.route || '-'} | ${item.deviceInfo || '-'} (${item.viewport || '-'}) | v${item.appVersion || '-'}`
      );
      if (item.triageRecommendation) {
        textLines.push(`    판단 포인트: ${item.triageRecommendation}`);
      }
      const plan = resolveItemPlan(item);
      if (plan) {
        if (plan.rootCauseKo) textLines.push(`    원인 추정: ${plan.rootCauseKo}`);
        if (plan.proposedFixKo) textLines.push(`    개선 방안: ${plan.proposedFixKo}`);
        plan.steps.forEach((step, idx) => {
          textLines.push(`      ${idx + 1}. ${step}`);
        });
        if (plan.files.length > 0) {
          textLines.push(`    예상 수정 파일: ${plan.files.join(', ')}`);
        }
        if (plan.deployImpactKo) textLines.push(`    배포 영향: ${plan.deployImpactKo}`);
      }
      const approval = sanitizeHttpUrl(item.approvalUrl);
      if (approval) textLines.push(`    승인 · 안티 개발·배포: ${approval}`);
      const shot = sanitizeHttpUrl(item.screenshotSignedUrl || item.screenshotUrl);
      if (shot) textLines.push(`    스크린샷(7일 만료): ${shot}`);
      const extraAttachments = sanitizeHttpUrlArray(
        item.attachmentSignedUrls || item.attachmentUrls
      );
      extraAttachments.forEach((attUrl, idx) => {
        textLines.push(`    추가 이미지 ${idx + 1} 보기: ${attUrl}`);
      });
      const issue = sanitizeHttpUrl(item.githubIssueUrl);
      if (issue) textLines.push(`    GitHub 이슈: ${issue}`);
    }
  }

  textLines.push('', `[안티 처리·대기 항목 (${agentCount}건)]`);
  if (agentCount === 0) {
    textLines.push('  - 안티 자동 처리 후보 항목은 없습니다.');
  } else {
    for (const item of resolvedPrItems) {
      textLines.push(`  #${item.id} [PR 열림 · 검증 통과] ${item.triageSummary || item.message}`);
      const extraAttachments = sanitizeHttpUrlArray(
        item.attachmentSignedUrls || item.attachmentUrls
      );
      extraAttachments.forEach((attUrl, idx) => {
        textLines.push(`    추가 이미지 ${idx + 1} 보기: ${attUrl}`);
      });
      if (item.githubPrUrl) textLines.push(`    PR 바로가기: ${item.githubPrUrl}`);
      if (item.githubIssueUrl) textLines.push(`    GitHub 이슈: ${item.githubIssueUrl}`);
    }
    for (const item of queuedAgentItems) {
      textLines.push(`  #${item.id} [이슈 등록 · 승인 대기] ${item.triageSummary || item.message}`);
      const plan = resolveItemPlan(item);
      if (plan?.proposedFixKo) {
        textLines.push(`    개선 방안: ${plan.proposedFixKo}`);
      }
      const approval = sanitizeHttpUrl(item.approvalUrl);
      if (approval) textLines.push(`    승인 · 안티 개발·배포: ${approval}`);
      const extraAttachments = sanitizeHttpUrlArray(
        item.attachmentSignedUrls || item.attachmentUrls
      );
      extraAttachments.forEach((attUrl, idx) => {
        textLines.push(`    추가 이미지 ${idx + 1} 보기: ${attUrl}`);
      });
      if (item.githubIssueUrl) textLines.push(`    GitHub 이슈: ${item.githubIssueUrl}`);
    }
  }

  textLines.push(
    '',
    '[전일 CBT 헬스 & AI 비용 가드 요약]',
    `- 서버 상태: ${health.crashCount24h === 0 ? '정상 운영 (크래시 0건)' : `주의 필요 (크래시 ${health.crashCount24h}건)`}`,
    `- 활성 테스터: ${health.activeTesters24h}명`,
    `- AI 총 호출량: ${health.aiUsage.totalCalls}회 (이용자 ${health.aiUsage.uniqueUsers}명 · 1인 평균 ${health.aiUsage.avgCallsPerUser}회)`,
    `- 가상 피팅 (vton_synthesize): ${health.aiUsage.vtonCalls}회`,
    `- 의류 분석 (garment_vision): ${health.aiUsage.visionCalls}회`,
    ...retentionTextLines
  );

  return { subject, html, text: textLines.join('\n') };
}

/**
 * Fetch helper with AbortController timeout.
 * @param {typeof fetch} fetchImpl
 * @param {string} url
 * @param {RequestInit} init
 * @param {number} [timeoutMs]
 */
async function fetchWithTimeout(fetchImpl, url, init, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Append Markdown summary to GITHUB_STEP_SUMMARY when running in GitHub Actions.
 * @param {string} markdown
 */
function appendStepSummary(markdown) {
  const summaryPath = String(process.env.GITHUB_STEP_SUMMARY || '').trim();
  if (!summaryPath) return;
  try {
    fs.appendFileSync(summaryPath, `${markdown}\n`, 'utf8');
  } catch {
    // Non-fatal in CI
  }
}

/**
 * Mark delivered report IDs with `markDigestSent: true` on the backend.
 * @param {{
 *   items: Array<Record<string, any>>,
 *   apiBaseUrl: string,
 *   batchApiToken: string,
 *   fetchImpl: typeof fetch
 * }} params
 * @returns {Promise<number>}
 */
async function markReportsDigestSent({ items, apiBaseUrl, batchApiToken, fetchImpl }) {
  if (!apiBaseUrl || !batchApiToken || items.length === 0) return 0;
  const base = apiBaseUrl.replace(/\/+$/, '');
  let markedCount = 0;

  for (const item of items) {
    if (item?.id === undefined || item?.id === null) continue;
    const endpoint = `${base}/api/admin/cbt-feedback/${encodeURIComponent(String(item.id))}/triage`;
    const body = {
      status: item.status || (item.githubPrUrl ? 'pr_opened' : 'triaged'),
      triageBucket: item.triageBucket || 'founder_required',
      triageSummary: item.triageSummary || null,
      triageRecommendation: item.triageRecommendation || null,
      ...(item.triagePlan ? { triagePlan: item.triagePlan } : {}),
      githubIssueUrl: item.githubIssueUrl || null,
      githubPrUrl: item.githubPrUrl || null,
      markDigestSent: true,
    };
    try {
      const res = await fetchWithTimeout(fetchImpl, endpoint, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${batchApiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      if (res.ok) markedCount += 1;
    } catch {
      // Continue marking remaining reports
    }
  }
  return markedCount;
}

/**
 * Load triage JSON (or accept inline `triageData`), render digest email,
 * write HTML preview if requested, deliver via Resend HTTPS API, and mark
 * included reports as `digest_sent_at` on the backend.
 *
 * @param {{
 *   inPath?: string,
 *   triageData?: Record<string, any>,
 *   outHtmlPath?: string,
 *   dryRun?: boolean,
 *   resendApiKey?: string,
 *   fromEmail?: string,
 *   toEmail?: string,
 *   apiBaseUrl?: string,
 *   batchApiToken?: string,
 *   includeRetentionSummary?: boolean,
 *   retentionSummary?: Record<string, any> | null,
 *   fetchImpl?: typeof fetch
 * }} [options]
 */
export async function sendDailyDigest(options = {}) {
  const env = process.env;
  const dryRun = Boolean(options.dryRun);
  const fetchImpl = options.fetchImpl || fetch;

  const triageData =
    options.triageData ||
    JSON.parse(fs.readFileSync(path.resolve(options.inPath || DEFAULT_IN_PATH), 'utf8'));

  if (triageData?.skipped) {
    return {
      sent: false,
      skipped: true,
      skipReason: triageData.skipReason || 'triage_batch_skipped',
      mode: triageData?.mode === 'instant' ? 'instant' : 'daily',
      subject: '',
      markedDigestCount: 0,
    };
  }

  const mode = triageData?.mode === 'instant' ? 'instant' : 'daily';
  const founderItems = Array.isArray(triageData?.founderItems) ? triageData.founderItems : [];
  const agentAutoItems = Array.isArray(triageData?.agentAutoItems) ? triageData.agentAutoItems : [];
  const prItems = Array.isArray(triageData?.prItems) ? triageData.prItems : [];

  if (mode === 'instant' && founderItems.length + agentAutoItems.length + prItems.length === 0) {
    return {
      sent: false,
      skipped: true,
      skipReason: 'instant_report_empty',
      mode,
      subject: '',
      markedDigestCount: 0,
    };
  }

  const apiBaseUrl = String(options.apiBaseUrl ?? env.CBT_API_BASE_URL ?? '').trim();
  const batchApiToken = String(options.batchApiToken ?? env.CBT_BATCH_API_TOKEN ?? '').trim();

  let retentionSummary =
    mode === 'instant' ? null : triageData?.retentionSummary || options.retentionSummary || null;
  const shouldFetchRetention =
    mode !== 'instant' &&
    (options.includeRetentionSummary === true || env.CBT_INCLUDE_RETENTION_SUMMARY === 'true');
  if (!retentionSummary && shouldFetchRetention && apiBaseUrl && batchApiToken) {
    try {
      const analyticsRes = await fetchWithTimeout(
        fetchImpl,
        `${apiBaseUrl.replace(/\/+$/, '')}/api/admin/cbt-analytics?days=30`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${batchApiToken}` },
        }
      );
      if (analyticsRes.ok) {
        const analyticsJson = await analyticsRes.json();
        if (analyticsJson?.kpis || analyticsJson?.kpi) {
          retentionSummary = analyticsJson;
        }
      }
    } catch {
      // Non-fatal: continue sending digest without retention block
    }
  }

  const rendered = renderDailyDigestEmail({
    mode,
    dateKst: triageData?.dateKst || formatKstDate(),
    founderItems,
    agentAutoItems,
    prItems,
    healthStats: triageData?.healthStats || {},
    retentionSummary,
    repoUrl: triageData?.repoUrl || DEFAULT_REPO_URL,
  });

  if (options.outHtmlPath) {
    const resolvedHtml = path.resolve(options.outHtmlPath);
    fs.mkdirSync(path.dirname(resolvedHtml), { recursive: true });
    fs.writeFileSync(resolvedHtml, rendered.html, 'utf8');
  }

  const recipients = parseRecipients(
    options.toEmail ?? env.CBT_FOUNDER_EMAIL ?? env.NOTIFY_TO_EMAIL ?? '',
    DEFAULT_FOUNDER_EMAIL
  );
  const fromEmail =
    String(options.fromEmail ?? env.RESEND_FROM_EMAIL ?? DEFAULT_FROM_EMAIL).trim() ||
    DEFAULT_FROM_EMAIL;
  const resendKey = String(options.resendApiKey ?? env.RESEND_API_KEY ?? '').trim();

  if (dryRun) {
    return {
      sent: false,
      dryRun: true,
      skipped: false,
      mode,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      recipients: recipients.map(maskEmail),
      outHtmlPath: options.outHtmlPath ? path.resolve(options.outHtmlPath) : null,
      markedDigestCount: 0,
    };
  }

  if (!resendKey) {
    return {
      sent: false,
      dryRun: false,
      skipped: true,
      skipReason: 'missing_resend_api_key',
      mode,
      subject: rendered.subject,
      recipients: recipients.map(maskEmail),
      markedDigestCount: 0,
    };
  }

  const resendRes = await fetchWithTimeout(fetchImpl, RESEND_API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: fromEmail,
      to: recipients,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    }),
  });

  if (!resendRes.ok) {
    throw new Error(`Resend API delivery failed with HTTP ${resendRes.status}`);
  }

  const includedItems = [...founderItems, ...prItems, ...agentAutoItems];
  const markBaseUrl = apiBaseUrl || 'https://ainvtry.com';

  const markedDigestCount = await markReportsDigestSent({
    items: includedItems,
    apiBaseUrl: markBaseUrl,
    batchApiToken,
    fetchImpl,
  });

  return {
    sent: true,
    dryRun: false,
    skipped: false,
    mode,
    subject: rendered.subject,
    recipients: recipients.map(maskEmail),
    markedDigestCount,
  };
}

/**
 * Parse CLI arguments for `scripts/cbt-daily-digest.mjs`.
 * @param {string[]} argv
 */
export function parseCliArgs(argv) {
  const parsed = {
    dryRun: false,
    inPath: DEFAULT_IN_PATH,
    outHtmlPath: '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      parsed.dryRun = true;
    } else if (arg === '--in' && argv[i + 1]) {
      parsed.inPath = argv[i + 1];
      i += 1;
    } else if (arg === '--out-html' && argv[i + 1]) {
      parsed.outHtmlPath = argv[i + 1];
      i += 1;
    }
  }
  return parsed;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const outcome = await sendDailyDigest({
    inPath: args.inPath,
    outHtmlPath: args.outHtmlPath || undefined,
    dryRun: args.dryRun,
    includeRetentionSummary: true,
  });
  const summaryTitle =
    outcome.mode === 'instant' ? 'CBT Instant Report Alert' : 'CBT 08:00 KST Daily Digest';
  // The log and step summary are public. An instant subject quotes the tester; a daily one holds counts only.
  const publicSubject = outcome.mode === 'instant' ? summaryTitle : outcome.subject;

  if (outcome.skipped) {
    process.stdout.write(
      `::notice::${summaryTitle} skipped cleanly (${outcome.skipReason}).\n`
    );
    appendStepSummary(
      `## ${summaryTitle} (Skipped)\n\n- **Reason:** \`${outcome.skipReason}\`\n`
    );
    return;
  }

  if (outcome.dryRun) {
    process.stdout.write(
      `[cbt-digest] DRY-RUN Subject: ${publicSubject}\n[cbt-digest] Recipients: ${outcome.recipients.length}${outcome.outHtmlPath ? ` | HTML preview: ${outcome.outHtmlPath}` : ''}\n`
    );
    appendStepSummary(
      `## ${summaryTitle} (Dry Run)\n\n- **Subject:** ${publicSubject}\n- **Recipients:** ${outcome.recipients.length}\n`
    );
    return;
  }

  process.stdout.write(
    `[cbt-digest] Sent "${publicSubject}" to ${outcome.recipients.length} recipient(s) (digest_sent marked: ${outcome.markedDigestCount})\n`
  );
  appendStepSummary(
    `## ${summaryTitle} Sent\n\n- **Subject:** ${publicSubject}\n- **Recipients:** ${outcome.recipients.length}\n- **Marked digest_sent:** ${outcome.markedDigestCount}\n`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((error) => {
    process.stderr.write(`[cbt-digest] ERROR: ${error?.code || /\bHTTP \d{3}\b/.exec(String(error?.message))?.[0] || error?.name || 'UNKNOWN'}\n`);
    process.exit(1);
  });
}

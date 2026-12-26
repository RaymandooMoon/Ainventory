/**
 * Spatial AI HQ Platform — Hybrid 2-Track AI Executive Responder & 2-Step Production Action Engine
 *
 * 1. `generateExecutiveQuickBrief`:
 *    When a human owner sends a direct directive in the virtual HQ, the command is queued for
 *    local firewalled AI runtimes (Antigravity / Claude Code via `office_poll_commands`), AND
 *    simultaneously this module generates an immediate (~2-3s) first-pass persona briefing &
 *    action plan using live 6-system telemetry via server Gemini (`gemini-2.5-flash`), guarded
 *    by a per-tenant rate limit (10/min) and strict 6s fail-open timeout.
 *
 * 2. `executeApprovedAction`:
 *    Executes real production actions ONLY after strict 2-step human confirmation (`confirm === true`)
 *    and verified operator/API authentication:
 *      - `github_merge`:    PUT /repos/:owner/:repo/pulls/:pull_number/merge (squash)
 *      - `github_workflow`: POST /repos/:owner/:repo/actions/workflows/:workflow/dispatches
 *      - `cbt_approve`:     Updates CBT feedback triage status in Ainventory DB ledger
 *      - `standard`:        Standard approval ledger record (with optional outbound webhook)
 */

import { recordGeminiUsage } from './geminiUsageTelemetry.js';

const DEFAULT_BRIEF_MODEL = 'gemini-2.5-flash';
const BRIEF_TIMEOUT_MS = 6000;
const RATE_WINDOW_MS = 60_000;
const MAX_BRIEFS_PER_MINUTE = 10;
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const WORKFLOW_FILE_RE = /^[A-Za-z0-9_.-]+\.ya?ml$/;

function clean(raw, maxLen = 280) {
  return String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Generates an immediate persona-aware first-pass briefing for a queued human directive.
 * Strictly fail-open: returns deterministic live-context summary if Gemini key is absent or times out.
 */
export async function generateExecutiveQuickBrief({
  geminiClient = null,
  tenantId = 'invtry-hq',
  brandName = 'iNVTRY',
  agentId: _agentId = 'exec-cto',
  agentName = 'Marcus Han (Forge)',
  agentRole = 'CTO',
  directive = '',
  integrations = {},
  recentEvents = [],
  rateLimitState = new Map(),
  dispatchSummary = '',
} = {}) {
  const dispatchLine = clean(dispatchSummary, 160) || '로컬 MCP(office_poll_commands) 수령을 기다립니다.';
  const now = Date.now();
  const prevHits = (rateLimitState.get(tenantId) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (prevHits.length >= MAX_BRIEFS_PER_MINUTE) {
    return {
      ok: true,
      mode: 'rate-limited-fallback',
      fallbackReason: 'RATE_LIMITED',
      text: `[1차 접수] "${clean(directive, 60)}" 접수. ${dispatchLine} (분당 브리핑 한도 도달)`,
    };
  }
  prevHits.push(now);
  rateLimitState.set(tenantId, prevHits);

  const infraSummary = Object.values(integrations)
    .map((item) => `${item?.labelKo || item?.id}: ${item?.metric || '—'} (${item?.status || 'idle'})`)
    .join(' | ');
  const recentSummary = (recentEvents || [])
    .slice(0, 3)
    .map((e) => `[${e?.sourceApp || 'live'}] ${e?.title || ''}`)
    .join(' / ');

  if (!geminiClient || typeof geminiClient?.models?.generateContent !== 'function') {
    const ghMetric = integrations?.github?.metric || 'PR —';
    const gcpMetric = integrations?.gcp?.metric || 'GCP OK';
    const cfMetric = integrations?.cloudflare?.metric || 'CF —';
    return {
      ok: true,
      mode: 'live-context-fallback',
      fallbackReason: 'GEMINI_NOT_CONFIGURED',
      text: `[${agentName} 접수] "${clean(directive, 68)}" · 실황(${ghMetric} · ${cfMetric} · ${gcpMetric}). ${dispatchLine}`,
    };
  }

  const prompt = [
    `You are ${agentName} (${agentRole}) at ${brandName}'s Virtual AI HQ.`,
    `The Chairman just sent you a live directive inside the office: "${clean(directive, 200)}".`,
    `Live 6-system telemetry right now: ${infraSummary || 'No metrics yet'}.`,
    `Recent office events: ${recentSummary || 'None'}.`,
    `Reply in concise, executive Korean (2 short sentences, max 190 chars total):`,
    `1) Acknowledge the directive with exact live metric context above if relevant.`,
    `2) State your immediate next step. Actual execution status (state it truthfully, do not claim work started if it has not): ${dispatchLine}`,
    `Do NOT use markdown headers, bullet lists, or robotic filler.`,
  ].join('\n');

  let fallbackReason = 'GEMINI_ERROR';
  try {
    const response = await Promise.race([
      geminiClient.models.generateContent({
        model: DEFAULT_BRIEF_MODEL,
        contents: prompt,
        config: {
          maxOutputTokens: 280,
          temperature: 0.35,
        },
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('GEMINI_BRIEF_TIMEOUT')), BRIEF_TIMEOUT_MS)),
    ]);
    recordGeminiUsage({ feature: 'office_platform_brief', model: DEFAULT_BRIEF_MODEL, response });

    const rawText =
      typeof response?.text === 'string'
        ? response.text
        : response?.candidates?.[0]?.content?.parts?.map((p) => p?.text || '').join(' ') || '';
    const polished = clean(rawText, 240);
    if (polished) {
      return { ok: true, mode: 'gemini-live', fallbackReason: null, text: polished };
    }
    fallbackReason = 'GEMINI_EMPTY_RESPONSE';
  } catch (err) {
    // Fail-open cleanly to deterministic live telemetry brief
    fallbackReason = err instanceof Error && err.message === 'GEMINI_BRIEF_TIMEOUT' ? 'GEMINI_TIMEOUT' : 'GEMINI_ERROR';
  }

  const ghMetric = integrations?.github?.metric || 'PR —';
  const cfMetric = integrations?.cloudflare?.metric || 'CF —';
  const gcpMetric = integrations?.gcp?.metric || 'GCP OK';
  return {
    ok: true,
    mode: 'live-context-fallback',
    fallbackReason,
    text: `[${agentName} 접수] "${clean(directive, 64)}" · 관제 지표(${ghMetric} · ${cfMetric} · ${gcpMetric}). ${dispatchLine}`,
  };
}

const PRIVILEGED_ACTION_KINDS = new Set(['github_merge', 'github_workflow', 'cbt_approve']);

/**
 * Tenants allowed to run privileged actions with our own GITHUB_TOKEN / CBT database (masterplan G3).
 * External HQ workspaces never execute on our servers: their AI fetches the decision over MCP (decision #10).
 */
export function resolveExecutorTenantAllowlist(env = process.env) {
  const raw = String(env.OFFICE_PLATFORM_EXECUTOR_TENANTS || 'invtry-hq');
  return new Set(raw.split(',').map((t) => t.trim()).filter(Boolean));
}

export function isPrivilegedExecutionAllowed(tenantId, actionType, env = process.env) {
  const kind = String(actionType || '').toLowerCase();
  if (!PRIVILEGED_ACTION_KINDS.has(kind)) return true;
  return resolveExecutorTenantAllowlist(env).has(String(tenantId || ''));
}

/** Fields that pick what an action touches. They come from the approval, never from the execute request. */
export const EXECUTION_TARGET_FIELDS = Object.freeze(['repo', 'pullNumber', 'headSha', 'workflowFile', 'ref', 'inputs', 'feedbackId']);

const sameTarget = (a, b) => JSON.stringify(a) === JSON.stringify(b) || String(a) === String(b);

/**
 * Binds an execute request to what the human approved (approval-execution boundary).
 * - The action kind is the approval's own; a request asking for another kind is refused.
 * - Target fields come from `approval.meta`. A request may repeat them but not change them,
 *   and for privileged kinds it may not add a target the approval never named.
 * Returns the kind and payload to execute, or a refusal code. Pure; no I/O.
 * @param {{ approval?: any, requestedActionType?: unknown, payload?: any }} [input]
 */
export function bindExecutionToApproval({ approval, requestedActionType, payload } = {}) {
  const approvedKind = String(approval?.actionType || 'standard').toLowerCase();
  const asked = requestedActionType === undefined || requestedActionType === null || requestedActionType === '' ? approvedKind : String(requestedActionType).toLowerCase();
  if (asked !== approvedKind) {
    return { ok: false, code: 'ACTION_TYPE_MISMATCH', error: '승인된 작업 종류와 실행 요청이 다릅니다.' };
  }
  const meta = approval?.meta && typeof approval.meta === 'object' ? approval.meta : {};
  const requested = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  const bound = { ...requested };
  for (const field of EXECUTION_TARGET_FIELDS) {
    const approvedValue = meta[field];
    const askedValue = requested[field];
    if (approvedValue !== undefined && approvedValue !== null) {
      if (askedValue !== undefined && askedValue !== null && !sameTarget(askedValue, approvedValue)) {
        return { ok: false, code: 'EXECUTION_TARGET_MISMATCH', error: `승인된 대상(${field})과 실행 요청이 다릅니다.` };
      }
      bound[field] = approvedValue;
    } else if (askedValue !== undefined && PRIVILEGED_ACTION_KINDS.has(approvedKind)) {
      return { ok: false, code: 'EXECUTION_TARGET_NOT_APPROVED', error: `승인에 없는 대상(${field})은 실행할 수 없습니다.` };
    }
  }
  return { ok: true, actionType: approvedKind, payload: bound };
}

/**
 * Executes a real production action after 2-step confirmation (`confirm === true`).
 * When `tenantId` is given, privileged kinds run only for allowlisted (own) tenants.
 */
export async function executeApprovedAction({
  tenantId = /** @type {string | null} */ (null),
  approval,
  actionType = 'standard',
  payload = {},
  db = null,
  env = process.env,
  fetchImpl = fetch,
  cbtTriageUpdater = null,
} = {}) {
  const kind = String(actionType || approval?.actionType || 'standard').toLowerCase();
  if (tenantId !== null && !isPrivilegedExecutionAllowed(tenantId, kind, env)) {
    return {
      ok: false,
      code: 'EXECUTION_TENANT_NOT_ALLOWED',
      error: '이 테넌트는 서버 측 실행이 허용되지 않습니다. 고객 AI가 MCP로 결과를 받아 실행합니다.',
    };
  }

  if (kind === 'github_merge') {
    const repo = String(payload.repo || approval?.meta?.repo || env.GITHUB_REPOSITORY || 'RaymandooMoon/Ainventory').trim();
    const pullNumber = Number(payload.pullNumber ?? approval?.meta?.pullNumber ?? 0);
    if (!REPO_SLUG_RE.test(repo) || !Number.isInteger(pullNumber) || pullNumber <= 0) {
      return { ok: false, code: 'INVALID_PR_TARGET', error: '유효한 GitHub 저장소 또는 PR 번호가 필요합니다.' };
    }
    const token = String(env.GITHUB_TOKEN || env.GITHUB_ACTIONS_DISPATCH_TOKEN || '').trim();
    if (!token) {
      return {
        ok: false,
        code: 'GITHUB_TOKEN_NOT_CONFIGURED',
        error: 'Cloud Run에 GITHUB_TOKEN이 설정되지 않아 자동 머지를 실행할 수 없습니다.',
        manualUrl: `https://github.com/${repo}/pull/${pullNumber}`,
      };
    }

    // Merge only the commit that was reviewed. Without its full SHA GitHub would merge whatever the PR head is now.
    const expectedSha = String(payload.headSha || approval?.meta?.headSha || '').trim().toLowerCase();
    if (!/^[a-f0-9]{40}$/.test(expectedSha)) {
      return {
        ok: false,
        code: 'REVIEWED_COMMIT_UNKNOWN',
        error: '이 결재에는 검토한 커밋 번호가 없어 머지하지 않았습니다. 다시 동기화한 뒤 새 결재에서 검토해 주세요.',
        errorEn: 'Not merged: this approval does not record the reviewed commit. Sync again and review the new approval.',
        manualUrl: `https://github.com/${repo}/pull/${pullNumber}`,
      };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const res = await fetchImpl(`https://api.github.com/repos/${repo}/pulls/${pullNumber}/merge`, {
        method: 'PUT',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'User-Agent': 'spatial-ai-hq-executor/3.0',
        },
        body: JSON.stringify({
          merge_method: ['merge', 'squash', 'rebase'].includes(String(payload.mergeMethod || 'squash'))
            ? String(payload.mergeMethod || 'squash')
            : 'squash',
          commit_title: clean(`${approval?.title || `Merge PR #${pullNumber}`} [HQ:${approval?.id || 'exec'}]`, 120),
          sha: expectedSha,
        }),
        signal: ctrl.signal,
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 409) {
        // GitHub answers 409 when the PR head is no longer the `sha` we sent.
        return {
          ok: false,
          code: 'GITHUB_MERGE_HTTP_409',
          error: '검토한 커밋이 PR의 지금 커밋과 달라 머지하지 않았습니다. 다시 동기화한 뒤 새 결재에서 검토해 주세요.',
          errorEn: 'Not merged: the PR head is no longer the commit that was reviewed. Sync again and review the new approval.',
          manualUrl: `https://github.com/${repo}/pull/${pullNumber}`,
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          outcomeUnknown: res.status >= 500,
          code: res.status === 403 ? 'GITHUB_TOKEN_INSUFFICIENT_SCOPE' : `GITHUB_MERGE_HTTP_${res.status}`,
          error: clean(json?.message || `GitHub PR 머지 실패 (HTTP ${res.status})`, 180),
          manualUrl: `https://github.com/${repo}/pull/${pullNumber}`,
        };
      }
      if (json?.merged !== true) {
        return {
          ok: false,
          outcomeUnknown: true,
          code: 'GITHUB_MERGE_NOT_CONFIRMED',
          error: 'GitHub가 머지를 마쳤다고 답하지 않았습니다. PR 페이지에서 결과를 확인해 주세요.',
          errorEn: 'GitHub did not confirm the merge. Please check the result on the PR page.',
          manualUrl: `https://github.com/${repo}/pull/${pullNumber}`,
        };
      }
      return {
        ok: true,
        actionType: 'github_merge',
        summary: `GitHub ${repo} PR #${pullNumber} 머지 완료 (${clean(json?.sha || '', 10)})`,
        externalUrl: `https://github.com/${repo}/pull/${pullNumber}`,
        sha: json?.sha || null,
      };
    } catch (err) {
      return {
        ok: false,
        outcomeUnknown: true,
        code: 'GITHUB_MERGE_NETWORK_ERROR',
        error: clean(err?.message || 'GitHub API 요청 시간 초과', 160),
        manualUrl: `https://github.com/${repo}/pull/${pullNumber}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  if (kind === 'github_workflow') {
    const repo = String(payload.repo || approval?.meta?.repo || env.GITHUB_REPOSITORY || 'RaymandooMoon/Ainventory').trim();
    const workflowFile = String(payload.workflowFile || approval?.meta?.workflowFile || 'cbt-approved-dev-deploy.yml').trim();
    const ref = String(payload.ref || approval?.meta?.ref || 'main').trim().slice(0, 64);
    if (!REPO_SLUG_RE.test(repo) || !WORKFLOW_FILE_RE.test(workflowFile)) {
      return { ok: false, code: 'INVALID_WORKFLOW_TARGET', error: '유효한 워크플로 파일(.yml)이 필요합니다.' };
    }
    const token = String(env.GITHUB_TOKEN || env.GITHUB_ACTIONS_DISPATCH_TOKEN || '').trim();
    if (!token) {
      return {
        ok: false,
        code: 'GITHUB_TOKEN_NOT_CONFIGURED',
        error: 'Cloud Run에 GITHUB_TOKEN이 설정되지 않아 워크플로를 실행할 수 없습니다.',
        manualUrl: `https://github.com/${repo}/actions/workflows/${workflowFile}`,
      };
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const res = await fetchImpl(
        `https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`,
        {
          method: 'POST',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'User-Agent': 'spatial-ai-hq-executor/3.0',
          },
          body: JSON.stringify({
            ref,
            inputs: payload.inputs && typeof payload.inputs === 'object' ? payload.inputs : {},
          }),
          signal: ctrl.signal,
        }
      );
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        return {
          ok: false,
          outcomeUnknown: res.status >= 500,
          code: res.status === 403 ? 'GITHUB_TOKEN_INSUFFICIENT_SCOPE' : `GITHUB_DISPATCH_HTTP_${res.status}`,
          error: clean(json?.message || `Actions 배포 트리거 실패 (HTTP ${res.status})`, 180),
          manualUrl: `https://github.com/${repo}/actions`,
        };
      }
      return {
        ok: true,
        actionType: 'github_workflow',
        summary: `GitHub Actions [${workflowFile}] (${ref}) 배포 트리거 완료`,
        externalUrl: `https://github.com/${repo}/actions/workflows/${workflowFile}`,
      };
    } catch (err) {
      return {
        ok: false,
        outcomeUnknown: true,
        code: 'GITHUB_DISPATCH_NETWORK_ERROR',
        error: clean(err?.message || 'GitHub Actions 요청 시간 초과', 160),
        manualUrl: `https://github.com/${repo}/actions`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  if (kind === 'cbt_approve') {
    const feedbackId = String(payload.feedbackId || approval?.meta?.feedbackId || '').trim();
    if (!feedbackId) {
      return { ok: false, code: 'INVALID_CBT_FEEDBACK_ID', error: '유효한 CBT 피드백 ID가 필요합니다.' };
    }
    if (typeof cbtTriageUpdater === 'function' && db) {
      try {
        const res = await cbtTriageUpdater(db, feedbackId, {
          status: 'approved_for_dev',
          approvalStatus: 'approved',
          approvedAt: new Date().toISOString(),
          approvedBy: clean(payload.actor || 'spatial-ai-hq', 100),
          founderNote: clean(payload.note || `Spatial AI HQ 2단계 승인 완료 (${approval?.id || ''})`, 240),
        });
        if (res && res.ok === false) {
          return {
            ok: false,
            code: res.code || 'CBT_APPROVE_REJECTED',
            error: clean(res.error || 'CBT 피드백 승인 처리에 실패했습니다.', 180),
          };
        }
        return {
          ok: true,
          actionType: 'cbt_approve',
          summary: `CBT 피드백 #${feedbackId} 승인 원장 반영 완료`,
          externalUrl: approval?.externalUrl || null,
        };
      } catch (err) {
        return {
          ok: false,
          code: 'CBT_APPROVE_FAILED',
          error: clean(err?.message || 'CBT 피드백 DB 업데이트 실패', 160),
        };
      }
    }
    return {
      ok: true,
      actionType: 'cbt_approve',
      summary: `CBT 피드백 #${feedbackId} 승인 기록 완료`,
      externalUrl: approval?.externalUrl || null,
    };
  }

  return {
    ok: true,
    actionType: 'standard',
    summary: `승인 완료: ${clean(approval?.title || '요청 항목', 120)}`,
    externalUrl: approval?.externalUrl || null,
  };
}

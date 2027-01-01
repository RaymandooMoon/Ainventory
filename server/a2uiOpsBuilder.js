/**
 * server/a2uiOpsBuilder.js
 * ---------------------------------------------------------------------------
 * Wave 2 — Server-side A2UI 1.0 surface builders for operational consoles:
 *   1. `/dev` AIN Talk (`UPM-OPS-05`): inline executive KPI strips, CISA Tier-2
 *      1-click directive approval cards, actor focus buttons, and quick follow-ups.
 *      Strictly enforces CISA Tier-1 investor-protection masking (never leaks
 *      private rooms, raw KRW financials, directive approval buttons, or secret
 *      statuses when unauthenticated).
 *   2. `/admin` CBT Triage (`UPM-OPS-04`): structured improvement plan
 *      `ApprovalActionCard` + `ChecklistGroup` + risk/file/ETA metric strip.
 *   3. `/admin` CBT Analytics (`UPM-OPS-04`): deterministic zero-LLM-cost AI
 *      diagnostic brief surfacing the largest funnel drop-off and D7 retention.
 */

import { normalizeImprovementPlan } from './cbtFeedbackService.js';

export const A2UI_OPS_PROTOCOL_VERSION = '1.0';
export const A2UI_OPS_CATALOG_ID = 'https://ainvtry.com/a2ui/v1_0/catalogs/atelier/catalog.json';

const PRIVATE_ROOMS = new Set(['finance', 'audit', 'ceo-dm']);
const SAFE_GITHUB_HOST = 'github.com';
const ALLOWED_GITHUB_REPO_PREFIX = '/raymandoomoon/ainventory/';
const FORBIDDEN_TIER1_COMPONENTS = new Set(['ApprovalActionCard', 'ChoicePicker']);
const FORBIDDEN_TIER1_KEYS = new Set(['directiveId', 'approval', 'approvalStatus', 'secretsReadiness']);
const RAW_CURRENCY_OR_SECRET_RE =
  /(?:[₩￦]\s*[\d,]+(?:\.\d+)?|KRW\s*[\d,]+(?:\.\d+)?|(?<![0-9])\d[\d,]*(?:\.\d+)?\s*(?:[십백천만억조]\s*)*원|(?:\$|USD\s*)\d[\d,]*(?:\.\d+)?|(?<![0-9])\d[\d,]*(?:\.\d+)?\s*(?:달러|USD\b)|#\d{1,7}\b|Bearer\s+\S+|\b(?:sk|pk|re|ghp|gho|ghu|ghs|AIza)[A-Za-z0-9_-]{4,}|\/(?:home|Users|var|etc|opt)\/[^\s"'<>]+|API_KEY|SECRET|TOKEN|PRIVATE_KEY|PASSWORD|CREDENTIAL|secretsReadiness)/i;

/**
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
function sanitizeSafeGithubUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1024) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname.toLowerCase() !== SAFE_GITHUB_HOST ||
      parsed.username ||
      parsed.password ||
      (parsed.port && parsed.port !== '443')
    ) {
      return null;
    }
    if (!parsed.pathname.toLowerCase().startsWith(ALLOWED_GITHUB_REPO_PREFIX)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * @param {unknown} raw
 * @param {number} [maxLen]
 * @returns {string}
 */
function cleanText(raw, maxLen = 280) {
  return String(raw ?? '')
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * @param {string} raw
 * @returns {string}
 */
function sanitizeSurfaceId(raw) {
  const cleaned = String(raw || '')
    .replace(/[^A-Za-z0-9_.-]/g, '_')
    .slice(0, 56);
  return /^[A-Za-z_]/.test(cleaned) ? cleaned : `ops_${cleaned || 'surface'}`;
}

/**
 * Parses bilingual `KO:` / `EN:` Gemini replies cleanly into separate Korean & English strings.
 *
 * @param {string} rawGenerated
 * @param {{ fallbackKo: string, fallbackEn: string }} fallbacks
 * @returns {{ replyKo: string, replyEn: string }}
 */
export function splitBilingualExecutiveReply(rawGenerated, { fallbackKo, fallbackEn }) {
  const text = String(rawGenerated || '').trim();
  if (!text) return { replyKo: fallbackKo, replyEn: fallbackEn };

  const koMatch = text.match(/(?:^|\n)\s*KO\s*:\s*([\s\S]*?)(?=\n\s*EN\s*:|$)/i);
  const enMatch = text.match(/(?:^|\n)\s*EN\s*:\s*([\s\S]*?)$/i);
  if (koMatch && enMatch) {
    const ko = cleanText(koMatch[1], 760);
    const en = cleanText(enMatch[1], 760);
    if (ko && en) return { replyKo: ko, replyEn: en };
  }

  const single = cleanText(text, 760);
  const hasHangul = /[\uac00-\ud7a3]/.test(single);
  if (hasHangul) {
    return { replyKo: single, replyEn: fallbackEn };
  }
  return { replyKo: fallbackKo, replyEn: single };
}

/**
 * Builds validated A2UI 1.0 messages for an AIN Talk employee reply.
 * Enforces strict CISA Tier-1 masking: unauthenticated or private-masked views
 * never receive `ApprovalActionCard`, directive IDs, or raw KRW numbers.
 *
 * @param {{
 *   roomId?: string,
 *   responder?: { id?: string, name?: string, roleKo?: string },
 *   directiveId?: number | null,
 *   rawBody?: string,
 *   replyKo?: string,
 *   replyEn?: string,
 *   accessTier?: 'chairman' | 'public_investor',
 *   approvalStatus?: string | null,
 *   isPrivate?: boolean,
 *   lang?: 'ko' | 'en',
 *   publicChecksCount?: number | null,
 *   publicSuiteCount?: number | null,
 * }} params
 * @returns {Array<Record<string, any>>}
 */
export function buildAinTalkA2uiMessages({
  roomId = 'all-hands',
  responder = { id: 'exec-ceo', name: 'Anchor', roleKo: 'CEO' },
  directiveId = null,
  rawBody = '',
  accessTier = 'public_investor',
  approvalStatus = 'pending',
  isPrivate = false,
  lang = 'ko',
  publicChecksCount = null,
  publicSuiteCount = null,
}) {
  const isKo = lang !== 'en';
  const isChairman = accessTier === 'chairman';
  const room = String(roomId || 'all-hands').trim();
  const actorId = cleanText(responder?.id || 'exec-ceo', 40) || 'exec-ceo';
  const actorName = cleanText(responder?.name || 'Anchor', 32) || 'Anchor';
  const safeId = sanitizeSurfaceId(
    `aintalk_${room}_${isChairman && directiveId ? directiveId : 'public'}`
  );

  // CISA Tier-1 Fail-Closed Guard: private rooms never emit any A2UI payload publicly
  if (!isChairman && (isPrivate || PRIVATE_ROOMS.has(room))) {
    return [];
  }

  /** @type {Array<Record<string, any>>} */
  const components = [];
  /** @type {string[]} */
  const rootChildren = [];
  /** @type {Record<string, any>} */
  const dataModel = {
    roomId: room,
    actorId,
    tier: isChairman ? 'chairman' : 'public_investor',
  };

  if (!isChairman) {
    // Tier-1 Public Investor Showcase: strictly non-sensitive aggregate metrics + office floor focus
    const checksNum = Number(publicChecksCount);
    const suiteNum = Number(publicSuiteCount);
    dataModel.publicMetrics = [
      {
        label: isKo ? '자동 검증 통과' : 'Automated Checks',
        value: Number.isFinite(checksNum) && checksNum > 0 ? `${checksNum}` : '–',
      },
      {
        label: isKo ? '테스트 스위트' : 'Test Suites',
        value: Number.isFinite(suiteNum) && suiteNum > 0 ? `${suiteNum}` : '–',
      },
      {
        label: isKo ? '프라이버시 업로드' : 'Biometric Upload',
        value: '0 B',
      },
    ];
    components.push({
      id: 'tier1_metrics',
      component: 'AtelierMetricStrip',
      metrics: { '@path': '/publicMetrics' },
    });
    rootChildren.push('tier1_metrics');

    components.push({
      id: 'focus_actor_btn',
      component: 'Button',
      variant: 'secondary',
      actionName: 'focusDevHqActor',
      label: isKo ? '사옥에서 바로 보기' : 'Focus in Office',
      payload: { actorId, actorName },
    });
    rootChildren.push('focus_actor_btn');
  } else {
    // Tier-2 Chairman Authenticated Mode
    const queryLower = String(rawBody || '').toLowerCase();
    const isFinanceTopic =
      room === 'finance' || /(마진|원가|비용|수익|매출|margin|cost|uscpa|unit)/i.test(queryLower);
    const isAuditTopic =
      room === 'audit' || /(감사|보안|cisa|권한|audit|security|kudos)/i.test(queryLower);

    if (isFinanceTopic) {
      dataModel.financeMetrics = [
        { label: isKo ? 'USCPA 마진 방어선' : 'USCPA Margin Guard', value: isKo ? '확인 전' : 'Not checked' },
        { label: isKo ? '요금제 목표 마진' : 'Target Gross Margin', value: '–' },
        { label: isKo ? '단위 원가 상태' : 'Unit Cost Status', value: isKo ? '확인 전' : 'Not checked' },
      ];
      components.push({
        id: 'finance_metrics',
        component: 'AtelierMetricStrip',
        metrics: { '@path': '/financeMetrics' },
      });
      rootChildren.push('finance_metrics');
    } else if (isAuditTopic) {
      dataModel.auditMetrics = [
        { label: isKo ? '보안 계층' : 'Security Tier', value: 'CISA Tier-2' },
        { label: isKo ? '직무 분리 (SoD)' : 'SoD Status', value: isKo ? '확인 전' : 'Not checked' },
        { label: isKo ? '이사회 의결권' : 'Council Weight', value: '–' },
      ];
      components.push({
        id: 'audit_metrics',
        component: 'AtelierMetricStrip',
        metrics: { '@path': '/auditMetrics' },
      });
      rootChildren.push('audit_metrics');
    }

    const numericDirectiveId = Number(directiveId || 0);
    if (Number.isInteger(numericDirectiveId) && numericDirectiveId > 0) {
      const normalizedStatus = cleanText(approvalStatus || 'pending', 32).toLowerCase();
      const summaryPreview = cleanText(rawBody, 140) || (isKo ? '의장님 실행 지시' : 'Chairman directive');
      dataModel.approval = {
        directiveId: String(numericDirectiveId),
        approvalTarget: 'ain_talk',
        title: isKo
          ? `지시 #${numericDirectiveId} 승인 대기`
          : `Directive #${numericDirectiveId} Pending`,
        summary: summaryPreview,
        approvalStatus: normalizedStatus,
        badge: isKo ? `${actorName} 담당` : `Lead: ${actorName}`,
      };
      components.push({
        id: 'directive_approval',
        component: 'ApprovalActionCard',
        directiveId: { '@path': '/approval/directiveId' },
        approvalTarget: 'ain_talk',
        title: { '@path': '/approval/title' },
        badge: { '@path': '/approval/badge' },
        summary: { '@path': '/approval/summary' },
        approvalStatus: { '@path': '/approval/approvalStatus' },
        approveLabel: isKo ? '자동 배포 승인' : 'Approve & Deploy',
        prOnlyLabel: isKo ? 'PR만 생성' : 'PR Only',
        showReject: false,
      });
      rootChildren.push('directive_approval');
    }

    dataModel.followUpChoices = [
      {
        id: 'check_tests',
        label: isKo ? '테스트 기준 확인' : 'Check test criteria',
        prompt: isKo
          ? `@${actorName} 검증 기준과 테스트 범위를 간단히 요약해 주세요.`
          : `@${actorName} Summarize the verification criteria and test scope.`,
      },
      {
        id: 'status_eta',
        label: isKo ? '진행 일정 확인' : 'Check timeline',
        prompt: isKo
          ? `@${actorName} 예상 작업 단계와 리스크를 알려주세요.`
          : `@${actorName} Share the execution steps and key risks.`,
      },
    ];
    components.push({
      id: 'followup_choices',
      component: 'ChoicePicker',
      options: { '@path': '/followUpChoices' },
    });
    rootChildren.push('followup_choices');

    components.push({
      id: 'focus_actor_btn',
      component: 'Button',
      variant: 'secondary',
      actionName: 'focusDevHqActor',
      label: isKo ? '사옥에서 바로 보기' : 'Focus in Office',
      payload: { actorId, actorName },
    });
    rootChildren.push('focus_actor_btn');
  }

  components.unshift({
    id: 'root',
    component: 'Column',
    gap: 'sm',
    children: rootChildren,
  });

  return [
    {
      version: A2UI_OPS_PROTOCOL_VERSION,
      createSurface: {
        surfaceId: safeId,
        catalogId: A2UI_OPS_CATALOG_ID,
        sendDataModel: false,
        components,
        dataModel,
      },
    },
  ];
}

/**
 * Recursively checks if an object contains forbidden Tier-1 keys, raw currency,
 * or secret patterns. Fails CLOSED (`true`) if nesting depth exceeds 8.
 *
 * @param {unknown} value
 * @param {number} [depth]
 * @returns {boolean}
 */
function containsTier1ForbiddenContent(value, depth = 0) {
  if (depth > 8) return true;
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return RAW_CURRENCY_OR_SECRET_RE.test(value);
  if (Array.isArray(value)) {
    return value.some((item) => containsTier1ForbiddenContent(item, depth + 1));
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_TIER1_KEYS.has(k) || RAW_CURRENCY_OR_SECRET_RE.test(k)) return true;
      if (containsTier1ForbiddenContent(v, depth + 1)) return true;
    }
  }
  return false;
}

/**
 * Scrubs raw currency figures (KRW/원/만원/억원/USD), secret/token prefixes,
 * internal file paths, and directive numbers from Tier-1 `/dev` public text.
 *
 * @param {unknown} rawText
 * @returns {string}
 */
export function scrubTier1PublicText(rawText) {
  return String(rawText ?? '')
    .replace(/[₩￦]\s*[\d,]+(?:\.\d+)?/g, '[비공개 금액]')
    .replace(/\bKRW\s*[\d,]+(?:\.\d+)?/gi, '[redacted]')
    .replace(/(?<![0-9])\d[\d,]*(?:\.\d+)?\s*(?:[십백천만억조]\s*)*원/g, '[비공개 금액]')
    .replace(/(?:\$|USD\s*)\d[\d,]*(?:\.\d+)?/gi, '[redacted]')
    .replace(/(?<![0-9])\d[\d,]*(?:\.\d+)?\s*(?:달러|USD\b)/gi, '[redacted]')
    .replace(/#\d{1,7}\b/g, '#[redacted]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\b(?:sk|pk|re|ghp|gho|ghu|ghs|AIza)[A-Za-z0-9_-]{4,}/g, '[redacted]')
    .replace(/\/(?:home|Users|var|etc|opt)\/[^\s"'<>]+/g, '[path]')
    .replace(/\b(?:API_KEY|SECRET|TOKEN|PRIVATE_KEY|PASSWORD|CREDENTIAL|secretsReadiness)[A-Za-z0-9_=-]*/gi, '[redacted]');
}

/**
 * Read-time CISA Tier-1 fail-closed sanitizer for persisted `a2ui_messages_json`.
 * Strips any non-public surface, Tier-2 approval/choice cards, private-room surfaces,
 * forbidden keys (`directiveId`, `approval`), or raw KRW/secret data anywhere in the
 * envelope when serving unauthenticated `/dev` callers.
 *
 * @param {unknown} rawMessages
 * @param {{ authenticated: boolean, isPrivate?: boolean, roomId?: string, directiveStatus?: string | null }} options
 * @returns {Array<Record<string, any>>}
 */
export function sanitizeAinTalkA2uiForTier(
  rawMessages,
  { authenticated, isPrivate = false, roomId = 'all-hands', directiveStatus = null }
) {
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) return [];
  if (!authenticated && (isPrivate || PRIVATE_ROOMS.has(String(roomId || '')))) {
    return [];
  }

  /** @type {Array<Record<string, any>>} */
  const out = [];
  for (const msg of rawMessages) {
    if (!msg || typeof msg !== 'object') continue;
    if (msg.version !== A2UI_OPS_PROTOCOL_VERSION) continue;
    const cs = msg.createSurface;
    if (!cs || typeof cs !== 'object') continue;
    if (cs.catalogId !== A2UI_OPS_CATALOG_ID) continue;

    if (!authenticated) {
      if (cs.dataModel?.tier !== 'public_investor') continue;
      const comps = Array.isArray(cs.components) ? cs.components : [];
      if (comps.some((c) => FORBIDDEN_TIER1_COMPONENTS.has(String(c?.component || '')))) {
        continue;
      }
      if (containsTier1ForbiddenContent(msg, 0)) continue;
      out.push(msg);
      continue;
    }

    // Authenticated Tier-2: reflect latest directive run status dynamically if present
    if (directiveStatus && cs.dataModel && typeof cs.dataModel === 'object' && cs.dataModel.approval) {
      out.push({
        ...msg,
        createSurface: {
          ...cs,
          dataModel: {
            ...cs.dataModel,
            approval: {
              ...cs.dataModel.approval,
              approvalStatus: cleanText(directiveStatus, 32).toLowerCase(),
            },
          },
        },
      });
    } else {
      out.push(msg);
    }
  }
  return out;
}

/**
 * Synthesizes a structured fallback improvement plan when a CBT report has not
 * yet gone through the daily triage batch, ensuring deterministic zero-failure A2UI triage.
 *
 * @param {Record<string, any>} report
 * @returns {{
 *   rootCauseKo: string,
 *   proposedFixKo: string,
 *   implementationSteps: string[],
 *   targetFiles: string[],
 *   deployImpactKo: string,
 *   riskLevel: 'low' | 'medium' | 'high',
 * }}
 */
export function resolveOrSynthesizeCbtPlan(report) {
  const existing = normalizeImprovementPlan(
    report?.triage_plan || report?.triagePlan || report?.triage_plan_json
  );
  if (existing) return existing;

  const category = String(report?.category || 'bug').trim().toLowerCase();
  const severity = String(report?.severity || 'normal').trim().toLowerCase();
  const route = cleanText(report?.route || '/app', 80);
  const msgSnippet = cleanText(report?.message || '', 140);

  const isCrash = category === 'crash' || severity === 'p0_crash';
  const riskLevel = isCrash ? 'high' : category === 'improvement' ? 'low' : 'medium';
  const targetFiles = route.startsWith('/dev')
    ? ['src/dev-hq/DevHqApp.tsx']
    : route.startsWith('/admin')
      ? ['src/components/AdminManagementView.jsx']
      : ['src/App.jsx'];

  return {
    rootCauseKo: cleanText(
      report?.triage_summary ||
        `${route} 화면에서 접수된 ${isCrash ? '긴급 오류' : '사용자 불편'} 재현 조건 점검이 필요합니다 (${msgSnippet || '상세 로그 확인'}).`,
      400
    ),
    proposedFixKo: cleanText(
      report?.triage_recommendation ||
        `${route} 경로의 예외 경계와 입력 검증을 보강하고 회귀 테스트를 추가합니다.`,
      400
    ),
    implementationSteps: [
      `${route} 재현 케이스 및 콘솔 오류 원인 확인`,
      '예외 처리 및 상태 복구 가드 보강',
      '단위·E2E 회귀 테스트 추가 및 npm run verify 통과 확인',
    ],
    targetFiles,
    deployImpactKo: isCrash
      ? '긴급 안정화 패치 — 검증 통과 후 즉시 배포 권장'
      : '국소 UI/로직 개선 — 기존 데이터 영향 없음',
    riskLevel,
  };
}

/**
 * Builds Variant A A2UI 1.0 triage surface for a single `/admin` CBT feedback report
 * (`ApprovalActionCard` + 3-cell `AtelierMetricStrip` + interactive `ChecklistGroup`).
 *
 * @param {{ report: Record<string, any>, lang?: 'ko' | 'en' }} params
 * @returns {{
 *   plan: ReturnType<typeof resolveOrSynthesizeCbtPlan>,
 *   a2uiMessages: Array<Record<string, any>>,
 * }}
 */
export function buildCbtFeedbackTriageA2uiMessages({ report, lang = 'ko' }) {
  const isKo = lang !== 'en';
  const reportId = Number(report?.id || 0);
  const plan = resolveOrSynthesizeCbtPlan(report);
  const approvalStatus = cleanText(report?.approval_status || report?.approvalStatus || 'pending', 32).toLowerCase();
  const runUrl = sanitizeSafeGithubUrl(report?.workflow_run_url || report?.workflowRunUrl);

  const riskLabel =
    plan.riskLevel === 'low'
      ? isKo
        ? '낮음'
        : 'Low'
      : plan.riskLevel === 'high'
        ? isKo
          ? '높음'
          : 'High'
        : isKo
          ? '보통'
          : 'Medium';

  const fileCount = Array.isArray(plan.targetFiles) ? plan.targetFiles.length : 0;
  const estMinutes = plan.riskLevel === 'high' ? 8 : plan.riskLevel === 'medium' ? 5 : 3;

  const titleByStatus =
    approvalStatus === 'deployed'
      ? isKo
        ? '개선 방안 · 배포 완료'
        : 'Proposed Fix · Deployed'
      : approvalStatus === 'running'
        ? isKo
          ? '개선 방안 · 개발 검증 중'
          : 'Proposed Fix · Running'
        : approvalStatus === 'approved'
          ? isKo
            ? '개선 방안 · 승인 완료'
            : 'Proposed Fix · Approved'
          : approvalStatus === 'rejected'
            ? isKo
              ? '개선 방안 · 보류됨'
              : 'Proposed Fix · Held'
            : isKo
              ? '개선 방안 · 승인 대기'
              : 'Proposed Fix · Pending Approval';

  const metrics = [
    { label: isKo ? '리스크' : 'Risk', value: riskLabel, tone: plan.riskLevel },
    { label: isKo ? '수정 파일' : 'Target Files', value: isKo ? `${fileCount || 1}개` : `${fileCount || 1}` },
    { label: isKo ? '예상 소요' : 'Est. Time', value: isKo ? `${estMinutes}분` : `${estMinutes}m` },
  ];

  const details = [];
  if (plan.rootCauseKo) {
    details.push({ label: isKo ? '원인' : 'Cause', value: plan.rootCauseKo });
  }
  if (plan.proposedFixKo) {
    details.push({ label: isKo ? '조치' : 'Plan', value: plan.proposedFixKo });
  }

  const checklistItems = (plan.implementationSteps || []).slice(0, 4).map((step, idx) => ({
    key: `cbt_${reportId}_step_${idx}`,
    label: cleanText(step, 200),
    checked: approvalStatus === 'deployed',
  }));

  /** @type {string[]} */
  const approvalChildren = [];
  /** @type {Array<Record<string, any>>} */
  const components = [
    {
      id: 'root',
      component: 'Column',
      gap: 'sm',
      children: ['cbt_approval_card'],
    },
    {
      id: 'cbt_approval_card',
      component: 'ApprovalActionCard',
      directiveId: String(reportId),
      approvalTarget: 'cbt_feedback',
      title: { '@path': '/triage/title' },
      badge: { '@path': '/triage/badge' },
      riskLevel: plan.riskLevel,
      approvalStatus,
      metrics: { '@path': '/triage/metrics' },
      details: { '@path': '/triage/details' },
      targetFiles: { '@path': '/triage/targetFiles' },
      children: approvalChildren,
      approveLabel: isKo ? '승인 · 자동 배포' : 'Approve · Auto Deploy',
      prOnlyLabel: isKo ? '승인 · PR만 생성' : 'Approve · PR Only',
      rejectLabel: isKo ? '보류' : 'Hold',
      showReject: true,
      ...(runUrl ? { runUrl } : {}),
    },
  ];

  if (checklistItems.length > 0) {
    components.push({
      id: 'cbt_steps_checklist',
      component: 'ChecklistGroup',
      compact: true,
      items: { '@path': '/triage/steps' },
    });
    approvalChildren.push('cbt_steps_checklist');
  }

  const surfaceId = sanitizeSurfaceId(`cbt_approval_${reportId || 'draft'}`);
  return {
    plan,
    a2uiMessages: [
      {
        version: A2UI_OPS_PROTOCOL_VERSION,
        createSurface: {
          surfaceId,
          catalogId: A2UI_OPS_CATALOG_ID,
          sendDataModel: false,
          components,
          dataModel: {
            triage: {
              reportId,
              title: titleByStatus,
              badge: isKo ? 'AI 진단' : 'AI Plan',
              metrics,
              details,
              targetFiles: plan.targetFiles || [],
              steps: checklistItems,
            },
          },
        },
      },
    ],
  };
}

/**
 * Deterministic zero-LLM-cost AI Diagnostic Brief for `/admin` CBT Analytics (`UPM-OPS-04`).
 * Identifies the sharpest adjacent funnel drop-off and D7 retention status.
 *
 * @param {{
 *   report: {
 *     kpis?: { totalRegisteredUsers?: number, activeUsers7d?: number, d7RetentionPct?: number | null, avgWardrobeItems?: number },
 *     funnel?: Array<{ key: string, labelKo: string, labelEn: string, count: number, pct: number }>,
 *   },
 *   pendingApprovalCount?: number,
 *   lang?: 'ko' | 'en',
 * }} params
 * @returns {Array<Record<string, any>>}
 */
export function buildCbtAnalyticsDiagnosticA2uiMessages({
  report,
  pendingApprovalCount = 0,
  lang = 'ko',
}) {
  const isKo = lang !== 'en';
  const kpis = report?.kpis || {};
  const funnel = Array.isArray(report?.funnel) ? report.funnel : [];
  const totalUsers = Number(kpis.totalRegisteredUsers || 0);
  const d7Text = Number.isFinite(kpis.d7RetentionPct)
    ? `${kpis.d7RetentionPct}%`
    : isKo ? '5명 미만' : 'Under 5 members';
  const pendingCount = Math.max(0, Number(pendingApprovalCount || 0));

  let worstDrop = 0;
  let bottleneckKo = isKo ? '데이터 집계 대기' : 'Awaiting data';
  let bottleneckEn = 'Awaiting data';
  let bottleneckKey = 'signup';

  for (let i = 1; i < funnel.length; i += 1) {
    const prev = funnel[i - 1];
    const curr = funnel[i];
    const drop = Math.max(0, Number(prev?.pct || 0) - Number(curr?.pct || 0));
    if (drop >= worstDrop && totalUsers > 0) {
      worstDrop = drop;
      bottleneckKo = `${curr.labelKo} -${drop}%p`;
      bottleneckEn = `${curr.labelEn} -${drop}pp`;
      bottleneckKey = curr.key;
    }
  }

  const diagnosisKo =
    totalUsers === 0
      ? '아직 집계된 CBT 가입 데이터가 없습니다. 첫 테스터가 유입되면 구간별 이탈 병목이 자동 진단됩니다.'
      : worstDrop > 0
        ? `가장 큰 이탈 구간은 "${bottleneckKo}"입니다. 해당 단계 관련 CBT 피드백을 우선 점검해 전환율을 끌어올려 보세요.`
        : '현재 활성화 퍼널 전 구간이 고르게 전환되고 있습니다. 가입 주별 7일 이후 재방문율 추이를 계속 확인해 주세요.';

  const diagnosisEn =
    totalUsers === 0
      ? 'No CBT signup cohort data yet. Funnel drop-off diagnostics will populate automatically once testers join.'
      : worstDrop > 0
        ? `Largest drop-off occurs at "${bottleneckEn}". Review related CBT feedback reports first to improve conversion.`
        : 'Activation funnel conversion is steady across steps. Continue monitoring weekly cohorts returning on day 7 or later.';

  const metrics = [
    {
      label: isKo ? '최대 이탈 구간' : 'Top Drop-off',
      value: isKo ? bottleneckKo : bottleneckEn,
    },
    {
      label: isKo ? '7일 이후 재방문율' : 'Returned on day 7 or later',
      value: d7Text,
    },
    {
      label: isKo ? '즉시 조치 대상' : 'Pending Review',
      value: isKo ? `${pendingCount}건` : `${pendingCount}`,
    },
  ];

  return [
    {
      version: A2UI_OPS_PROTOCOL_VERSION,
      createSurface: {
        surfaceId: sanitizeSurfaceId(`cbt_analytics_brief_${lang}`),
        catalogId: A2UI_OPS_CATALOG_ID,
        sendDataModel: false,
        components: [
          {
            id: 'root',
            component: 'Card',
            children: ['brief_head', 'brief_metrics', 'brief_summary'],
          },
          {
            id: 'brief_head',
            component: 'Row',
            gap: 'sm',
            children: ['brief_title', 'brief_jump_btn'],
          },
          {
            id: 'brief_title',
            component: 'Text',
            variant: 'title',
            text: isKo ? 'AI 진단 브리핑' : 'AI Diagnostic Brief',
          },
          {
            id: 'brief_jump_btn',
            component: 'Button',
            variant: 'secondary',
            actionName: 'navigateTab',
            label: isKo ? '이탈 구간 피드백 보기' : 'View Drop-off Feedback',
            payload: { tab: 'feedback', bottleneckKey },
          },
          {
            id: 'brief_metrics',
            component: 'AtelierMetricStrip',
            metrics: { '@path': '/brief/metrics' },
          },
          {
            id: 'brief_summary',
            component: 'Text',
            variant: 'body',
            text: { '@path': '/brief/diagnosis' },
          },
        ],
        dataModel: {
          brief: {
            metrics,
            diagnosis: isKo ? diagnosisKo : diagnosisEn,
            bottleneckKey,
            pendingCount,
          },
        },
      },
    },
  ];
}

/**
 * src/components/admin/AdminCbtA2uiBridge.ts
 * ---------------------------------------------------------------------------
 * Wave 2 — Client-side A2UI 1.0 bridge for `/admin` CBT Triage & Analytics
 * (`UPM-OPS-04`, Stitch Variant A `7273bcbd59564d1dbf2328caa239692b`).
 *
 * Responsibilities:
 *   - Build zero-latency A2UI 1.0 ApprovalActionCard + ChecklistGroup messages
 *     from an existing `CbtFeedbackExportReport` (with triage_plan).
 *   - Request fresh server-validated A2UI triage surfaces on demand via
 *     `POST /api/admin/cbt-feedback/a2ui-triage`.
 *   - Enforce `canInvokeAtelierFunction(..., 'renderer', Boolean(event.userActivated))`
 *     before dispatching approve / reject / tab-navigation actions.
 */

import {
  A2UI_PROTOCOL_VERSION,
  ATELIER_CATALOG_ID,
  canInvokeAtelierFunction,
  type A2uiAgentToRendererMessage,
  type A2uiComponentNode,
} from '../../a2ui/index.ts';
import type { A2uiActionEvent, A2uiActionResult } from '../../a2ui/AtelierCatalog.tsx';
import { apiFetch } from '../../utils/api.ts';
import type { CbtFeedbackExportReport } from '../../utils/cbtFeedbackExport.ts';

export interface ServerCbtA2uiTriageResponse {
  readonly ok: boolean;
  readonly reportId: number;
  readonly a2uiCatalogId: string;
  readonly a2uiMessages: A2uiAgentToRendererMessage[];
}

const ALLOWED_GITHUB_REPO_PREFIX = '/raymandoomoon/ainventory/';

function normalizeSafeGithubHref(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname.toLowerCase() !== 'github.com' ||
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
 * Builds Variant A A2UI 1.0 ApprovalActionCard + embedded ChecklistGroup surface
 * from an already-loaded CBT feedback report.
 */
export function buildClientCbtApprovalA2uiMessages(
  report: CbtFeedbackExportReport,
  lang: string
): A2uiAgentToRendererMessage[] {
  const isKo = lang !== 'en';
  const plan = report.triage_plan || report.triagePlan || null;
  const approvalStatus = String(report.approval_status || 'pending').trim().toLowerCase();
  const runHref = normalizeSafeGithubHref(report.workflow_run_url);

  const riskLevel =
    plan?.riskLevel === 'low' || plan?.riskLevel === 'high' ? plan.riskLevel : 'medium';
  const riskLabel =
    riskLevel === 'low'
      ? isKo
        ? '낮음'
        : 'Low'
      : riskLevel === 'high'
        ? isKo
          ? '높음'
          : 'High'
        : isKo
          ? '보통'
          : 'Medium';

  const fileCount = Array.isArray(plan?.targetFiles) ? plan.targetFiles.length : 0;
  const estMinutes = riskLevel === 'high' ? 8 : riskLevel === 'medium' ? 5 : 3;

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

  const metrics = plan
    ? [
        { label: isKo ? '리스크' : 'Risk', value: riskLabel, tone: riskLevel },
        {
          label: isKo ? '수정 파일' : 'Target Files',
          value: isKo ? `${fileCount || 1}개` : `${fileCount || 1}`,
        },
        { label: isKo ? '예상 소요' : 'Est. Time', value: isKo ? `${estMinutes}분` : `${estMinutes}m` },
      ]
    : [];

  const details: Array<{ label: string; value: string }> = [];
  if (plan?.rootCauseKo) {
    details.push({ label: isKo ? '원인' : 'Cause', value: plan.rootCauseKo });
  }
  if (plan?.proposedFixKo) {
    details.push({ label: isKo ? '조치' : 'Plan', value: plan.proposedFixKo });
  }

  const steps = Array.isArray(plan?.implementationSteps)
    ? plan.implementationSteps.slice(0, 4).map((step, idx) => ({
        key: `cbt_${report.id}_step_${idx}`,
        label: step,
        checked: approvalStatus === 'deployed',
      }))
    : [];

  const approvalChildren: string[] = [];
  const components: A2uiComponentNode[] = [
    {
      id: 'root',
      component: 'Column',
      gap: 'sm',
      children: ['cbt_approval_card'],
    },
    {
      id: 'cbt_approval_card',
      component: 'ApprovalActionCard',
      directiveId: String(report.id),
      approvalTarget: 'cbt_feedback',
      title: { '@path': '/triage/title' },
      badge: { '@path': '/triage/badge' },
      approvalStatus,
      ...(metrics.length > 0 ? { metrics: { '@path': '/triage/metrics' } } : {}),
      ...(details.length > 0 ? { details: { '@path': '/triage/details' } } : {}),
      ...(Array.isArray(plan?.targetFiles) && plan.targetFiles.length > 0
        ? { targetFiles: { '@path': '/triage/targetFiles' } }
        : {}),
      children: approvalChildren,
      approveLabel: isKo ? '승인 · 자동 배포' : 'Approve · Auto Deploy',
      prOnlyLabel: isKo ? '승인 · PR만 생성' : 'Approve · PR Only',
      rejectLabel: isKo ? '보류' : 'Hold',
      showReject: true,
      ...(runHref ? { runUrl: runHref } : {}),
    },
  ];

  if (steps.length > 0) {
    components.push({
      id: 'cbt_steps_checklist',
      component: 'ChecklistGroup',
      compact: true,
      items: { '@path': '/triage/steps' },
    });
    approvalChildren.push('cbt_steps_checklist');
  }

  return [
    {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId: `cbt_approval_${report.id}`,
        catalogId: ATELIER_CATALOG_ID,
        sendDataModel: false,
        components,
        dataModel: {
          triage: {
            reportId: report.id,
            title: titleByStatus,
            badge: plan ? (isKo ? 'AI 진단' : 'AI Plan') : isKo ? '승인 관리' : 'Approval',
            metrics,
            details,
            targetFiles: plan?.targetFiles || [],
            steps,
          },
        },
      },
    },
  ];
}

export async function requestServerCbtA2uiTriage(
  reportId: number,
  lang: string
): Promise<ServerCbtA2uiTriageResponse> {
  return apiFetch<ServerCbtA2uiTriageResponse>('/admin/cbt-feedback/a2ui-triage', {
    method: 'POST',
    body: JSON.stringify({
      reportId,
      lang: lang === 'en' ? 'en' : 'ko',
    }),
  });
}

export interface CbtA2uiActionHandlers {
  readonly onApprove?: (
    mode: 'auto_deploy' | 'pr_only'
  ) => Promise<A2uiActionResult | void> | A2uiActionResult | void;
  readonly onReject?: () => Promise<A2uiActionResult | void> | A2uiActionResult | void;
  readonly onNavigateFeedbackTab?: () => void;
}

export async function dispatchCbtA2uiAction(
  event: A2uiActionEvent,
  handlers: CbtA2uiActionHandlers
): Promise<A2uiActionResult | void> {
  const gate = canInvokeAtelierFunction(event.name, 'renderer', Boolean(event.userActivated));
  if (!gate.ok) {
    throw new Error(gate.code || 'ACTION_BLOCKED');
  }

  if (event.name === 'navigateTab') {
    const tab = typeof event.payload.tab === 'string' ? event.payload.tab : '';
    if (tab === 'feedback') {
      handlers.onNavigateFeedbackTab?.();
    }
    return;
  }

  if (event.name === 'approveDirective') {
    if (event.payload.approvalTarget && event.payload.approvalTarget !== 'cbt_feedback') {
      throw new Error('INVALID_APPROVAL_TARGET');
    }
    const decision = event.payload.decision;
    if (decision === 'reject') {
      if (!handlers.onReject) throw new Error('HANDLER_MISSING');
      return await handlers.onReject();
    }
    if (decision !== 'approve') {
      throw new Error('UNSUPPORTED_DECISION');
    }
    const rawMode = event.payload.approvalMode;
    if (rawMode !== 'auto_deploy' && rawMode !== 'pr_only') {
      throw new Error('INVALID_APPROVAL_MODE');
    }
    if (!handlers.onApprove) throw new Error('HANDLER_MISSING');
    return await handlers.onApprove(rawMode);
  }
}

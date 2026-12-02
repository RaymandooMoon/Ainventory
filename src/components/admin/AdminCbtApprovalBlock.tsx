import { CheckCircle2, ExternalLink, Rocket } from 'lucide-react';
import type { CbtFeedbackExportReport } from '../../utils/cbtFeedbackExport.ts';
import { tx } from '../../utils/i18n.ts';

export interface AdminCbtApprovalBlockProps {
  readonly report: CbtFeedbackExportReport;
  readonly lang: string;
  readonly busy: boolean;
  readonly onApprove: (report: CbtFeedbackExportReport, mode: 'auto_deploy' | 'pr_only') => void;
}

function isSafeGithubHref(raw: string | null | undefined): raw is string {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'github.com';
  } catch {
    return false;
  }
}

export default function AdminCbtApprovalBlock({
  report,
  lang,
  busy,
  onApprove,
}: AdminCbtApprovalBlockProps) {
  const plan = report.triage_plan || report.triagePlan || null;
  const approvalStatus = String(report.approval_status || '').trim().toLowerCase();
  const isApprovedOrActive =
    approvalStatus === 'approved' ||
    approvalStatus === 'running' ||
    approvalStatus === 'deployed';
  const runHref = isSafeGithubHref(report.workflow_run_url) ? report.workflow_run_url : null;

  const statusText =
    approvalStatus === 'deployed'
      ? tx(lang, '안티 개발·배포 완료', 'Deployed by Antigravity')
      : approvalStatus === 'running'
        ? tx(lang, '안티 개발·검증 진행 중', 'Antigravity running')
        : approvalStatus === 'approved'
          ? tx(lang, '승인됨 · 실행 대기', 'Approved · Queued')
          : approvalStatus === 'failed'
            ? tx(lang, '자동 처리 보류 · 재시도 가능', 'Needs manual check · Retryable')
            : '';

  return (
    <div
      data-cbt-approval-block={report.id}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        padding: '10px 12px',
        borderRadius: '10px',
        border: '1px solid var(--border-subtle)',
        background: 'var(--bg-subtle)',
        fontSize: '0.78rem',
        lineHeight: 1.55,
      }}
    >
      {plan && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <div style={{ fontWeight: 700, color: 'var(--ink-primary)' }}>
            {tx(lang, '개선 방안 (안티 제안)', 'Proposed Fix (Antigravity)')}
          </div>
          {plan.rootCauseKo && (
            <div style={{ color: 'var(--ink-secondary)' }}>
              <strong style={{ color: 'var(--ink-primary)', marginRight: '6px' }}>
                {tx(lang, '원인', 'Cause')}
              </strong>
              <span>{plan.rootCauseKo}</span>
            </div>
          )}
          {plan.proposedFixKo && (
            <div style={{ color: 'var(--ink-secondary)' }}>
              <strong style={{ color: 'var(--ink-primary)', marginRight: '6px' }}>
                {tx(lang, '방안', 'Plan')}
              </strong>
              <span>{plan.proposedFixKo}</span>
            </div>
          )}
          {Array.isArray(plan.implementationSteps) && plan.implementationSteps.length > 0 && (
            <ol style={{ margin: '2px 0 0', paddingLeft: '18px', color: 'var(--ink-secondary)' }}>
              {plan.implementationSteps.slice(0, 4).map((step, idx) => (
                <li key={`${report.id}-step-${idx}`}>{step}</li>
              ))}
            </ol>
          )}
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
        {statusText && (
          <span className="admin-console-status-chip is-allowed" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <CheckCircle2 size={11} aria-hidden="true" />
            <span>{statusText}</span>
          </span>
        )}

        {!isApprovedOrActive && (
          <>
            <button
              type="button"
              data-cbt-approve-deploy-btn={report.id}
              disabled={busy}
              onClick={() => onApprove(report, 'auto_deploy')}
              className="admin-console-primary-btn"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 12px',
                fontSize: '0.76rem',
                borderRadius: '999px',
              }}
            >
              <Rocket size={12} aria-hidden="true" />
              <span>{tx(lang, '승인 · 안티 개발·배포', 'Approve · Dev & Deploy')}</span>
            </button>
            <button
              type="button"
              data-cbt-approve-pr-btn={report.id}
              disabled={busy}
              onClick={() => onApprove(report, 'pr_only')}
              className="admin-console-outline-btn"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 11px',
                fontSize: '0.75rem',
                borderRadius: '999px',
              }}
            >
              <span>{tx(lang, '승인 · PR만 생성', 'Approve · PR Only')}</span>
            </button>
          </>
        )}

        {runHref && (
          <a
            href={runHref}
            target="_blank"
            rel="noopener noreferrer"
            className="admin-console-outline-btn"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '5px 10px', fontSize: '0.75rem' }}
          >
            <ExternalLink size={11} aria-hidden="true" />
            <span>{tx(lang, '안티 실행 로그', 'Antigravity Run')}</span>
          </a>
        )}
      </div>
    </div>
  );
}

import { useCallback, useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { A2uiAgentToRendererMessage } from '../../a2ui/index.ts';
import A2uiSurfaceRenderer, {
  type AuthorizedGarmentLookup,
} from '../../a2ui/A2uiSurfaceRenderer.tsx';
import type { A2uiActionEvent, A2uiActionResult } from '../../a2ui/AtelierCatalog.tsx';
import type { CbtFeedbackExportReport } from '../../utils/cbtFeedbackExport.ts';
import { tx } from '../../utils/i18n.ts';
import {
  buildClientCbtApprovalA2uiMessages,
  dispatchCbtA2uiAction,
  requestServerCbtA2uiTriage,
} from './AdminCbtA2uiBridge.ts';

export interface AdminCbtApprovalBlockProps {
  readonly report: CbtFeedbackExportReport;
  readonly lang: string;
  readonly busy: boolean;
  readonly onApprove: (
    report: CbtFeedbackExportReport,
    mode: 'auto_deploy' | 'pr_only'
  ) => Promise<A2uiActionResult | void> | A2uiActionResult | void;
  readonly onReject?: (
    report: CbtFeedbackExportReport
  ) => Promise<A2uiActionResult | void> | A2uiActionResult | void;
}

const EMPTY_GARMENT_MAP: ReadonlyMap<number, AuthorizedGarmentLookup> = new Map();

export default function AdminCbtApprovalBlock({
  report,
  lang,
  busy,
  onApprove,
  onReject,
}: AdminCbtApprovalBlockProps) {
  const normalizedLang: 'ko' | 'en' = lang === 'en' ? 'en' : 'ko';
  const hasPlan = Boolean(report.triage_plan || report.triagePlan);
  const serverKey = `${report.id}:${normalizedLang}:${hasPlan ? '1' : '0'}:${report.approval_status || ''}:${report.workflow_run_url || ''}`;
  const [serverState, setServerState] = useState<{
    readonly key: string;
    readonly messages: A2uiAgentToRendererMessage[];
  } | null>(null);
  const [triageLoading, setTriageLoading] = useState(false);
  const [triageError, setTriageError] = useState('');

  const serverMessages = serverState && serverState.key === serverKey ? serverState.messages : null;

  const activeMessages = useMemo(() => {
    if (serverMessages && serverMessages.length > 0) return serverMessages;
    return buildClientCbtApprovalA2uiMessages(report, normalizedLang);
  }, [serverMessages, report, normalizedLang]);

  const handleGenerateA2uiPlan = useCallback(async () => {
    if (triageLoading || busy) return;
    setTriageLoading(true);
    setTriageError('');
    try {
      const res = await requestServerCbtA2uiTriage(report.id, normalizedLang);
      if (res?.ok && Array.isArray(res.a2uiMessages) && res.a2uiMessages.length > 0) {
        setServerState({ key: serverKey, messages: res.a2uiMessages });
      }
    } catch (err) {
      setTriageError(
        err instanceof Error && err.message
          ? err.message
          : tx(lang, 'AI 개선 방안을 불러오지 못했습니다.', 'Could not generate an improvement plan.')
      );
    } finally {
      setTriageLoading(false);
    }
  }, [triageLoading, busy, report.id, normalizedLang, serverKey, lang]);

  const handleAction = useCallback(
    async (event: A2uiActionEvent) =>
      dispatchCbtA2uiAction(event, {
        onApprove: (mode) => onApprove(report, mode),
        onReject: onReject ? () => onReject(report) : undefined,
      }),
    [onApprove, onReject, report]
  );

  return (
    <div
      data-cbt-approval-block={report.id}
      data-cbt-approval-a2ui="true"
      style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}
    >
      {!hasPlan && !serverMessages && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <button
            type="button"
            className="admin-console-outline-btn"
            data-cbt-generate-a2ui-btn={report.id}
            disabled={triageLoading || busy}
            onClick={() => void handleGenerateA2uiPlan()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '5px 11px',
              fontSize: '0.74rem',
              borderRadius: '999px',
            }}
          >
            <Sparkles size={12} aria-hidden="true" />
            <span>
              {triageLoading
                ? tx(lang, '개선 방안 분석 중...', 'Generating plan...')
                : tx(lang, 'AI 개선 방안 생성', 'Generate AI Plan')}
            </span>
          </button>
          {triageError && (
            <span style={{ fontSize: '0.74rem', color: 'var(--a2ui-tone-high, #b91c1c)' }}>
              {triageError}
            </span>
          )}
        </div>
      )}

      <A2uiSurfaceRenderer
        messages={activeMessages}
        garmentMap={EMPTY_GARMENT_MAP}
        lang={normalizedLang}
        busy={busy || triageLoading}
        onAction={handleAction}
      />
    </div>
  );
}

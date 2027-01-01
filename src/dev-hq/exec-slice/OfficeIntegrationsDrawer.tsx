import React from 'react';
import { useCopyFeedback } from './drawerFeedback.ts';
import { formatIntegrationLabel, type LiveIntegrationStatus } from './officeCanvasOverlays.ts';
import { SourceMark } from './SourcedCount.tsx';
import {
  formatWaitingWorkItems,
  resolveIntegrationConnection,
  staleReadLabel,
  type ReadState,
} from './sourcedCount.ts';

export interface QueuedCommandItem {
  readonly id: string;
  readonly agentId: string;
  readonly kind: string;
  readonly note: string;
  readonly status: string;
  readonly createdAtIso: string;
  readonly ackResult?: string | null;
  readonly aiBrief?: string | null;
  readonly briefMode?: string | null;
  readonly briefedAtIso?: string | null;
  readonly briefFallbackReason?: string | null;
  readonly externalUrl?: string | null;
  readonly dispatchMode?: 'oauth-worker' | 'mcp-pull' | null;
  readonly dispatchReason?: string | null;
  readonly dispatchReasonKo?: string | null;
  readonly workerJobId?: string | null;
  readonly workerJobKind?: string | null;
  readonly assignedEngine?: string | null;
  readonly workerOnlineAtDispatch?: boolean | null;
  readonly workerHostLabel?: string | null;
  readonly roomId?: string | null;
}

interface OfficeIntegrationsDrawerProps {
  readonly locale: 'ko' | 'en';
  readonly isNoir: boolean;
  readonly tenantId: string;
  readonly brandName: string;
  readonly integrations: Record<string, LiveIntegrationStatus>;
  readonly commands: readonly QueuedCommandItem[];
  readonly officeStateRead: ReadState;
  readonly integrationsRead: ReadState;
  readonly probing: boolean;
  readonly onRunLiveProbe: () => void;
  readonly onTriggerSampleSignal: (source: 'github' | 'stitch' | 'gemini-browser' | 'cloudflare' | 'gcp') => void;
  readonly onClose: () => void;
}

const ORDER = ['github', 'antigravity', 'stitch', 'gemini-browser', 'cloudflare', 'gcp'] as const;

const DOT_COLORS: Record<string, string> = {
  ok: '#4ADE80',
  active: '#38BDF8',
  warn: '#FBBF24',
  error: '#F87171',
  idle: '#71717A',
  unknown: '#71717A',
};

export const OfficeIntegrationsDrawer: React.FC<OfficeIntegrationsDrawerProps> = ({
  locale,
  isNoir,
  tenantId,
  brandName,
  integrations,
  commands,
  officeStateRead,
  integrationsRead,
  probing,
  onRunLiveProbe,
  onTriggerSampleSignal,
  onClose,
}) => {
  const { copy: copyText, copyLabel } = useCopyFeedback(tenantId, locale);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://ainvtry.com';
  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        [`${tenantId}-hq`]: {
          url: `${origin}/api/office-platform/v1/tenants/${tenantId}/mcp`,
          headers: {
            'x-office-api-key': '<OFFICE_PLATFORM_API_KEY>',
          },
          tools: [
            'office_report_work',
            'office_set_desk_props',
            'office_request_approval',
            'office_poll_commands',
            'office_ack_command',
          ],
        },
      },
    },
    null,
    2
  );

  const webhookGuide = [
    `# GitHub Webhook (pull_request, workflow_run, push)`,
    `POST ${origin}/api/office-platform/v1/tenants/${tenantId}/adapters/github`,
    `# Cloudflare Notification Webhook`,
    `POST ${origin}/api/office-platform/v1/tenants/${tenantId}/adapters/cloudflare`,
    `# GCP Cloud Monitoring Alert Webhook`,
    `POST ${origin}/api/office-platform/v1/tenants/${tenantId}/adapters/gcp`,
    `# Antigravity / Stitch / Gemini Browser Telemetry`,
    `POST ${origin}/api/office-platform/v1/tenants/${tenantId}/adapters/agent-tool`,
  ].join('\n');

  const en = locale === 'en';
  const pendingCmds = commands.filter((c) => c.status === 'pending');
  const integrationsReadable = integrationsRead === 'read' || integrationsRead === 'stale';
  const stateReadable = officeStateRead === 'read' || officeStateRead === 'stale';
  const pendingCmdText = stateReadable ? (en ? `${pendingCmds.length}` : `${pendingCmds.length}건`) : '–';
  const totalCmdText = stateReadable ? (en ? `${commands.length}` : `${commands.length}건`) : '–';

  return (
    <aside
      data-testid="slice-integrations-drawer"
      style={{
        position: 'absolute',
        top: 14,
        right: 14,
        width: 356,
        maxWidth: 'calc(100vw - 28px)',
        maxHeight: 'calc(100% - 28px)',
        overflowY: 'auto',
        overflowX: 'hidden',
        boxSizing: 'border-box',
        padding: 13,
        borderRadius: 14,
        background: isNoir ? 'rgba(15, 17, 22, 0.95)' : 'rgba(255, 255, 255, 0.96)',
        border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
        backdropFilter: 'blur(14px)',
        boxShadow: '0 16px 40px rgba(0,0,0,0.34)',
        zIndex: 19,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span>{brandName} · {en ? '6-connector hub' : '6대 실전 연동 허브'}</span>
            {integrationsRead === 'stale' && (
              <SourceMark kind="unknown" isNoir={isNoir} label={staleReadLabel(locale)} />
            )}
          </div>
          <div style={{ fontSize: 10.5, opacity: 0.65 }}>
            {integrationsRead === 'stale'
              ? staleReadLabel(locale)
              : 'GitHub · Antigravity · Stitch · Browser · CF · GCP'}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          style={{ border: 'none', background: 'transparent', color: 'inherit', opacity: 0.65, cursor: 'pointer', fontSize: 14 }}
        >
          ✕
        </button>
      </div>

      {/* Live Infrastructure Probe Action */}
      <button
        type="button"
        data-testid="slice-live-probe-btn"
        disabled={probing}
        onClick={onRunLiveProbe}
        style={{
          padding: '7px 11px',
          borderRadius: 9,
          border: '1px solid rgba(74, 222, 128, 0.5)',
          background: 'rgba(74, 222, 128, 0.14)',
          color: isNoir ? '#86EFAC' : '#166534',
          fontSize: 11.5,
          fontWeight: 700,
          cursor: probing ? 'wait' : 'pointer',
        }}
      >
        {probing ? (locale === 'en' ? 'Checking…' : '확인 중…') : (locale === 'en' ? 'Check all six connectors' : '커넥터 6개 확인')}
      </button>

      {/* 6-System Real-Time Status Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 6 }}>
        {ORDER.map((id) => {
          const rawItem = integrations[id] || {
            id,
            labelKo: id,
            status: 'idle',
            summary: en ? 'Unreadable' : '읽지 못함',
            metric: '–',
            updatedAtIso: null,
            externalUrl: null,
          };
          const item = integrationsReadable
            ? rawItem
            : { ...rawItem, status: 'idle', connection: 'unknown' as const, connectionCheckedAtIso: null, waitingCount: null, metric: '–', summary: en ? 'Unreadable' : '읽지 못함' };
          const connState = resolveIntegrationConnection(item);
          const connLabel =
            connState === 'ok'
              ? (en ? 'Connected' : '연결 정상')
              : connState === 'failed'
                ? (en ? 'Failed' : '연결 실패')
                : (en ? 'Not checked' : '연결 확인 전');
          const checkedAtIso =
            'connectionCheckedAtIso' in item ? item.connectionCheckedAtIso : item.updatedAtIso;
          const checkedClock =
            (connState === 'ok' || connState === 'failed') &&
            checkedAtIso &&
            Number.isFinite(Date.parse(checkedAtIso))
              ? new Date(checkedAtIso).toLocaleTimeString('ko-KR', {
                  hour12: false,
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : null;
          const ciStatusText =
            integrationsReadable && id === 'github'
              ? item.ciStatus === 'passed'
                ? (en ? 'Passed' : '통과')
                : item.ciStatus === 'failed'
                  ? (en ? 'Failed' : '실패')
                  : (en ? 'Not checked' : '확인 전')
              : null;
          const waitingText =
            integrationsReadable && typeof item.waitingCount === 'number' && item.waitingCount > 0
              ? formatWaitingWorkItems({ [item.id]: item }, locale)[0] ??
                (locale === 'en' ? `Waiting ${item.waitingCount}` : `대기 ${item.waitingCount}건`)
              : null;
          const dot = !integrationsReadable
            ? '#71717A'
            : connState === 'ok'
              ? '#4ADE80'
              : connState === 'failed'
                ? '#F87171'
                : item.status === 'warn'
                  ? DOT_COLORS.warn
                  : '#71717A';
          return (
            <div
              key={id}
              data-testid={`integration-card-${id}`}
              style={{
                minWidth: 0,
                overflow: 'hidden',
                padding: '7.5px 8.5px',
                borderRadius: 10,
                background: isNoir ? 'rgba(255,255,255,0.045)' : 'rgba(24,24,27,0.04)',
                border:
                  item.status === 'error' || connState === 'failed'
                    ? '1px solid rgba(248, 113, 113, 0.55)'
                    : isNoir
                      ? '1px solid rgba(255,255,255,0.09)'
                      : '1px solid rgba(24,24,27,0.09)',
                display: 'flex',
                flexDirection: 'column',
                gap: 3,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4, minWidth: 0 }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: 10.5,
                    fontWeight: 700,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span style={{ width: 6.5, height: 6.5, borderRadius: 99, background: dot, flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{formatIntegrationLabel(id, item.labelKo, locale)}</span>
                </span>
                {item.externalUrl && (
                  <a
                    href={item.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ fontSize: 10, color: '#38BDF8', textDecoration: 'none', fontWeight: 700, flexShrink: 0 }}
                  >
                    ↗
                  </a>
                )}
              </div>
              <div
                style={{
                  fontSize: 9.8,
                  fontWeight: 600,
                  color: dot,
                  fontVariantNumeric: 'tabular-nums',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {integrationsReadable ? `${connLabel}${checkedClock ? ` · ${checkedClock}` : ''}` : (en ? 'Unreadable' : '읽지 못함')}
              </div>
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: dot,
                  fontVariantNumeric: 'tabular-nums',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {item.metric}
              </div>
              {ciStatusText && (
                <div
                  data-testid="integration-ci-github"
                  style={{
                    fontSize: 9.8,
                    fontWeight: 600,
                    color:
                      item.ciStatus === 'passed'
                        ? '#4ADE80'
                        : item.ciStatus === 'failed'
                          ? '#FBBF24'
                          : isNoir
                            ? '#A1A1AA'
                            : '#52525B',
                    fontVariantNumeric: 'tabular-nums',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {en ? 'CI: ' : 'CI 결과: '}{ciStatusText}
                </div>
              )}
              {waitingText && (
                <div
                  data-testid={`integration-waiting-${id}`}
                  style={{
                    fontSize: 9.8,
                    fontWeight: 600,
                    opacity: 0.85,
                    fontVariantNumeric: 'tabular-nums',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {en ? 'Waiting: ' : '대기 작업: '}{waitingText}
                </div>
              )}
              <div
                style={{
                  fontSize: 9.8,
                  opacity: 0.72,
                  lineHeight: 1.3,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={item.summary}
              >
                {item.summary}
              </div>
            </div>
          );
        })}
      </div>

      {/* Quick Adapter Verification Triggers */}
      <div>
        <div style={{ fontSize: 10.5, fontWeight: 700, opacity: 0.65, marginBottom: 5 }}>
          {en ? 'Practice signals (staged, never sent to server)' : '연습 신호 (연출, 서버로 보내지 않아요)'}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4.5 }}>
          {(
            [
              { id: 'github', label: 'GitHub PR' },
              { id: 'stitch', label: en ? 'Stitch design' : 'Stitch 시안' },
              { id: 'gemini-browser', label: en ? 'Virtual browser QC' : '가상 브라우저 QC' },
              { id: 'cloudflare', label: en ? 'CF deploy' : 'CF 배포' },
              { id: 'gcp', label: en ? 'GCP alert' : 'GCP 알림' },
            ] as const
          ).map((btn) => (
            <button
              key={btn.id}
              type="button"
              data-testid={`adapter-test-${btn.id}`}
              onClick={() => onTriggerSampleSignal(btn.id)}
              style={{
                padding: '3.5px 8px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                background: 'transparent',
                color: 'inherit',
                fontSize: 10.5,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              + {btn.label}
            </button>
          ))}
        </div>
      </div>

      {/* Pull Command Queue Status (Local AI Bi-Directional Bridge) */}
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10.5, fontWeight: 700, opacity: 0.65, marginBottom: 5, fontVariantNumeric: 'tabular-nums' }}>
          <span>
            {en
              ? `Local AI pull queue (waiting ${pendingCmdText} · recent ${totalCmdText})`
              : `로컬 AI Pull 명령 큐 (대기 ${pendingCmdText} · 최근 ${totalCmdText})`}
          </span>
          {officeStateRead === 'stale' && (
            <SourceMark kind="unknown" isNoir={isNoir} label={staleReadLabel(locale)} />
          )}
        </div>
        {commands.length === 0 ? (
          <div style={{ fontSize: 10.5, opacity: 0.6, padding: '6px 8px', borderRadius: 8, background: isNoir ? 'rgba(255,255,255,0.04)' : 'rgba(24,24,27,0.04)' }}>
            {stateReadable
              ? locale === 'en'
                ? 'Your local AI can read commands when it calls office_poll_commands.'
                : '로컬 AI가 office_poll_commands를 호출할 때 지시를 읽을 수 있어요.'
              : en
                ? 'Not read yet. Available after Chairman sign-in.'
                : '아직 읽지 못했어요. 의장 로그인 뒤에 보여요.'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {commands.slice(0, 4).map((c) => (
              <div
                key={c.id}
                style={{
                  fontSize: 10.5,
                  padding: '5.5px 8px',
                  borderRadius: 8,
                  background: isNoir ? 'rgba(255,255,255,0.05)' : 'rgba(24,24,27,0.04)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 6,
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  <strong>{c.agentId.replace('exec-', '').toUpperCase()}</strong> · {c.note}
                </span>
                <span
                  style={{
                    fontSize: 9.5,
                    fontWeight: 700,
                    color: c.status === 'completed' ? '#4ADE80' : c.status === 'pending' ? '#FBBF24' : '#38BDF8',
                    flexShrink: 0,
                  }}
                >
                  {c.status.toUpperCase()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 1-Line MCP & Webhook Setup Wizard */}
      <div style={{ display: 'flex', gap: 6 }}>
        <button
          type="button"
          data-testid="slice-copy-mcp"
          onClick={() => copyText('mcp', mcpConfigJson)}
          style={{
            flex: 1,
            padding: '6px 8px',
            borderRadius: 8,
            border: '1px solid rgba(214, 184, 137, 0.5)',
            background: 'rgba(214, 184, 137, 0.14)',
            color: 'inherit',
            fontSize: 11,
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          {copyLabel('mcp', en ? 'Copy 1-line MCP config' : '1-Line MCP 설정 복사')}
        </button>
        <button
          type="button"
          data-testid="slice-copy-webhooks"
          onClick={() => copyText('webhook', webhookGuide)}
          style={{
            flex: 1,
            padding: '6px 8px',
            borderRadius: 8,
            border: isNoir ? '1px solid rgba(255,255,255,0.16)' : '1px solid rgba(24,24,27,0.16)',
            background: 'transparent',
            color: 'inherit',
            fontSize: 11,
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          {copyLabel('webhook', en ? 'Copy webhook endpoints' : '웹훅 엔드포인트 복사')}
        </button>
      </div>
    </aside>
  );
};

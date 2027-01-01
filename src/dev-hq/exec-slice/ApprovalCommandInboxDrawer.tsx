import React, { useEffect, useRef, useState } from 'react';
import {
  clearConfirmCloseTimer,
  scheduleConfirmCloseTimer,
  shouldCloseConfirmItem,
  type TimerApi,
} from './confirmModalTimer.ts';
import { BOARD_ACTIVITY_COPY } from '../devHqCopy.ts';
import type { QueuedCommandItem } from './OfficeIntegrationsDrawer.tsx';
import { SourceMark } from './SourcedCount.tsx';
import { countRealPending, readMarkLabel, resolveReadCount, type ReadState } from './sourcedCount.ts';
import {
  describeBriefSource,
  describeCommandAgent,
  describeCommandRoute,
  describeCommandStatus,
} from './commandDispatchStatus.ts';

export type ApprovalActionType = 'github_merge' | 'github_workflow' | 'cbt_approve' | 'standard';

export interface ApprovalExecutionResult {
  readonly ok?: boolean;
  readonly code?: string;
  readonly actionType?: string;
  readonly summary?: string;
  readonly error?: string;
  readonly externalUrl?: string | null;
  readonly manualUrl?: string | null;
}

export interface PendingApprovalItem {
  readonly id: string;
  readonly agentId: string;
  readonly sourceApp: string;
  readonly actionType?: ApprovalActionType;
  readonly externalKey?: string | null;
  readonly meta?: Record<string, unknown> | null;
  readonly title: string;
  readonly summary?: string;
  readonly externalUrl?: string | null;
  readonly status: 'pending' | 'approved' | 'rejected';
  readonly executionStatus?: 'executed' | 'failed' | null;
  readonly executionResult?: ApprovalExecutionResult | null;
  readonly createdAtIso?: string;
  readonly decisionNote?: string | null;
  readonly isSimulated?: true;
}

interface ApprovalCommandInboxDrawerProps {
  readonly locale: 'ko' | 'en';
  readonly isNoir: boolean;
  readonly brandName: string;
  readonly initialTab?: 'approvals' | 'commands';
  readonly officeStateRead: ReadState;
  readonly approvals: readonly PendingApprovalItem[];
  readonly commands: readonly QueuedCommandItem[];
  readonly syncingApprovals: boolean;
  readonly syncNotice: string | null;
  readonly onSyncLiveApprovals: () => Promise<void>;
  readonly onDecideApproval: (item: PendingApprovalItem, kind: 'approve' | 'reject') => Promise<void>;
  readonly onExecuteApproval: (
    item: PendingApprovalItem,
    note?: string
  ) => Promise<{ ok: boolean; error?: string; manualUrl?: string | null; summary?: string }>;
  readonly onTriggerRelayBriefing: (headline: string, sourceApp?: string) => void;
  readonly onClose: () => void;
}

const ACTION_TYPE_META: Record<ApprovalActionType, { label: string; labelEn: string; color: string; requiresTwoStep: boolean }> = {
  github_merge: { label: 'GitHub PR 머지', labelEn: 'GitHub PR merge', color: '#38BDF8', requiresTwoStep: true },
  github_workflow: { label: 'Actions 배포 실행', labelEn: 'Actions deploy run', color: '#A78BFA', requiresTwoStep: true },
  cbt_approve: { label: 'CBT 피드백 승인', labelEn: 'CBT feedback approval', color: '#4ADE80', requiresTwoStep: true },
  standard: { label: '일반 AI 결재', labelEn: 'AI approval', color: '#D6B889', requiresTwoStep: false },
};

export const ApprovalCommandInboxDrawer: React.FC<ApprovalCommandInboxDrawerProps> = ({
  locale,
  isNoir,
  brandName,
  initialTab = 'approvals',
  officeStateRead,
  approvals,
  commands,
  syncingApprovals,
  syncNotice,
  onSyncLiveApprovals,
  onDecideApproval,
  onExecuteApproval,
  onTriggerRelayBriefing,
  onClose,
}) => {
  const en = locale === 'en';
  const [tab, setTab] = useState<'approvals' | 'commands'>(initialTab);
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);
  const [confirmItem, setConfirmItem] = useState<PendingApprovalItem | null>(null);
  const [confirmNote, setConfirmNote] = useState<string>('');
  const [executing, setExecuting] = useState<boolean>(false);
  const [execFeedback, setExecFeedback] = useState<{
    ok: boolean;
    message: string;
    manualUrl?: string | null;
  } | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const confirmIdRef = useRef<string | null>(null);
  const timerApi: TimerApi = {
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => window.clearTimeout(id),
  };

  useEffect(() => {
    confirmIdRef.current = confirmItem?.id ?? null;
  }, [confirmItem]);

  useEffect(() => () => clearConfirmCloseTimer(closeTimerRef, timerApi), []);

  const pendingApprovals = approvals.filter((a) => a.status === 'pending');
  const historyApprovals = approvals.filter((a) => a.status !== 'pending').slice(0, 6);
  const stateReadable = officeStateRead === 'read' || officeStateRead === 'stale';
  const realPendingCount = countRealPending(approvals);
  const approvalCountView = resolveReadCount(officeStateRead, realPendingCount);
  const commandCountView = resolveReadCount(officeStateRead, commands.length);
  const approvalCountText = stateReadable ? approvalCountView.text : '–';
  const commandCountText = stateReadable ? commandCountView.text : '–';
  const stateMarkLabel = readMarkLabel(officeStateRead, BOARD_ACTIVITY_COPY[locale].sourceKey.labels, locale);
  const confirmCurrent = confirmItem ? approvals.find((a) => a.id === confirmItem.id) : undefined;
  const confirmStaleOrMissing = Boolean(confirmItem && (!confirmCurrent || confirmCurrent.status !== 'pending'));
  const confirmLocked = Boolean(confirmItem && !confirmItem.isSimulated && officeStateRead !== 'read');

  const openConfirmFor = (item: PendingApprovalItem) => {
    clearConfirmCloseTimer(closeTimerRef, timerApi);
    confirmIdRef.current = item.id;
    setConfirmItem(item);
    setConfirmNote('');
    setExecFeedback(null);
  };

  const closeConfirm = () => {
    clearConfirmCloseTimer(closeTimerRef, timerApi);
    confirmIdRef.current = null;
    setConfirmItem(null);
    setExecFeedback(null);
  };

  const handleConfirmExecute = async () => {
    if (!confirmItem || executing) return;
    const current = approvals.find((a) => a.id === confirmItem.id);
    if (!current || current.status !== 'pending') {
      setExecFeedback({
        ok: false,
        message: en ? 'Already handled. Please refresh the list.' : '이미 처리된 결재예요. 목록을 다시 확인해 주세요.',
      });
      return;
    }
    setExecuting(true);
    setExecFeedback(null);
    try {
      const res = await onExecuteApproval(current, confirmNote.trim() || undefined);
      if (res.ok) {
        const executedId = current.id;
        setExecFeedback({
          ok: true,
          message: res.summary || (en ? 'Executed after step 2 safety check.' : '2단계 안전 확인 후 실행을 완료했습니다.'),
        });
        scheduleConfirmCloseTimer(closeTimerRef, timerApi, 1200, () => {
          if (!shouldCloseConfirmItem(confirmIdRef.current, executedId)) return;
          setConfirmItem(null);
          setExecFeedback(null);
        });
      } else {
        setExecFeedback({
          ok: false,
          message: res.error || (en ? 'Check execution permissions or the external API response.' : '실행 권한 또는 외부 API 응답을 확인해 주세요.'),
          manualUrl: res.manualUrl || current.externalUrl || null,
        });
      }
    } finally {
      setExecuting(false);
    }
  };

  return (
    <>
      <aside
        data-testid="slice-inbox-drawer"
        style={{
          position: 'absolute',
          top: 14,
          right: 14,
          width: 372,
          maxWidth: 'calc(100vw - 28px)',
          maxHeight: 'calc(100% - 28px)',
          overflowY: 'auto',
          overflowX: 'hidden',
          boxSizing: 'border-box',
          padding: 13,
          borderRadius: 14,
          background: isNoir ? 'rgba(15, 17, 22, 0.96)' : 'rgba(255, 255, 255, 0.97)',
          border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
          backdropFilter: 'blur(14px)',
          boxShadow: '0 16px 40px rgba(0,0,0,0.36)',
          zIndex: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div>
            <div style={{ fontSize: 12.5, fontWeight: 700 }}>
              {brandName} · {en ? 'Approvals · Command inbox' : '통합 결재 · 명령 인박스'}
            </div>
            <div style={{ fontSize: 10.5, opacity: 0.65 }}>
              {en ? 'Live PR/CBT 2-step execution · 1st-pass briefings' : '실데이터 PR/CBT 2단계 실행 · 하이브리드 1차 브리핑'}
            </div>
          </div>
          <button
            type="button"
            data-testid="inbox-close-btn"
            onClick={onClose}
            style={{
              border: 'none',
              background: 'transparent',
              color: 'inherit',
              opacity: 0.65,
              cursor: 'pointer',
              fontSize: 14,
            }}
          >
            ✕
          </button>
        </div>

        {/* Segmented Tab Switcher */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 4,
            padding: 3,
            borderRadius: 10,
            background: isNoir ? 'rgba(255,255,255,0.06)' : 'rgba(24,24,27,0.06)',
          }}
        >
          <button
            type="button"
            data-testid="inbox-tab-approvals"
            onClick={() => setTab('approvals')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              padding: '6px 8px',
              borderRadius: 8,
              border: 'none',
              background: tab === 'approvals' ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
              color: tab === 'approvals' ? (isNoir ? '#0E0F12' : '#FFFFFF') : 'inherit',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: 'pointer',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <span>{en ? `Approvals (${approvalCountText})` : `결재 대기 (${approvalCountText})`}</span>
            {approvalCountView.kind ? (
              <SourceMark
                kind={approvalCountView.kind}
                isNoir={isNoir}
                onLight={tab === 'approvals' ? isNoir : !isNoir}
                label={stateMarkLabel}
              />
            ) : null}
          </button>
          <button
            type="button"
            data-testid="inbox-tab-commands"
            onClick={() => setTab('commands')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              padding: '6px 8px',
              borderRadius: 8,
              border: 'none',
              background: tab === 'commands' ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
              color: tab === 'commands' ? (isNoir ? '#0E0F12' : '#FFFFFF') : 'inherit',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: 'pointer',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <span>{en ? `Commands (${commandCountText})` : `명령 타임라인 (${commandCountText})`}</span>
            {commandCountView.kind ? (
              <SourceMark
                kind={commandCountView.kind}
                isNoir={isNoir}
                onLight={tab === 'commands' ? isNoir : !isNoir}
                label={stateMarkLabel}
              />
            ) : null}
          </button>
        </div>

        {tab === 'approvals' ? (
          <>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                data-testid="inbox-sync-live-btn"
                disabled={syncingApprovals}
                onClick={() => void onSyncLiveApprovals()}
                style={{
                  flex: 1,
                  padding: '6.5px 9px',
                  borderRadius: 9,
                  border: '1px solid rgba(56, 189, 248, 0.5)',
                  background: 'rgba(56, 189, 248, 0.14)',
                  color: isNoir ? '#7DD3FC' : '#0369A1',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: syncingApprovals ? 'wait' : 'pointer',
                }}
              >
                {syncingApprovals
                  ? (en ? 'Syncing PR · CBT…' : 'PR · CBT 동기화 중...')
                  : (en ? '↻ Sync live PR · CBT' : '↻ 실제 PR · CBT 동기화')}
              </button>
              <button
                type="button"
                data-testid="inbox-relay-btn"
                onClick={() =>
                  onTriggerRelayBriefing(
                    pendingApprovals[0]?.title || (locale === 'en' ? 'Connector and approval review' : '연동 상태 및 결재 점검'),
                    pendingApprovals[0]?.sourceApp || 'live-ops'
                  )
                }
                style={{
                  padding: '6.5px 9px',
                  borderRadius: 9,
                  border: '1px solid rgba(214, 184, 137, 0.5)',
                  background: 'rgba(214, 184, 137, 0.14)',
                  color: 'inherit',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {en ? '3-way briefing' : '3자 릴레이 브리핑'}
              </button>
            </div>

            {syncNotice && (
              <div
                data-testid="inbox-sync-notice"
                style={{
                  fontSize: 10.5,
                  padding: '6px 9px',
                  borderRadius: 8,
                  background: isNoir ? 'rgba(74, 222, 128, 0.12)' : 'rgba(22, 101, 52, 0.08)',
                  color: isNoir ? '#86EFAC' : '#166534',
                  fontWeight: 600,
                }}
              >
                {syncNotice}
              </div>
            )}

            {pendingApprovals.length === 0 ? (
              <div
                style={{
                  fontSize: 11,
                  opacity: 0.72,
                  padding: '12px 10px',
                  borderRadius: 10,
                  background: isNoir ? 'rgba(255,255,255,0.04)' : 'rgba(24,24,27,0.04)',
                  lineHeight: 1.5,
                }}
              >
                {stateReadable ? (
                  en ? (
                    <>
                      No pending approvals right now. Press <strong>Sync live PR · CBT</strong> above to load open GitHub PRs and open CBT feedback.
                    </>
                  ) : (
                    <>
                      현재 대기 중인 결재가 없습니다. 상단 <strong>실제 PR · CBT 동기화</strong>를 누르면 열린 GitHub PR과 미결 CBT 피드백을 불러옵니다.
                    </>
                  )
                ) : (
                  en ? 'Not read yet. Available after Chairman sign-in.' : '아직 읽지 못했어요. 의장 로그인 뒤에 보여요.'
                )}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {pendingApprovals.map((item) => {
                  const actKind: ApprovalActionType = item.actionType ?? 'standard';
                  const meta = ACTION_TYPE_META[actKind];
                  const decisionLocked = officeStateRead !== 'read' && !item.isSimulated;
                  return (
                    <div
                      key={item.id}
                      data-testid={`inbox-approval-item-${item.id}`}
                      style={{
                        padding: 10,
                        borderRadius: 10,
                        background: isNoir ? 'rgba(255,255,255,0.045)' : 'rgba(24,24,27,0.04)',
                        border: isNoir ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(24,24,27,0.1)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 5,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontSize: 10, fontWeight: 700, color: meta.color }}>
                          {item.isSimulated ? (
                            <>
                              <span data-source="staged">{en ? '△ Staged' : '△ 연출'}</span> · {en ? meta.labelEn : meta.label} · {item.sourceApp}
                            </>
                          ) : (
                            `● ${en ? meta.labelEn : meta.label} · ${item.sourceApp}`
                          )}
                        </span>
                        {item.externalUrl && (
                          <a
                            href={item.externalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ fontSize: 10, fontWeight: 700, color: '#38BDF8', textDecoration: 'none' }}
                          >
                            {en ? 'Source ↗' : '원본 ↗'}
                          </a>
                        )}
                      </div>
                      <div style={{ fontSize: 12, fontWeight: 700, lineHeight: 1.35 }}>{item.title}</div>
                      {item.summary && (
                        <div style={{ fontSize: 10.5, opacity: 0.72, lineHeight: 1.4 }}>{item.summary}</div>
                      )}
                      {item.executionResult?.ok === false && (
                        <div style={{ fontSize: 10, color: '#F87171', lineHeight: 1.35 }}>
                          ⚠ {item.executionResult.error}
                          {item.executionResult.manualUrl && (
                            <>
                              {' '}
                              <a
                                href={item.executionResult.manualUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{ color: '#38BDF8', fontWeight: 700 }}
                              >
                                {en ? 'Open manually ↗' : '수동 열기 ↗'}
                              </a>
                            </>
                          )}
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                        <button
                          type="button"
                          data-testid="inbox-open-confirm-btn"
                          disabled={decisionLocked}
                          onClick={() => openConfirmFor(item)}
                          style={{
                            flex: 1,
                            padding: '5.5px 9px',
                            borderRadius: 8,
                            border: 'none',
                            background: '#4ADE80',
                            color: '#0E0F12',
                            fontSize: 11,
                            fontWeight: 700,
                            opacity: decisionLocked ? 0.45 : 1,
                            cursor: decisionLocked ? 'not-allowed' : 'pointer',
                          }}
                        >
                          {meta.requiresTwoStep
                            ? (en ? 'Step 2 confirm · run' : '2단계 확인 · 실행')
                            : (en ? 'Approve' : '승인 확인')}
                        </button>
                        <button
                          type="button"
                          disabled={decisionLocked}
                          onClick={() => void onDecideApproval(item, 'reject')}
                          style={{
                            padding: '5.5px 10px',
                            borderRadius: 8,
                            border: isNoir ? '1px solid rgba(255,255,255,0.18)' : '1px solid rgba(24,24,27,0.18)',
                            background: 'transparent',
                            color: 'inherit',
                            fontSize: 11,
                            fontWeight: 600,
                            opacity: decisionLocked ? 0.45 : 1,
                            cursor: decisionLocked ? 'not-allowed' : 'pointer',
                          }}
                        >
                          {en ? 'Decline' : '반려'}
                        </button>
                      </div>
                      {decisionLocked && (
                        <div style={{ fontSize: 10.5, opacity: 0.78, marginTop: 2, lineHeight: 1.4 }}>
                          {en ? 'Reconnecting right now, so approvals are paused.' : '연결을 다시 확인하는 중이라 지금은 결재할 수 없어요.'}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {historyApprovals.length > 0 && (
              <div style={{ marginTop: 4 }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, opacity: 0.6, marginBottom: 5 }}>
                  {en ? 'Recent approval history' : '최근 결재 처리 내역'}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {historyApprovals.map((item) => (
                    <div
                      key={item.id}
                      style={{
                        fontSize: 10.5,
                        padding: '6px 8px',
                        borderRadius: 8,
                        background: isNoir ? 'rgba(255,255,255,0.035)' : 'rgba(24,24,27,0.035)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 6,
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.isSimulated ? <span data-source="staged">{en ? 'Staged · ' : '연출 · '}</span> : null}
                        {item.title}
                      </span>
                      <span
                        style={{
                          fontSize: 9.5,
                          fontWeight: 700,
                          color: item.status === 'approved' ? '#4ADE80' : '#A1A1AA',
                          flexShrink: 0,
                        }}
                      >
                        {item.executionStatus === 'executed' ? 'EXECUTED' : item.status.toUpperCase()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            {commands.length === 0 ? (
              <div
                style={{
                  fontSize: 11,
                  opacity: 0.72,
                  padding: '12px 10px',
                  borderRadius: 10,
                  background: isNoir ? 'rgba(255,255,255,0.04)' : 'rgba(24,24,27,0.04)',
                  lineHeight: 1.5,
                }}
              >
                {stateReadable
                  ? en
                    ? 'No commands sent yet. Send a command to see its owner, route (OAuth worker or MCP), and status here.'
                    : '아직 보낸 지시가 없습니다. 임원에게 지시를 보내면 담당자, 실행 경로(OAuth 워커 또는 MCP), 진행 상태가 여기에 표시됩니다.'
                  : en
                    ? 'Not read yet. Available after Chairman sign-in.'
                    : '아직 읽지 못했어요. 의장 로그인 뒤에 보여요.'}
              </div>
            ) : (
              commands.slice(0, 12).map((cmd) => {
                const { label: statusLabel, color: statusColor } = describeCommandStatus(cmd, locale);
                const routeLine = describeCommandRoute(cmd, locale);
                return (
                  <div
                    key={cmd.id}
                    data-testid={`inbox-cmd-${cmd.id}`}
                    style={{
                      padding: 9,
                      borderRadius: 10,
                      background: isNoir ? 'rgba(255,255,255,0.045)' : 'rgba(24,24,27,0.04)',
                      border: isNoir ? '1px solid rgba(255,255,255,0.09)' : '1px solid rgba(24,24,27,0.09)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontSize: 10.5, fontWeight: 700 }}>
                        {describeCommandAgent(cmd.agentId)}
                      </span>
                      <span style={{ fontSize: 9.5, fontWeight: 700, color: statusColor }}>{statusLabel}</span>
                    </div>
                    <div style={{ fontSize: 11.5, fontWeight: 600, lineHeight: 1.38 }}>{cmd.note}</div>
                    {routeLine && (
                      <div
                        data-testid="inbox-cmd-route"
                        style={{ fontSize: 10, opacity: 0.72, lineHeight: 1.4, fontVariantNumeric: 'tabular-nums' }}
                      >
                        {routeLine}
                        {cmd.status === 'pending' && cmd.dispatchReasonKo && (
                          <div style={{ marginTop: 2 }}>{cmd.dispatchReasonKo}</div>
                        )}
                      </div>
                    )}
                    {cmd.aiBrief && (
                      <div
                        data-testid="inbox-cmd-brief"
                        style={{
                          fontSize: 10.8,
                          lineHeight: 1.45,
                          padding: '6.5px 8.5px',
                          borderRadius: 8,
                          background: isNoir ? 'rgba(56, 189, 248, 0.12)' : 'rgba(3, 105, 161, 0.08)',
                          border: '1px solid rgba(56, 189, 248, 0.25)',
                        }}
                      >
                        <div style={{ fontSize: 9.5, fontWeight: 700, color: '#38BDF8', marginBottom: 2 }}>
                          {en ? '● 1st briefing' : '● 1차 브리핑'} ({describeBriefSource(cmd, locale)})
                        </div>
                        {cmd.aiBrief}
                      </div>
                    )}
                    {cmd.ackResult && (
                      <div style={{ fontSize: 10.5, color: statusColor, lineHeight: 1.4 }}>
                        {cmd.status === 'failed' ? '✕' : cmd.status === 'running' ? '…' : '✓'} {cmd.ackResult}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </aside>

      {/* 2-Step Production Safety Confirmation Modal (zIndex: 30 — always above drawers on desktop & mobile!) */}
      {confirmItem && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="inbox-confirm-modal"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.62)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            zIndex: 30,
          }}
        >
          <div
            style={{
              width: 380,
              maxWidth: '100%',
              padding: 16,
              borderRadius: 16,
              background: isNoir ? '#14161B' : '#FFFFFF',
              color: isNoir ? '#F4F4F5' : '#18181B',
              border: '1px solid rgba(214, 184, 137, 0.55)',
              boxShadow: '0 24px 60px rgba(0,0,0,0.5)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 700, color: '#D6B889' }}>
              {en ? '● Step 2 safety check · Live production run' : '● 2단계 안전 확인 · 실제 프로덕션 실행'}
            </div>
            <div style={{ fontSize: 14, fontWeight: 800, lineHeight: 1.35 }}>{confirmItem.title}</div>
            <div
              style={{
                fontSize: 11.5,
                padding: '8px 10px',
                borderRadius: 9,
                background: isNoir ? 'rgba(255,255,255,0.05)' : 'rgba(24,24,27,0.05)',
                lineHeight: 1.48,
              }}
            >
              <div>
                {en ? 'Action type: ' : '실행 유형: '}
                <strong>
                  {en
                    ? ACTION_TYPE_META[confirmItem.actionType ?? 'standard'].labelEn
                    : ACTION_TYPE_META[confirmItem.actionType ?? 'standard'].label}
                </strong>
              </div>
              {confirmItem.meta?.repo ? (
                <div>
                  {en ? 'Repository: ' : '대상 저장소: '}<strong>{String(confirmItem.meta.repo)}</strong>
                </div>
              ) : null}
              {confirmItem.meta?.pullNumber ? (
                <div>
                  {en ? 'Pull request: ' : '대상 PR: '}<strong>#{String(confirmItem.meta.pullNumber)} (Squash Merge)</strong>
                </div>
              ) : null}
              {confirmItem.meta?.feedbackId ? (
                <div>
                  {en ? 'CBT report: ' : '대상 CBT 리포트: '}<strong>#{String(confirmItem.meta.feedbackId)} → approved_for_dev</strong>
                </div>
              ) : null}
              {confirmItem.summary && <div style={{ opacity: 0.78, marginTop: 4 }}>{confirmItem.summary}</div>}
            </div>

            <input
              type="text"
              data-testid="inbox-confirm-note-input"
              value={confirmNote}
              onChange={(e) => setConfirmNote(e.target.value)}
              placeholder={en ? 'Optional: approval note for the audit log…' : '선택: 감사 원장에 남길 승인 메모...'}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '7px 10px',
                borderRadius: 8,
                border: isNoir ? '1px solid rgba(255,255,255,0.16)' : '1px solid rgba(24,24,27,0.18)',
                background: isNoir ? 'rgba(255,255,255,0.05)' : '#FFFFFF',
                color: 'inherit',
                fontSize: 11.5,
              }}
            />

            {execFeedback && (
              <div
                data-testid="inbox-confirm-feedback"
                style={{
                  fontSize: 11,
                  padding: '7px 9px',
                  borderRadius: 8,
                  background: execFeedback.ok ? 'rgba(74, 222, 128, 0.14)' : 'rgba(248, 113, 113, 0.15)',
                  color: execFeedback.ok ? '#4ADE80' : '#F87171',
                  lineHeight: 1.4,
                }}
              >
                {execFeedback.message}
                {execFeedback.manualUrl && (
                  <div style={{ marginTop: 4 }}>
                    <a
                      href={execFeedback.manualUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: '#38BDF8', fontWeight: 700, textDecoration: 'none' }}
                    >
                      {en ? 'Handle manually in external console ↗' : '외부 콘솔에서 수동 처리 ↗'}
                    </a>
                  </div>
                )}
              </div>
            )}

            {confirmLocked && (
              <div style={{ fontSize: 10.5, opacity: 0.78, lineHeight: 1.4 }}>
                {en ? 'Reconnecting right now, so approvals are paused.' : '연결을 다시 확인하는 중이라 지금은 결재할 수 없어요.'}
              </div>
            )}

            {confirmStaleOrMissing && !execFeedback && (
              <div style={{ fontSize: 10.5, opacity: 0.78, lineHeight: 1.4 }}>
                {en ? 'Already handled. Please refresh the list.' : '이미 처리된 결재예요. 목록을 다시 확인해 주세요.'}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 2 }}>
              <button
                type="button"
                data-testid="inbox-confirm-cancel-btn"
                disabled={executing}
                onClick={closeConfirm}
                style={{
                  flex: 1,
                  padding: '8px 10px',
                  borderRadius: 9,
                  border: isNoir ? '1px solid rgba(255,255,255,0.18)' : '1px solid rgba(24,24,27,0.18)',
                  background: 'transparent',
                  color: 'inherit',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {en ? 'Cancel' : '취소'}
              </button>
              <button
                type="button"
                data-testid="inbox-confirm-execute-btn"
                disabled={executing || confirmLocked || confirmStaleOrMissing}
                onClick={() => void handleConfirmExecute()}
                style={{
                  flex: 1.4,
                  padding: '8px 10px',
                  borderRadius: 9,
                  border: 'none',
                  background: '#4ADE80',
                  color: '#0E0F12',
                  fontSize: 12,
                  fontWeight: 800,
                  opacity: confirmLocked || confirmStaleOrMissing ? 0.45 : 1,
                  cursor: executing ? 'wait' : confirmLocked || confirmStaleOrMissing ? 'not-allowed' : 'pointer',
                }}
              >
                {executing ? (en ? 'Running…' : '실행 중...') : (en ? 'Confirm and run' : '최종 실행 확인')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

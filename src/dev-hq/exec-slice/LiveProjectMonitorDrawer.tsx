import React, { useMemo, useState } from 'react';
import { finishPreview, monitorTab, previewRequest, projectMetrics, projectStatus, type MonitorTab } from './liveProjectMonitor.ts';
import { SourceShapeSvg } from '../../hq/AgentSymbols.tsx';
import { BOARD_ACTIVITY_COPY } from '../devHqCopy.ts';
import type { ExecLiveActorState } from './execSuiteRenderer.ts';
import type { LiveIntegrationStatus } from './officeCanvasOverlays.ts';
import { DevLiveBoardPanel, RecentEndedList } from './DevLiveBoard.tsx';
import { isCheckedOkIntegration, type ReadState } from './sourcedCount.ts';
import type { DevLiveBoardState } from './useDevLiveBoard.ts';

export interface RealProjectRecentFile {
  readonly path: string;
  readonly area: string;
  readonly sizeKb: number;
  readonly updatedAtIso: string;
}

export interface RealProjectPendingSecret {
  readonly key: string;
  readonly priority: string;
  readonly category: string;
  readonly targets: readonly string[];
}

export interface RealProjectSnapshotDto {
  /** False when this company has no project files on the server: every project number is then null. */
  readonly linked?: boolean;
  readonly collectedAtIso: string;
  readonly project: {
    readonly name: string;
    readonly version: string;
    readonly scriptCount: number;
    readonly dependencyCount: number;
  };
  readonly workspace: {
    readonly fileCounts: { src: number; server: number; tests: number; docs: number };
    readonly totalTrackedFiles: number;
    readonly recentFiles: readonly RealProjectRecentFile[];
  };
  readonly secrets: {
    readonly available: boolean;
    readonly total: number;
    readonly registered: number;
    readonly pending: number;
    readonly pendingP0Count: number;
    readonly readinessPct: number;
    readonly pendingP0Items: readonly RealProjectPendingSecret[];
    readonly repository: string;
    readonly gcpProjectId: string;
  };
  readonly stitch: {
    readonly available: boolean;
    readonly title: string;
    readonly screenCount: number;
    readonly hasDesignMd: boolean;
    readonly hasUxAudit: boolean;
  };
  readonly upm: {
    readonly available: boolean;
    readonly flowCount: number;
  };
  readonly cbt: {
    readonly available: boolean;
    readonly openCount: number;
    readonly p0Count: number;
    readonly recentOpen: readonly {
      readonly id: number;
      readonly severity: string;
      readonly category: string;
      readonly route: string;
      readonly summary: string;
    }[];
  };
  readonly liveOps: {
    readonly pendingApprovalsCount: number;
    readonly pendingCommandsCount: number;
  };
}

export interface ExecutiveActivityRecord {
  readonly id: string;
  readonly timestampIso: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly role: string;
  readonly source: string;
  readonly action: string;
  readonly targetZone: string;
  readonly projectArea: string;
  readonly targetRef: string | null;
  readonly meaningKo: string;
  readonly modelId: string | null;
}

export interface FilePreviewState {
  readonly loading: boolean;
  readonly path: string;
  readonly content: string | null;
  readonly lineCount?: number;
  readonly sizeKb?: number;
  readonly truncated?: boolean;
  readonly error?: string | null;
}

interface LiveProjectMonitorDrawerProps {
  readonly isNoir: boolean;
  readonly locale?: 'ko' | 'en';
  readonly tenantId: string;
  readonly brandName: string;
  /** Null for client packs, which have no development board. */
  readonly devBoard: DevLiveBoardState | null;
  readonly actors: readonly ExecLiveActorState[];
  readonly projectSnapshot: RealProjectSnapshotDto | null;
  readonly activityLog: readonly ExecutiveActivityRecord[];
  readonly integrations: Record<string, LiveIntegrationStatus>;
  readonly integrationsRead?: ReadState;
  readonly refreshing: boolean;
  readonly thinkingAgentId: string | null;
  readonly onRefreshProject: () => void;
  readonly onFocusActor: (actorId: string) => void;
  readonly onTriggerThink: (agentId: string) => void;
  readonly onClose: () => void;
}

const AREA_LABELS_KO: Record<string, string> = {
  github: 'GitHub PR/CI',
  secrets: 'P0 운영 시크릿',
  cbt: 'CBT 피드백',
  stitch: 'Stitch 디자인',
  infra: '인프라 · Edge',
  codebase: '실제 코드베이스',
  commands: '에이전트 명령 큐',
  approvals: '승인 결재',
  break: '리프레시',
};

const AREA_LABELS_EN: Record<string, string> = {
  github: 'GitHub PR/CI',
  secrets: 'P0 ops secrets',
  cbt: 'CBT feedback',
  stitch: 'Stitch design',
  infra: 'Infra · Edge',
  codebase: 'Live codebase',
  commands: 'Agent command queue',
  approvals: 'Approvals',
  break: 'Break',
};

const ACTION_LABELS_KO: Record<string, string> = {
  WORK_FOCUS: '책상 집중',
  RETURN_DESK: '자리 복귀',
  BOARDROOM: '대회의실 이동',
  WINDOW: '창가 인프라 점검',
  CURTAIN_TOGGLE: '채광·커튼 조절',
  FREE_ROAM: '현장 점검 이동',
  COFFEE: '에스프레소 리프레시',
  TIDY_DESK: '책상 정돈',
  VM_SESSION: 'VM 세션',
  VM_CHAT: 'VM 응답',
  VM_CODE: 'VM 구현',
  VM_VERIFY: 'VM 검증',
  VM_AUDIT: 'VM 감사',
  VM_DONE: 'VM 완료',
  VM_ERROR: 'VM 중단',
};

const ACTION_LABELS_EN: Record<string, string> = {
  WORK_FOCUS: 'Desk focus',
  RETURN_DESK: 'Back to desk',
  BOARDROOM: 'To boardroom',
  WINDOW: 'Window infra check',
  CURTAIN_TOGGLE: 'Light · curtain',
  FREE_ROAM: 'Floor check',
  COFFEE: 'Espresso break',
  TIDY_DESK: 'Tidy desk',
  VM_SESSION: 'VM session',
  VM_CHAT: 'VM reply',
  VM_CODE: 'VM code',
  VM_VERIFY: 'VM verify',
  VM_AUDIT: 'VM audit',
  VM_DONE: 'VM done',
  VM_ERROR: 'VM stopped',
};

function isVmSessionRecord(item: ExecutiveActivityRecord): boolean {
  return item.source === 'vm-session' || item.source === 'oauth-worker' || item.action.startsWith('VM_');
}

function isInspectableProjectPath(ref: string | null | undefined): boolean {
  if (!ref) return false;
  const clean = ref.trim();
  return (
    clean === 'package.json' ||
    clean === 'README.md' ||
    clean === 'AGENTS.md' ||
    /^(?:src|server|docs|\.stitch|tests)\/[A-Za-z0-9._/-]+$/.test(clean)
  );
}

function formatClock(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '--:--:--';
    return d.toLocaleTimeString('ko-KR', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '--:--:--';
  }
}

export const LiveProjectMonitorDrawer: React.FC<LiveProjectMonitorDrawerProps> = ({
  isNoir,
  locale,
  tenantId,
  brandName,
  devBoard,
  actors,
  projectSnapshot: readSnapshot,
  activityLog,
  integrations,
  integrationsRead,
  refreshing,
  thinkingAgentId,
  onRefreshProject,
  onFocusActor,
  onTriggerThink,
  onClose,
}) => {
  const [selectedTab, setActiveTab] = useState<MonitorTab>(devBoard ? 'board' : 'movements');
  const activeTab = monitorTab(selectedTab, !!devBoard);
  const [actorFilter, setActorFilter] = useState<string>('ALL');
  const [vmOnly, setVmOnly] = useState<boolean>(false);
  const [filePreview, setFilePreview] = useState<FilePreviewState | null>(null);

  const filteredActivity = useMemo(() => {
    const byActor = actorFilter === 'ALL' ? activityLog : activityLog.filter((item) => item.agentId === actorFilter);
    const list = vmOnly ? byActor.filter(isVmSessionRecord) : byActor;
    return list.slice(0, 30);
  }, [activityLog, actorFilter, vmOnly]);

  const boardLocale = devBoard?.locale ?? locale ?? 'ko';
  const en = boardLocale === 'en';
  const areaLabels = en ? AREA_LABELS_EN : AREA_LABELS_KO;
  const actionLabels = en ? ACTION_LABELS_EN : ACTION_LABELS_KO;

  const handleInspectFile = async (relPath: string) => {
    const request = { loading: true, path: relPath, content: null };
    setFilePreview(request);
    const complete = (result: FilePreviewState) =>
      setFilePreview(current => finishPreview(current, request, result));
    try {
      const res = await fetch(...previewRequest(tenantId, relPath));
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        content?: string;
        lineCount?: number;
        sizeKb?: number;
        truncated?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        complete({
          loading: false,
          path: relPath,
          content: null,
          error: data.error || (en ? 'Could not load file preview.' : '파일 미리보기를 불러올 수 없습니다.'),
        });
        return;
      }
      complete({
        loading: false,
        path: relPath,
        content: data.content ?? '',
        lineCount: data.lineCount,
        sizeKb: data.sizeKb,
        truncated: data.truncated,
        error: null,
      });
    } catch {
      complete({
        loading: false,
        path: relPath,
        content: null,
        error: en ? 'Could not reach the file preview server.' : '프로젝트 파일 미리보기 서버에 연결하지 못했습니다.',
      });
    }
  };

  const surfaceBg = isNoir ? 'rgba(15, 17, 22, 0.96)' : 'rgba(255, 255, 255, 0.97)';
  const notLinked = readSnapshot?.linked === false;
  const projectSnapshot = notLinked ? null : readSnapshot;
  const cardBg = isNoir ? 'rgba(255,255,255,0.045)' : 'rgba(24,24,27,0.04)';
  const borderSubtle = isNoir ? '1px solid rgba(255,255,255,0.11)' : '1px solid rgba(24,24,27,0.12)';
  const mutedText = isNoir ? '#A1A1AA' : '#52525B';
  const status = projectStatus(!!projectSnapshot, refreshing, boardLocale);
  const metrics = projectSnapshot && projectMetrics(projectSnapshot.secrets, projectSnapshot.cbt, boardLocale);
  const boardCopy = devBoard?.copy ?? BOARD_ACTIVITY_COPY[boardLocale];
  const cutout = isNoir ? '#0E0F12' : '#FFFFFF';
  const gcpOk =
    (integrationsRead === undefined || integrationsRead === 'read') &&
    isCheckedOkIntegration(integrations.gcp);
  // A view-only reader gets how many secrets are missing, without their names.
  const pendingP0Items = projectSnapshot?.secrets.pendingP0Items ?? [];
  const p0NamesHidden = pendingP0Items.length === 0 && (projectSnapshot?.secrets.pendingP0Count ?? 0) > 0;
  const notCheckedLabel = boardLocale === 'en' ? 'Not checked' : '확인 전';
  const notLinkedLabel = boardLocale === 'en' ? 'No project is linked to this company.' : '이 회사에 연결된 프로젝트 자료가 없어요.';

  return (
    <aside
      data-testid="slice-project-monitor-drawer"
      className="exec-slice-monitor-drawer"
      style={{
        position: 'absolute',
        top: 14,
        right: 14,
        width: activeTab === 'board' ? 592 : 396,
        maxWidth: 'calc(100vw - 28px)',
        maxHeight: 'calc(100% - 88px)',
        overflowY: 'auto',
        overflowX: 'hidden',
        boxSizing: 'border-box',
        padding: 13,
        borderRadius: 14,
        background: surfaceBg,
        border: isNoir ? '1px solid rgba(255,255,255,0.15)' : '1px solid rgba(24,24,27,0.15)',
        backdropFilter: 'blur(16px)',
        boxShadow: '0 18px 44px rgba(0,0,0,0.36)',
        zIndex: 21,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: gcpOk ? '#4ADE80' : '#71717A',
                flexShrink: 0,
              }}
            />
            <span style={{ fontSize: 12.5, fontWeight: 700, letterSpacing: '-0.01em' }}>
              {brandName} · {devBoard ? (en ? 'Development board' : '개발 현황판') : (en ? 'Project activity monitor' : '실 프로젝트 동작 모니터')}
              {!gcpOk ? ` · ${notCheckedLabel}` : ''}
            </span>
          </div>
          <div style={{ fontSize: 10.5, color: mutedText, marginTop: 1 }}>
            {notLinked ? notLinkedLabel : projectSnapshot
              ? `${projectSnapshot.project.name} v${projectSnapshot.project.version} · ${en ? `${projectSnapshot.workspace.totalTrackedFiles} tracked files` : `추적 파일 ${projectSnapshot.workspace.totalTrackedFiles}개`}`
              : status.message}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
          <button
            type="button"
            data-testid="monitor-refresh-btn"
            disabled={refreshing}
            onClick={onRefreshProject}
            style={{
              padding: '4px 8px',
              borderRadius: 8,
              border: borderSubtle,
              background: cardBg,
              color: 'inherit',
              fontSize: 10.5,
              fontWeight: 600,
              cursor: refreshing ? 'wait' : 'pointer',
            }}
          >
            {status.button}
          </button>
          <button
            type="button"
            aria-label={en ? 'Close monitor' : '모니터 닫기'}
            onClick={onClose}
            style={{
              border: 'none',
              background: 'transparent',
              color: 'inherit',
              opacity: 0.7,
              cursor: 'pointer',
              fontSize: 14,
              padding: '2px 4px',
            }}
          >
            ✕
          </button>
        </div>
      </div>

      {/* Tab Switcher */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: devBoard ? '1fr 1fr 1fr' : '1fr 1fr',
          gap: 4,
          padding: 3,
          borderRadius: 10,
          background: cardBg,
          border: borderSubtle,
        }}
      >
        {devBoard && (
          <button
            type="button"
            data-testid="monitor-tab-board"
            onClick={() => setActiveTab('board')}
            style={{
              padding: '6px 8px',
              borderRadius: 7,
              border: 'none',
              background: activeTab === 'board' ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
              color: activeTab === 'board' ? (isNoir ? '#18181B' : '#FFFFFF') : 'inherit',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            {en ? 'Dev board' : '개발 현황'}
          </button>
        )}
        <button
          type="button"
          data-testid="monitor-tab-movements"
          onClick={() => setActiveTab('movements')}
          style={{
            padding: '6px 8px',
            borderRadius: 7,
            border: 'none',
            background: activeTab === 'movements' ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
            color: activeTab === 'movements' ? (isNoir ? '#18181B' : '#FFFFFF') : 'inherit',
            fontSize: 11.5,
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          {boardLocale === 'en' ? 'Office activity' : '사무실 동작'} ({actors.length})
        </button>
        <button
          type="button"
          data-testid="monitor-tab-project"
          onClick={() => setActiveTab('project')}
          style={{
            padding: '6px 8px',
            borderRadius: 7,
            border: 'none',
            background: activeTab === 'project' ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
            color: activeTab === 'project' ? (isNoir ? '#18181B' : '#FFFFFF') : 'inherit',
            fontSize: 11.5,
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          {devBoard ? (en ? 'Code · Secrets' : '코드·시크릿') : (en ? 'Project status' : '실 프로젝트 현황')}
        </button>
      </div>

      {/* Inline Safe Read-Only File Preview Panel */}
      {filePreview && (
        <div
          data-testid="monitor-file-preview"
          style={{
            padding: 10,
            borderRadius: 10,
            background: isNoir ? 'rgba(9, 10, 14, 0.96)' : 'rgba(244, 244, 245, 0.98)',
            border: '1px solid rgba(56, 189, 248, 0.45)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <div style={{ fontSize: 11, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {filePreview.path}
            </div>
            <button
              type="button"
              onClick={() => setFilePreview(null)}
              style={{
                border: 'none',
                background: 'transparent',
                color: 'inherit',
                fontSize: 11,
                cursor: 'pointer',
                opacity: 0.75,
              }}
            >
              {en ? 'Close' : '닫기'}
            </button>
          </div>
          {filePreview.loading ? (
            <div style={{ fontSize: 11, color: mutedText }}>{en ? 'Loading read-only preview…' : '읽기 전용 미리보기 불러오는 중...'}</div>
          ) : filePreview.error ? (
            <div style={{ fontSize: 11, color: '#F87171' }}>{filePreview.error}</div>
          ) : (
            <>
              <div style={{ fontSize: 10, color: mutedText }}>
                {en
                  ? `${filePreview.lineCount ?? 0} lines · ${filePreview.sizeKb ?? 0}KB${filePreview.truncated ? ' (top excerpt)' : ''}`
                  : `총 ${filePreview.lineCount ?? 0}줄 · ${filePreview.sizeKb ?? 0}KB${filePreview.truncated ? ' (상단 일부 표시)' : ''}`}
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: 8,
                  borderRadius: 7,
                  background: isNoir ? '#0B0C10' : '#FFFFFF',
                  border: borderSubtle,
                  fontSize: 10.5,
                  lineHeight: 1.45,
                  maxHeight: 190,
                  overflow: 'auto',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                }}
              >
                {filePreview.content}
              </pre>
            </>
          )}
        </div>
      )}

      {devBoard && activeTab === 'board' && <DevLiveBoardPanel state={devBoard} isNoir={isNoir} />}

      {/* TAB 1: Live Executive Movements & Meanings */}
      {activeTab === 'movements' && (
        <>
          {devBoard && devBoard.recentEndedTasks.length > 0 && (
            <div className={`dev-board ${isNoir ? 'is-noir' : 'is-day'}`}>
              <RecentEndedList
                tasks={devBoard.recentEndedTasks}
                locale={boardLocale}
                copy={boardCopy}
                now={devBoard.now}
                isNoir={isNoir}
                stale={devBoard.recentEndedStale}
                lastCheckedIso={devBoard.recentEndedLastCheckedIso}
              />
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            {actors.map((actor) => {
              const areaLabel = areaLabels[actor.projectArea || ''] || (en ? 'Operations' : '실무 운영');
              const isMoving = actor.activity === 'WALKING';
              const isThinking = thinkingAgentId === actor.id;
              const inspectable = isInspectableProjectPath(actor.targetRef);
              const latestVmLog = activityLog.find(
                (item) => item.agentId === actor.id && isVmSessionRecord(item)
              );

              return (
                <div
                  key={actor.id}
                  data-testid={`monitor-actor-card-${actor.id}`}
                  style={{
                    padding: '9px 10px',
                    borderRadius: 11,
                    background: cardBg,
                    border: isMoving
                      ? '1px solid rgba(74, 222, 128, 0.5)'
                      : borderSubtle,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: '50%',
                          background: isThinking ? '#FDE68A' : isMoving ? '#4ADE80' : '#38BDF8',
                          flexShrink: 0,
                        }}
                      />
                      <strong style={{ fontSize: 12 }}>{actor.nickname}</strong>
                      <span style={{ fontSize: 10.5, color: mutedText }}>{actor.roleBadge}</span>
                    </div>
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        padding: '2px 7px',
                        borderRadius: 6,
                        background: isMoving
                          ? 'rgba(74, 222, 128, 0.16)'
                          : isNoir
                            ? 'rgba(255,255,255,0.08)'
                            : 'rgba(24,24,27,0.08)',
                        color: isMoving ? (isNoir ? '#86EFAC' : '#166534') : 'inherit',
                      }}
                    >
                      {isThinking ? (en ? 'Deciding…' : '실무 판단 중...') : (en ? (actor.actionLocationLabel ?? actor.actionLocationLabelKo) : actor.actionLocationLabelKo)}
                    </span>
                  </div>

                  {/* Exact Meaning of Current Physical Action */}
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 5, fontSize: 11.5, lineHeight: 1.42, fontWeight: 500 }}>
                    <span style={{ flexShrink: 0, marginTop: 2 }}>
                      <SourceShapeSvg
                        kind={actor.statusSource}
                        size={12}
                        cutoutColor={cutout}
                        label={boardCopy.sourceKey.labels[actor.statusSource]}
                      />
                    </span>
                    <span>{actor.actionMeaningKo || actor.lastBrainThought || actor.statusKo}</span>
                  </div>

                  {latestVmLog && (
                    <button
                      type="button"
                      data-testid={`monitor-actor-vm-log-${actor.id}`}
                      onClick={() => {
                        setActorFilter(actor.id);
                        setVmOnly(true);
                      }}
                      style={{
                        textAlign: 'left',
                        padding: '4.5px 7px',
                        borderRadius: 7,
                        border: borderSubtle,
                        background: isNoir ? 'rgba(0, 0, 0, 0.28)' : 'rgba(24, 24, 27, 0.04)',
                        color: 'inherit',
                        fontSize: 10,
                        lineHeight: 1.35,
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 1.5,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, color: mutedText }}>
                        <span style={{ fontWeight: 700 }}>
                          {actionLabels[latestVmLog.action] || (en ? 'VM session' : 'VM 세션')}
                          {latestVmLog.modelId ? ` · ${latestVmLog.modelId}` : ''}
                        </span>
                        <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                          {formatClock(latestVmLog.timestampIso)}
                        </span>
                      </div>
                      <div style={{ opacity: 0.92, wordBreak: 'break-word' }}>{latestVmLog.meaningKo}</div>
                    </button>
                  )}

                  {/* Area + Clickable Target Artifact + Controls */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0, flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          color: isNoir ? '#D6B889' : '#92400E',
                        }}
                      >
                        [{areaLabel}]
                      </span>
                      {actor.targetRef &&
                        (inspectable ? (
                          <button
                            type="button"
                            onClick={() => void handleInspectFile(actor.targetRef!)}
                            style={{
                              border: borderSubtle,
                              background: isNoir ? 'rgba(56, 189, 248, 0.12)' : 'rgba(2, 132, 199, 0.08)',
                              color: isNoir ? '#7DD3FC' : '#0369A1',
                              borderRadius: 6,
                              padding: '1.5px 6px',
                              fontSize: 10,
                              fontWeight: 600,
                              cursor: 'pointer',
                              maxWidth: 195,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={en ? `View ${actor.targetRef} (read-only)` : `${actor.targetRef} 읽기 전용 열람`}
                          >
                            {actor.targetRef}
                          </button>
                        ) : (
                          <span style={{ fontSize: 10, color: mutedText }}>{actor.targetRef}</span>
                        ))}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <button
                        type="button"
                        onClick={() => onFocusActor(actor.id)}
                        style={{
                          padding: '2.5px 7px',
                          borderRadius: 6,
                          border: borderSubtle,
                          background: 'transparent',
                          color: 'inherit',
                          fontSize: 10,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        {en ? 'Focus' : '포커스'}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(thinkingAgentId)}
                        onClick={() => onTriggerThink(actor.id)}
                        style={{
                          padding: '2.5px 7px',
                          borderRadius: 6,
                          border: borderSubtle,
                          background: cardBg,
                          color: 'inherit',
                          fontSize: 10,
                          fontWeight: 600,
                          cursor: thinkingAgentId ? 'wait' : 'pointer',
                        }}
                      >
                        {en ? 'Decide again' : '실무 재판단'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Chronological Movement & Decision Audit Timeline */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 2 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, fontWeight: 700 }}>{boardLocale === 'en' ? 'Movement and VM session log' : '이동 및 VM 세션 기록'}</span>
              <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
                {[
                  { id: 'ALL', label: en ? 'All' : '전체' },
                  { id: 'exec-ceo', label: 'Anchor' },
                  { id: 'exec-aro', label: 'Mirror' },
                  { id: 'exec-cto', label: 'Forge' },
                  { id: 'dept-cto-stitch', label: 'Prism' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setActorFilter(f.id)}
                    style={{
                      padding: '2px 6px',
                      borderRadius: 6,
                      border: borderSubtle,
                      background: actorFilter === f.id ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
                      color: actorFilter === f.id ? (isNoir ? '#18181B' : '#FFFFFF') : mutedText,
                      fontSize: 10,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {f.label}
                  </button>
                ))}
                <button
                  type="button"
                  data-testid="monitor-vm-only-toggle"
                  aria-pressed={vmOnly}
                  onClick={() => setVmOnly((prev) => !prev)}
                  style={{
                    padding: '2px 6px',
                    borderRadius: 6,
                    border: borderSubtle,
                    background: vmOnly ? (isNoir ? 'rgba(255,255,255,0.18)' : 'rgba(24,24,27,0.14)') : 'transparent',
                    color: vmOnly ? 'inherit' : mutedText,
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {en ? 'VM only' : 'VM만'}
                </button>
              </div>
            </div>

            {filteredActivity.length === 0 ? (
              <div
                style={{
                  padding: '12px 10px',
                  borderRadius: 10,
                  background: cardBg,
                  border: borderSubtle,
                  fontSize: 11,
                  color: mutedText,
                  textAlign: 'center',
                }}
              >
                {vmOnly
                  ? en
                    ? 'No VM session logs yet. Send an AIN Talk or direct command to record logs per agent.'
                    : '표시할 VM 세션 로그가 아직 없습니다. AIN Talk이나 직접 지시를 보내면 담당자별 로그가 기록됩니다.'
                  : boardLocale === 'en' ? 'No activity to show yet.' : '아직 표시할 활동이 없어요.'}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 230, overflowY: 'auto' }}>
                {filteredActivity.map((item) => {
                  const actionKo = actionLabels[item.action] || item.action;
                  const areaKo = areaLabels[item.projectArea] || item.projectArea;
                  const canPreview = isInspectableProjectPath(item.targetRef);
                  const isVm = isVmSessionRecord(item);
                  const sourceLabel =
                    item.source === 'vm-session'
                      ? (en ? 'VM session' : 'VM 세션')
                      : item.source === 'oauth-worker'
                        ? (en ? 'OAuth worker' : 'OAuth 워커')
                        : item.source === 'ain-talk'
                          ? 'AIN Talk'
                          : (en ? 'Auto' : '자율');
                  return (
                    <div
                      key={item.id}
                      data-testid="monitor-timeline-item"
                      style={{
                        padding: '7px 8.5px',
                        borderRadius: 9,
                        background: cardBg,
                        border: borderSubtle,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 3,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10.5, flexWrap: 'wrap' }}>
                          <SourceShapeSvg
                            kind={item.source === 'vm-session' || item.source === 'oauth-worker' || item.source === 'ain-talk' ? 'self_reported' : 'staged'}
                            size={11}
                            cutoutColor={cutout}
                            label={boardCopy.sourceKey.labels[item.source === 'vm-session' || item.source === 'oauth-worker' || item.source === 'ain-talk' ? 'self_reported' : 'staged']}
                          />
                          <strong>{item.agentName.split('(')[0].trim()}</strong>
                          <span
                            style={{
                              color:
                                item.action === 'VM_ERROR'
                                  ? '#FBBF24'
                                  : isNoir
                                    ? '#86EFAC'
                                    : '#166534',
                              fontWeight: 700,
                            }}
                          >
                            {actionKo}
                          </span>
                          <span style={{ color: mutedText }}>· {sourceLabel}</span>
                        </div>
                        <span style={{ fontSize: 10, color: mutedText, fontVariantNumeric: 'tabular-nums' }}>
                          {formatClock(item.timestampIso)}
                        </span>
                      </div>
                      <div style={{ fontSize: 11, lineHeight: 1.38, wordBreak: 'break-word' }}>{item.meaningKo}</div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10, color: mutedText, flexWrap: 'wrap' }}>
                        <span>#{areaKo}</span>
                        {isVm && item.modelId && <span>· {item.modelId}</span>}
                        {item.targetRef &&
                          (canPreview ? (
                            <button
                              type="button"
                              onClick={() => void handleInspectFile(item.targetRef!)}
                              style={{
                                border: 'none',
                                background: 'transparent',
                                color: isNoir ? '#7DD3FC' : '#0369A1',
                                padding: 0,
                                fontSize: 10,
                                cursor: 'pointer',
                                textDecoration: 'underline',
                              }}
                            >
                              {item.targetRef}
                            </button>
                          ) : (
                            <span>· {item.targetRef}</span>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* TAB 2: Live Real Project State */}
      {activeTab === 'project' && notLinked && (
        <div data-testid="monitor-project-not-linked" style={{ fontSize: 11.5, color: mutedText, padding: 12, textAlign: 'center' }}>
          {notLinkedLabel}
        </div>
      )}
      {activeTab === 'project' && !notLinked && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          {projectSnapshot && metrics ? (
            <>
              {/* 2x2 Real Workspace KPI Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <div style={{ padding: 9, borderRadius: 10, background: cardBg, border: borderSubtle }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, color: mutedText }}>
                    <SourceShapeSvg kind={projectSnapshot.collectedAtIso ? 'measured' : 'unknown'} size={11} cutoutColor={cutout} label={boardCopy.sourceKey.labels[projectSnapshot.collectedAtIso ? 'measured' : 'unknown']} />
                    <span>{en ? 'Tracked source files' : '실제 소스 파일'}</span>
                  </div>
                  <div style={{ fontSize: 16, fontWeight: 800, marginTop: 2 }}>
                    {projectSnapshot.workspace.totalTrackedFiles}
                  </div>
                  <div style={{ fontSize: 10, color: mutedText, marginTop: 2 }}>
                    src {projectSnapshot.workspace.fileCounts.src} · server {projectSnapshot.workspace.fileCounts.server} · tests {projectSnapshot.workspace.fileCounts.tests}
                  </div>
                </div>
                <div style={{ padding: 9, borderRadius: 10, background: cardBg, border: borderSubtle }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, color: mutedText }}>
                    <SourceShapeSvg kind={projectSnapshot.secrets.available && projectSnapshot.collectedAtIso ? 'measured' : 'not_connected'} size={11} cutoutColor={cutout} label={boardCopy.sourceKey.labels[projectSnapshot.secrets.available && projectSnapshot.collectedAtIso ? 'measured' : 'not_connected']} />
                    <span>{en ? 'Ops secrets ready' : '운영 시크릿 준비율'}</span>
                  </div>
                  <div style={{ fontSize: 16, fontWeight: 800, marginTop: 2 }}>
                    {metrics.readiness}
                  </div>
                  <div style={{ fontSize: 10, color: !projectSnapshot.secrets.available ? mutedText : projectSnapshot.secrets.pendingP0Count > 0 ? '#FBBF24' : '#4ADE80', marginTop: 2 }}>
                    {metrics.detail}
                  </div>
                </div>
                <div style={{ padding: 9, borderRadius: 10, background: cardBg, border: borderSubtle }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, color: mutedText }}>
                    <SourceShapeSvg kind={projectSnapshot.stitch.available && projectSnapshot.collectedAtIso ? 'measured' : 'not_connected'} size={11} cutoutColor={cutout} label={boardCopy.sourceKey.labels[projectSnapshot.stitch.available && projectSnapshot.collectedAtIso ? 'measured' : 'not_connected']} />
                    <span>{en ? 'Stitch · UPM contract' : 'Stitch · UPM 계약'}</span>
                  </div>
                  <div style={{ fontSize: 16, fontWeight: 800, marginTop: 2 }}>
                    {en ? `${projectSnapshot.stitch.screenCount} screens` : `${projectSnapshot.stitch.screenCount} 스크린`}
                  </div>
                  <div style={{ fontSize: 10, color: mutedText, marginTop: 2 }}>
                    DESIGN.md {projectSnapshot.stitch.hasDesignMd ? 'OK' : (en ? 'missing' : '없음')} · UPM {en ? `${projectSnapshot.upm.flowCount}` : `${projectSnapshot.upm.flowCount}건`}
                  </div>
                </div>
                <div style={{ padding: 9, borderRadius: 10, background: cardBg, border: borderSubtle }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, color: mutedText }}>
                    <SourceShapeSvg kind={projectSnapshot.collectedAtIso ? 'measured' : 'unknown'} size={11} cutoutColor={cutout} label={boardCopy.sourceKey.labels[projectSnapshot.collectedAtIso ? 'measured' : 'unknown']} />
                    <span>{boardLocale === 'en' ? 'Operations queue' : '운영 대기열'}</span>
                  </div>
                  <div style={{ fontSize: 16, fontWeight: 800, marginTop: 2 }}>
                    {en
                      ? `Approvals ${projectSnapshot.liveOps.pendingApprovalsCount} · Queue ${projectSnapshot.liveOps.pendingCommandsCount}`
                      : `결재 ${projectSnapshot.liveOps.pendingApprovalsCount} · 큐 ${projectSnapshot.liveOps.pendingCommandsCount}`}
                  </div>
                  <div style={{ fontSize: 10, color: mutedText, marginTop: 2 }}>
                    {metrics.feedback} · {gcpOk ? integrations.gcp?.metric || 'GCP OK' : notCheckedLabel}
                  </div>
                </div>
              </div>

              {/* Pending P0 Secrets (Names/Categories Only — Zero Values) */}
              <div style={{ padding: 9, borderRadius: 10, background: cardBg, border: borderSubtle }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5 }}>
                  <span style={{ fontSize: 11, fontWeight: 700 }}>
                    {en ? 'Missing P0 ops secrets (keys only)' : '미등록 P0 운영 시크릿 (키 이름만 표시)'}
                  </span>
                  {!p0NamesHidden && <button
                    type="button"
                    onClick={() => void handleInspectFile('docs/PRODUCTION_SECRETS_CHECKLIST.json')}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: isNoir ? '#7DD3FC' : '#0369A1',
                      fontSize: 10,
                      cursor: 'pointer',
                    }}
                  >
                    {en ? 'View checklist' : '체크리스트 보기'}
                  </button>}
                </div>
                {p0NamesHidden ? (
                  <div data-testid="monitor-p0-names-hidden" style={{ fontSize: 11, color: mutedText }}>
                    {boardLocale === 'en'
                      ? `${projectSnapshot.secrets.pendingP0Count} missing. Names are hidden in view-only mode.`
                      : `${projectSnapshot.secrets.pendingP0Count}건이 미등록이에요. 보기 전용에서는 이름을 표시하지 않아요.`}
                  </div>
                ) : !projectSnapshot.secrets.available || pendingP0Items.length === 0 ? (
                  <div style={{ fontSize: 11, color: projectSnapshot.secrets.available ? '#4ADE80' : mutedText }}>{metrics.emptyChecklist}</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {pendingP0Items.slice(0, 6).map((sec) => (
                      <div
                        key={sec.key}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          fontSize: 10.5,
                        }}
                      >
                        <code
                          title={sec.key}
                          style={{
                            fontFamily: 'ui-monospace, monospace',
                            fontWeight: 700,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            maxWidth: '58%',
                          }}
                        >
                          {sec.key}
                        </code>
                        <span
                          title={sec.category}
                          style={{
                            color: mutedText,
                            fontSize: 10,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            textAlign: 'right',
                            maxWidth: '40%',
                          }}
                        >
                          {sec.category}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recently Modified Real Project Files */}
              <div style={{ padding: 9, borderRadius: 10, background: cardBg, border: borderSubtle }}>
                <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 6 }}>
                  {en ? 'Recently changed workspace files (click to view)' : '최근 수정된 실제 워크스페이스 파일 (클릭 시 열람)'}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {projectSnapshot.workspace.recentFiles.slice(0, 8).map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      data-testid="monitor-recent-file-btn"
                      onClick={() => void handleInspectFile(f.path)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        width: '100%',
                        padding: '5px 7px',
                        borderRadius: 7,
                        border: borderSubtle,
                        background: isNoir ? 'rgba(255,255,255,0.03)' : '#FFFFFF',
                        color: 'inherit',
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                    >
                      <span
                        style={{
                          fontSize: 10.5,
                          fontFamily: 'ui-monospace, monospace',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {f.path}
                      </span>
                      <span style={{ fontSize: 10, color: mutedText, flexShrink: 0 }}>{f.sizeKb}KB</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div style={{ fontSize: 11.5, color: mutedText, padding: 12, textAlign: 'center' }}>
              {status.message}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};

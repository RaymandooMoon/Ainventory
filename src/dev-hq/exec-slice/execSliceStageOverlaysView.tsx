import '../devHq.css';
import './execSuiteSlice.css';
import './devLiveBoard.css';
import { SourceShapeSvg } from '../../hq/AgentSymbols.tsx';
import { RecentEndedList, SourceKey } from './DevLiveBoard.tsx';
import { formatLastCheckedLabel } from './execLiveTelemetryBridge.ts';
import { missionP0Label } from './liveProjectMonitor.ts';
import { countRealPending, isCheckedOkIntegration } from './sourcedCount.ts';
import type { useSliceCoreState } from './execSliceCoreState.ts';
import type { useSliceLiveEffects } from './execSliceLiveEffects.ts';
import type { useSliceViewModel } from './execSliceViewModel.ts';
import type { createSliceCommandActions } from './execSliceCommandActions.ts';

/** Executive movement and meaning strip. */
export function renderMissionStrip(
  v: ReturnType<typeof useSliceCoreState> & ReturnType<typeof useSliceLiveEffects> & ReturnType<typeof useSliceViewModel> & ReturnType<typeof createSliceCommandActions>,
) {
  const { hudHidden, projectSnapshot: readSnapshot, missionStripCollapsed, setMissionStripCollapsed, publicViewMode, mooncrewMode, selected, snapshot, brainThinkingAgentId, toggleRightDrawer, isNoir, handleFocusActorFromAinTalk, locale, boardCopy, publicKeyCounts, sourceKeyOpen, setSourceKeyOpen, liveOpsTasks, nowMs, integrations, integrationsRead } = v;
  // A company without linked project files has no P0 count to show.
  const projectSnapshot = readSnapshot?.linked === false ? null : readSnapshot;
  const gcpOk = integrationsRead === 'read' && isCheckedOkIntegration(integrations.gcp);
  const cutout = isNoir ? '#0E0F12' : '#FFFFFF';
  if (!hudHidden && !selected && publicViewMode && !mooncrewMode) {
    return (
      <section
        className={`dev-board dev-board-strip exec-slice-mission-strip ${isNoir ? 'is-noir' : 'is-day'}`}
        data-collapsed={!sourceKeyOpen}
        data-testid="public-source-key-strip"
        aria-label={boardCopy.sourceKey.title}
      >
        <SourceKey
          counts={publicKeyCounts}
          copy={boardCopy}
          isNoir={isNoir}
          open={sourceKeyOpen}
          onToggle={() => setSourceKeyOpen((prev) => !prev)}
          testId="public-source-key"
        />
        {liveOpsTasks.loadError && (liveOpsTasks.activeTasks.length > 0 || liveOpsTasks.recentCompletedTasks.length > 0) && (
          <span className="dev-board-note" data-testid="public-source-last-checked">
            {formatLastCheckedLabel(liveOpsTasks.lastCheckedIso, locale)}
          </span>
        )}
        {sourceKeyOpen && liveOpsTasks.recentCompletedTasks.length > 0 && (
          <RecentEndedList
            tasks={liveOpsTasks.recentCompletedTasks}
            locale={locale}
            copy={boardCopy}
            now={nowMs}
            isNoir={isNoir}
            limit={4}
            stale={liveOpsTasks.loadError}
            lastCheckedIso={liveOpsTasks.lastCheckedIso}
          />
        )}
      </section>
    );
  }
  return (
!hudHidden && !publicViewMode && !selected && snapshot && (
          <div
            data-testid="slice-live-mission-strip"
            className={`dev-board exec-slice-mission-strip ${isNoir ? 'is-noir' : 'is-day'}`}
            style={{
              position: 'absolute',
              top: 14,
              left: 14,
              zIndex: 16,
              width: missionStripCollapsed ? 'auto' : 308,
              maxWidth: 'calc(100vw - 28px)',
              borderRadius: 12,
              padding: missionStripCollapsed ? '6px 10px' : '8px 10px',
              background: isNoir ? 'rgba(14, 16, 21, 0.84)' : 'rgba(255, 255, 255, 0.90)',
              border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.12)',
              backdropFilter: 'blur(14px)',
              boxShadow: '0 10px 28px rgba(0,0,0,0.24)',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <SourceKey
              counts={publicKeyCounts}
              copy={boardCopy}
              isNoir={isNoir}
              open={sourceKeyOpen}
              onToggle={() => setSourceKeyOpen((prev) => !prev)}
              testId="mission-source-key"
            />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <button
                type="button"
                onClick={() => setMissionStripCollapsed((prev) => !prev)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: 'inherit',
                  padding: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <span style={{ width: 6.5, height: 6.5, borderRadius: '50%', background: gcpOk ? '#4ADE80' : '#71717A' }} />
                <span>
                  {locale === 'en' ? 'Project activity monitor' : '실 프로젝트 동작 모니터'}
                  {projectSnapshot ? ` · ${missionP0Label(projectSnapshot.secrets, locale)}` : ''}
                  {!gcpOk ? (locale === 'en' ? ' · Not checked' : ' · 확인 전') : ''}
                </span>
                <span style={{ opacity: 0.6, fontSize: 10 }}>{missionStripCollapsed ? '▾' : '▴'}</span>
              </button>
              {!missionStripCollapsed && (
                <button
                  type="button"
                  onClick={() => toggleRightDrawer('monitor')}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: isNoir ? '#86EFAC' : '#166534',
                    fontSize: 10.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  {locale === 'en' ? 'Details ↗' : '상세 ↗'}
                </button>
              )}
            </div>

            {!missionStripCollapsed && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 7 }}>
                {snapshot.actors.map((actor) => {
                  const isMoving = actor.activity === 'WALKING';
                  const isThinking = brainThinkingAgentId === actor.id;
                  return (
                    <button
                      key={actor.id}
                      type="button"
                      data-testid={`mission-strip-actor-${actor.id}`}
                      onClick={() => handleFocusActorFromAinTalk(actor.id)}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                        textAlign: 'left',
                        width: '100%',
                        padding: '5px 7px',
                        borderRadius: 8,
                        border: isMoving
                          ? '1px solid rgba(74, 222, 128, 0.45)'
                          : isNoir
                            ? '1px solid rgba(255,255,255,0.08)'
                            : '1px solid rgba(24,24,27,0.08)',
                        background: isNoir ? 'rgba(255,255,255,0.04)' : 'rgba(24,24,27,0.035)',
                        color: 'inherit',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10.5, fontWeight: 700 }}>
                          <SourceShapeSvg kind={actor.statusSource} size={11} cutoutColor={cutout} label={boardCopy.sourceKey.labels[actor.statusSource]} />
                          {actor.nickname} · {actor.roleBadge}
                        </span>
                        <span
                          style={{
                            fontSize: 9.5,
                            fontWeight: 700,
                            color: isThinking
                              ? '#FDE68A'
                              : isMoving
                                ? isNoir
                                  ? '#86EFAC'
                                  : '#166534'
                                : isNoir
                                  ? '#A1A1AA'
                                  : '#52525B',
                          }}
                        >
                          {isThinking ? (locale === 'en' ? 'Deciding…' : '실무 판단 중...') : (locale === 'en' ? (actor.actionLocationLabel ?? actor.actionLocationLabelKo) : actor.actionLocationLabelKo)}
                        </span>
                      </div>
                      <div
                        style={{
                          fontSize: 10.5,
                          opacity: 0.88,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {actor.actionMeaningKo || actor.statusKo}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )
  );
}

/** Floating zoom controls. */
export function renderZoomControls(
  v: ReturnType<typeof useSliceCoreState> & ReturnType<typeof useSliceLiveEffects> & ReturnType<typeof useSliceViewModel> & ReturnType<typeof createSliceCommandActions>,
) {
  const { ctrlRef, setPreset, snapshot, isNoir } = v;
  const en = v.locale === 'en';
  return (
        <div
          data-testid="slice-zoom-dock"
          className={`exec-slice-zoom-dock ${isNoir ? 'is-noir' : 'is-day'}`}
          role="group"
          aria-label={en ? 'Zoom controls' : '화면 줌 조절'}
        >
          <button
            type="button"
            data-testid="slice-zoom-out"
            className="exec-slice-zoom-btn"
            aria-label={en ? 'Zoom out' : '축소'}
            onClick={() => ctrlRef.current?.zoomBy(0.82)}
          >
            −
          </button>
          <button
            type="button"
            data-testid="slice-zoom-reset"
            className="exec-slice-zoom-btn exec-slice-zoom-readout"
            aria-label={en ? 'Reset zoom' : '화면 배율 초기화'}
            onClick={() => {
              setPreset('ALL');
              ctrlRef.current?.resetCamera();
            }}
          >
            {Math.round((snapshot?.zoom ?? 1) * 100)}%
          </button>
          <button
            type="button"
            data-testid="slice-zoom-in"
            className="exec-slice-zoom-btn"
            aria-label={en ? 'Zoom in' : '확대'}
            onClick={() => ctrlRef.current?.zoomBy(1.22)}
          >
            +
          </button>
        </div>
  );
}

/** Restore pill in HUD wallpaper mode. */
export function renderHudRestore(
  v: ReturnType<typeof useSliceCoreState> & ReturnType<typeof useSliceLiveEffects> & ReturnType<typeof useSliceViewModel> & ReturnType<typeof createSliceCommandActions>,
) {
  const { hudHidden, setHudHidden, publicViewMode, officeStateRead, approvals, toggleRightDrawer } = v;
  const en = v.locale === 'en';
  const realPendingCount = countRealPending(approvals);
  const showPendingBadge = (officeStateRead === 'read' || officeStateRead === 'stale') && realPendingCount > 0;
  return (
hudHidden && (
          <div
            style={{
              position: 'absolute',
              bottom: 16,
              right: 16,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              zIndex: 25,
            }}
          >
            {!publicViewMode && showPendingBadge && (
              <button
                type="button"
                data-testid="slice-hud-quick-approval"
                onClick={() => {
                  setHudHidden(false);
                  toggleRightDrawer('inbox', 'approvals');
                }}
                className="exec-slice-approval-pulse"
                style={{
                  padding: '7px 13px',
                  borderRadius: 999,
                  border: '1px solid rgba(251, 191, 36, 0.8)',
                  background: 'rgba(24, 18, 8, 0.88)',
                  color: '#FDE68A',
                  backdropFilter: 'blur(12px)',
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {en
                  ? `● Review ${realPendingCount} pending approval${realPendingCount === 1 ? '' : 's'}`
                  : `● 결재 대기 ${realPendingCount}건 바로 확인`}
              </button>
            )}
            <button
              type="button"
              data-testid="slice-hud-restore"
              onClick={() => setHudHidden(false)}
              style={{
                padding: '7px 14px',
                borderRadius: 999,
                border: '1px solid rgba(255,255,255,0.22)',
                background: 'rgba(14, 15, 18, 0.78)',
                color: '#F4F4F5',
                backdropFilter: 'blur(12px)',
                fontSize: 11.5,
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow: '0 8px 24px rgba(0,0,0,0.38)',
              }}
            >
              {en ? 'Show HUD (H)' : 'HUD 복원 (H)'}
            </button>
          </div>
        )
  );
}

/** Human approval card. */
export function renderApprovalCard(
  v: ReturnType<typeof useSliceCoreState> & ReturnType<typeof useSliceLiveEffects> & ReturnType<typeof useSliceViewModel> & ReturnType<typeof createSliceCommandActions>,
) {
  const { rightDrawer, ainTalkOpen, hudHidden, publicViewMode, officeStateRead, approvalHighlight, approvals, toggleRightDrawer, handleApprovalDecision, isNoir, selectedLive } = v;
  const en = v.locale === 'en';
  const topApproval = approvals[0];
  const decisionLocked = Boolean(topApproval && officeStateRead !== 'read' && !topApproval.isSimulated);
  return (
!hudHidden && !publicViewMode && topApproval && rightDrawer !== 'inbox' && !ainTalkOpen && !selectedLive && (
          <aside
            data-testid="slice-approval-card"
            style={{
              position: 'absolute',
              // AIN Talk 버튼이 반려 버튼을 가리지 않도록 그 위에 둡니다.
              bottom: 80,
              right: 16,
              width: 304,
              maxWidth: 'calc(100vw - 32px)',
              maxHeight: 'min(46dvh, 320px)',
              overflowY: 'auto',
              boxSizing: 'border-box',
              padding: 13,
              borderRadius: 14,
              background: isNoir ? 'rgba(18, 20, 25, 0.95)' : 'rgba(255, 255, 255, 0.96)',
              border: approvalHighlight ? '2px solid #4ADE80' : '1px solid rgba(214, 184, 137, 0.65)',
              backdropFilter: 'blur(12px)',
              boxShadow: approvalHighlight
                ? '0 0 0 4px rgba(74,222,128,0.25), 0 14px 36px rgba(0,0,0,0.36)'
                : '0 14px 36px rgba(0,0,0,0.34)',
              zIndex: 24,
              transition: 'box-shadow 0.25s ease, border-color 0.25s ease',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <span style={{ fontSize: 10.5, fontWeight: 700, color: '#D6B889' }}>
                {topApproval.isSimulated ? (
                  <>
                    <span data-source="staged">{en ? '△ Staged' : '△ 연출'}</span> ·{' '}
                    {en ? `External AI approval (${topApproval.sourceApp})` : `외부 AI 승인 요청 (${topApproval.sourceApp})`}
                  </>
                ) : (
                  en ? `● External AI approval (${topApproval.sourceApp})` : `● 외부 AI 승인 요청 (${topApproval.sourceApp})`
                )}
              </span>
              {topApproval.externalUrl && (
                <a
                  href={topApproval.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="slice-approval-external-link"
                  style={{ fontSize: 10.5, fontWeight: 700, color: '#38BDF8', textDecoration: 'none' }}
                >
                  {en ? 'View source ↗' : '원본 확인 ↗'}
                </a>
              )}
            </div>
            <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.35 }}>{topApproval.title}</div>
            {topApproval.summary && (
              <div style={{ fontSize: 11.5, opacity: 0.78, marginTop: 5, lineHeight: 1.4 }}>{topApproval.summary}</div>
            )}
            <div style={{ display: 'flex', gap: 7, marginTop: 11 }}>
              <button
                type="button"
                data-testid="slice-approve-btn"
                disabled={decisionLocked}
                onClick={() => {
                  const act = topApproval.actionType;
                  if (act === 'github_merge' || act === 'github_workflow' || act === 'cbt_approve') {
                    toggleRightDrawer('inbox', 'approvals');
                  } else {
                    void handleApprovalDecision(topApproval, 'approve');
                  }
                }}
                style={{
                  flex: 1,
                  padding: '6.5px 10px',
                  borderRadius: 9,
                  border: 'none',
                  background: '#4ADE80',
                  color: '#0E0F12',
                  fontSize: 12,
                  fontWeight: 700,
                  opacity: decisionLocked ? 0.45 : 1,
                  cursor: decisionLocked ? 'not-allowed' : 'pointer',
                }}
              >
                {topApproval.actionType && topApproval.actionType !== 'standard'
                  ? (en ? 'Step 2 safety check →' : '2단계 안전 확인 →')
                  : topApproval.isSimulated
                    ? en ? 'Practice approval' : '연습 승인'
                    : en ? 'Approve' : '승인'}
              </button>
              <button
                type="button"
                data-testid="slice-reject-btn"
                disabled={decisionLocked}
                onClick={() => void handleApprovalDecision(topApproval, 'reject')}
                style={{
                  padding: '6.5px 12px',
                  borderRadius: 9,
                  border: isNoir ? '1px solid rgba(255,255,255,0.2)' : '1px solid rgba(24,24,27,0.2)',
                  background: 'transparent',
                  color: 'inherit',
                  fontSize: 12,
                  fontWeight: 600,
                  opacity: decisionLocked ? 0.45 : 1,
                  cursor: decisionLocked ? 'not-allowed' : 'pointer',
                }}
              >
                {en ? 'Decline' : '반려'}
              </button>
            </div>
            {decisionLocked && (
              <div style={{ fontSize: 10.5, opacity: 0.78, marginTop: 8, lineHeight: 1.4 }}>
                {en ? 'Reconnecting right now, so approvals are paused.' : '연결을 다시 확인하는 중이라 지금은 결재할 수 없어요.'}
              </div>
            )}
          </aside>
        )
  );
}

/** Track C: Spatial direct-click feedback toast. */
export function renderSpatialToast(
  v: ReturnType<typeof useSliceCoreState> & ReturnType<typeof useSliceLiveEffects> & ReturnType<typeof useSliceViewModel> & ReturnType<typeof createSliceCommandActions>,
) {
  const { spatialToast } = v;
  if (!spatialToast) return null;
  return (
    <div className="exec-slice-spatial-toast" role="status" data-testid="slice-spatial-toast">
      {spatialToast}
    </div>
  );
}

/** Track D: Mooncrew flagship showcase conversion card in `/dev` spectator mode (Stitch HUD B). */
export function renderMooncrewFunnelCard(
  v: ReturnType<typeof useSliceCoreState> & ReturnType<typeof useSliceLiveEffects> & ReturnType<typeof useSliceViewModel> & ReturnType<typeof createSliceCommandActions>,
) {
  const { hudHidden, publicViewMode, mooncrewMode, chairmanAuthenticated, setCastingStudioOpen } = v;
  const en = v.locale === 'en';
  if (hudHidden || mooncrewMode || chairmanAuthenticated || !publicViewMode) return null;
  return (
    <aside className="exec-slice-funnel-card" data-testid="slice-mooncrew-funnel-cta" aria-label={en ? 'Get started with Mooncrew' : 'Mooncrew 시작 안내'}>
      <span className="exec-slice-funnel-eyebrow">MOONCREW STUDIO</span>
      <p className="exec-slice-funnel-copy">{en ? 'Seat your own AI team in this office' : '내 AI 동료도 이 사무실에 앉혀 보세요'}</p>
      <a className="exec-slice-funnel-primary" href="/hq/">{en ? 'Start Mooncrew' : 'Mooncrew 시작하기'}</a>
      <button
        type="button"
        className="exec-slice-funnel-secondary"
        data-testid="slice-funnel-avatar-preview"
        onClick={() => setCastingStudioOpen(true)}
      >
        {en ? 'Preview avatars' : '아바타 미리 고르기'}
      </button>
    </aside>
  );
}

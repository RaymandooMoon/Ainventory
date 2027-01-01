import '../devHq.css';
import './execSuiteSlice.css';
import { ApprovalCommandInboxDrawer } from './ApprovalCommandInboxDrawer.tsx';
import { OfficeIntegrationsDrawer } from './OfficeIntegrationsDrawer.tsx';
import { SaasOnboardingShareDrawer } from './SaasOnboardingShareDrawer.tsx';
import { prefixSlashCommand, SLASH_COMMAND_SUGGESTIONS } from './slashCommandParser.ts';
import { LiveProjectMonitorDrawer } from './LiveProjectMonitorDrawer.tsx';
import { SourceMark } from './SourcedCount.tsx';
import {
  countRealPending,
  formatIntegrationCheckSummary,
  readMarkLabel,
  resolveReadCount,
} from './sourcedCount.ts';
import type { DevLiveBoardState } from './useDevLiveBoard.ts';
import { hasBoardControlledActors } from './execSandboxGuard.ts';
import { WEATHER_OPTIONS, WEATHER_LEVEL_OPTIONS, TIME_PRESETS, APP_EVENTS, weatherHasLevels } from './execSliceShared.ts';
import type { useSliceCoreState } from './execSliceCoreState.ts';
import type { useSliceLiveEffects } from './execSliceLiveEffects.ts';
import type { useSliceViewModel } from './execSliceViewModel.ts';
import { COMMAND_LIMIT, type createSliceCommandActions } from './execSliceCommandActions.ts';

const TIME_PRESET_LABELS_EN: Record<number, string> = {
  9.5: 'Morning 09:30',
  13.5: 'Day 13:30',
  17.8: 'Dusk 17:48',
  21.5: 'Night 21:30',
};

const WEATHER_LABELS_EN: Record<string, string> = {
  clear: 'Clear',
  rain: 'Rain',
  snow: 'Snow',
  yellow_dust: 'Dust',
  haze: 'Haze',
  fog: 'Fog',
  thunderstorm: 'Storm',
};

const WEATHER_LEVEL_LABELS_EN: Record<number, string> = {
  1: 'Light',
  2: 'Mid',
  3: 'Heavy',
};

const APP_EVENT_LABELS_EN: Record<string, string> = {
  'boardroom-council': 'Call all to boardroom',
  'meeting-laptop': 'Bring laptop to meeting',
  'busy-sprint': 'Focus sprint (dual screen)',
  'espresso-break': 'Coffee break',
  'exec-huddle': 'Executive huddle',
};

/** Right-side drawers. */
export function renderDrawers(
  v: ReturnType<typeof useSliceCoreState> & ReturnType<typeof useSliceLiveEffects> & ReturnType<typeof useSliceViewModel> & ReturnType<typeof createSliceCommandActions>,
  devBoard: DevLiveBoardState | null,
) {
  const { ctrlRef, pack, rightDrawer, setRightDrawer, inboxInitialTab, hudHidden, projectSnapshot, projectRefreshing, activityLog, publicViewMode, setPublicViewMode, officeSkinId, setSelected, snapshot, allApprovals, officeStateRead, commands, integrations, integrationsRead, probing, syncingApprovals, syncNotice, brainThinkingAgentId, handleSelectOfficeSkin, triggerAgentBrainThink, handleRunLiveProbe, loadRealProjectSnapshot, handleQuickWorkspaceApply, handleSendOnboardingTestSignal, handleSyncLiveApprovals, handleExecuteApproval, handleTriggerAdapterSample, handleApprovalDecision, isNoir, handleFocusActorFromAinTalk } = v;
  return (
<>
        {/* SaaS Stage 1 & 3 Onboarding, Privacy-Masked Share & Office Skins Drawer */}
        {!hudHidden && !publicViewMode && rightDrawer === 'saas' && (
          <SaasOnboardingShareDrawer
            locale={v.locale}
            isNoir={isNoir}
            tenantId={pack.tenant.tenantId || 'invtry-hq'}
            brandName={pack.tenant.brandName}
            githubRepo={pack.tenant.githubRepo || 'RaymandooMoon/Ainventory'}
            activeSkinId={officeSkinId}
            onSelectSkin={handleSelectOfficeSkin}
            onQuickWorkspaceApply={handleQuickWorkspaceApply}
            onSendTestSignal={handleSendOnboardingTestSignal}
            onOpenPublicPreview={() => {
              setRightDrawer('none');
              setSelected(null);
              setPublicViewMode(true);
            }}
            onClose={() => setRightDrawer('none')}
          />
        )}

        {/* Live Real-Project & Executive Movement Monitor Drawer */}
        {!hudHidden && !publicViewMode && rightDrawer === 'monitor' && snapshot && (
          <LiveProjectMonitorDrawer
            key={pack.tenant.tenantId || 'invtry-hq'}
            locale={v.locale}
            isNoir={isNoir}
            tenantId={pack.tenant.tenantId || 'invtry-hq'}
            brandName={pack.tenant.brandName}
            devBoard={devBoard}
            actors={snapshot.actors}
            projectSnapshot={projectSnapshot}
            activityLog={activityLog}
            integrations={integrations}
            integrationsRead={integrationsRead}
            refreshing={projectRefreshing}
            thinkingAgentId={brainThinkingAgentId}
            onRefreshProject={() => {
              devBoard?.refresh();
              void loadRealProjectSnapshot(true);
              void handleRunLiveProbe();
            }}
            onFocusActor={(actorId) => handleFocusActorFromAinTalk(actorId)}
            onTriggerThink={(agentId) => void triggerAgentBrainThink(agentId)}
            onClose={() => setRightDrawer('none')}
          />
        )}

        {/* 6-System Live Integrations Hub Drawer */}
        {!hudHidden && !publicViewMode && rightDrawer === 'integrations' && (
          <OfficeIntegrationsDrawer
            locale={v.locale}
            isNoir={isNoir}
            tenantId={pack.tenant.tenantId || 'invtry-hq'}
            brandName={pack.tenant.brandName}
            integrations={integrations}
            commands={commands}
            officeStateRead={officeStateRead}
            integrationsRead={integrationsRead}
            probing={probing}
            onRunLiveProbe={() => void handleRunLiveProbe()}
            onTriggerSampleSignal={(src) => void handleTriggerAdapterSample(src)}
            onClose={() => setRightDrawer('none')}
          />
        )}

        {/* Unified Approval & Command Inbox Drawer (with 2-Step Confirmation Modal!) */}
        {!hudHidden && !publicViewMode && rightDrawer === 'inbox' && (
          <ApprovalCommandInboxDrawer
            locale={v.locale}
            isNoir={isNoir}
            brandName={pack.tenant.brandName}
            initialTab={inboxInitialTab}
            officeStateRead={officeStateRead}
            approvals={allApprovals}
            commands={commands}
            syncingApprovals={syncingApprovals}
            syncNotice={syncNotice}
            onSyncLiveApprovals={handleSyncLiveApprovals}
            onDecideApproval={handleApprovalDecision}
            onExecuteApproval={handleExecuteApproval}
            onTriggerRelayBriefing={(headline, src) => ctrlRef.current?.triggerRelayBriefing(headline, src)}
            onClose={() => setRightDrawer('none')}
          />
        )}

        {/* Autonomous Thought & Decision Log Drawer */}
        {!hudHidden && !publicViewMode && rightDrawer === 'logs' && snapshot && (
          <aside
            data-testid="slice-logs-drawer"
            style={{
              position: 'absolute',
              top: 14,
              right: 14,
              width: 295,
              maxWidth: 'calc(100vw - 28px)',
              maxHeight: '58%',
              overflowY: 'auto',
              padding: 12,
              borderRadius: 14,
              background: isNoir ? 'rgba(18, 20, 25, 0.94)' : 'rgba(255, 255, 255, 0.95)',
              border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.12)',
              backdropFilter: 'blur(12px)',
              boxShadow: '0 12px 32px rgba(0,0,0,0.28)',
              zIndex: 18,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontSize: 11.5, fontWeight: 700, opacity: 0.85 }}>{v.locale === 'en' ? 'Decision and integration log' : '판단 및 외부 연동 기록'}</span>
              <button
                type="button"
                onClick={() => setRightDrawer('none')}
                style={{ border: 'none', background: 'transparent', color: 'inherit', opacity: 0.65, cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {snapshot.logs.map((entry) => (
                <div
                  key={entry.id}
                  style={{
                    fontSize: 11,
                    lineHeight: 1.4,
                    padding: '6px 8px',
                    borderRadius: 8,
                    background: isNoir ? 'rgba(255,255,255,0.05)' : 'rgba(24,24,27,0.04)',
                  }}
                >
                  <span style={{ opacity: 0.55, marginRight: 6, fontVariantNumeric: 'tabular-nums' }}>{entry.timeLabel}</span>
                  <strong>{entry.actorNickname}</strong> · {entry.reasonKo}
                </div>
              ))}
            </div>
          </aside>
        )}
</>
  );
}

/** Bottom dock: command bar, operations strip and sandbox controls. */
export function renderBottomDock(
  v: ReturnType<typeof useSliceCoreState> & ReturnType<typeof useSliceLiveEffects> & ReturnType<typeof useSliceViewModel> & ReturnType<typeof createSliceCommandActions>,
  devBoard?: DevLiveBoardState | null,
) {
  const { ctrlRef, pack, solarHour, setSolarHour, weather, setWeather, weatherLevel, setWeatherLevel, showWalkmask, setShowWalkmask, hudHidden, integrationsRead, publicViewMode, sandboxMode, setSandboxMode, snapshot, bridgeConnected, officeStateRead, latestHeadline, commandSending, globalCommandInput, setGlobalCommandInput, globalCommandNotice, brainThinkingAgentId, lastBrainBanner, approvals, activeSkin, toggleRightDrawer, handleSendGlobalSlashCommand, handleTriggerLiveMcpApproval, isNoir, boardroomCount, integrationChecks, waitingWorkText, pendingCommandCount, boardCopy } = v;
  const boardLocksActors = hasBoardControlledActors(devBoard?.activity.office);
  const en = v.locale === 'en';
  const realPendingCount = countRealPending(approvals);
  const approvalCountView = resolveReadCount(officeStateRead, realPendingCount);
  const commandCountView = resolveReadCount(officeStateRead, pendingCommandCount);
  const inboxHasPending = (officeStateRead === 'read' || officeStateRead === 'stale') && realPendingCount > 0;
  const integrationStatusText =
    integrationsRead === 'read' || integrationsRead === 'stale'
      ? formatIntegrationCheckSummary(integrationChecks, v.locale)
      : integrationsRead === 'unread'
        ? (en ? 'Connectors unread' : '연동 읽지 못함')
        : (en ? 'Checking connectors' : '연동 측정 중');
  const integrationKind =
    integrationsRead === 'read'
      ? 'measured'
      : integrationsRead === 'stale'
        ? 'unknown'
        : integrationsRead === 'unread'
          ? 'not_connected'
          : null;
  return (
!hudHidden && !publicViewMode && (
        <footer
          className="exec-slice-footer"
          style={{
            borderTop: `1px solid ${activeSkin.borderAccent}`,
            background: isNoir ? activeSkin.surfaceTintNoir : activeSkin.surfaceTintDay,
            zIndex: 20,
          }}
        >
          {/* SaaS Stage 2: Global Slash Command Bar (`/goal`, `/meeting`, `/deploy`, `/status`) */}
          <form
            data-testid="slice-slash-command-bar"
            className="exec-slice-slash-bar"
            onSubmit={(e) => void handleSendGlobalSlashCommand(e)}
          >
            <div className="exec-slice-slash-chips">
              {SLASH_COMMAND_SUGGESTIONS.map((item) => (
                <button
                  key={item.command}
                  type="button"
                  data-testid={`slice-slash-chip-${item.command.slice(1)}`}
                  onClick={() => {
                    if (item.command === '/status') {
                      void handleSendGlobalSlashCommand(undefined, '/status');
                    } else {
                      setGlobalCommandInput(current => prefixSlashCommand(current, item.command));
                    }
                  }}
                  style={{
                    padding: '3px 7.5px',
                    borderRadius: 999,
                    border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                    background: 'transparent',
                    color: 'inherit',
                    fontSize: 10.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  }}
                >
                  {item.command}
                </button>
              ))}
            </div>
            <span style={{ fontSize: 10.5, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
              {globalCommandInput.length}/{COMMAND_LIMIT}{v.locale === 'en' ? ' characters' : '자'}
            </span>
            <input
              aria-invalid={globalCommandInput.length > COMMAND_LIMIT}
              type="text"
              data-testid="slice-slash-input"
              aria-describedby={v.chairmanAuthenticated ? undefined : 'slice-command-access'}
              className="exec-slice-slash-input"
              value={globalCommandInput}
              onChange={(e) => setGlobalCommandInput(e.target.value)}
              placeholder={en ? '/goal Enter goal (split for CEO→CTO→ARO) · /meeting · /deploy · /status' : '/goal 목표 입력 (CEO→CTO→ARO 자동 분해) · /meeting · /deploy · /status'}
              style={{
                flex: 1,
                minWidth: 160,
                padding: '5px 10px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.16)' : '1px solid rgba(24,24,27,0.16)',
                background: isNoir ? 'rgba(0,0,0,0.34)' : 'rgba(255,255,255,0.86)',
                color: 'inherit',
                fontSize: 11.5,
                outline: 'none',
              }}
            />
            <button
              type="submit"
              data-testid="slice-slash-submit"
              className="exec-slice-slash-submit"
              disabled={commandSending || !globalCommandInput.trim() || globalCommandInput.length > COMMAND_LIMIT}
              style={{
                padding: '5px 12px',
                borderRadius: 999,
                border: 'none',
                background: globalCommandInput.trim() ? (isNoir ? '#FFFFFF' : '#18181B') : 'rgba(128,128,138,0.25)',
                color: globalCommandInput.trim() ? (isNoir ? '#0E0F12' : '#FFFFFF') : 'inherit',
                fontSize: 11,
                fontWeight: 700,
                cursor: commandSending || !globalCommandInput.trim() ? 'default' : 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              <span className="exec-slice-label-desktop">{commandSending ? (en ? 'Sending' : '전송 중') : (en ? 'Run command' : '명령 실행')}</span>
              <span className="exec-slice-label-mobile">{commandSending ? (en ? 'Send' : '전송') : (en ? 'Run' : '실행')}</span>
            </button>
            {!v.chairmanAuthenticated && (
              <small id="slice-command-access" style={{ fontSize: 11 }}>
                {en ? 'Only signed-in operators can run commands.' : '로그인한 운영자만 쓸 수 있어요'}
              </small>
            )}
            {globalCommandNotice && (
              <span
                data-testid="slice-slash-notice"
                style={{
                  flexBasis: '100%',
                  width: '100%',
                  minWidth: 0,
                  fontSize: 10.5,
                  fontWeight: 700,
                  lineHeight: 1.35,
                  color: globalCommandNotice.failed ? '#FBBF24' : '#4ADE80',
                  overflowWrap: 'anywhere',
                }}
              >
                {globalCommandNotice.text}
              </span>
            )}
          </form>

          {/* Minimal Live Operations Strip */}
          <div
            data-testid="slice-ops-strip"
            className="exec-slice-footer-row"
          >
            <div className="exec-slice-ops-status" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'nowrap', fontSize: 11, minWidth: 0, overflowX: 'auto' }}>
              <span style={{ fontWeight: 700, color: bridgeConnected ? '#4ADE80' : '#D6B889', whiteSpace: 'nowrap' }}>
                <span className="exec-slice-label-desktop">
                  {bridgeConnected
                    ? (en ? '● Office signal connected' : '● 사옥 신호 연결됨')
                    : (en ? '○ Office signal disconnected' : '○ 사옥 신호 연결 안 됨')}
                </span>
                <span className="exec-slice-label-mobile">
                  {bridgeConnected
                    ? (en ? '● Connected' : '● 신호 연결')
                    : (en ? '○ No signal' : '○ 신호 없음')}
                </span>
              </span>
              <button
                type="button"
                data-testid="slice-open-inbox-btn"
                onClick={() => toggleRightDrawer('inbox', inboxHasPending ? 'approvals' : 'commands')}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '2.5px 8.5px',
                  borderRadius: 999,
                  border: inboxHasPending
                    ? '1px solid rgba(251, 191, 36, 0.65)'
                    : isNoir
                      ? '1px solid rgba(255,255,255,0.16)'
                      : '1px solid rgba(24,24,27,0.16)',
                  background: inboxHasPending ? 'rgba(251, 191, 36, 0.14)' : 'transparent',
                  color: 'inherit',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                }}
              >
                {approvalCountView.kind ? (
                  <SourceMark
                    kind={approvalCountView.kind}
                    isNoir={isNoir}
                    label={readMarkLabel(officeStateRead, boardCopy.sourceKey.labels, v.locale)}
                  />
                ) : null}
                <span>
                  {en
                    ? `Approvals ${approvalCountView.text} · Queue ${commandCountView.text}`
                    : `결재 대기 ${approvalCountView.text} · 명령 큐 ${commandCountView.text}`}
                </span>
              </button>
              <span
                className="exec-slice-ops-meta"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  opacity: 0.72,
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                }}
              >
                {integrationKind ? (
                  <SourceMark
                    kind={integrationKind}
                    isNoir={isNoir}
                    label={readMarkLabel(integrationsRead, boardCopy.sourceKey.labels, v.locale)}
                  />
                ) : null}
                <span>
                  {integrationStatusText} · {en ? `${pack.agents.length} staged character${pack.agents.length === 1 ? '' : 's'}` : `연출 캐릭터 ${pack.agents.length}명`}
                </span>
              </span>
              {(integrationsRead === 'read' || integrationsRead === 'stale') && waitingWorkText && (
                <span
                  data-testid="slice-waiting-work-text"
                  style={{ opacity: 0.78, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
                >
                  · {en ? 'Waiting: ' : '대기 작업: '}{waitingWorkText}
                </span>
              )}
              <span
                className="exec-slice-headline"
                style={{
                  opacity: brainThinkingAgentId ? 0.92 : 0.72,
                  color: brainThinkingAgentId ? '#FDE68A' : 'inherit',
                  maxWidth: 360,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {brainThinkingAgentId
                  ? en
                    ? `AI deciding (${snapshot?.actors.find((a) => a.id === brainThinkingAgentId)?.nickname ?? brainThinkingAgentId})…`
                    : `AI 브레인 자율 판단 중 (${snapshot?.actors.find((a) => a.id === brainThinkingAgentId)?.nickname ?? brainThinkingAgentId})…`
                  : lastBrainBanner || latestHeadline}
              </span>
            </div>

          <div className="exec-slice-footer-actions">
            <button
              type="button"
              data-testid="slice-toggle-roam"
              onClick={() => ctrlRef.current?.setAutonomousRoam(!snapshot?.autonomousRoamEnabled)}
              style={{
                padding: '3.5px 8.5px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                background: snapshot?.autonomousRoamEnabled === false ? '#38BDF8' : 'transparent',
                color: snapshot?.autonomousRoamEnabled === false ? '#0E0F12' : 'inherit',
                fontSize: 10.5,
                fontWeight: 600,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {snapshot?.autonomousRoamEnabled === false
                ? (en ? 'Work only ON' : '실업무 전용 ON')
                : (en ? 'Automatic character movement' : '캐릭터 자동 움직임')}
            </button>

            <button
              type="button"
              data-testid="slice-toggle-director"
              onClick={() => ctrlRef.current?.setAutoDirector(!snapshot?.autoDirectorEnabled)}
              style={{
                padding: '3.5px 8.5px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                background: snapshot?.autoDirectorEnabled ? 'rgba(214, 184, 137, 0.22)' : 'transparent',
                color: 'inherit',
                fontSize: 10.5,
                fontWeight: 600,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {en ? 'Auto camera ' : '오토 카메라 '}{snapshot?.autoDirectorEnabled ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              data-testid="slice-toggle-walkmask"
              onClick={() => setShowWalkmask((v) => !v)}
              style={{
                padding: '3.5px 8.5px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                background: showWalkmask ? '#38BDF8' : 'transparent',
                color: showWalkmask ? '#0E0F12' : 'inherit',
                fontSize: 10.5,
                fontWeight: 600,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {en ? 'Paths' : '동선'}
            </button>

            <button
              type="button"
              data-testid="slice-mode-toggle"
              onClick={() => setSandboxMode((v) => !v)}
              style={{
                padding: '3.5px 9.5px',
                borderRadius: 999,
                border: sandboxMode
                  ? '1px solid #D6B889'
                  : isNoir
                    ? '1px solid rgba(255,255,255,0.2)'
                    : '1px solid rgba(24,24,27,0.2)',
                background: sandboxMode ? '#D6B889' : 'transparent',
                color: sandboxMode ? '#0E0F12' : 'inherit',
                fontSize: 10.5,
                fontWeight: 700,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {sandboxMode
                ? (en ? 'Close scene test controls ▾' : '연출 시험 조작 닫기 ▾')
                : (en ? 'Scene test controls ▴' : '연출 시험 조작 ▴')}
            </button>
          </div>
        </div>

        {/* Expandable Sandbox Simulator Controls (hidden by default in clean Production Ops mode!) */}
        {sandboxMode && (
          <div
            data-testid="slice-sandbox-panel"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              paddingTop: 6,
              borderTop: isNoir ? '1px dashed rgba(255,255,255,0.1)' : '1px dashed rgba(24,24,27,0.1)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', justifyContent: 'center' }}>
                {TIME_PRESETS.map((tp) => (
                  <button
                    key={tp.label}
                    type="button"
                    data-testid={`slice-time-${Math.round(tp.hour)}`}
                    onClick={() => setSolarHour(tp.hour)}
                    style={{
                      padding: '3.5px 8.5px',
                      borderRadius: 999,
                      border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                      background: Math.abs(solarHour - tp.hour) < 1.0 ? '#D6B889' : 'transparent',
                      color: Math.abs(solarHour - tp.hour) < 1.0 ? '#18181B' : 'inherit',
                      fontSize: 11,
                      fontWeight: 600,
                      whiteSpace: 'nowrap',
                      cursor: 'pointer',
                    }}
                  >
                    {en ? (TIME_PRESET_LABELS_EN[tp.hour] ?? tp.label) : tp.label}
                  </button>
                ))}
                <input
                  type="range"
                  aria-label={en ? 'Solar time' : '태양 시간 조절'}
                  min={0}
                  max={23.9}
                  step={0.25}
                  value={solarHour}
                  onChange={(e) => setSolarHour(Number(e.target.value))}
                  style={{ width: 92, accentColor: '#D6B889', cursor: 'pointer' }}
                />
              </div>

              <span style={{ opacity: 0.25 }}>|</span>

              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', justifyContent: 'center' }}>
                {WEATHER_OPTIONS.map((wo) => (
                  <button
                    key={wo.key}
                    type="button"
                    data-testid={`slice-weather-${wo.key}`}
                    onClick={() => setWeather(wo.key)}
                    style={{
                      padding: '3.5px 8.5px',
                      borderRadius: 999,
                      border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                      background: weather === wo.key ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
                      color: weather === wo.key ? (isNoir ? '#18181B' : '#FFFFFF') : 'inherit',
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {en ? (WEATHER_LABELS_EN[wo.key] ?? wo.label) : wo.label}
                  </button>
                ))}
                {weatherHasLevels(weather) && (
                  <div
                    role="group"
                    aria-label={en ? 'Weather intensity' : '날씨 강도'}
                    data-testid="slice-weather-level-group"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 2,
                      marginLeft: 4,
                      padding: 2,
                      borderRadius: 999,
                      border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                      background: isNoir ? 'rgba(255,255,255,0.06)' : 'rgba(24,24,27,0.05)',
                    }}
                  >
                    {WEATHER_LEVEL_OPTIONS.map((lo) => {
                      const active = weatherLevel === lo.level;
                      return (
                        <button
                          key={lo.level}
                          type="button"
                          data-testid={`slice-level-${lo.level}`}
                          aria-pressed={active}
                          onClick={() => setWeatherLevel(lo.level)}
                          style={{
                            padding: '2.5px 8px',
                            borderRadius: 999,
                            border: 'none',
                            background: active ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
                            color: active ? (isNoir ? '#18181B' : '#FFFFFF') : 'inherit',
                            fontSize: 10.5,
                            fontWeight: active ? 700 : 600,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {en ? (WEATHER_LEVEL_LABELS_EN[lo.level] ?? lo.label) : lo.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, flexWrap: 'wrap' }}>
              {APP_EVENTS.map((ev) => (
                <button
                  key={ev.kind}
                  type="button"
                  data-testid={`slice-event-${ev.kind}`}
                  disabled={boardLocksActors}
                  title={boardLocksActors ? (en ? 'Unavailable while the board is moving executives.' : '현황판이 임원을 움직이는 중이라 사용할 수 없어요.') : undefined}
                  onClick={() => ctrlRef.current?.triggerAppEvent(ev.kind)}
                  style={{
                    padding: '4.5px 10.5px',
                    borderRadius: 999,
                    border: ev.highlight
                      ? '1px solid rgba(214, 184, 137, 0.78)'
                      : isNoir
                        ? '1px solid rgba(255,255,255,0.16)'
                        : '1px solid rgba(24,24,27,0.16)',
                    background: ev.highlight
                      ? '#D6B889'
                      : isNoir
                        ? 'rgba(255,255,255,0.07)'
                        : '#FFFFFF',
                    color: ev.highlight ? '#0E0F12' : 'inherit',
                    fontSize: 11,
                    fontWeight: ev.highlight ? 700 : 600,
                    opacity: boardLocksActors ? 0.45 : 1,
                    cursor: boardLocksActors ? 'not-allowed' : 'pointer',
                  }}
                >
                  {en ? (APP_EVENT_LABELS_EN[ev.kind] ?? ev.label) : ev.label}
                </button>
              ))}
              {boardroomCount > 0 && (
                <button
                  type="button"
                  data-testid="slice-event-recall-exec-suite"
                  disabled={boardLocksActors}
                  title={boardLocksActors ? (en ? 'Unavailable while the board is moving executives.' : '현황판이 임원을 움직이는 중이라 사용할 수 없어요.') : undefined}
                  onClick={() => ctrlRef.current?.triggerAppEvent('recall-exec-suite')}
                  style={{
                    padding: '4.5px 10.5px',
                    borderRadius: 999,
                    border: '1px solid rgba(56, 189, 248, 0.55)',
                    background: 'rgba(56, 189, 248, 0.14)',
                    color: isNoir ? '#7DD3FC' : '#0369A1',
                    fontSize: 11,
                    fontWeight: 700,
                    opacity: boardLocksActors ? 0.45 : 1,
                    cursor: boardLocksActors ? 'not-allowed' : 'pointer',
                  }}
                >
                  {en ? 'Return all to suite' : '임원실 전원 복귀'}
                </button>
              )}
              <button
                type="button"
                data-testid="slice-event-mcp-approval"
                onClick={() => void handleTriggerLiveMcpApproval()}
                style={{
                  padding: '4.5px 10.5px',
                  borderRadius: 999,
                  border: '1px solid rgba(74, 222, 128, 0.55)',
                  background: 'rgba(74, 222, 128, 0.14)',
                  color: isNoir ? '#86EFAC' : '#166534',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {en ? 'Test external MCP approval' : '외부 MCP 승인 요청 테스트'}
              </button>
              {boardLocksActors && (
                <span
                  data-testid="slice-sandbox-board-notice"
                  style={{ width: '100%', textAlign: 'center', fontSize: 10.5, opacity: 0.78 }}
                >
                  {en
                    ? 'Movement and focus scene buttons are off while the board is moving executives.'
                    : '현황판이 임원을 움직이는 중이라 이동 · 집중 연출 버튼이 꺼져 있어요.'}
                </span>
              )}
            </div>
          </div>
        )}
      </footer>
      )
  );
}

import '../devHq.css';
import { SourceShapeSvg } from '../../hq/AgentSymbols.tsx';
import { seoulTime } from './devLiveBoardModel.ts';
import './execSuiteSlice.css';
import { DESK_PROP_IDS, DESK_PROP_LABELS_KO } from './execSuiteSceneData.ts';
import { QUICK_COMMAND_CHIPS, formatBrainModelLabel } from './execSliceShared.ts';
import type { useSliceCoreState } from './execSliceCoreState.ts';
import type { useSliceLiveEffects } from './execSliceLiveEffects.ts';
import type { useSliceViewModel } from './execSliceViewModel.ts';
import { COMMAND_LIMIT, type createSliceCommandActions } from './execSliceCommandActions.ts';

const VM_ACTION_LABELS_KO: Record<string, string> = {
  VM_SESSION: '세션',
  VM_CHAT: '응답',
  VM_CODE: '구현',
  VM_VERIFY: '검증',
  VM_AUDIT: '감사',
  VM_DONE: '완료',
  VM_ERROR: '중단',
};

const VM_ACTION_LABELS_EN: Record<string, string> = {
  VM_SESSION: 'Session',
  VM_CHAT: 'Reply',
  VM_CODE: 'Code',
  VM_VERIFY: 'Verify',
  VM_AUDIT: 'Audit',
  VM_DONE: 'Done',
  VM_ERROR: 'Stopped',
};

const QUICK_CHIP_LABELS_EN: Record<string, string> = {
  pr: 'Open PR review',
  qa: 'Virtual browser QA',
  infra: 'GCP · CF check',
  stitch: 'Stitch design check',
};

const DESK_PROP_LABELS_EN: Record<string, string> = {
  coffee: 'Coffee',
  notebook: 'Notebook',
  tablet: 'Tablet',
  documents: 'Documents',
  headphones: 'Headphones',
};

function formatVmClock(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '--:--:--';
    return d.toLocaleTimeString('ko-KR', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '--:--:--';
  }
}

/** Selected executive command and artifact inspector. */
export function renderActorInspector(
  v: ReturnType<typeof useSliceCoreState> & ReturnType<typeof useSliceLiveEffects> & ReturnType<typeof useSliceViewModel> & ReturnType<typeof createSliceCommandActions>,
) {
  const en = v.locale === 'en';
  const vmActionLabels = en ? VM_ACTION_LABELS_EN : VM_ACTION_LABELS_KO;
  const { ctrlRef, hudHidden, publicViewMode, setSelected, snapshot, activityLog, commandInput, setCommandInput, commandSending, commandFeedback, brainModels, agentBrainProfiles, workerStatus, brainThinkingAgentId, brainErrorByAgent, triggerAgentBrainThink, handleUpdateAgentBrain, sendDirectiveText, handleSendDirectCommand, isNoir, handleToggleFollow, selectedLive } = v;
  const speech = selectedLive && v.devBoard.speech[selectedLive.id];
  return (
!hudHidden && !publicViewMode && selectedLive && (
          <aside
            data-testid="slice-actor-inspector"
            className="exec-slice-mobile-sheet"
            style={{
              position: 'absolute',
              top: 14,
              left: 14,
              width: 292,
              maxWidth: 'calc(100vw - 28px)',
              maxHeight: 'calc(100% - 28px)',
              overflowY: 'auto',
              boxSizing: 'border-box',
              padding: 12,
              borderRadius: 14,
              background: isNoir ? 'rgba(18, 20, 25, 0.94)' : 'rgba(255, 255, 255, 0.95)',
              border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.12)',
              backdropFilter: 'blur(12px)',
              boxShadow: '0 12px 32px rgba(0,0,0,0.28)',
              zIndex: 15,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <img
                src={selectedLive.portraitSrc}
                alt={selectedLive.name}
                style={{ width: 42, height: 42, borderRadius: 10, objectFit: 'cover' }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 13, fontWeight: 700 }}>
                    {selectedLive.name} ({selectedLive.nickname})
                  </span>
                  <span
                    data-testid="slice-actor-role-badge"
                    style={{
                      fontSize: 9.5,
                      fontWeight: 800,
                      padding: '1.5px 6px',
                      borderRadius: 999,
                      background: isNoir ? 'rgba(214, 184, 137, 0.2)' : 'rgba(24,24,27,0.08)',
                      color: isNoir ? '#F5DFB8' : '#18181B',
                    }}
                  >
                    {selectedLive.roleBadge}
                  </span>
                </div>
                <div style={{ fontSize: 11, opacity: 0.72 }}>{selectedLive.roleKo}</div>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                style={{ border: 'none', background: 'transparent', color: 'inherit', opacity: 0.6, cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>
            {speech && speech.history.length > 0 && (
              <section className={`dev-board dev-board-section dev-board-history ${isNoir ? 'is-noir' : 'is-day'}`}>
                <h3>{v.devBoard.copy.history}</h3>
                <table data-testid="dev-board-history" aria-label={v.devBoard.copy.history}>
                  <tbody>
                    {speech.history.map((line, index) => (
                      <tr key={`${line.atIso}-${index}`}>
                        <td className="is-fit">
                          <span className="dev-board-src" data-kind="self_reported">
                            <SourceShapeSvg kind="self_reported" size={12} cutoutColor={isNoir ? '#0E0F12' : '#FFFFFF'} label={v.devBoard.copy.sourceKey.labels.self_reported} />
                          </span>
                          <time dateTime={line.atIso}>{seoulTime(line.atIso, v.devBoard.now, v.locale)}</time>
                        </td>
                        <td>{line.text}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            <div style={{ marginTop: 9, fontSize: 11, opacity: 0.85, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div>
                {en ? 'Room: ' : '현재 공간: '}
                <strong>
                  {selectedLive.roomId === 'boardroom-suite'
                    ? (en ? 'Boardroom' : '대회의실 (Grand Boardroom)')
                    : (en ? 'Executive Suite' : '임원실 (Executive Suite)')}
                </strong>
              </div>
              <div>{en ? 'Device: ' : '장비: '}{selectedLive.laptopModelKo}</div>
              {selectedLive.hasFixedDesk && (
                <div>
                  {en ? 'Screen sync: ' : '화면 싱크: '}
                  <strong style={{ color: selectedLive.screenPoweredOn ? '#4ADE80' : '#A1A1AA' }}>
                    {selectedLive.deskState === 'nolaptop'
                      ? (en ? 'Laptop carried away (monitor sleep OFF)' : '노트북 지참 이동 (모니터 절전 OFF)')
                      : selectedLive.screenPoweredOn
                        ? selectedLive.hasDualMonitor
                          ? (en ? '● ON (laptop + 27" dual monitor)' : '● ON (노트북 + 27" 듀얼모니터)')
                          : (en ? '● ON (1:1 screen lit)' : '● ON (1:1 화면 점등)')
                        : (en ? '○ Sleep OFF (away)' : '○ 절전 OFF (자리 비움)')}
                  </strong>
                </div>
              )}
            </div>

            {/* Individual Per-Agent LLM Brain & Free-Roam Autonomy Controls */}
            {(() => {
              const prof = agentBrainProfiles[selectedLive.id] ?? {
                agentId: selectedLive.id,
                modelId: 'opencode:gemini-4-neon',
                autonomyEnabled: true,
              };
              const isThinking = brainThinkingAgentId === selectedLive.id;
              const brainErr = brainErrorByAgent[selectedLive.id];
              const isOAuthEngine = /^(opencode|codex|claude):/.test(prof.modelId);
              const engineKey = isOAuthEngine ? prof.modelId.split(':')[0] : null;
              const engineQuota = engineKey ? workerStatus?.engines?.[engineKey] : null;
              const workerLabel = workerStatus?.online
                ? (en ? 'Worker online' : '작업기 응답함')
                : (en ? 'Worker offline' : '작업기 응답 없음');
              const engineConnectionLabel = (() => {
                if (!isOAuthEngine || !engineQuota) return en ? 'Not checked' : '확인 안 됨';
                if (engineQuota.tier === 'OFFLINE' || engineQuota.loggedIn === false) {
                  return en ? 'Engine not connected' : '엔진 연결 안 됨';
                }
                if (!workerStatus?.online || engineQuota.tier === 'UNPROBED') {
                  return en ? 'Not checked' : '확인 안 됨';
                }
                if (
                  engineQuota.loggedIn === true &&
                  (engineQuota.tier === 'GREEN' || engineQuota.tier === 'YELLOW' || engineQuota.tier === 'RED')
                ) {
                  return en ? `Engine connected (${engineQuota.tier})` : `엔진 연결됨 (${engineQuota.tier})`;
                }
                return en ? 'Not checked' : '확인 안 됨';
              })();
              const agentVmLogs = activityLog
                .filter(
                  (item) =>
                    item.agentId === selectedLive.id &&
                    (item.source === 'vm-session' || item.source === 'oauth-worker' || item.action.startsWith('VM_'))
                )
                .slice(0, 4);
              return (
                <div
                  data-testid="slice-agent-brain-panel"
                  style={{
                    marginTop: 9,
                    padding: '8px 9px',
                    borderRadius: 10,
                    background: isNoir ? 'rgba(255,255,255,0.05)' : 'rgba(24,24,27,0.04)',
                    border: isNoir ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(24,24,27,0.1)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 10.5, fontWeight: 700, opacity: 0.78 }}>
                      {en
                        ? `Assigned AI engine (${workerLabel} · Engine: ${engineConnectionLabel})`
                        : `담당 AI 엔진 (${workerLabel} · 엔진 연결: ${engineConnectionLabel})`}
                    </span>
                    <button
                      type="button"
                      data-testid="slice-agent-autonomy-toggle"
                      onClick={() =>
                        void handleUpdateAgentBrain(selectedLive.id, {
                          autonomyEnabled: !prof.autonomyEnabled,
                        })
                      }
                      style={{
                        padding: '2px 7px',
                        borderRadius: 999,
                        border: prof.autonomyEnabled
                          ? '1px solid rgba(74, 222, 128, 0.5)'
                          : isNoir
                            ? '1px solid rgba(255,255,255,0.18)'
                            : '1px solid rgba(24,24,27,0.18)',
                        background: prof.autonomyEnabled ? 'rgba(74, 222, 128, 0.16)' : 'transparent',
                        color: prof.autonomyEnabled ? '#4ADE80' : 'inherit',
                        fontSize: 10,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {prof.autonomyEnabled ? (en ? 'Auto ON' : '자율 ON') : (en ? 'Auto OFF' : '자율 OFF')}
                    </button>
                  </div>
                  <select
                    data-testid="slice-agent-model-select"
                    aria-label={en ? 'Choose model for agent' : '에이전트 개별 모델 선택'}
                    value={prof.modelId}
                    onChange={(e) => void handleUpdateAgentBrain(selectedLive.id, { modelId: e.target.value })}
                    style={{
                      width: '100%',
                      padding: '5px 7px',
                      borderRadius: 7,
                      border: isNoir ? '1px solid rgba(255,255,255,0.16)' : '1px solid rgba(24,24,27,0.18)',
                      background: isNoir ? '#14161C' : '#FFFFFF',
                      color: 'inherit',
                      fontSize: 11,
                      fontWeight: 600,
                    }}
                  >
                    {brainModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {formatBrainModelLabel(m, v.locale)}
                      </option>
                    ))}
                  </select>
                  {isOAuthEngine && (
                    <div
                      data-testid="slice-agent-oauth-status"
                      style={{ fontSize: 10, opacity: 0.74, fontVariantNumeric: 'tabular-nums' }}
                    >
                      {en
                        ? `${workerStatus?.online ? (workerStatus.hostLabel || workerLabel) : 'Worker offline'} · Engine: ${engineConnectionLabel}${
                            workerStatus?.online && typeof engineQuota?.fiveHourRemainingPct === 'number'
                              ? ` (5h ${engineQuota.fiveHourRemainingPct}% left)`
                              : ''
                          }`
                        : `${workerStatus?.online ? (workerStatus.hostLabel || workerLabel) : '작업기 응답 없음'} · 엔진 연결: ${engineConnectionLabel}${
                            workerStatus?.online && typeof engineQuota?.fiveHourRemainingPct === 'number'
                              ? ` (5h ${engineQuota.fiveHourRemainingPct}% 남음)`
                              : ''
                          }`}
                    </div>
                  )}
                  <div
                    data-testid="slice-agent-vm-logs"
                    style={{
                      padding: '6px 7px',
                      borderRadius: 8,
                      background: isNoir ? 'rgba(0,0,0,0.28)' : 'rgba(24,24,27,0.04)',
                      border: isNoir ? '1px solid rgba(255,255,255,0.08)' : '1px solid rgba(24,24,27,0.08)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10 }}>
                      <span style={{ fontWeight: 700, opacity: 0.78 }}>{en ? 'VM session log' : 'VM 세션 로그'}</span>
                      <span style={{ opacity: 0.62, fontVariantNumeric: 'tabular-nums' }}>
                        {agentVmLogs.length > 0
                          ? (en ? `Recent ${agentVmLogs.length}` : `최근 ${agentVmLogs.length}건`)
                          : workerStatus?.online
                            ? (en ? 'None' : '기록 없음')
                            : (en ? 'Worker offline' : '작업기 응답 없음')}
                      </span>
                    </div>
                    {agentVmLogs.length === 0 ? (
                      <div style={{ fontSize: 10, opacity: 0.64, lineHeight: 1.38 }}>
                        {workerStatus?.online
                          ? (en ? 'No task logs to show yet.' : '표시할 작업 로그가 아직 없습니다.')
                          : (en ? 'Worker is offline, so task logs could not be read.' : '작업기 응답이 없어 작업 로그를 읽지 못했습니다.')}
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3.5 }}>
                        {agentVmLogs.map((log) => (
                          <div
                            key={log.id}
                            data-testid="slice-agent-vm-log-item"
                            style={{
                              fontSize: 10,
                              lineHeight: 1.36,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 1,
                              paddingTop: 2,
                              borderTop: isNoir ? '1px solid rgba(255,255,255,0.06)' : '1px solid rgba(24,24,27,0.06)',
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, opacity: 0.72 }}>
                              <span style={{ fontWeight: 700 }}>
                                {vmActionLabels[log.action] || (en ? 'Session' : '세션')}
                                {log.modelId ? ` · ${log.modelId}` : ''}
                              </span>
                              <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatVmClock(log.timestampIso)}</span>
                            </div>
                            <div style={{ opacity: 0.92, wordBreak: 'break-word' }}>{log.meaningKo}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    data-testid="slice-agent-think-now"
                    disabled={Boolean(brainThinkingAgentId)}
                    onClick={() => void triggerAgentBrainThink(selectedLive.id)}
                    style={{
                      padding: '5.5px 9px',
                      borderRadius: 8,
                      border: '1px solid rgba(214, 184, 137, 0.55)',
                      background: isThinking ? 'rgba(214, 184, 137, 0.12)' : 'rgba(214, 184, 137, 0.2)',
                      color: 'inherit',
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: brainThinkingAgentId ? 'wait' : 'pointer',
                      opacity: brainThinkingAgentId && !isThinking ? 0.55 : 1,
                    }}
                  >
                    {isThinking
                      ? (en ? 'Thinking…' : '모델 사고 중...')
                      : (en ? 'Think and act now' : '지금 스스로 생각하고 행동하기')}
                  </button>
                  {!speech && selectedLive.lastBrainThought && (
                    <div
                      data-testid="slice-agent-last-thought"
                      style={{ fontSize: 10.5, opacity: 0.78, lineHeight: 1.38 }}
                    >
                      {en ? `Recent decision: “${selectedLive.lastBrainThought}”` : `최근 판단: “${selectedLive.lastBrainThought}”`}
                    </div>
                  )}
                  {brainErr && (
                    <div
                      data-testid="slice-agent-brain-error"
                      style={{ fontSize: 10, color: '#FBBF24', lineHeight: 1.35 }}
                    >
                      {brainErr}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Context Quick Command Chips + Direct Natural-Language Command Bar */}
            <form onSubmit={(e) => void handleSendDirectCommand(e)} style={{ marginTop: 9 }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, opacity: 0.68, marginBottom: 4 }}>
                {en
                  ? `Direct command (${workerStatus?.online ? 'worker online' : 'worker offline'})`
                  : `직접 업무 지시 (${workerStatus?.online ? '작업기 응답함' : '작업기 응답 없음'})`}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 6 }}>
                {QUICK_COMMAND_CHIPS.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    data-testid={`slice-quick-chip-${chip.id}`}
                    disabled={commandSending}
                    onClick={() => void sendDirectiveText(chip.prompt)}
                    style={{
                      padding: '2.5px 7px',
                      borderRadius: 999,
                      border: '1px solid rgba(56, 189, 248, 0.35)',
                      background: 'rgba(56, 189, 248, 0.10)',
                      color: isNoir ? '#BAE6FD' : '#0369A1',
                      fontSize: 10,
                      fontWeight: 600,
                      cursor: commandSending ? 'wait' : 'pointer',
                    }}
                  >
                    ⚡ {en ? (QUICK_CHIP_LABELS_EN[chip.id] ?? chip.label) : chip.label}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 5 }}>
                <span style={{ fontSize: 10.5, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                  {commandInput.length}/{COMMAND_LIMIT}{v.locale === 'en' ? ' characters' : '자'}
                </span>
                <input
                  aria-invalid={commandInput.length > COMMAND_LIMIT}
                  type="text"
                  data-testid="slice-direct-command-input"
                  value={commandInput}
                  onChange={(e) => setCommandInput(e.target.value)}
                  placeholder={en ? `Command ${selectedLive.nickname}…` : `${selectedLive.nickname}에게 바로 지시 입력...`}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    padding: '5.5px 8px',
                    borderRadius: 8,
                    border: isNoir ? '1px solid rgba(255,255,255,0.16)' : '1px solid rgba(24,24,27,0.18)',
                    background: isNoir ? 'rgba(255,255,255,0.06)' : '#FFFFFF',
                    color: 'inherit',
                    fontSize: 11,
                  }}
                />
                <button
                  type="submit"
                  data-testid="slice-direct-command-send"
                  disabled={commandSending || !commandInput.trim() || commandInput.length > COMMAND_LIMIT}
                  style={{
                    padding: '5.5px 10px',
                    borderRadius: 8,
                    border: 'none',
                    background: '#4ADE80',
                    color: '#0E0F12',
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: commandInput.trim() ? 'pointer' : 'default',
                    opacity: commandInput.trim() ? 1 : 0.45,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {en ? 'Send' : '전송'}
                </button>
              </div>
              {commandFeedback && (
                <div data-testid="slice-direct-command-feedback" style={{ fontSize: 10, color: commandFeedback.failed ? '#FBBF24' : '#4ADE80', marginTop: 4, fontWeight: 600 }}>
                  {commandFeedback.failed ? '' : '✓ '}{commandFeedback.text}
                </div>
              )}
            </form>

            {/* Live Modular Desk Props Control (Fixed Exec Desks Only) */}
            {selectedLive.hasFixedDesk && (
              <div style={{ marginTop: 9 }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, opacity: 0.65, marginBottom: 5 }}>
                  {en ? 'Live desk props (click documents or tablet)' : '책상 위 라이브 소품 (서류 · 태블릿 클릭 연동)'}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4.5 }}>
                  {DESK_PROP_IDS.map((pid) => {
                    const active = selectedLive.deskProps[pid];
                    return (
                      <button
                        key={pid}
                        type="button"
                        data-testid={`slice-prop-${pid}`}
                        onClick={() => ctrlRef.current?.toggleDeskProp(selectedLive.id, pid)}
                        style={{
                          padding: '3.5px 8px',
                          borderRadius: 999,
                          border: active
                            ? '1px solid #D6B889'
                            : isNoir
                              ? '1px solid rgba(255,255,255,0.14)'
                              : '1px solid rgba(24,24,27,0.16)',
                          background: active ? '#D6B889' : 'transparent',
                          color: active ? '#0E0F12' : 'inherit',
                          fontSize: 10.5,
                          fontWeight: active ? 700 : 600,
                          cursor: 'pointer',
                        }}
                      >
                        {active ? '✓ ' : '+ '}
                        {en ? (DESK_PROP_LABELS_EN[pid] ?? DESK_PROP_LABELS_KO[pid]) : DESK_PROP_LABELS_KO[pid]}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {(!speech || selectedLive.latestExternalUrl) && (
              <div
                style={{
                  marginTop: 8,
                  padding: '7px 9px',
                  borderRadius: 8,
                  fontSize: 11.5,
                  lineHeight: 1.4,
                  background: isNoir ? 'rgba(255,255,255,0.06)' : 'rgba(24,24,27,0.05)',
                }}
              >
                {!speech && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <SourceShapeSvg
                      kind={selectedLive.statusSource}
                      size={12}
                      cutoutColor={isNoir ? '#0E0F12' : '#FFFFFF'}
                      label={v.boardCopy.sourceKey.labels[selectedLive.statusSource]}
                    />
                    <span>{selectedLive.statusKo}</span>
                  </span>
                )}
                {selectedLive.latestExternalUrl && (
                  <div style={{ marginTop: speech ? 0 : 5 }}>
                    <a
                      href={selectedLive.latestExternalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="slice-actor-external-link"
                      style={{ fontSize: 11, fontWeight: 700, color: '#38BDF8', textDecoration: 'none' }}
                    >
                      {en ? 'Open source PR · artifact ↗' : '원본 PR · 아티팩트 열기 ↗'}
                    </a>
                  </div>
                )}
              </div>
            )}
            <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
              <button
                type="button"
                data-testid="slice-follow-actor"
                onClick={() => handleToggleFollow(selectedLive.id)}
                style={{
                  flex: 1,
                  padding: '6px 9px',
                  borderRadius: 8,
                  border:
                    snapshot?.followActorId === selectedLive.id
                      ? '1px solid #4ADE80'
                      : '1px solid rgba(214, 184, 137, 0.5)',
                  background:
                    snapshot?.followActorId === selectedLive.id
                      ? '#4ADE80'
                      : 'rgba(214, 184, 137, 0.14)',
                  color: snapshot?.followActorId === selectedLive.id ? '#0E0F12' : 'inherit',
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {snapshot?.followActorId === selectedLive.id
                  ? (en ? '● Following camera (stop)' : '● 카메라 추적 활성 (해제)')
                  : selectedLive.activity === 'WALKING'
                    ? (en ? 'Follow path' : '이동 경로 따라가기')
                    : (en ? 'Lock camera on agent' : '카메라 추적 고정')}
              </button>
            </div>
          </aside>
        )
  );
}

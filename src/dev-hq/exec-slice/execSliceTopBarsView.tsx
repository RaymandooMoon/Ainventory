import '../devHq.css';
import './execSuiteSlice.css';
import { SourceShapeSvg } from '../../hq/AgentSymbols.tsx';
import { SourceMark } from './SourcedCount.tsx';
import { countRealPending, readMarkLabel, resolveReadCount } from './sourcedCount.ts';
import { hasRecentMooncrewSignal } from './mooncrewOfficeBridge.ts';
import type { RoomId } from './boardroomSceneData.ts';
import type { useSliceCoreState } from './execSliceCoreState.ts';
import type { useSliceLiveEffects } from './execSliceLiveEffects.ts';
import type { useSliceViewModel } from './execSliceViewModel.ts';
import type { createSliceCommandActions } from './execSliceCommandActions.ts';

/** Public spectator top bar (Stitch HUD B: clean minimal showcase header). */
/** Copies the view-only share link for the locked office (chairman session only). */
async function copyOfficeReadLink(tenantId: string, button: HTMLButtonElement): Promise<void> {
  const label = button.textContent;
  try {
    const res = await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/read-link`, { cache: 'no-store' });
    const body = (await res.json().catch(() => ({}))) as { url?: unknown };
    if (!res.ok || typeof body.url !== 'string') throw new Error('READ_LINK_UNAVAILABLE');
    await navigator.clipboard.writeText(body.url);
    button.textContent = '복사됨';
  } catch {
    button.textContent = '복사 실패';
  }
  window.setTimeout(() => {
    button.textContent = label;
  }, 2000);
}

export function renderPublicTopBar(
  v: ReturnType<typeof useSliceCoreState> & ReturnType<typeof useSliceLiveEffects> & ReturnType<typeof useSliceViewModel> & ReturnType<typeof createSliceCommandActions>,
) {
  const { pack, activeRoomId, execCount, boardroomCount, liveWeatherBadge, hourDisplay, handleSwitchRoom, hudHidden, publicViewMode, setPublicViewMode, activeSkin, isNoir, mooncrewMode, mooncrew, liveOpsTasks, boardCopy, nowMs } = v;
  const hasMeasured = liveOpsTasks.activeTasks.some((t) => t.evidence === 'measured');
  const hasSelfReported = liveOpsTasks.activeTasks.some((t) => t.evidence === 'self_reported');
  const pillSource = hasMeasured ? 'measured' : hasSelfReported ? 'self_reported' : 'staged';
  const mooncrewIsLive =
    mooncrew.office?.kind === 'ready' && hasRecentMooncrewSignal(mooncrew.office.agents, nowMs);
  const pillCutout = isNoir ? '#0E0F12' : '#FFFFFF';
  return (
!hudHidden && publicViewMode && (
        <header
          data-testid="slice-public-header"
          className="exec-slice-header"
          style={{
            borderBottom: `1px solid ${activeSkin.borderAccent}`,
            background: isNoir ? activeSkin.surfaceTintNoir : activeSkin.surfaceTintDay,
            backdropFilter: 'blur(12px)',
            zIndex: 20,
          }}
        >
          <div className="exec-slice-header-left">
            <span
              style={{
                width: 22,
                height: 22,
                borderRadius: 6,
                background: activeSkin.accentHex,
                color: '#0E0F12',
                fontWeight: 800,
                fontSize: 10,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {pack.tenant.brandName.slice(0, 2)}
            </span>
            <strong style={{ fontSize: 13, letterSpacing: '-0.02em' }}>{pack.tenant.brandName} AI HQ</strong>
            {!mooncrewMode && (
              <div
                role="tablist"
                aria-label="사옥 공간 전환"
                className="exec-slice-room-tabs"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  padding: 2,
                  borderRadius: 999,
                  background: isNoir ? 'rgba(255,255,255,0.08)' : 'rgba(24,24,27,0.08)',
                  gap: 2,
                }}
              >
                {([
                  { id: 'exec-suite' as RoomId, label: '임원실', count: execCount },
                  { id: 'boardroom-suite' as RoomId, label: '대회의실', count: boardroomCount },
                ] as const).map((rm) => {
                  const active = activeRoomId === rm.id;
                  return (
                    <button
                      key={rm.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-label={`${rm.label}, 연출 캐릭터 ${rm.count}명`}
                      onClick={() => handleSwitchRoom(rm.id)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '3.5px 9px',
                        borderRadius: 999,
                        border: 'none',
                        background: active ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
                        color: active ? (isNoir ? '#0E0F12' : '#FFFFFF') : 'inherit',
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: 'pointer',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      <span>{rm.label}</span>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 3,
                          padding: '0 5px',
                          borderRadius: 999,
                          background: active
                            ? isNoir
                              ? 'rgba(24,24,27,0.1)'
                              : 'rgba(255,255,255,0.16)'
                            : isNoir
                              ? 'rgba(255,255,255,0.12)'
                              : 'rgba(24,24,27,0.1)',
                        }}
                      >
                        <SourceMark
                          kind="staged"
                          isNoir={isNoir}
                          onLight={active ? isNoir : !isNoir}
                          label={boardCopy.sourceKey.labels.staged}
                        />
                        <span>{rm.count}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 10.5,
                fontWeight: 700,
                padding: '2.5px 8px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
                background: isNoir ? 'rgba(255,255,255,0.08)' : 'rgba(24,24,27,0.06)',
                color: isNoir ? '#F4F4F5' : '#18181B',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {mooncrewMode ? (
                mooncrewIsLive ? (
                  '● LIVE · 내 AI 동료들'
                ) : (
                  <>
                    <SourceShapeSvg kind="staged" size={11} cutoutColor={pillCutout} />
                    <span>연출 · 내 AI 동료들</span>
                  </>
                )
              ) : (
                <>
                  <SourceShapeSvg kind={pillSource} size={11} cutoutColor={pillCutout} />
                  <span>{boardCopy.sourceKey.labels[pillSource]} · {hourDisplay} · {liveWeatherBadge}</span>
                </>
              )}
            </span>
          </div>
          <div className="exec-slice-header-controls">
            {!mooncrewMode && (
            <button
              type="button"
              data-testid="slice-exit-public-view"
              onClick={() => setPublicViewMode(false)}
              style={{
                padding: '5px 11px',
                borderRadius: 999,
                border: isNoir ? '1px solid rgba(255,255,255,0.22)' : '1px solid rgba(24,24,27,0.22)',
                background: 'transparent',
                color: 'inherit',
                fontSize: 11.5,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              관제 도구 열기
            </button>
            )}
          </div>
        </header>
      )
  );
}

/** Monochrome 2-tier control bar (Stitch HUD A: primary bar + whisper-quiet utility rail). */
export function renderControlBar(
  v: ReturnType<typeof useSliceCoreState> & ReturnType<typeof useSliceLiveEffects> & ReturnType<typeof useSliceViewModel> & ReturnType<typeof createSliceCommandActions>,
) {
  const { ctrlRef, pack, activePackKey, activeRoomId, liveWeatherBadge, curtainsClosed, lightsMode, preset, rightDrawer, setRightDrawer, hudHidden, integrationsRead, setHudHidden, ainTalkOpen, setAinTalkOpen, setCastingStudioOpen, chairmanAuthenticated, publicViewMode, setPublicViewMode, notificationsEnabled, setSelected, snapshot, bridgeConnected, officeStateRead, approvals, activeSkin, toggleRightDrawer, handleToggleNotifications, isNoir, activePresets, execCount, boardroomCount, handleSwitchRoom, handlePreset, handleToggleCurtains, handleCycleLights, handleSwitchWhiteLabelPack, hourDisplay, integrationChecks, boardCopy } = v;
  const inboxCount = resolveReadCount(officeStateRead, countRealPending(approvals));
  const inboxHasPending = (officeStateRead === 'read' || officeStateRead === 'stale') && countRealPending(approvals) > 0;
  const integrationText =
    integrationsRead === 'read' || integrationsRead === 'stale'
      ? integrationChecks.checked > 0
        ? `확인 ${integrationChecks.checked} · 정상 ${integrationChecks.ok}${integrationChecks.failed > 0 ? ` · 실패 ${integrationChecks.failed}` : ''}${integrationChecks.unchecked > 0 ? ` · 미확인 ${integrationChecks.unchecked}` : ''}`
        : `확인 0 · 미확인 ${integrationChecks.unchecked}`
      : integrationsRead === 'unread'
        ? '–'
        : '측정 중';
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
        <header
          data-testid="slice-top-header"
          className="exec-slice-header exec-slice-header--tiered"
          style={{
            borderBottom: `1px solid ${activeSkin.borderAccent}`,
            background: isNoir ? activeSkin.surfaceTintNoir : activeSkin.surfaceTintDay,
            backdropFilter: 'blur(14px)',
            zIndex: 20,
          }}
        >
          {/* Tier 1: Primary Bar (Brand · Room Switch · Live Weather · Key Actions) */}
          <div className="exec-slice-header-primary">
            <div className="exec-slice-header-left">
              <span
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 6,
                  background: activePackKey !== 'invtry' ? pack.tenant.accentHex : isNoir ? '#FFFFFF' : '#18181B',
                  color: activePackKey !== 'invtry' ? '#0E0F12' : isNoir ? '#18181B' : '#FFFFFF',
                  fontWeight: 800,
                  fontSize: 10.5,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {pack.tenant.brandName.slice(0, 2)}
              </span>
              <strong data-testid="slice-brand-title" style={{ fontSize: 13, letterSpacing: '-0.02em', whiteSpace: 'nowrap' }}>
                {pack.tenant.brandName}
                <span className="exec-slice-brand-tagline"> · {pack.tenant.taglineKo}</span>
              </strong>

              {/* Seamless Multi-Room Switcher Segmented Control */}
              <div
                role="tablist"
                aria-label="사옥 공간 전환"
                className="exec-slice-room-tabs"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  padding: 2.5,
                  borderRadius: 999,
                  background: isNoir ? 'rgba(255,255,255,0.08)' : 'rgba(24,24,27,0.08)',
                  border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.12)',
                  gap: 2,
                  flexShrink: 0,
                }}
              >
                {(
                  [
                    { id: 'exec-suite' as RoomId, label: '임원실', count: execCount },
                    { id: 'boardroom-suite' as RoomId, label: '대회의실', count: boardroomCount },
                  ] as const
                ).map((rm) => {
                  const active = activeRoomId === rm.id;
                  return (
                    <button
                      key={rm.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-label={`${rm.label}, 연출 캐릭터 ${rm.count}명`}
                      data-testid={`slice-room-${rm.id}`}
                      className="exec-slice-room-tab"
                      onClick={() => handleSwitchRoom(rm.id)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '4px 10px',
                        borderRadius: 999,
                        border: 'none',
                        background: active ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
                        color: active ? (isNoir ? '#0E0F12' : '#FFFFFF') : 'inherit',
                        fontSize: 11.5,
                        fontWeight: 700,
                        cursor: 'pointer',
                        fontVariantNumeric: 'tabular-nums',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <span>{rm.label}</span>
                      <span
                        style={{
                          minWidth: 16,
                          height: 16,
                          padding: '0 5px',
                          borderRadius: 999,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 3,
                          fontSize: 10,
                          fontWeight: 700,
                          background: active
                            ? isNoir
                              ? 'rgba(24,24,27,0.12)'
                              : 'rgba(255,255,255,0.18)'
                            : isNoir
                              ? 'rgba(255,255,255,0.12)'
                              : 'rgba(24,24,27,0.1)',
                          color: 'inherit',
                        }}
                      >
                        <SourceMark
                          kind="staged"
                          isNoir={isNoir}
                          onLight={active ? isNoir : !isNoir}
                          label={boardCopy.sourceKey.labels.staged}
                        />
                        <span>{rm.count}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <span
                className="exec-slice-live-pill"
                style={{
                  fontSize: 11,
                  padding: '2.5px 9px',
                  borderRadius: 999,
                  background: isNoir ? 'rgba(255,255,255,0.07)' : 'rgba(24,24,27,0.07)',
                  color:
                    snapshot?.doorOpen || snapshot?.boardroomOledActive || bridgeConnected
                      ? '#4ADE80'
                      : isNoir
                        ? '#D4D4D8'
                        : '#3F3F46',
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                <span className="exec-slice-label-desktop">
                  {snapshot?.doorOpen
                    ? '● 자동문 열림'
                    : activeRoomId === 'boardroom-suite' && snapshot?.boardroomOledActive
                      ? '● OLED 워룸 가동'
                      : `${bridgeConnected ? '● LIVE ' : ''}${hourDisplay} · ${liveWeatherBadge}`}
                </span>
                <span className="exec-slice-label-mobile">
                  {snapshot?.doorOpen
                    ? '● 자동문'
                    : activeRoomId === 'boardroom-suite' && snapshot?.boardroomOledActive
                      ? '● OLED'
                      : `${bridgeConnected ? '● ' : ''}${hourDisplay}`}
                </span>
              </span>
            </div>

            <div className="exec-slice-header-controls">
              <button
                type="button"
                data-testid="slice-open-avatar-studio"
                onClick={() => setCastingStudioOpen(true)}
                style={{
                  padding: '5px 10.5px',
                  borderRadius: 999,
                  border: '1px solid rgba(214, 184, 137, 0.55)',
                  background: 'rgba(214, 184, 137, 0.14)',
                  color: isNoir ? '#F5E7CE' : '#7A5F3E',
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                아바타 스튜디오
              </button>

              <button
                type="button"
                data-testid="slice-toggle-inbox-top"
                onClick={() => toggleRightDrawer('inbox')}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '5px 10px',
                  borderRadius: 999,
                  border: inboxHasPending
                    ? '1px solid rgba(251, 191, 36, 0.7)'
                    : isNoir
                      ? '1px solid rgba(255,255,255,0.16)'
                      : '1px solid rgba(24,24,27,0.16)',
                  background:
                    rightDrawer === 'inbox'
                      ? '#D6B889'
                      : inboxHasPending
                        ? 'rgba(251, 191, 36, 0.16)'
                        : 'transparent',
                  color: rightDrawer === 'inbox' ? '#0E0F12' : 'inherit',
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                }}
              >
                <span>인박스 ({inboxCount.text})</span>
                {inboxCount.kind ? (
                  <SourceMark
                    kind={inboxCount.kind}
                    isNoir={isNoir}
                    onLight={rightDrawer === 'inbox' ? true : !isNoir}
                    label={readMarkLabel(officeStateRead, boardCopy.sourceKey.labels)}
                  />
                ) : null}
              </button>

              <button
                type="button"
                data-testid="slice-toggle-aintalk"
                onClick={() => setAinTalkOpen((prev) => !prev)}
                style={{
                  padding: '5px 10px',
                  borderRadius: 999,
                  border: ainTalkOpen
                    ? '1px solid #FFFFFF'
                    : isNoir
                      ? '1px solid rgba(255,255,255,0.18)'
                      : '1px solid rgba(24,24,27,0.18)',
                  background: ainTalkOpen
                    ? isNoir
                      ? '#FFFFFF'
                      : '#18181B'
                    : 'transparent',
                  color: ainTalkOpen ? (isNoir ? '#18181B' : '#FFFFFF') : 'inherit',
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                AIN Talk
              </button>

              <button
                type="button"
                data-testid="slice-spectator-toggle"
                onClick={() => {
                  setRightDrawer('none');
                  setSelected(null);
                  setPublicViewMode(true);
                }}
                style={{
                  padding: '5px 10px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.16)' : '1px solid rgba(24,24,27,0.16)',
                  background: 'transparent',
                  color: 'inherit',
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                감상 모드
              </button>

              {chairmanAuthenticated ? (
                <>
                <button
                  type="button"
                  data-testid="slice-read-link-btn"
                  title="토큰이 들어간 보기 전용 링크를 복사합니다 (비공개 대화방은 열리지 않음)"
                  onClick={(e) => void copyOfficeReadLink(pack.tenant.tenantId || 'invtry-hq', e.currentTarget)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 999,
                    background: 'transparent',
                    border: `1px solid ${isNoir ? 'rgba(245,245,247,0.35)' : 'rgba(24,24,27,0.25)'}`,
                    color: 'inherit',
                    fontSize: 11,
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                    cursor: 'pointer',
                  }}
                >
                  보기 링크 복사
                </button>
                <span
                  data-testid="slice-chairman-auth-btn"
                  style={{
                    padding: '5px 10px',
                    borderRadius: 999,
                    background: 'rgba(74, 222, 128, 0.16)',
                    border: '1px solid rgba(74, 222, 128, 0.45)',
                    color: '#4ADE80',
                    fontSize: 11,
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                  }}
                >
                  ● 의장 관제
                </span>
                </>
              ) : (
                <a
                  data-testid="slice-chairman-auth-btn"
                  href="/api/auth/google/start?returnTo=%2Fdev"
                  style={{
                    padding: '5px 11px',
                    borderRadius: 999,
                    background: isNoir ? '#F5F5F7' : '#18181B',
                    color: isNoir ? '#0E0F12' : '#FFFFFF',
                    fontSize: 11.5,
                    fontWeight: 700,
                    textDecoration: 'none',
                    whiteSpace: 'nowrap',
                  }}
                >
                  의장 로그인
                </a>
              )}
            </div>
          </div>

          {/* Tier 2: Whisper-Quiet Utility Rail (Camera Presets + Environment & Ops Tools) */}
          <div className="exec-slice-utility-rail">
            <div className="exec-slice-header-controls">
              {activePresets.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  data-testid={`slice-preset-${p.key}`}
                  onClick={() => handlePreset(p.key)}
                  style={{
                    padding: '3.5px 8.5px',
                    borderRadius: 999,
                    border: isNoir ? '1px solid rgba(255,255,255,0.10)' : '1px solid rgba(24,24,27,0.12)',
                    background: preset === p.key ? (isNoir ? 'rgba(255,255,255,0.92)' : '#18181B') : 'transparent',
                    color: preset === p.key ? (isNoir ? '#18181B' : '#FFFFFF') : 'inherit',
                    fontSize: 10.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="exec-slice-header-controls">
              <button
                type="button"
                data-testid="slice-pack-switch"
                className="exec-slice-pack-switch-btn"
                onClick={handleSwitchWhiteLabelPack}
                title="코드 수정 없이 다른 고객사 화이트라벨 사옥 팩으로 즉시 전환"
                style={{
                  padding: '3.5px 8px',
                  borderRadius: 999,
                  border: `1px solid ${activePackKey === 'acme' ? '#38BDF8' : 'rgba(214, 184, 137, 0.35)'}`,
                  background: activePackKey === 'acme' ? 'rgba(56, 189, 248, 0.16)' : 'transparent',
                  color: activePackKey === 'acme' ? (isNoir ? '#7DD3FC' : '#0369A1') : 'inherit',
                  fontSize: 10.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                <span className="exec-slice-label-desktop">
                  {activePackKey === 'acme' ? '← iNVTRY 복귀' : '고객사 팩 ⇄'}
                </span>
                <span className="exec-slice-label-mobile">
                  {activePackKey === 'acme' ? '← iN' : '팩 ⇄'}
                </span>
              </button>

              <button
                type="button"
                data-testid="slice-toggle-saas"
                onClick={() => toggleRightDrawer('saas')}
                style={{
                  padding: '3.5px 8.5px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.14)',
                  background: rightDrawer === 'saas' ? '#4ADE80' : 'transparent',
                  color: rightDrawer === 'saas' ? '#0E0F12' : 'inherit',
                  fontSize: 10.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                30초 연동 · 공유
              </button>

              <button
                type="button"
                data-testid="slice-toggle-integrations"
                onClick={() => toggleRightDrawer('integrations')}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '3.5px 8.5px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.14)',
                  background: rightDrawer === 'integrations' ? '#38BDF8' : 'transparent',
                  color: rightDrawer === 'integrations' ? '#0E0F12' : 'inherit',
                  fontSize: 10.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                }}
              >
                <span>연동 허브 ({integrationText})</span>
                {integrationKind ? (
                  <SourceMark
                    kind={integrationKind}
                    isNoir={isNoir}
                    onLight={rightDrawer === 'integrations' ? true : !isNoir}
                    label={readMarkLabel(integrationsRead, boardCopy.sourceKey.labels)}
                  />
                ) : null}
              </button>

              <button
                type="button"
                data-testid="slice-toggle-monitor"
                onClick={() => toggleRightDrawer('monitor')}
                style={{
                  padding: '3.5px 8.5px',
                  borderRadius: 999,
                  border: rightDrawer === 'monitor' ? '1px solid #4ADE80' : '1px solid rgba(74, 222, 128, 0.35)',
                  background: rightDrawer === 'monitor' ? '#4ADE80' : 'transparent',
                  color: rightDrawer === 'monitor' ? '#0E0F12' : isNoir ? '#86EFAC' : '#166534',
                  fontSize: 10.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                ● 실시간 모니터
              </button>

              <button
                type="button"
                data-testid="slice-toggle-curtain"
                onClick={handleToggleCurtains}
                style={{
                  padding: '3.5px 8px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.14)',
                  background: curtainsClosed ? '#D6B889' : 'transparent',
                  color: curtainsClosed ? '#18181B' : 'inherit',
                  fontSize: 10.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {curtainsClosed ? '커튼 닫힘' : '커튼 열림'}
              </button>

              <button
                type="button"
                data-testid="slice-toggle-lights"
                onClick={handleCycleLights}
                style={{
                  padding: '3.5px 8px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.14)',
                  background: snapshot?.lightsActive ? 'rgba(214, 184, 137, 0.16)' : 'transparent',
                  color: 'inherit',
                  fontSize: 10.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                조명: {lightsMode === 'auto' ? '자동' : lightsMode === 'on' ? '켜짐' : '꺼짐'}
              </button>

              <button
                type="button"
                data-testid="slice-toggle-sound"
                onClick={() => ctrlRef.current?.setSoundEnabled(!snapshot?.soundEnabled)}
                style={{
                  padding: '3.5px 8px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.14)',
                  background: snapshot?.soundEnabled ? '#4ADE80' : 'transparent',
                  color: snapshot?.soundEnabled ? '#0E0F12' : 'inherit',
                  fontSize: 10.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {snapshot?.soundEnabled ? '사운드 ON' : '음소거'}
              </button>

              <button
                type="button"
                data-testid="slice-toggle-notify"
                onClick={() => void handleToggleNotifications()}
                title="백그라운드 탭 결재·경보 OS 알림 토글"
                style={{
                  padding: '3.5px 8px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.14)',
                  background: notificationsEnabled ? '#38BDF8' : 'transparent',
                  color: notificationsEnabled ? '#0E0F12' : 'inherit',
                  fontSize: 10.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {notificationsEnabled ? '알림 ON' : '알림'}
              </button>

              <button
                type="button"
                data-testid="slice-toggle-logs"
                onClick={() => toggleRightDrawer('logs')}
                style={{
                  padding: '3.5px 8px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.14)',
                  background: rightDrawer === 'logs' ? '#4ADE80' : 'transparent',
                  color: rightDrawer === 'logs' ? '#0E0F12' : 'inherit',
                  fontSize: 10.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                로그
              </button>

              <button
                type="button"
                data-testid="slice-hud-hide"
                onClick={() => {
                  setHudHidden(true);
                  setRightDrawer('none');
                  setSelected(null);
                }}
                title="순수 2D 사옥 월페이퍼 모드 전환 (단축키 H)"
                style={{
                  padding: '3.5px 8px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(24,24,27,0.14)',
                  background: 'transparent',
                  color: 'inherit',
                  fontSize: 10.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                HUD 숨김
              </button>

              <a
                href="/office-studio/"
                style={{
                  padding: '3.5px 8px',
                  borderRadius: 999,
                  border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.16)',
                  color: 'inherit',
                  textDecoration: 'none',
                  fontSize: 10.5,
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                }}
              >
                납품 에디터 ↗
              </a>
            </div>
          </div>
        </header>
      )
  );
}

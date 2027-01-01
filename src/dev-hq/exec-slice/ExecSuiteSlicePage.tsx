import React from 'react';
import '../devHq.css';
import './execSuiteSlice.css';
import { MooncrewOfficePanel } from './MooncrewOfficePanel.tsx';
import { AinTalkWidget } from '../AinTalkWidget.tsx';
import { AvatarCastingStudio } from '../../hq/studio/AvatarCastingStudio.tsx';
import { commitMooncrewLineup } from '../../hq/studio/avatarCastingApi.ts';
import { buildInitialExecutiveSlots, buildInitialMooncrewSlots } from '../../hq/studio/avatarCastingModel.ts';
import { useSliceCoreState } from './execSliceCoreState.ts';
import { useSliceLiveEffects } from './execSliceLiveEffects.ts';
import { useSliceViewModel } from './execSliceViewModel.ts';
import { createSliceCommandActions } from './execSliceCommandActions.ts';
import { renderPublicTopBar, renderControlBar } from './execSliceTopBarsView.tsx';
import {
  renderMissionStrip,
  renderZoomControls,
  renderHudRestore,
  renderApprovalCard,
  renderSpatialToast,
  renderMooncrewFunnelCard,
} from './execSliceStageOverlaysView.tsx';
import { renderActorInspector } from './execSliceActorInspectorView.tsx';
import { renderDrawers, renderBottomDock } from './execSliceDrawersView.tsx';
import { describeOfficeCanvasAriaLabel, resolvePublicRoomCounts } from './execSandboxGuard.ts';
import { DevLiveBoardStrip } from './DevLiveBoard.tsx';

export const ExecSuiteSlicePage: React.FC = () => {
  const core = useSliceCoreState();
  const live = useSliceLiveEffects(core);
  const viewModel = useSliceViewModel({ ...core, ...live });
  const actions = createSliceCommandActions({ ...core, ...live, ...viewModel });
  const view = { ...core, ...live, ...viewModel, ...actions };
  const {
    canvasRef,
    pack,
    hudHidden,
    ainTalkOpen,
    setAinTalkOpen,
    castingStudioOpen,
    setCastingStudioOpen,
    handleApplyExecutiveCasting,
    handleResetExecutiveCasting,
    chairmanAuthenticated,
    publicViewMode,
    setPublicViewMode,
    mooncrewMode,
    mooncrew,
    activeSkin,
    isNoir,
    ainTalkApiBasePath,
    ainTalkSimDialogues,
    handleFocusActorFromAinTalk,
    handleAinTalkMessageSent,
    selected,
    showsDevBoard,
    devBoard,
    missionStripCollapsed,
    setMissionStripCollapsed,
    toggleRightDrawer,
    activeRoomId,
    execCount,
    boardroomCount,
    snapshot,
  } = view;
  const publicRooms = resolvePublicRoomCounts({
    mooncrewMode,
    mooncrewReady: mooncrew.office?.kind === 'ready',
    snapshotRoomCounts: snapshot?.roomCounts ?? null,
    fallbackExecCount: execCount,
    fallbackBoardroomCount: boardroomCount,
  });
  const canvasAriaLabel = describeOfficeCanvasAriaLabel({
    brandName: pack.tenant.brandName,
    activeRoomId,
    mooncrewMode,
    execCount: publicRooms.execCount,
    boardroomCount: publicRooms.boardroomCount,
    locale: view.locale,
  });
  return (
    <div
      className="exec-slice-root"
      style={{
        display: 'flex',
        flexDirection: 'column',
        background: isNoir ? '#0E0F12' : '#F1F2ED',
        color: isNoir ? '#F4F4F5' : '#18181B',
        fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      {/* Public Spectator Mode Top Bar (`?view=public` — Privacy-Masked Read-Only Viewer) */}
      {renderPublicTopBar(view)}

      {/* Top Apple HIG Monochrome Control Bar (hidden cleanly in HUD Wallpaper mode or Public mode!) */}
      {renderControlBar(view)}

      {/* Main Responsive Stage Canvas */}
      <main style={{ flex: 1, position: 'relative', minHeight: 0, width: '100%' }}>
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={canvasAriaLabel}
          style={{
            width: '100%',
            height: '100%',
            display: 'block',
            cursor: 'grab',
            touchAction: 'none',
            filter: activeSkin.canvasFilter,
            transition: 'filter 0.25s ease',
          }}
        />

        {/* Compact Always-Visible Executive Movement & Meaning Strip (Top-Left, Collapsible) */}
        {showsDevBoard
          ? !hudHidden && !selected && (
              <DevLiveBoardStrip
                state={devBoard}
                isNoir={isNoir}
                collapsed={missionStripCollapsed}
                onToggle={() => setMissionStripCollapsed((prev) => !prev)}
                onOpen={() => toggleRightDrawer('monitor')}
              />
            )
          : renderMissionStrip(view)}

        {/* Apple HIG Floating Zoom Controls (Pinch + One-Tap Zoom In/Out/Reset) */}
        {renderZoomControls(view)}

        {/* Minimal Floating Restore Pill in HUD Wallpaper Mode (`H` key) + Critical Approval Quick-Open */}
        {renderHudRestore(view)}

        {/* Real-Time Bi-Directional MCP/Webhook Human Approval Card (hidden when Inbox open, HUD hidden, or Public mode) */}
        {renderApprovalCard(view)}

        {/* Track C: Spatial Direct-Click Toast & Track D: Mooncrew Flagship Funnel Card */}
        {renderSpatialToast(view)}
        {renderMooncrewFunnelCard(view)}

        {/* Selected Executive Command & Artifact Inspector */}
        {renderActorInspector(view)}

        {renderDrawers(view, showsDevBoard ? devBoard : null)}
      </main>

      {/* Bottom Dock: Global /goal Command Bar + Clean Operations Strip + Expandable Sandbox */}
      {renderBottomDock(view, showsDevBoard ? devBoard : null)}

      {mooncrewMode && !hudHidden ? (
        <MooncrewOfficePanel
          office={mooncrew.office}
          live={mooncrew.live}
          locale={view.locale}
          onChanged={() => void mooncrew.refresh()}
          onOpenCastingStudio={() => setCastingStudioOpen(true)}
        />
      ) : null}

      {castingStudioOpen && mooncrewMode && mooncrew.office?.kind === 'ready' ? (
        <AvatarCastingStudio
          mode="mooncrew"
          lang={view.locale}
          initialSlots={buildInitialMooncrewSlots(mooncrew.office.agents)}
          onCommit={async (nextSlots) => {
            if (mooncrew.office?.kind !== 'ready') return [];
            const created = await commitMooncrewLineup(mooncrew.office.workspaceId, nextSlots);
            await mooncrew.refresh();
            return created;
          }}
          onClose={() => setCastingStudioOpen(false)}
        />
      ) : null}

      {castingStudioOpen && !mooncrewMode ? (
        <AvatarCastingStudio
          mode="executive"
          lang={view.locale}
          initialSlots={buildInitialExecutiveSlots(pack)}
          onCommit={(nextSlots) => {
            handleApplyExecutiveCasting(nextSlots);
          }}
          onResetExecutives={handleResetExecutiveCasting}
          onClose={() => setCastingStudioOpen(false)}
        />
      ) : null}

      {!hudHidden && !mooncrewMode && !publicViewMode && (
        <div
          className="devhq-shell exec-slice-aintalk-host"
          data-devhq-theme={isNoir ? 'dark' : 'light'}
          data-devhq-aintalk-open={ainTalkOpen ? 'true' : 'false'}
        >
          <AinTalkWidget
            open={ainTalkOpen}
            onOpen={() => setAinTalkOpen(true)}
            onClose={() => setAinTalkOpen(false)}
            locale={view.locale}
            skin="clay-diorama"
            chairmanAuthenticated={!publicViewMode && chairmanAuthenticated}
            chairmanToken=""
            simDialogues={ainTalkSimDialogues}
            onFocusActor={handleFocusActorFromAinTalk}
            onRequestChairmanLogin={() => {
              if (publicViewMode) {
                setPublicViewMode(false);
                return;
              }
              window.location.href = '/api/auth/google/start?returnTo=%2Fdev';
            }}
            onChairmanMessageSent={handleAinTalkMessageSent}
            apiBasePath={ainTalkApiBasePath}
          />
        </div>
      )}
    </div>
  );
};

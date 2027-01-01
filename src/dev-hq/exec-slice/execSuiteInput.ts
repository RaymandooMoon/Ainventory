/**
 * Multi-Room Pre-Rendered 2D Canvas Engine (`exec-suite` <-> `boardroom-suite`)
 *
 * Features:
 * 1. Seamless Multi-Room Switching with 350ms Apple HIG cross-fade, interactive doorway portal pill,
 *    and Follow-Agent camera mode that rides across rooms when an executive walks through the auto-door.
 * 2. Continuous 24h Solar Clock cross-fading Daylight White <-> Golden Hour Sunset <-> OLED Noir across BOTH rooms.
 * 3. Window-clipped Live `/app` Weather (Clear, Rain, Snow, Yellow Dust, Thunderstorm, Fog) + progressive curtains.
 * 4. Sunset Auto-Lighting: Glowing `iNVTRY` wall logo halo backlight (both rooms) + individual desk lamps (`exec-suite`)
 *    + Auto-Activated Ultra-Wide OLED Presentation Wall (`boardroom-suite`) when executives hold meetings!
 * 5. Per-Executive Bespoke Table Laptops: carried through automatic doors (`nolaptop` desk patch -> carry sprite ->
 *    placed on the Boardroom travertine conference table while seated!).
 * 6. 24 Hollywood Chroma-Key Despilled Sprites + 2.5D depth-sorted foreground occlusion layers.
 */

import { type SimExecutiveAgent } from './execAutonomousLife.ts';
import { EXEC_SUITE_H, EXEC_SUITE_W } from './execSuiteSceneData.ts';
import {
  applyPanDelta,
  applyPinchGesture,
  applyZoomAtScreenPoint,
  clampStageZoom,
  DEFAULT_STAGE_FOCUS_U,
} from './stageCameraMath.ts';
import { seatedHeightScale } from './execCrewSprites.ts';
import { hitTestSpatialInteractiveZone, spatialZoneHint } from './execSpatialHotspots.ts';
import {
  isCoffeeBarLockedByBoard,
  isDeskPropInteractive,
  isSpatialZoneInteractive,
} from './execSandboxGuard.ts';
import type { ExecScene } from './execSuiteScene.ts';

/** Pointer, pinch and wheel input for the exec-suite renderer. */
export function createExecInput(s: ExecScene) {
  const {
    st,
    soundscape,
    parallax,
    getDefaultOverviewZoom,
    getDefaultOverviewFocusV,
    cam,
    agents,
    switchActiveRoom,
    toActorState,
    buildSnapshot,
    computeStageRect,
    hitTestInteractiveDeskProp,
    canvas,
    options,
  } = s;
  const activePointers = new Map<number, { x: number; y: number }>();
  let moved = false;
  let pinchGestureActive = false;
  let lastTapTs = 0;
  let lastTapX = 0;
  let lastTapY = 0;
  let lastReportedZoom = 1.0;

  function emitZoomSnapshotIfChanged(force = false) {
    if (force || Math.abs(cam.targetZoom - lastReportedZoom) >= 0.04) {
      lastReportedZoom = cam.targetZoom;
      options.onSnapshot?.(buildSnapshot());
    }
  }

  const getLocalPoint = (e: { clientX: number; clientY: number }) => {
    const box = canvas.getBoundingClientRect();
    return {
      x: e.clientX - box.left,
      y: e.clientY - box.top,
      vpW: box.width || canvas.clientWidth || 1280,
      vpH: box.height || canvas.clientHeight || 720,
    };
  };

  function speechAt(x: number, y: number) {
    const hits = st.speechHits;
    if (!hits) return undefined;
    for (let i = hits.length - 1; i >= 0; i -= 1) {
      const box = hits[i];
      if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) return box;
    }
    return undefined;
  }

  const onDown = (e: PointerEvent) => {
    const pt = getLocalPoint(e);
    activePointers.set(e.pointerId, { x: pt.x, y: pt.y });
    if (activePointers.size === 1) {
      moved = false;
      pinchGestureActive = false;
    } else if (activePointers.size >= 2) {
      moved = true;
      pinchGestureActive = true;
      st.followActorId = null;
      st.directorActive = false;
      st.manualCameraUntilTs = performance.now() + 18000;
    }
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
  };

  const onMove = (e: PointerEvent) => {
    const pt = getLocalPoint(e);
    if (pt.vpW > 0 && pt.vpH > 0) {
      parallax.targetX = Math.max(-1, Math.min(1, (pt.x / pt.vpW - 0.5) * 2));
      parallax.targetY = Math.max(-1, Math.min(1, (pt.y / pt.vpH - 0.5) * 2));
    }

    if (activePointers.size === 0) {
      const overPortal =
        st.portalHitBox !== null &&
        pt.x >= st.portalHitBox.x &&
        pt.x <= st.portalHitBox.x + st.portalHitBox.w &&
        pt.y >= st.portalHitBox.y &&
        pt.y <= st.portalHitBox.y + st.portalHitBox.h;
      const rect = computeStageRect(pt.vpW, pt.vpH);
      const rawProp = !overPortal && st.interactivePropsEnabled ? hitTestInteractiveDeskProp(pt.x, pt.y, rect) : null;
      const overProp = rawProp !== null && isDeskPropInteractive(rawProp.prop, st.interactivePropsEnabled);
      const rawZone =
        !overPortal && !overProp && rect.drawW > 0 && rect.drawH > 0
          ? hitTestSpatialInteractiveZone(
              st.activeRoomId,
              (pt.x - rect.ox) / rect.drawW,
              (pt.y - rect.oy) / rect.drawH
            )
          : null;
      const hoverZone =
        rawZone && isSpatialZoneInteractive(rawZone, st.interactiveZonesEnabled) ? rawZone : null;
      const coffeeLocked = hoverZone === 'coffee-bar' && isCoffeeBarLockedByBoard(agents, st.boardOffice);
      canvas.style.cursor =
        speechAt(pt.x, pt.y) || overPortal || overProp || (hoverZone !== null && !coffeeLocked) ? 'pointer' : 'grab';
      canvas.title = hoverZone
        ? coffeeLocked
          ? (st.locale === 'en' ? 'Board active · coffee bar paused' : '현황판 연동 중 · 커피바 이동 제한')
          : spatialZoneHint(hoverZone, st.locale)
        : '';
      return;
    }

    const prev = activePointers.get(e.pointerId);
    if (!prev) return;

    // Two-finger pinch zoom + midpoint pan
    if (activePointers.size >= 2) {
      const entries = Array.from(activePointers.entries());
      const [idA, ptA] = entries[0];
      const [idB, ptB] = entries[1];
      if (e.pointerId === idA || e.pointerId === idB) {
        const nextA = e.pointerId === idA ? { x: pt.x, y: pt.y } : ptA;
        const nextB = e.pointerId === idB ? { x: pt.x, y: pt.y } : ptB;
        const nextCam = applyPinchGesture(
          { focusU: cam.targetU, focusV: cam.targetV, zoom: cam.targetZoom },
          pt.vpW,
          pt.vpH,
          EXEC_SUITE_W,
          EXEC_SUITE_H,
          ptA,
          ptB,
          nextA,
          nextB
        );
        cam.targetU = nextCam.focusU;
        cam.targetV = nextCam.focusV;
        cam.targetZoom = nextCam.zoom;
        cam.focusU = nextCam.focusU;
        cam.focusV = nextCam.focusV;
        cam.zoom = nextCam.zoom;
        activePointers.set(e.pointerId, { x: pt.x, y: pt.y });
        moved = true;
        pinchGestureActive = true;
        st.followActorId = null;
        st.directorActive = false;
        st.manualCameraUntilTs = performance.now() + 18000;
        emitZoomSnapshotIfChanged();
      } else {
        activePointers.set(e.pointerId, { x: pt.x, y: pt.y });
      }
      return;
    }

    // Single-pointer drag pan (clamped to current zoom bounds)
    const dx = pt.x - prev.x;
    const dy = pt.y - prev.y;
    activePointers.set(e.pointerId, { x: pt.x, y: pt.y });
    if (pinchGestureActive) return;

    if (Math.hypot(dx, dy) > 3.5) {
      moved = true;
      st.followActorId = null;
      st.directorActive = false;
      st.manualCameraUntilTs = performance.now() + 16000;
    }

    const panned = applyPanDelta(
      { focusU: cam.targetU, focusV: cam.targetV, zoom: cam.targetZoom },
      pt.vpW,
      pt.vpH,
      EXEC_SUITE_W,
      EXEC_SUITE_H,
      dx,
      dy
    );
    cam.targetU = panned.focusU;
    cam.targetV = panned.focusV;
    cam.focusU = panned.focusU;
    cam.focusV = panned.focusV;
  };

  const onUp = (e: PointerEvent) => {
    const wasSinglePointer = activePointers.size <= 1;
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) {
      pinchGestureActive = false;
    }
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (!wasSinglePointer || moved) return;

    const pt = getLocalPoint(e);
    const now = performance.now();

    // Double-tap resets zoom cleanly to overview framing on mobile & desktop
    const overviewZoom = getDefaultOverviewZoom();
    if (
      now - lastTapTs < 300 &&
      Math.hypot(pt.x - lastTapX, pt.y - lastTapY) < 28 &&
      Math.abs(cam.targetZoom - overviewZoom) > 0.12
    ) {
      lastTapTs = 0;
      st.followActorId = null;
      st.directorActive = false;
      cam.targetU = DEFAULT_STAGE_FOCUS_U;
      cam.targetV = getDefaultOverviewFocusV();
      cam.targetZoom = overviewZoom;
      emitZoomSnapshotIfChanged(true);
      return;
    }
    lastTapTs = now;
    lastTapX = pt.x;
    lastTapY = pt.y;

    const cx = pt.x;
    const cy = pt.y;

    const bubble = speechAt(cx, cy);
    const speaker = bubble && agents.find(a => a.bp.id === bubble.id && a.roomId === st.activeRoomId);
    if (speaker) {
      st.selectedId = speaker.bp.id;
      options.onSelectActor?.(toActorState(speaker));
      return;
    }

    // 1. Direct click on interactive automatic doorway portal pill
    if (
      st.portalHitBox &&
      cx >= st.portalHitBox.x &&
      cx <= st.portalHitBox.x + st.portalHitBox.w &&
      cy >= st.portalHitBox.y &&
      cy <= st.portalHitBox.y + st.portalHitBox.h
    ) {
      st.followActorId = null;
      st.directorActive = false;
      soundscape.playCue('door');
      switchActiveRoom(st.portalHitBox.targetRoomId, true);
      return;
    }

    const rect = computeStageRect(pt.vpW, pt.vpH);

    // 2. Spatial Affordance: Direct click on physical desk approval dossier or tablet!
    const propHit = st.interactivePropsEnabled ? hitTestInteractiveDeskProp(cx, cy, rect) : null;
    if (propHit && isDeskPropInteractive(propHit.prop, st.interactivePropsEnabled)) {
      st.selectedId = propHit.actor.bp.id;
      options.onSelectActor?.(toActorState(propHit.actor));
      options.onClickDeskProp?.(propHit.actor.bp.id, propHit.prop);
      soundscape.playCue('command');
      return;
    }

    // 3. Direct click on visible executive in active room
    let hit: SimExecutiveAgent | null = null;
    let bestDist = 48;
    for (const ag of agents) {
      if (ag.roomId !== st.activeRoomId) continue;
      const sx = rect.ox + ag.u * rect.drawW;
      const isSeatedHit = ag.activity === 'SEATED' || ag.seatedInBoardroom;
      const hitH =
        ag.bp.heightRatio * rect.drawH * (isSeatedHit ? seatedHeightScale(ag.bp.spriteKey) : 1);
      const sy = rect.oy + ag.v * rect.drawH - hitH * 0.5;
      const d = Math.hypot(cx - sx, cy - sy);
      if (d < bestDist) {
        bestDist = d;
        hit = ag;
      }
    }
    if (hit) {
      st.selectedId = hit.bp.id;
      options.onSelectActor?.(toActorState(hit));
      return;
    }

    // 4. Spatial Direct Manipulation: click window (curtains), coffee bar (break), or Boardroom OLED (monitor)
    if (rect.drawW > 0 && rect.drawH > 0) {
      const zone = hitTestSpatialInteractiveZone(
        st.activeRoomId,
        (cx - rect.ox) / rect.drawW,
        (cy - rect.oy) / rect.drawH
      );
      if (zone && isSpatialZoneInteractive(zone, st.interactiveZonesEnabled)) {
        const coffeeLocked = zone === 'coffee-bar' && isCoffeeBarLockedByBoard(agents, st.boardOffice);
        if (!coffeeLocked) {
          soundscape.playCue(zone === 'coffee-bar' ? 'espresso' : 'command');
        }
        options.onClickSpatialZone?.(zone);
        return;
      }
    }

    st.selectedId = null;
    options.onSelectActor?.(null);
  };

  const onCancel = (e: PointerEvent) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) {
      pinchGestureActive = false;
    }
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    st.followActorId = null;
    st.directorActive = false;
    st.manualCameraUntilTs = performance.now() + 16000;
    const pt = getLocalPoint(e);
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = clampStageZoom(cam.targetZoom * factor);
    const zoomed = applyZoomAtScreenPoint(
      { focusU: cam.targetU, focusV: cam.targetV, zoom: cam.targetZoom },
      pt.vpW,
      pt.vpH,
      EXEC_SUITE_W,
      EXEC_SUITE_H,
      pt.x,
      pt.y,
      nextZoom
    );
    cam.targetU = zoomed.focusU;
    cam.targetV = zoomed.focusV;
    cam.targetZoom = zoomed.zoom;
    emitZoomSnapshotIfChanged();
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  return { emitZoomSnapshotIfChanged, onDown, onMove, onUp, onCancel, onWheel };
}

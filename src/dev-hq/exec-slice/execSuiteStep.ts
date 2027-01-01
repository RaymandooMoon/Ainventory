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

import { updateChairEntities } from './chairEntities.ts';
import { stepExecutiveAutonomousLife } from './execAutonomousLife.ts';
import { DESK_PROP_IDS, isFixedDeskId } from './execSuiteSceneData.ts';
import { clamp01, computeSolarWeights } from './execSuiteHelpers.ts';
import type { ExecScene } from './execSuiteScene.ts';

/** Per-frame simulation step (camera, actors, weather, lighting). */
export function createExecStep(s: ExecScene) {
  const {
    st,
    navGrids,
    soundscape,
    prefersReducedMotion,
    parallax,
    roomMeta,
    pushLog,
    getDefaultOverviewZoom,
    getDefaultOverviewFocusV,
    cam,
    chairEntities,
    agents,
    screenPowerByExec,
    getScreenPower,
    getPropAlphas,
    doorOpenAlpha,
    prevDoorOpenState,
    particles,
    switchActiveRoom,
    buildSnapshot,
    options,
  } = s;
  function stepFrame(dt: number) {
    // Smooth 2.5D pointer parallax
    const pLerp = Math.min(1, dt * 4.2);
    parallax.x += (parallax.targetX - parallax.x) * pLerp;
    parallax.y += (parallax.targetY - parallax.y) * pLerp;

    // Auto-Director gentle return to full wide view after cinematic focus hold
    const nowPerf = performance.now();
    if (st.directorActive && !st.followActorId && nowPerf > st.directorHoldUntilTs) {
      st.directorActive = false;
      cam.targetU = 0.5;
      cam.targetV = getDefaultOverviewFocusV();
      cam.targetZoom = getDefaultOverviewZoom();
    }

    // Follow-Agent smooth camera tracking across rooms
    if (st.followActorId) {
      const targetAg = agents.find((a) => a.bp.id === st.followActorId);
      if (targetAg) {
        if (targetAg.roomId !== st.activeRoomId) {
          switchActiveRoom(targetAg.roomId, false);
        }
        cam.targetU = Math.max(0.28, Math.min(0.72, targetAg.u));
        cam.targetV = Math.max(0.32, Math.min(0.76, targetAg.v - 0.04));
        cam.targetZoom = 1.65;
      }
    }

    const cl = Math.min(1, dt * 7);
    cam.focusU += (cam.targetU - cam.focusU) * cl;
    cam.focusV += (cam.targetV - cam.focusV) * cl;
    cam.zoom += (cam.targetZoom - cam.zoom) * cl;
    const targetInspectorShift = st.inspectorOpen ? 0.055 : 0;
    st.inspectorShiftU += (targetInspectorShift - st.inspectorShiftU) * Math.min(1, dt * 6);

    if (st.roomFadeAlpha > 0) {
      st.roomFadeAlpha = Math.max(0, st.roomFadeAlpha - dt * 2.9); // ~340ms smooth cross-fade
    }

    // Step executives continuously (in live-only mode, idle seated agents stay at desks awaiting real external work!)
    if (st.autonomousRoamEnabled || st.boardOffice) {
      stepExecutiveAutonomousLife(agents, navGrids, dt, {
        locale: st.locale,
        boardOffice: st.boardOffice,
        reducedMotion: prefersReducedMotion,
        weather: st.weather,
        solarHour: st.solarHour,
        curtainsClosed: st.curtainsClosed,
        setCurtainsClosed: (closed) => {
          st.curtainsClosed = closed;
          soundscape.syncAmbience({ weather: st.weather, weatherLevel: st.weatherLevel, curtainsClosed: st.curtainsClosed });
        },
        pushLog,
        onRoomTransfer: (ag, _fromRoom, toRoom) => {
          if (st.followActorId === ag.bp.id) {
            switchActiveRoom(toRoom, false);
            pushLog(
              ag.bp.nickname,
              st.locale === 'en'
                ? `Follow camera → switched to ${toRoom === 'boardroom-suite' ? 'Boardroom' : 'Executive Suite'}`
                : `따라가기 카메라 → ${toRoom === 'boardroom-suite' ? '대회의실' : '임원실'} 자동 전환`
            );
          }
        },
      });
    } else {
      // Live-only operations mode: still advance any active walks/dispatched tasks & typing animation without random roaming!
      for (const ag of agents) {
        if (
          (ag.activity === 'SEATED' && ag.phase === 'IDLE') ||
          (ag.bp.slotType === 'boardroom-seat' && ag.seatedInBoardroom && ag.phase === 'AT_TARGET')
        ) {
          ag.typingClock += dt * (ag.drives.workIntensity > 68 ? 4.4 : 2.1);
        } else {
          stepExecutiveAutonomousLife([ag], navGrids, dt, {
            locale: st.locale,
            weather: st.weather,
            solarHour: st.solarHour,
            curtainsClosed: st.curtainsClosed,
            setCurtainsClosed: (closed) => {
              st.curtainsClosed = closed;
            },
            pushLog,
          });
        }
      }
    }

    // Step independent 2-layer chair roll-out & swivel kinematics
    updateChairEntities(chairEntities, agents, dt);

    // Smooth curtain slide
    const targetCurtain = st.curtainsClosed ? 1 : 0;
    st.curtainAlpha += (targetCurtain - st.curtainAlpha) * Math.min(1, dt * 3.8);
    if (st.curtainAlpha < 0.004) st.curtainAlpha = 0;
    if (st.curtainAlpha > 0.996) st.curtainAlpha = 1;

    // Sunset architectural lighting & brand wall logo backlight
    const solar = computeSolarWeights(st.solarHour);
    const stormDim =
      st.weather === 'thunderstorm'
        ? (st.weatherLevel === 3 ? 0.62 : st.weatherLevel === 1 ? 0.28 : 0.45)
        : st.weather === 'rain' && st.weatherLevel === 3
          ? 0.25
          : 0;
    const autoLights = clamp01(solar.noir * 1.15 + solar.golden * 0.52 + stormDim);
    const targetLights = st.lightsMode === 'on' ? 1 : st.lightsMode === 'off' ? 0 : autoLights;
    st.lightsAlpha += (targetLights - st.lightsAlpha) * Math.min(1, dt * 3.2);

    // Boardroom Live War-Room OLED Wall powers ON when viewing Boardroom OR when executives occupy it!
    const hasBoardroomOccupant = agents.some((a) => a.roomId === 'boardroom-suite');
    const targetOled = hasBoardroomOccupant ? 1 : st.activeRoomId === 'boardroom-suite' ? 0.9 : 0;
    st.boardroomOledAlpha += (targetOled - st.boardroomOledAlpha) * Math.min(1, dt * 3.6);
    if (st.boardroomOledAlpha < 0.005) st.boardroomOledAlpha = 0;
    if (st.boardroomOledAlpha > 0.995) st.boardroomOledAlpha = 1;

    // 1:1 synchronized per-executive screen power & smooth per-item modular desk prop fades
    for (const ag of agents) {
      const targetPower =
        isFixedDeskId(ag.bp.deskId) &&
        ag.roomId === 'exec-suite' &&
        ag.activity === 'SEATED' &&
        st.boardOffice?.[ag.bp.id]?.mode !== 'idle' &&
        ag.deskState !== 'nolaptop'
          ? 1
          : 0;
      const curPower = getScreenPower(ag.bp.id);
      const rate = targetPower > curPower ? 6.5 : 8.0;
      let nextPower = curPower + (targetPower - curPower) * Math.min(1, dt * rate);
      if (nextPower < 0.005) nextPower = 0;
      if (nextPower > 0.995) nextPower = 1;
      screenPowerByExec.set(ag.bp.id, nextPower);

      const pMap = getPropAlphas(ag.bp.id);
      for (const pid of DESK_PROP_IDS) {
        const tgt = ag.deskProps[pid] ? 1 : 0;
        let nextA = pMap[pid] + (tgt - pMap[pid]) * Math.min(1, dt * 5.8);
        if (nextA < 0.005) nextA = 0;
        if (nextA > 0.995) nextA = 1;
        pMap[pid] = nextA;
      }
    }

    // Independent automatic sliding glass door proximity sensors per room + door audio cue
    for (const rid of ['exec-suite', 'boardroom-suite'] as const) {
      const thresh = roomMeta[rid].doorThresholdUV;
      let nearest = Infinity;
      for (const ag of agents) {
        if (ag.roomId !== rid || ag.activity === 'SEATED' || ag.seatedInBoardroom) continue;
        const d = Math.hypot(ag.u - thresh.u, ag.v - thresh.v);
        if (d < nearest) nearest = d;
      }
      const targetDoor = nearest < 0.098 ? 1 : 0;
      doorOpenAlpha[rid] += (targetDoor - doorOpenAlpha[rid]) * Math.min(1, dt * 7.5);
      if (doorOpenAlpha[rid] < 0.005) doorOpenAlpha[rid] = 0;
      if (doorOpenAlpha[rid] > 0.995) doorOpenAlpha[rid] = 1;

      const isNowOpen = doorOpenAlpha[rid] > 0.35;
      if (isNowOpen && !prevDoorOpenState[rid] && rid === st.activeRoomId) {
        soundscape.playCue('door');
      }
      prevDoorOpenState[rid] = isNowOpen;
    }

    // Window weather particles
    if (!prefersReducedMotion) {
      const levelSpeed = st.weatherLevel === 3 ? 1.45 : st.weatherLevel === 1 ? 0.72 : 1.0;
      const isRainy = st.weather === 'rain' || st.weather === 'thunderstorm';
      for (const p of particles) {
        const speedMult =
          st.weather === 'snow'
            ? 0.24 * levelSpeed
            : st.weather === 'yellow_dust' || st.weather === 'haze' || st.weather === 'fog'
              ? 0.14 * levelSpeed
              : (st.weather === 'thunderstorm' ? 1.2 : 1.0) * levelSpeed;
        p.v += p.speed * speedMult * dt;
        const drift = isRainy
          ? -0.045 * levelSpeed
          : st.weather === 'yellow_dust' || st.weather === 'haze'
            ? 0.055 * levelSpeed
            : p.drift;
        p.u += drift * dt;
        if (p.v > 0.57) {
          p.v = 0.125;
          p.u = 0.235 + Math.random() * 0.238;
        }
        if (p.u > 0.475) p.u = 0.235;
        if (p.u < 0.23) p.u = 0.47;
      }
    }
    if (!prefersReducedMotion && st.weather === 'thunderstorm') {
      const flashRate = st.weatherLevel === 3 ? 0.58 : st.weatherLevel === 1 ? 0.18 : 0.35;
      const flashPeak = st.weatherLevel === 3 ? 1.0 : st.weatherLevel === 1 ? 0.65 : 0.88;
      if (st.lightningFlash > 0) st.lightningFlash = Math.max(0, st.lightningFlash - dt * 4.5);
      else if (Math.random() < dt * flashRate) st.lightningFlash = flashPeak;
    } else {
      st.lightningFlash = 0;
    }

    if (nowPerf - st.lastSnapshotTs > 350) {
      st.lastSnapshotTs = nowPerf;
      options.onSnapshot?.(buildSnapshot());
    }
  }

  return { stepFrame };
}

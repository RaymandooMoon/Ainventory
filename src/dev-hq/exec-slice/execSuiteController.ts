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

import { resolveBoardroomSeat } from './boardroomSceneData.ts';
import {
  applyBrainDecisionToAgent,
  createAgentFromBlueprint,
  dispatchExecutiveAction,
  recallAllToExecSuite,
  setExecutiveDeskProp,
  triggerBoardroomCouncilAll,
  triggerHuddleAll,
  type SimExecutiveAgent,
} from './execAutonomousLife.ts';
import {
  DESK_PROP_IDS,
  DESK_PROP_LABELS_EN,
  DESK_PROP_LABELS_KO,
  EXEC_ESPRESSO_SPOT_UV,
  EXEC_SUITE_H,
  EXEC_SUITE_W,
  isFixedDeskId,
} from './execSuiteSceneData.ts';
import { clampStageCamera, clampStageZoom, DEFAULT_STAGE_FOCUS_U } from './stageCameraMath.ts';
import { isControlledByBoard, unlockedAgentsForEvent } from './execSandboxGuard.ts';
import { findMatchingAgent } from './execSuitePackReconcile.ts';
import type { ExecSuiteController } from './execSuiteTypes.ts';
import type { ExecScene } from './execSuiteScene.ts';
import type { createExecInput } from './execSuiteInput.ts';
import type { createExecStep } from './execSuiteStep.ts';
import type { createExecRender } from './execSuiteRender.ts';

/** Animation loop and the public ExecSuiteController. */
export function startExecController(
  s: ExecScene,
  inputApi: ReturnType<typeof createExecInput>,
  stepApi: ReturnType<typeof createExecStep>,
  renderApi: ReturnType<typeof createExecRender>,
): ExecSuiteController {
  const {
    st,
    navGrids,
    soundscape,
    actorExternalUrlByExec,
    actorSourceAppByExec,
    relayTimers,
    pushLog,
    getDefaultOverviewZoom,
    getDefaultOverviewFocusV,
    cam,
    triggerDirectorFocus,
    agents,
    assetQueue,
    cancelIdleWarmup,
    applyPackInternal,
    switchActiveRoom,
    buildSnapshot,
    canvas,
    options,
  } = s;
  const { emitZoomSnapshotIfChanged, onDown, onMove, onUp, onCancel, onWheel } = inputApi;
  const { stepFrame } = stepApi;
  const { render } = renderApi;
  let rafId = 0;
  let lastTs = performance.now();
  function loop(now: number) {
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    stepFrame(dt);
    render(now);
    rafId = requestAnimationFrame(loop);
  }
  rafId = requestAnimationFrame(loop);

  return {
    setActiveRoom(roomId) {
      st.followActorId = null;
      st.directorActive = false;
      switchActiveRoom(roomId, true);
    },
    setFollowActor(actorId) {
      st.followActorId = actorId;
      st.directorActive = false;
      if (actorId) {
        const ag = agents.find((a) => a.bp.id === actorId);
        if (ag && ag.roomId !== st.activeRoomId) {
          switchActiveRoom(ag.roomId, false);
        }
      } else {
        cam.targetU = 0.5;
        cam.targetV = getDefaultOverviewFocusV();
        cam.targetZoom = getDefaultOverviewZoom();
      }
      options.onSnapshot?.(buildSnapshot());
    },
    toggleDeskProp(actorId, prop, value) {
      const ag = agents.find((a) => a.bp.id === actorId);
      if (!ag) return;
      const next = typeof value === 'boolean' ? value : !ag.deskProps[prop];
      setExecutiveDeskProp(ag, prop, next);
      if (prop === 'coffee' && next) {
        soundscape.playCue('espresso');
      }
      pushLog(
        ag.bp.nickname,
        st.locale === 'en'
          ? `Desk prop [${DESK_PROP_LABELS_EN[prop]}] ${next ? 'placed' : 'cleared'}`
          : `책상 소품 [${DESK_PROP_LABELS_KO[prop]}] ${next ? '배치 완료' : '정리 완료'}`
      );
      options.onSnapshot?.(buildSnapshot());
    },
    setSolarHour(h) {
      st.solarHour = ((h % 24) + 24) % 24;
      assetQueue.flushRoom(st.activeRoomId);
    },
    setWeather(w, level) {
      st.weather = w;
      if (level !== undefined) st.weatherLevel = level;
      soundscape.syncAmbience({ weather: st.weather, weatherLevel: st.weatherLevel, curtainsClosed: st.curtainsClosed });
    },
    setWeatherLevel(level) {
      st.weatherLevel = level;
      soundscape.syncAmbience({ weather: st.weather, weatherLevel: st.weatherLevel, curtainsClosed: st.curtainsClosed });
    },
    setCurtainsClosed(closed) {
      st.curtainsClosed = closed;
      soundscape.syncAmbience({ weather: st.weather, weatherLevel: st.weatherLevel, curtainsClosed: st.curtainsClosed });
      pushLog(
        st.locale === 'en' ? 'Chairman' : '의장님',
        st.locale === 'en'
          ? (closed ? 'Closed all curtains' : 'Opened all curtains')
          : (closed ? '전 층 커튼 닫기 실행' : '전 층 커튼 열기 실행')
      );
    },
    setLightsMode(mode) {
      st.lightsMode = mode;
    },
    setShowWalkmask(show) {
      st.showWalkmask = show;
    },
    setSoundEnabled(enabled) {
      soundscape.setEnabled(enabled);
      soundscape.syncAmbience({ weather: st.weather, weatherLevel: st.weatherLevel, curtainsClosed: st.curtainsClosed });
      if (enabled) soundscape.playCue('command');
      options.onSnapshot?.(buildSnapshot());
    },
    setAutoDirector(enabled) {
      st.autoDirectorEnabled = Boolean(enabled);
      if (!st.autoDirectorEnabled) st.directorActive = false;
      options.onSnapshot?.(buildSnapshot());
    },
    setAutonomousRoam(enabled) {
      st.autonomousRoamEnabled = Boolean(enabled);
      pushLog(
        st.locale === 'en' ? 'System' : '시스템',
        st.locale === 'en'
          ? (st.autonomousRoamEnabled ? 'Auto movement on (with routines)' : 'Work-only mode (random walks paused)')
          : (st.autonomousRoamEnabled ? '자율 생활 AI 활성 (일상 루틴 포함)' : '실업무 전용 모드 (랜덤 산책 정지)')
      );
      options.onSnapshot?.(buildSnapshot());
    },
    applyOfficePack(nextPack, accessScope) {
      applyPackInternal(nextPack, accessScope);
    },
    setOledTelemetry(nextTelemetry) {
      st.oledTelemetry = nextTelemetry;
    },
    playSoundCue(cue) {
      soundscape.playCue(cue);
    },
    triggerRelayBriefing(headline, sourceApp = 'live-ops', sourceKind = 'staged') {
      while (relayTimers.length > 0) {
        const t = relayTimers.pop();
        if (t !== undefined) clearTimeout(t);
      }
      const en = st.locale === 'en';
      const cleanHeadline = headline.trim().slice(0, 42) || (en ? 'Event summary' : '이벤트 요약');
      const cto = agents.find((a) => a.bp.id === 'exec-cto' || a.bp.deskId === 'cto') ?? agents[0];
      const aro = agents.find((a) => a.bp.id === 'exec-aro') ?? agents[Math.min(1, agents.length - 1)];
      const ceo = agents.find((a) => a.bp.id === 'exec-ceo') ?? agents[0];

      const steps: Array<{ ag: SimExecutiveAgent | undefined; delayMs: number; line: string; source: 'staged' | 'self_reported' | 'measured' | 'not_connected' | 'unknown' }> = [
        { ag: cto, delayMs: 0, line: `[${sourceApp}] ${cleanHeadline}`, source: sourceKind },
        { ag: aro, delayMs: 1800, line: en ? 'Staged · cross-check note' : '연출 · 교차 검토 안내', source: 'staged' },
        { ag: ceo, delayMs: 3600, line: en ? 'Staged · summary note' : '연출 · 요약 안내', source: 'staged' },
      ];

      for (const step of steps) {
        if (!step.ag) continue;
        const target = step.ag;
        const timer = setTimeout(() => {
          if (st.boardSpeech?.[target.bp.id]) return;
          target.speech = null;
          target.speechSource = step.source;
          target.statusKo = step.line;
          target.statusSource = step.source;
          target.drives.workIntensity = Math.max(target.drives.workIntensity, 88);
          if (target.roomId === st.activeRoomId) {
            triggerDirectorFocus(target.u, target.v - 0.04, 1.66, 1500);
          }
          options.onSnapshot?.(buildSnapshot());
        }, step.delayMs);
        relayTimers.push(timer);
      }
      pushLog(
        en ? '3-way relay' : '3자 릴레이',
        `${cto?.bp.nickname ?? 'Forge'} → ${aro?.bp.nickname ?? 'Mirror'} → ${ceo?.bp.nickname ?? 'Anchor'}: ${cleanHeadline}`
      );
    },
    focusPreset(preset) {
      st.followActorId = null;
      st.directorActive = false;
      st.manualCameraUntilTs = performance.now() + 12000;
      if (preset === 'ALL') {
        cam.targetU = 0.5;
        cam.targetV = getDefaultOverviewFocusV();
        cam.targetZoom = getDefaultOverviewZoom();
      } else if (preset === 'CEO') {
        cam.targetU = st.activeRoomId === 'boardroom-suite' ? 0.55 : 0.545;
        cam.targetV = st.activeRoomId === 'boardroom-suite' ? 0.53 : 0.455;
        cam.targetZoom = 2.15;
      } else if (preset === 'ARO') {
        cam.targetU = st.activeRoomId === 'boardroom-suite' ? 0.47 : 0.415;
        cam.targetV = st.activeRoomId === 'boardroom-suite' ? 0.62 : 0.565;
        cam.targetZoom = 2.15;
      } else if (preset === 'CTO') {
        // Safe-area calibrated so Anchor's top nameplate & Forge's desk stay completely unclipped
        cam.targetU = st.activeRoomId === 'boardroom-suite' ? 0.59 : 0.585;
        cam.targetV = st.activeRoomId === 'boardroom-suite' ? 0.65 : 0.630;
        cam.targetZoom = 2.02;
      } else if (preset === 'TABLE') {
        cam.targetU = 0.52;
        cam.targetV = 0.57;
        cam.targetZoom = 2.05;
      } else if (preset === 'OLED') {
        // Safe-area calibrated so OLED war-room wall is crisp without slicing seated agents at bottom edge
        cam.targetU = 0.625;
        cam.targetV = 0.390;
        cam.targetZoom = 1.96;
      } else if (preset === 'DOOR') {
        cam.targetU = 0.355;
        cam.targetV = 0.71;
        cam.targetZoom = 2.25;
      } else if (preset === 'ESPRESSO') {
        cam.targetU = 0.705;
        cam.targetV = 0.565;
        cam.targetZoom = 2.2;
      } else if (preset === 'WINDOW') {
        cam.targetU = 0.38;
        cam.targetV = 0.36;
        cam.targetZoom = 2.05;
      }
      emitZoomSnapshotIfChanged(true);
    },
    zoomBy(factor) {
      st.followActorId = null;
      st.directorActive = false;
      st.manualCameraUntilTs = performance.now() + 16000;
      const vpW = canvas.clientWidth || 1280;
      const vpH = canvas.clientHeight || 720;
      const nextZoom = clampStageZoom(cam.targetZoom * factor);
      const nextCam = clampStageCamera(
        { focusU: cam.targetU, focusV: cam.targetV, zoom: nextZoom },
        vpW,
        vpH,
        EXEC_SUITE_W,
        EXEC_SUITE_H
      );
      cam.targetU = nextCam.focusU;
      cam.targetV = nextCam.focusV;
      cam.targetZoom = nextCam.zoom;
      emitZoomSnapshotIfChanged(true);
    },
    resetCamera() {
      st.followActorId = null;
      st.directorActive = false;
      st.manualCameraUntilTs = performance.now() + 12000;
      cam.targetU = DEFAULT_STAGE_FOCUS_U;
      cam.targetV = getDefaultOverviewFocusV();
      cam.targetZoom = getDefaultOverviewZoom();
      emitZoomSnapshotIfChanged(true);
    },
    triggerAppEvent(kind) {
      const free = unlockedAgentsForEvent(agents, st.boardOffice);
      if (free.length === 0) return;
      const rawAro = agents.find((a) => a.bp.id === 'exec-aro') ?? agents[Math.min(1, agents.length - 1)];
      const aro = rawAro && !isControlledByBoard(st.boardOffice, rawAro.bp.id) ? rawAro : undefined;
      const cto = free.find((a) => a.bp.id === 'exec-cto' || a.bp.deskId === 'cto') ?? free[0];

      const en = st.locale === 'en';
      if (kind === 'boardroom-council') {
        // Those already seated stay in the list: the call extends their time at the table.
        triggerBoardroomCouncilAll(free, navGrids, pushLog, st.locale);
        soundscape.playCue('door');
      } else if (kind === 'recall-exec-suite') {
        const recallable = free.filter(
          (a) => a.bp.slotType !== 'boardroom-seat' && (a.roomId === 'boardroom-suite' || a.targetRoomId === 'boardroom-suite'),
        );
        if (recallable.length === 0) return;
        recallAllToExecSuite(recallable, navGrids, pushLog, st.locale);
        soundscape.playCue('door');
      } else if (kind === 'meeting-laptop') {
        if (!aro) return;
        dispatchExecutiveAction(
          aro,
          navGrids,
          resolveBoardroomSeat(aro.bp.id, Math.max(0, aro.slotIndex - 3)).standUV,
          'MEETING_LAPTOP_OUT',
          en ? 'Taking my laptop to the boardroom!' : '스타라이트 노트북 챙겨 대회의실 다녀오겠습니다!',
          en ? 'Carrying laptop · going through door to boardroom' : '개인 노트북 지참 · 자동문 통과 대회의실 이동',
          { carryingLaptop: true, targetRoomId: 'boardroom-suite', holdSec: 12, source: 'staged' }
        );
        pushLog(
          aro.bp.nickname,
          en ? 'Carrying laptop → through door · to boardroom' : '개인 노트북 지참 → 자동문 통과 · 대회의실 이동'
        );
      } else if (kind === 'busy-sprint') {
        const deskFree = free.filter((ag) => isFixedDeskId(ag.bp.deskId));
        if (deskFree.length === 0) return;
        for (const ag of free) {
          ag.drives.workIntensity = 94;
          if (isFixedDeskId(ag.bp.deskId)) {
            setExecutiveDeskProp(ag, 'coffee', true);
            setExecutiveDeskProp(ag, 'notebook', true);
            setExecutiveDeskProp(ag, 'tablet', true);
            setExecutiveDeskProp(ag, 'headphones', true);
            if (ag.roomId === 'exec-suite' && ag.activity === 'SEATED') {
              ag.deskState = 'busy';
              ag.coffeeRemainingSec = 65;
              ag.statusKo = en ? 'Staged · focus sprint' : '연출 · 집중 장면';
              ag.statusSource = 'staged';
              ag.speechSource = 'staged';
            }
          }
        }
        soundscape.playCue('command');
        pushLog(
          cto?.bp.nickname ?? 'Forge',
          en ? 'All executives focus sprint (dual monitors lit + desk props set)' : '전 임원 집중 스프린트(듀얼모니터 1:1 점등 + 소품 풀세팅)'
        );
      } else if (kind === 'espresso-break') {
        const execFree = free.filter((a) => a.bp.slotType !== 'boardroom-seat');
        const pick =
          execFree.find((a) => a.roomId === 'exec-suite' && a.activity === 'SEATED') ??
          execFree.find((a) => a.bp.deskId === 'cto') ??
          execFree[0];
        if (!pick) return;
        dispatchExecutiveAction(
          pick,
          navGrids,
          EXEC_ESPRESSO_SPOT_UV,
          'ESPRESSO',
          '',
          en ? 'Walking to coffee bar' : '에스프레소 바 이동 중',
          { targetRoomId: 'exec-suite', source: 'staged' }
        );
        soundscape.playCue('espresso');
        pushLog(
          pick.bp.nickname,
          en ? 'Coffee bar → brewing espresso and placing on desk' : '에스프레소 바 이동 → 커피 추출 후 책상 배치'
        );
      } else if (kind === 'exec-huddle') {
        const execFree = free.filter((a) => a.bp.slotType !== 'boardroom-seat');
        if (execFree.length === 0) return;
        triggerHuddleAll(execFree, navGrids, pushLog, st.locale);
      }
      options.onSnapshot?.(buildSnapshot());
    },
    applyAgentBrainDecision(agentId, decision, meta = {}) {
      const ag = agents.find((a) => a.bp.id === agentId);
      if (!ag || st.boardOffice?.[agentId] || st.boardSpeech?.[agentId]) return;
      applyBrainDecisionToAgent(ag, agents, navGrids, decision, { pushLog, curtainsClosed: st.curtainsClosed, locale: st.locale }, { modelId: meta.modelId });
      options.onSnapshot?.(buildSnapshot());
    },
    setThinkingAgent(agentId) {
      st.thinkingAgentId = agentId;
    },
    setBoardOffice(office, speech, more) {
      // On lock or a switch to public mode, discard private poses and resume the normal demo.
      if (st.boardOffice && !office) {
        for (const ag of agents) {
          if (st.boardOffice[ag.bp.id]) Object.assign(ag, createAgentFromBlueprint(ag.bp, ag.slotIndex, undefined, st.locale));
        }
      }
      st.boardOffice = office;
      st.boardSpeech = speech;
      st.moreLabel = more;
      st.speechHits = [];
    },
    setActorStatusChips(chips) {
      st.statusChips = { ...chips };
    },
    setInspectorOpen(open) {
      st.inspectorOpen = Boolean(open);
    },
    setInteractiveMode(opts) {
      st.interactivePropsEnabled = Boolean(opts.props);
      st.interactiveZonesEnabled = Boolean(opts.zones);
      if (!st.interactivePropsEnabled || !st.interactiveZonesEnabled) {
        canvas.title = '';
      }
    },
    walkAgentToPoint(agentId, u, v) {
      const ag = agents.find((a) => a.bp.id === agentId);
      if (!ag) return;
      dispatchExecutiveAction(
        ag,
        navGrids,
        { u, v },
        'FREE_ROAM',
        '',
        st.locale === 'en' ? 'Walking to point' : '자유 위치 이동 중',
        { targetRoomId: 'exec-suite', holdSec: 6.0 }
      );
      pushLog(
        ag.bp.nickname,
        st.locale === 'en'
          ? `Moving to (${Math.round(u * 100)}, ${Math.round(v * 100)})`
          : `임의 좌표 (${Math.round(u * 100)}, ${Math.round(v * 100)}) 이동`
      );
      options.onSnapshot?.(buildSnapshot());
    },
    handlePlatformBridgeEvent(ev) {
      const ag = findMatchingAgent(agents, ev.agentId);
      if (!ag || st.boardOffice?.[ag.bp.id] || st.boardSpeech?.[ag.bp.id]) return;
      const action = ev.action.toUpperCase();
      const tag = ev.sourceApp ? `[${ev.sourceApp}] ` : '';
      const eventSource = ev.sourceKind ?? 'self_reported';

      if (ev.externalUrl && /^https?:\/\//i.test(ev.externalUrl)) {
        actorExternalUrlByExec.set(ag.bp.id, ev.externalUrl);
      }
      if (ev.sourceApp) {
        actorSourceAppByExec.set(ag.bp.id, ev.sourceApp);
      }

      // Apply any explicit live modular desk props sent via Webhook / MCP!
      if (ev.deskProps && isFixedDeskId(ag.bp.deskId)) {
        for (const pid of DESK_PROP_IDS) {
          if (typeof ev.deskProps[pid] === 'boolean') {
            setExecutiveDeskProp(ag, pid, ev.deskProps[pid]!);
          }
        }
      }
      if (action === 'APPROVAL_REQUEST') {
        if (isFixedDeskId(ag.bp.deskId)) setExecutiveDeskProp(ag, 'documents', true);
        soundscape.playCue('approval');
        if (ag.roomId === st.activeRoomId) {
          triggerDirectorFocus(ag.u, ag.v - 0.04, 1.78, 2800);
        }
      } else if (action === 'ALERT') {
        if (isFixedDeskId(ag.bp.deskId)) setExecutiveDeskProp(ag, 'documents', true);
        soundscape.playCue('alert');
        if (ag.roomId === st.activeRoomId) {
          triggerDirectorFocus(ag.u, ag.v - 0.04, 1.82, 3000);
        }
      } else if (ev.sourceApp === 'human-command' || ev.sourceApp === 'gemini-brief') {
        soundscape.playCue('command');
        if (ag.roomId === st.activeRoomId) {
          triggerDirectorFocus(ag.u, ag.v - 0.04, 1.65, 2200);
        }
      }

      if (ev.projectArea) {
        ag.projectArea = ev.projectArea;
      }
      if (ev.targetRef !== undefined) {
        ag.targetRef = ev.targetRef || null;
      }
      if (ev.meaningKo || ev.title) {
        ag.actionMeaningKo = ev.meaningKo || ev.title;
      }

      const rawMoveAction = String(ev.moveAction || '').toUpperCase();
      if (
        rawMoveAction === 'BOARDROOM' ||
        rawMoveAction === 'WINDOW' ||
        rawMoveAction === 'COFFEE' ||
        rawMoveAction === 'FREE_ROAM' ||
        rawMoveAction === 'RETURN_DESK' ||
        rawMoveAction === 'WORK_FOCUS'
      ) {
        applyBrainDecisionToAgent(
          ag,
          agents,
          navGrids,
          {
            action: rawMoveAction,
            projectArea: ev.projectArea ?? ag.projectArea,
            targetRef: ev.targetRef ?? ag.targetRef,
            meaningKo: ev.meaningKo || ev.title,
            thought: ev.meaningKo || ev.title,
            holdSec: 12,
          },
          { pushLog, curtainsClosed: st.curtainsClosed, locale: st.locale },
          { source: eventSource }
        );
        if (rawMoveAction === 'BOARDROOM') soundscape.playCue('door');
        else if (rawMoveAction === 'COFFEE') soundscape.playCue('espresso');
        else soundscape.playCue('command');
        options.onSnapshot?.(buildSnapshot());
        return;
      }

      if (action === 'DESK_PROPS') {
        ag.statusKo = `${tag}${ev.title}`;
        ag.statusSource = eventSource;
        ag.speech = null;
        ag.speechSource = eventSource;
        pushLog(ag.bp.nickname, `${tag}${ev.title}`);
        options.onSnapshot?.(buildSnapshot());
        return;
      }

      if (action === 'CURTAIN' && typeof ev.curtainsClosed === 'boolean') {
        st.curtainsClosed = ev.curtainsClosed;
        soundscape.syncAmbience({ weather: st.weather, weatherLevel: st.weatherLevel, curtainsClosed: st.curtainsClosed });
        pushLog(
          ag.bp.nickname,
          st.locale === 'en'
            ? `${tag}External sync → curtains ${ev.curtainsClosed ? 'closed' : 'opened'}`
            : `${tag}외부 연동 → 커튼 ${ev.curtainsClosed ? '닫기' : '열기'}`
        );
        return;
      }
      if (action === 'LIGHTS' && ev.lightsMode) {
        st.lightsMode = ev.lightsMode;
        pushLog(
          ag.bp.nickname,
          st.locale === 'en'
            ? `${tag}External sync → lights mode (${ev.lightsMode})`
            : `${tag}외부 연동 → 조명 모드(${ev.lightsMode})`
        );
        return;
      }
      if (action === 'MEETING') {
        dispatchExecutiveAction(
          ag,
          navGrids,
          resolveBoardroomSeat(ag.bp.id, Math.max(0, ag.slotIndex - 3)).standUV,
          'MEETING_LAPTOP_OUT',
          '',
          `${tag}${ev.title}`,
          { carryingLaptop: true, targetRoomId: 'boardroom-suite', holdSec: 12, source: eventSource }
        );
        soundscape.playCue('door');
        pushLog(
          ag.bp.nickname,
          st.locale === 'en'
            ? `${tag}External meeting → carrying laptop to boardroom`
            : `${tag}외부 회의 이벤트 → 노트북 지참 대회의실 이동`
        );
        return;
      }
      if (action === 'BREAK') {
        dispatchExecutiveAction(
          ag,
          navGrids,
          EXEC_ESPRESSO_SPOT_UV,
          'ESPRESSO',
          '',
          `${tag}${ev.title}`,
          { targetRoomId: 'exec-suite', source: eventSource }
        );
        soundscape.playCue('espresso');
        pushLog(
          ag.bp.nickname,
          st.locale === 'en'
            ? `${tag}Break event → walking to coffee bar`
            : `${tag}휴식 이벤트 → 에스프레소 바 이동`
        );
        return;
      }

      ag.drives.workIntensity = ev.workIntensity ?? 92;
      ag.statusKo = `${tag}${ev.title}`;
      ag.statusSource = eventSource;
      ag.speech = null;
      ag.speechSource = eventSource;
      if (ag.roomId === 'exec-suite' && ag.activity === 'SEATED' && isFixedDeskId(ag.bp.deskId)) {
        ag.deskState = 'busy';
      }
      pushLog(ag.bp.nickname, `${tag}${ev.title}`);
      options.onSnapshot?.(buildSnapshot());
    },
    hydrateExternalEvents(events) {
      // Restore most recent state per agent on page reload without triggering loud sound/zoom spam
      const seen = new Set<string>();
      for (const ev of events) {
        const ag = findMatchingAgent(agents, ev.agentId);
        if (!ag || seen.has(ag.bp.id) || st.boardOffice?.[ag.bp.id] || st.boardSpeech?.[ag.bp.id]) continue;
        seen.add(ag.bp.id);
        const tag = ev.sourceApp ? `[${ev.sourceApp}] ` : '';
        const eventSource = ev.sourceKind ?? 'self_reported';
        ag.statusKo = `${tag}${ev.title}`;
        ag.statusSource = eventSource;
        ag.speech = null;
        ag.speechSource = eventSource;
        ag.drives.workIntensity = ev.workIntensity ?? 88;
        if (ev.externalUrl && /^https?:\/\//i.test(ev.externalUrl)) {
          actorExternalUrlByExec.set(ag.bp.id, ev.externalUrl);
        }
        if (ev.sourceApp) {
          actorSourceAppByExec.set(ag.bp.id, ev.sourceApp);
        }
        if (ev.deskProps && isFixedDeskId(ag.bp.deskId)) {
          for (const pid of DESK_PROP_IDS) {
            if (typeof ev.deskProps[pid] === 'boolean') {
              setExecutiveDeskProp(ag, pid, ev.deskProps[pid]!);
            }
          }
        }
      }
      options.onSnapshot?.(buildSnapshot());
    },
    syncExternalTelemetry(events) {
      for (const ev of events) {
        const ag = agents.find((a) => a.bp.id === ev.actorId);
        if (!ag || st.boardOffice?.[ag.bp.id] || st.boardSpeech?.[ag.bp.id]) continue;
        const src = ev.sourceKind ?? 'self_reported';
        ag.statusKo = ev.textKo;
        ag.statusSource = src;
        ag.drives.workIntensity = 88;
        if (ag.roomId === 'exec-suite' && ag.activity === 'SEATED' && isFixedDeskId(ag.bp.deskId)) {
          ag.deskState = 'busy';
          ag.speech = null;
          ag.speechSource = src;
        }
      }
    },
    getSnapshot: buildSnapshot,
    destroy() {
      cancelIdleWarmup();
      while (relayTimers.length > 0) {
        const t = relayTimers.pop();
        if (t !== undefined) clearTimeout(t);
      }
      cancelAnimationFrame(rafId);
      soundscape.destroy();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('wheel', onWheel);
    },
  };
}

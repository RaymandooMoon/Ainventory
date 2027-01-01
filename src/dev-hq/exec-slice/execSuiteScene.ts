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

import { ensureStaffGait } from './staffGait.ts';
import { spriteFramePaths, toActorSpriteKey, type ActorSpriteKey } from './execCrewSprites.ts';
import { WALL_SIGN_VERSION } from '../../office-platform/defaultInvtryPack.ts';
import type { OfficePackManifest } from '../../office-platform/officePackSchema.ts';
import {
  BOARDROOM_CURTAIN_PATCH_UV,
  BOARDROOM_DOOR_PATCH_UV,
  BOARDROOM_DOOR_THRESHOLD_UV,
  BOARDROOM_DOORWAY_CORRIDOR_POLY,
  BOARDROOM_INTERIOR_FLOOR_POLY,
  BOARDROOM_LOGO_LIGHT_UV,
  BOARDROOM_OBSTACLE_POLYS,
  BOARDROOM_WINDOW_GLASS_POLY,
  buildBoardroomWalkmaskGrid,
  type RoomId,
} from './boardroomSceneData.ts';
import { createInitialChairEntities, loadChairSpriteBank } from './chairEntities.ts';
import {
  createInitialExecutiveAgents,
  describeAgentActionLocation,
  describeAgentActionLocationKo,
  type AutonomousDecisionLog,
  type MultiRoomNavGrids,
  type SimExecutiveAgent,
} from './execAutonomousLife.ts';
import {
  initialOledTelemetryForTenant,
  reconcilePackAgents,
  resetTenantSceneState,
  resolvePackResetScope,
  shouldResetSceneScope,
} from './execSuitePackReconcile.ts';
import {
  buildSuiteWalkmaskGrid,
  EXEC_CURTAIN_PATCH_UV,
  EXEC_DESK_PROP_RECTS,
  EXEC_DOOR_PATCH_UV,
  EXEC_DOOR_THRESHOLD_UV,
  EXEC_LIT_SCREEN_PATCHES,
  EXEC_LOGO_LIGHT_UV,
  EXEC_SUITE_H,
  EXEC_SUITE_W,
  EXEC_TRIUMVIRATE_BLUEPRINTS,
  isFixedDeskId,
  SUITE_DOORWAY_CORRIDOR_POLY,
  SUITE_INTERIOR_FLOOR_POLY,
  SUITE_OBSTACLE_POLYS,
  SUITE_WINDOW_GLASS_POLY,
  type DeskPropId,
  type ExecActorBlueprint,
  type FixedDeskId,
  type UVPoint,
  type UVRect,
} from './execSuiteSceneData.ts';
import { buildWalkmaskGridFromPolys } from './officeCanvasOverlays.ts';
import { createOfficeSoundscape } from './officeSoundscape.ts';
import { computeIdealOverviewZoom, computeResponsiveStageRect, type StageRect } from './stageCameraMath.ts';
import { EXEC_SLICE_ASSET_VER, loadImg, clamp01 } from './execSuiteHelpers.ts';
import { createPriorityImageLoader } from './execAssetPriority.ts';
import type {
  ExecLiveActorState,
  ExecSuiteSnapshot,
  WeatherParticle,
  ExecSceneMutableState,
  ExecSuiteMountOptions,
} from './execSuiteTypes.ts';

/** Scene state, assets and shared helpers for the exec-suite renderer. */
export function createExecScene(canvas: HTMLCanvasElement, options: ExecSuiteMountOptions) {
  const ctx = canvas.getContext('2d')!;
  const st = {} as ExecSceneMutableState;
  const navGrids: MultiRoomNavGrids = {
    'exec-suite': buildSuiteWalkmaskGrid(),
    'boardroom-suite': buildBoardroomWalkmaskGrid(),
  };

  st.locale = options.locale ?? 'ko';
  st.activePack = options.officePack ?? null;
  st.activeRoomId = options.initialRoomId ?? 'exec-suite';
  st.followActorId = null;
  st.inspectorOpen = false;
  st.inspectorShiftU = 0;
  st.interactivePropsEnabled = options.interactivePropsEnabled ?? true;
  st.interactiveZonesEnabled = options.interactiveZonesEnabled ?? true;
  st.roomFadeAlpha = 0; // Smooth 350ms room switch cross-fade veil
  st.solarHour = options.initialHour ?? 20.5;
  st.weather = options.initialWeather ?? 'clear';
  st.weatherLevel = options.initialWeatherLevel ?? 2;
  st.curtainsClosed = false;
  st.curtainAlpha = 0;
  st.lightsMode = 'auto';
  st.lightsAlpha = 1;
  st.boardroomOledAlpha = 0;
  st.showWalkmask = false;
  st.selectedId = null;
  st.thinkingAgentId = null;
  st.lightningFlash = 0;
  st.portalHitBox = null;

  // Option A Day 5: 2.5D Depth Parallax + Auto-Director Camera + 0KB Soundscape
  const soundscape = createOfficeSoundscape();
  st.autoDirectorEnabled = true;
  st.autonomousRoamEnabled = true;
  st.manualCameraUntilTs = 0;
  st.directorHoldUntilTs = 0;
  st.directorActive = false;
  const prefersReducedMotion =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
  const parallax = { targetX: 0, targetY: 0, x: 0, y: 0 };

  // Dynamic room geometry driven by `OfficePackManifest` (defaults to verified baked constants)
  const roomMeta: Record<
    RoomId,
    {
      windowGlassPoly: readonly UVPoint[];
      curtainPatchUV: UVRect;
      logoLightUV: UVRect;
      doorPatchUV: UVRect;
      doorThresholdUV: UVPoint;
      walkablePolys: readonly (readonly UVPoint[])[];
      obstaclePolys: readonly (readonly UVPoint[])[];
    }
  > = {
    'exec-suite': {
      windowGlassPoly: SUITE_WINDOW_GLASS_POLY,
      curtainPatchUV: EXEC_CURTAIN_PATCH_UV,
      logoLightUV: EXEC_LOGO_LIGHT_UV,
      doorPatchUV: EXEC_DOOR_PATCH_UV,
      doorThresholdUV: EXEC_DOOR_THRESHOLD_UV,
      walkablePolys: [SUITE_INTERIOR_FLOOR_POLY, SUITE_DOORWAY_CORRIDOR_POLY],
      obstaclePolys: SUITE_OBSTACLE_POLYS,
    },
    'boardroom-suite': {
      windowGlassPoly: BOARDROOM_WINDOW_GLASS_POLY,
      curtainPatchUV: BOARDROOM_CURTAIN_PATCH_UV,
      logoLightUV: BOARDROOM_LOGO_LIGHT_UV,
      doorPatchUV: BOARDROOM_DOOR_PATCH_UV,
      doorThresholdUV: BOARDROOM_DOOR_THRESHOLD_UV,
      walkablePolys: [BOARDROOM_INTERIOR_FLOOR_POLY, BOARDROOM_DOORWAY_CORRIDOR_POLY],
      obstaclePolys: BOARDROOM_OBSTACLE_POLYS,
    },
  };

  st.oledTelemetry = initialOledTelemetryForTenant({
    tenantId: st.activePack?.tenant.tenantId,
    brandName: st.activePack?.tenant.brandName,
    accentHex: st.activePack?.tenant.accentHex,
    locale: st.locale,
  });

  const actorExternalUrlByExec = new Map<string, string | null>();
  const actorSourceAppByExec = new Map<string, string | null>();
  const relayTimers: ReturnType<typeof setTimeout>[] = [];

  const logs: AutonomousDecisionLog[] = [
    {
      id: 'init-1',
      timeLabel: st.locale === 'en' ? 'Now' : '방금',
      actorNickname: 'Forge',
      reasonKo:
        st.locale === 'en'
          ? 'Space black 16" Pro + 27" dual monitor active (live bridge ready)'
          : '스페이스 블랙 16" 프로 + 27" 듀얼모니터 활성화 (실전 브리지 연결)',
    },
  ];
  st.logSeq = 2;

  function pushLog(actorNickname: string, reasonKo: string) {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    logs.unshift({
      id: `log-${st.logSeq++}`,
      timeLabel: `${hh}:${mm}`,
      actorNickname,
      reasonKo,
    });
    if (logs.length > 18) logs.length = 18;
  }

  function getDefaultOverviewZoom(): number {
    const vpW = canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280);
    const vpH = canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 720);
    return computeIdealOverviewZoom(vpW, vpH, EXEC_SUITE_W, EXEC_SUITE_H);
  }

  function getDefaultOverviewFocusV(): number {
    return getDefaultOverviewZoom() > 1.05 ? 0.5 : 0.52;
  }

  const initialOverviewZoom = getDefaultOverviewZoom();
  const initialOverviewFocusV = initialOverviewZoom > 1.05 ? 0.5 : 0.52;
  st.hasSyncedInitialLayoutZoom = false;

  const cam = {
    focusU: 0.5,
    focusV: initialOverviewFocusV,
    zoom: initialOverviewZoom,
    targetU: 0.5,
    targetV: initialOverviewFocusV,
    targetZoom: initialOverviewZoom,
  };

  function triggerDirectorFocus(u: number, v: number, zoom = 1.72, holdMs = 2600) {
    if (!st.autoDirectorEnabled || st.followActorId) return;
    const nowMs = performance.now();
    if (nowMs < st.manualCameraUntilTs) return;
    cam.targetU = Math.max(0.28, Math.min(0.72, u));
    cam.targetV = Math.max(0.32, Math.min(0.74, v));
    cam.targetZoom = zoom;
    st.directorActive = true;
    st.directorHoldUntilTs = nowMs + holdMs;
  }

  // Priority / deferred loader: loads only active room + current solar lighting eagerly (~60% fewer initial requests)
  const bpRoot = '/assets/dev-hq/exec-slice';
  const brRoot = '/assets/dev-hq/boardroom-slice';
  const assetQueue = createPriorityImageLoader(st.activeRoomId, st.solarHour, EXEC_SLICE_ASSET_VER);
  const cancelIdleWarmup = assetQueue.scheduleIdleWarmup();
  const loadExec = (src: string, bucket: 'day' | 'golden' | 'noir' | 'shared') =>
    assetQueue.load(src, 'exec-suite', bucket);
  const loadBr = (src: string, bucket: 'day' | 'golden' | 'noir' | 'shared') =>
    assetQueue.load(src, 'boardroom-suite', bucket);

  const execAssets = {
    bg: {
      day: loadExec(`${bpRoot}/suite-day-closed.webp${WALL_SIGN_VERSION}`, 'shared'),
      golden: loadExec(`${bpRoot}/suite-golden-closed.webp${WALL_SIGN_VERSION}`, 'golden'),
      noir: loadExec(`${bpRoot}/suite-noir-closed.webp${WALL_SIGN_VERSION}`, 'noir'),
    },
    doorOpen: {
      noir: loadExec(`${bpRoot}/door-open-noir.webp`, 'noir'),
      day: loadExec(`${bpRoot}/door-open-day.webp`, 'day'),
    },
    curtain: {
      noir: loadExec(`${bpRoot}/curtain-noir.webp`, 'noir'),
      day: loadExec(`${bpRoot}/curtain-day.webp`, 'day'),
    },
    logoLight: loadExec(`${bpRoot}/light-logo-noir.webp${WALL_SIGN_VERSION}`, 'noir'),
    deskPatches: {
      ceo: {
        busyNoir: loadExec(`${bpRoot}/desk-ceo-busy-noir.webp`, 'noir'),
        busyDay: loadExec(`${bpRoot}/desk-ceo-busy-day.webp`, 'day'),
        nolaptopNoir: loadExec(`${bpRoot}/desk-ceo-nolaptop-noir.webp`, 'noir'),
        nolaptopDay: loadExec(`${bpRoot}/desk-ceo-nolaptop-day.webp`, 'day'),
        litNoir: loadExec(`${bpRoot}/desk-ceo-lit-noir.webp`, 'noir'),
      },
      aro: {
        busyNoir: loadExec(`${bpRoot}/desk-aro-busy-noir.webp`, 'noir'),
        busyDay: loadExec(`${bpRoot}/desk-aro-busy-day.webp`, 'day'),
        nolaptopNoir: loadExec(`${bpRoot}/desk-aro-nolaptop-noir.webp`, 'noir'),
        nolaptopDay: loadExec(`${bpRoot}/desk-aro-nolaptop-day.webp`, 'day'),
        litNoir: loadExec(`${bpRoot}/desk-aro-lit-noir.webp`, 'noir'),
      },
      cto: {
        busyNoir: loadExec(`${bpRoot}/desk-cto-busy-noir.webp`, 'noir'),
        busyDay: loadExec(`${bpRoot}/desk-cto-busy-day.webp`, 'day'),
        nolaptopNoir: loadExec(`${bpRoot}/desk-cto-nolaptop-noir.webp`, 'noir'),
        nolaptopDay: loadExec(`${bpRoot}/desk-cto-nolaptop-day.webp`, 'day'),
        litNoir: loadExec(`${bpRoot}/desk-cto-lit-noir.webp`, 'noir'),
      },
    },
    occ: {
      ceo: {
        cleanNoir: loadExec(`${bpRoot}/occ-ceo-desk-noir.webp`, 'noir'),
        cleanDay: loadExec(`${bpRoot}/occ-ceo-desk-day.webp`, 'day'),
        busyNoir: loadExec(`${bpRoot}/occ-ceo-busy-noir.webp`, 'noir'),
        busyDay: loadExec(`${bpRoot}/occ-ceo-busy-day.webp`, 'day'),
        nolaptopNoir: loadExec(`${bpRoot}/occ-ceo-nolaptop-noir.webp`, 'noir'),
        nolaptopDay: loadExec(`${bpRoot}/occ-ceo-nolaptop-day.webp`, 'day'),
      },
      aro: {
        cleanNoir: loadExec(`${bpRoot}/occ-aro-desk-noir.webp`, 'noir'),
        cleanDay: loadExec(`${bpRoot}/occ-aro-desk-day.webp`, 'day'),
        busyNoir: loadExec(`${bpRoot}/occ-aro-busy-noir.webp`, 'noir'),
        busyDay: loadExec(`${bpRoot}/occ-aro-busy-day.webp`, 'day'),
        nolaptopNoir: loadExec(`${bpRoot}/occ-aro-nolaptop-noir.webp`, 'noir'),
        nolaptopDay: loadExec(`${bpRoot}/occ-aro-nolaptop-day.webp`, 'day'),
      },
      cto: {
        cleanNoir: loadExec(`${bpRoot}/occ-cto-desk-noir.webp`, 'noir'),
        cleanDay: loadExec(`${bpRoot}/occ-cto-desk-day.webp`, 'day'),
        busyNoir: loadExec(`${bpRoot}/occ-cto-busy-noir.webp`, 'noir'),
        busyDay: loadExec(`${bpRoot}/occ-cto-busy-day.webp`, 'day'),
        nolaptopNoir: loadExec(`${bpRoot}/occ-cto-nolaptop-noir.webp`, 'noir'),
        nolaptopDay: loadExec(`${bpRoot}/occ-cto-nolaptop-day.webp`, 'day'),
      },
      doorClosed: {
        noir: loadExec(`${bpRoot}/occ-door-wall-closed-noir.webp`, 'noir'),
        day: loadExec(`${bpRoot}/occ-door-wall-closed-day.webp`, 'day'),
      },
      doorOpen: {
        noir: loadExec(`${bpRoot}/occ-door-wall-open-noir.webp`, 'noir'),
        day: loadExec(`${bpRoot}/occ-door-wall-open-day.webp`, 'day'),
      },
    },
    litScreens: {
      ceoLaptop: loadExec(`${bpRoot}/props/${EXEC_LIT_SCREEN_PATCHES.ceoLaptop.file}`, 'shared'),
      aroLaptop: loadExec(`${bpRoot}/props/${EXEC_LIT_SCREEN_PATCHES.aroLaptop.file}`, 'shared'),
      ctoLaptop: loadExec(`${bpRoot}/props/${EXEC_LIT_SCREEN_PATCHES.ctoLaptop.file}`, 'shared'),
      ctoMonitor: loadExec(`${bpRoot}/props/${EXEC_LIT_SCREEN_PATCHES.ctoMonitor.file}`, 'shared'),
    },
    modularProps: {
      ceo: {
        coffee: loadExec(`${bpRoot}/props/prop-ceo-coffee.webp`, 'shared'),
        notebook: loadExec(`${bpRoot}/props/prop-ceo-notebook.webp`, 'shared'),
        tablet: loadExec(`${bpRoot}/props/prop-ceo-tablet.webp`, 'shared'),
        documents: loadExec(`${bpRoot}/props/prop-ceo-documents.webp`, 'shared'),
        headphones: loadExec(`${bpRoot}/props/prop-ceo-headphones.webp`, 'shared'),
      },
      aro: {
        coffee: loadExec(`${bpRoot}/props/prop-aro-coffee.webp`, 'shared'),
        notebook: loadExec(`${bpRoot}/props/prop-aro-notebook.webp`, 'shared'),
        tablet: loadExec(`${bpRoot}/props/prop-aro-tablet.webp`, 'shared'),
        documents: loadExec(`${bpRoot}/props/prop-aro-documents.webp`, 'shared'),
        headphones: loadExec(`${bpRoot}/props/prop-aro-headphones.webp`, 'shared'),
      },
      cto: {
        coffee: loadExec(`${bpRoot}/props/prop-cto-coffee.webp`, 'shared'),
        notebook: loadExec(`${bpRoot}/props/prop-cto-notebook.webp`, 'shared'),
        tablet: loadExec(`${bpRoot}/props/prop-cto-tablet.webp`, 'shared'),
        documents: loadExec(`${bpRoot}/props/prop-cto-documents.webp`, 'shared'),
        headphones: loadExec(`${bpRoot}/props/prop-cto-headphones.webp`, 'shared'),
      },
    } as Record<FixedDeskId, Record<DeskPropId, HTMLImageElement>>,
  };

  const boardroomAssets = {
    bg: {
      day: loadBr(`${brRoot}/boardroom-day-closed.webp${WALL_SIGN_VERSION}`, 'shared'),
      golden: loadBr(`${brRoot}/boardroom-golden-closed.webp${WALL_SIGN_VERSION}`, 'golden'),
      noir: loadBr(`${brRoot}/boardroom-noir-closed.webp${WALL_SIGN_VERSION}`, 'noir'),
    },
    doorOpen: {
      noir: loadBr(`${brRoot}/door-open-noir.webp`, 'noir'),
      day: loadBr(`${brRoot}/door-open-day.webp`, 'day'),
    },
    curtain: {
      noir: loadBr(`${brRoot}/curtain-noir.webp`, 'noir'),
      day: loadBr(`${brRoot}/curtain-day.webp`, 'day'),
    },
    logoLight: loadBr(`${brRoot}/light-logo-noir.webp${WALL_SIGN_VERSION}`, 'noir'),
    oledActive: {
      noir: loadBr(`${brRoot}/oled-active-noir.webp`, 'noir'),
      day: loadBr(`${brRoot}/oled-active-day.webp`, 'day'),
    },
    tableLaptops: {
      ceo: loadBr(`${brRoot}/laptop-ceo.webp`, 'shared'),
      aro: loadBr(`${brRoot}/laptop-aro.webp`, 'shared'),
      cto: loadBr(`${brRoot}/laptop-cto.webp`, 'shared'),
    },
    chairBackrests: {
      aro: {
        noir: loadBr(`${brRoot}/chair-br-aro-backrest-noir.webp`, 'noir'),
        day: loadBr(`${brRoot}/chair-br-aro-backrest-day.webp`, 'day'),
      },
      cto: {
        noir: loadBr(`${brRoot}/chair-br-cto-backrest-noir.webp`, 'noir'),
        day: loadBr(`${brRoot}/chair-br-cto-backrest-day.webp`, 'day'),
      },
    },
    occ: {
      table: {
        noir: loadBr(`${brRoot}/occ-boardroom-table-noir.webp`, 'noir'),
        day: loadBr(`${brRoot}/occ-boardroom-table-day.webp`, 'day'),
      },
      doorClosed: {
        noir: loadBr(`${brRoot}/occ-door-wall-closed-noir.webp`, 'noir'),
        day: loadBr(`${brRoot}/occ-door-wall-closed-day.webp`, 'day'),
      },
      doorOpen: {
        noir: loadBr(`${brRoot}/occ-door-wall-open-noir.webp`, 'noir'),
        day: loadBr(`${brRoot}/occ-door-wall-open-day.webp`, 'day'),
      },
    },
  };

  const sprites = new Map<string, HTMLImageElement>();
  function ensureSpriteFrames(key: ActorSpriteKey) {
    ensureStaffGait(sprites, key, bpRoot);
    for (const [frame, url] of spriteFramePaths(key, bpRoot)) {
      if (sprites.has(frame)) continue;
      const image = loadImg(url);
      if (frame.startsWith('v3-')) image.fetchPriority = 'low';
      sprites.set(frame, image);
    }
  }
  for (const bp of EXEC_TRIUMVIRATE_BLUEPRINTS) ensureSpriteFrames(bp.spriteKey);

  const chairSprites = loadChairSpriteBank(loadImg);
  const chairEntities = createInitialChairEntities();
  const agents: SimExecutiveAgent[] = createInitialExecutiveAgents(20261209, st.locale);
  const screenPowerByExec = new Map<string, number>();
  const propAlphasByExec = new Map<string, Record<DeskPropId, number>>();

  function ensureAgentRenderState(ag: SimExecutiveAgent) {
    if (!screenPowerByExec.has(ag.bp.id)) {
      screenPowerByExec.set(ag.bp.id, isFixedDeskId(ag.bp.deskId) ? 1 : 0);
    }
    if (!propAlphasByExec.has(ag.bp.id)) {
      propAlphasByExec.set(ag.bp.id, {
        coffee: ag.deskProps.coffee ? 1 : 0,
        notebook: ag.deskProps.notebook ? 1 : 0,
        tablet: ag.deskProps.tablet ? 1 : 0,
        documents: ag.deskProps.documents ? 1 : 0,
        headphones: ag.deskProps.headphones ? 1 : 0,
      });
    }
  }

  for (const ag of agents) {
    ensureAgentRenderState(ag);
  }

  function getScreenPower(id: string): number {
    return screenPowerByExec.get(id) ?? 0;
  }

  function getPropAlphas(id: string): Record<DeskPropId, number> {
    let map = propAlphasByExec.get(id);
    if (!map) {
      map = { coffee: 0, notebook: 0, tablet: 0, documents: 0, headphones: 0 };
      propAlphasByExec.set(id, map);
    }
    return map;
  }

  function resolveRoleBadge(bp: ExecActorBlueprint): string {
    if (bp.roleBadge && bp.roleBadge.trim()) return bp.roleBadge.trim().slice(0, 8).toUpperCase();
    if (bp.id === 'exec-ceo') return 'CEO';
    if (bp.id === 'exec-aro') return 'ARO';
    if (bp.id === 'exec-cto') return 'CTO';
    return 'AI';
  }

  const doorOpenAlpha: Record<RoomId, number> = {
    'exec-suite': 0,
    'boardroom-suite': 0,
  };
  const prevDoorOpenState: Record<RoomId, boolean> = {
    'exec-suite': false,
    'boardroom-suite': false,
  };
  st.lastSnapshotTs = 0;
  st.lastAppliedPackSignature = '';
  st.lastAppliedAccessScope = undefined;
  st.statusChips = {};

  function swapImgIfChanged(target: HTMLImageElement, nextUrl?: string): HTMLImageElement {
    if (!nextUrl || target.getAttribute('data-src') === nextUrl) return target;
    const im = loadImg(nextUrl);
    im.setAttribute('data-src', nextUrl);
    return im;
  }

  function toValidSpriteKey(raw: string): ActorSpriteKey {
    const key = toActorSpriteKey(raw);
    ensureSpriteFrames(key);
    return key;
  }

  function applyPackInternal(nextPack: OfficePackManifest, accessScope?: string) {
    const effectiveAccessScope = accessScope ?? st.lastAppliedAccessScope;
    const scopeChanged = shouldResetSceneScope(
      st.activePack,
      nextPack,
      st.lastAppliedAccessScope,
      effectiveAccessScope,
    );
    const sig = [
      nextPack.packId,
      nextPack.updatedAtIso,
      resolvePackResetScope(nextPack),
      nextPack.tenant.brandName,
      nextPack.tenant.customWallLogoText || '',
      nextPack.agents
        .map((a) => `${a.id}:${a.roomId || ''}:${a.spriteKey}:${a.portraitSrc}:${a.name}:${a.nickname}:${a.roleBadge || ''}:${a.slotType || ''}:${a.seatUV.u.toFixed(3)}`)
        .join(','),
    ].join('|');
    st.lastAppliedAccessScope = effectiveAccessScope;
    if (sig === st.lastAppliedPackSignature && !scopeChanged) {
      return;
    }
    st.lastAppliedPackSignature = sig;

    if (scopeChanged) {
      resetTenantSceneState({
        actorExternalUrlByExec,
        actorSourceAppByExec,
        relayTimers,
        logs,
        screenPowerByExec,
        propAlphasByExec,
      });
      st.statusChips = {};
      st.thinkingAgentId = null;
      st.oledTelemetry = initialOledTelemetryForTenant({ ...nextPack.tenant, locale: st.locale });
    }

    st.activePack = nextPack;
    st.oledTelemetry = {
      ...st.oledTelemetry,
      tenantId: nextPack.tenant.tenantId,
      brandName: nextPack.tenant.brandName,
      accentHex: nextPack.tenant.accentHex || '#D6B889',
    };

    // 1. Bind dynamic room layers, polygons, walkmasks, and portals directly from `OfficePackManifest`
    for (const rSpec of nextPack.rooms) {
      if (rSpec.id !== 'exec-suite' && rSpec.id !== 'boardroom-suite') continue;
      const rid = rSpec.id as RoomId;
      roomMeta[rid] = {
        windowGlassPoly: rSpec.windowGlassPoly,
        curtainPatchUV: rSpec.curtainPatchUV,
        logoLightUV: rSpec.logoLightUV,
        doorPatchUV: rSpec.portal.doorPatchUV,
        doorThresholdUV: rSpec.portal.thresholdUV,
        walkablePolys: rSpec.walkablePolys,
        obstaclePolys: rSpec.obstaclePolys,
      };
      navGrids[rid] = buildWalkmaskGridFromPolys(rSpec.walkablePolys, rSpec.obstaclePolys);

      if (rid === 'exec-suite') {
        execAssets.bg.day = swapImgIfChanged(execAssets.bg.day, rSpec.layers.bgDay);
        execAssets.bg.golden = swapImgIfChanged(execAssets.bg.golden, rSpec.layers.bgGolden);
        execAssets.bg.noir = swapImgIfChanged(execAssets.bg.noir, rSpec.layers.bgNoir);
        execAssets.doorOpen.noir = swapImgIfChanged(execAssets.doorOpen.noir, rSpec.layers.doorOpenNoir);
        execAssets.doorOpen.day = swapImgIfChanged(execAssets.doorOpen.day, rSpec.layers.doorOpenDay);
        execAssets.curtain.noir = swapImgIfChanged(execAssets.curtain.noir, rSpec.layers.curtainNoir);
        execAssets.curtain.day = swapImgIfChanged(execAssets.curtain.day, rSpec.layers.curtainDay);
        execAssets.logoLight = swapImgIfChanged(execAssets.logoLight, rSpec.layers.logoLightNoir);
      } else {
        boardroomAssets.bg.day = swapImgIfChanged(boardroomAssets.bg.day, rSpec.layers.bgDay);
        boardroomAssets.bg.golden = swapImgIfChanged(boardroomAssets.bg.golden, rSpec.layers.bgGolden);
        boardroomAssets.bg.noir = swapImgIfChanged(boardroomAssets.bg.noir, rSpec.layers.bgNoir);
        boardroomAssets.doorOpen.noir = swapImgIfChanged(boardroomAssets.doorOpen.noir, rSpec.layers.doorOpenNoir);
        boardroomAssets.doorOpen.day = swapImgIfChanged(boardroomAssets.doorOpen.day, rSpec.layers.doorOpenDay);
        boardroomAssets.curtain.noir = swapImgIfChanged(boardroomAssets.curtain.noir, rSpec.layers.curtainNoir);
        boardroomAssets.curtain.day = swapImgIfChanged(boardroomAssets.curtain.day, rSpec.layers.curtainDay);
        boardroomAssets.logoLight = swapImgIfChanged(boardroomAssets.logoLight, rSpec.layers.logoLightNoir);
      }
    }

    // 2. Dynamically reconcile 1..6 agents (fresh state on scope change; preserve live state on same-scope updates)
    const nextAgents = reconcilePackAgents({
      agents,
      nextPack,
      tenantChanged: scopeChanged,
      actorSourceAppByExec,
      toValidSpriteKey,
      locale: st.locale,
    });
    for (const ag of nextAgents) ensureAgentRenderState(ag);

    agents.length = 0;
    agents.push(...nextAgents);

    if (scopeChanged || (st.selectedId && !agents.some((a) => a.bp.id === st.selectedId))) {
      st.selectedId = null;
      options.onSelectActor?.(null);
    }
    if (scopeChanged || (st.followActorId && !agents.some((a) => a.bp.id === st.followActorId))) {
      st.followActorId = null;
    }

    pushLog(
      nextPack.tenant.brandName,
      st.locale === 'en'
        ? `Bound white-label pack [${nextPack.packId}] (${agents.length} agent${agents.length === 1 ? '' : 's'})`
        : `화이트라벨 팩 [${nextPack.packId}] (${agents.length}명) 실시간 바인딩 완료`
    );
    options.onSnapshot?.(buildSnapshot());
  }

  if (st.activePack) {
    applyPackInternal(st.activePack);
  }

  // Quasi-random golden-ratio seeding keeps every prefix (level 1 / 2 / 3) evenly spread across the glass.
  const particles: WeatherParticle[] = Array.from({ length: 180 }, (_, i) => ({
    u: 0.235 + ((i * 0.61803398875) % 1) * 0.238,
    v: 0.125 + (((i * 0.38196601125 + (i % 7) * 0.137) % 1)) * 0.445,
    speed: 0.18 + (i % 7) * 0.045,
    size: 1.2 + (i % 4) * 0.7,
    drift: -0.04 + (i % 5) * 0.015,
  }));

  function switchActiveRoom(nextRoom: RoomId, resetCamera = true) {
    if (st.activeRoomId === nextRoom) return;
    assetQueue.flushRoom(nextRoom);
    st.activeRoomId = nextRoom;
    st.roomFadeAlpha = 0.88;
    if (resetCamera && !st.followActorId) {
      cam.targetU = 0.5;
      cam.targetV = getDefaultOverviewFocusV();
      cam.targetZoom = getDefaultOverviewZoom();
    }
    options.onSnapshot?.(buildSnapshot());
  }

  function toActorState(a: SimExecutiveAgent): ExecLiveActorState {
    return {
      id: a.bp.id,
      roomId: a.roomId,
      seatedInBoardroom: a.seatedInBoardroom,
      name: a.bp.name,
      nickname: a.bp.nickname,
      roleBadge: resolveRoleBadge(a.bp),
      slotType: a.bp.slotType ?? (isFixedDeskId(a.bp.deskId) ? 'exec-desk' : 'boardroom-seat'),
      hasFixedDesk: isFixedDeskId(a.bp.deskId),
      roleKo: a.bp.roleKo,
      roleEn: a.bp.roleEn,
      laptopModelKo: a.bp.laptopModelKo,
      hasDualMonitor: a.bp.hasDualMonitor,
      portraitSrc: a.bp.portraitSrc,
      statusKo: a.statusKo,
      latestExternalUrl: actorExternalUrlByExec.get(a.bp.id) ?? null,
      latestSourceApp: actorSourceAppByExec.get(a.bp.id) ?? null,
      activity: a.activity,
      deskState: a.deskState,
      deskProps: { ...a.deskProps },
      screenPoweredOn: getScreenPower(a.bp.id) > 0.35,
      carryingLaptop: a.carryingLaptop,
      carryingCoffee: a.carryingCoffee,
      hasCoffeeOnDesk: a.deskProps.coffee,
      workIntensity: Math.round(a.drives.workIntensity),
      caffeineNeed: Math.round(a.drives.caffeineNeed),
      fatigue: Math.round(a.drives.fatigue),
      u: Number(a.u.toFixed(4)),
      v: Number(a.v.toFixed(4)),
      lastBrainThought: a.lastBrainThought,
      lastBrainModel: a.lastBrainModel,
      projectArea: a.projectArea,
      targetRef: a.targetRef,
      actionMeaningKo: a.actionMeaningKo,
      actionLocationLabelKo: describeAgentActionLocationKo(a),
      actionLocationLabel: describeAgentActionLocation(a, st.locale),
      statusSource: a.statusSource,
      speechSource: a.speechSource,
    };
  }

  function buildSnapshot(): ExecSuiteSnapshot {
    const roomCounts: Record<RoomId, number> = { 'exec-suite': 0, 'boardroom-suite': 0 };
    for (const a of agents) {
      roomCounts[a.roomId] += 1;
    }
    return {
      activeRoomId: st.activeRoomId,
      followActorId: st.followActorId,
      roomCounts,
      boardroomOledActive: st.boardroomOledAlpha > 0.3,
      soundEnabled: soundscape.isEnabled(),
      autoDirectorEnabled: st.autoDirectorEnabled,
      autonomousRoamEnabled: st.autonomousRoamEnabled,
      brandName: st.activePack?.tenant.brandName || 'iNVTRY',
      actors: agents.map(toActorState),
      doorOpen: doorOpenAlpha[st.activeRoomId] > 0.3,
      curtainsClosed: st.curtainsClosed,
      lightsActive: st.lightsAlpha > 0.35,
      zoom: Math.round(cam.targetZoom * 100) / 100,
      logs: [...logs],
    };
  }

  function computeStageRect(vpW: number, vpH: number): StageRect {
    // Fixed 1-view subtle 2.5D parallax shift applied uniformly to the interior plane so 0px-drift patches never separate!
    const pxShift = prefersReducedMotion || vpW < 768 ? 0 : parallax.x * 6.5 * Math.min(1.4, cam.zoom);
    const pyShift = prefersReducedMotion || vpW < 768 ? 0 : parallax.y * 3.8 * Math.min(1.4, cam.zoom);
    // When left Actor Inspector is open on desktop while zoomed in, smoothly shift focus slightly left
    // so the subject sits comfortably in the open right-of-inspector stage instead of behind the card!
    const desktopInspectorOffset = vpW >= 860 && cam.zoom > 1.2 ? st.inspectorShiftU : 0;
    const effectiveCam =
      desktopInspectorOffset !== 0
        ? { ...cam, focusU: Math.max(0.18, Math.min(0.82, cam.focusU - desktopInspectorOffset)) }
        : cam;
    return computeResponsiveStageRect(vpW, vpH, EXEC_SUITE_W, EXEC_SUITE_H, effectiveCam, {
      x: pxShift,
      y: pyShift,
    });
  }

  function drawPatch(img: HTMLImageElement, uv: UVRect, rect: StageRect, alpha = 1) {
    if (alpha <= 0.005 || !img.complete || img.naturalWidth === 0) return;
    ctx.save();
    ctx.globalAlpha = clamp01(alpha);
    ctx.drawImage(
      img,
      rect.ox + uv.u1 * rect.drawW,
      rect.oy + uv.v1 * rect.drawH,
      (uv.u2 - uv.u1) * rect.drawW,
      (uv.v2 - uv.v1) * rect.drawH
    );
    ctx.restore();
  }

  function hitTestInteractiveDeskProp(cx: number, cy: number, rect: StageRect): { actor: SimExecutiveAgent; prop: DeskPropId } | null {
    if (st.activeRoomId !== 'exec-suite') return null;
    const clickU = (cx - rect.ox) / rect.drawW;
    const clickV = (cy - rect.oy) / rect.drawH;
    const interactiveProps: readonly DeskPropId[] = ['documents', 'tablet'];
    for (const ag of agents) {
      if (!isFixedDeskId(ag.bp.deskId)) continue;
      const pMap = getPropAlphas(ag.bp.id);
      const rects = EXEC_DESK_PROP_RECTS[ag.bp.deskId];
      for (const pid of interactiveProps) {
        if (pMap[pid] < 0.45) continue;
        const r = rects[pid];
        if (clickU >= r.u1 && clickU <= r.u2 && clickV >= r.v1 && clickV <= r.v2) {
          return { actor: ag, prop: pid };
        }
      }
    }
    return null;
  }

  // Interactive pan / pinch-to-zoom / wheel zoom / double-tap reset / 2.5D parallax / spatial click
  return {
    canvas,
    options,
    st,
    ctx,
    navGrids,
    soundscape,
    prefersReducedMotion,
    parallax,
    roomMeta,
    actorExternalUrlByExec,
    actorSourceAppByExec,
    relayTimers,
    logs,
    pushLog,
    getDefaultOverviewZoom,
    getDefaultOverviewFocusV,
    initialOverviewZoom,
    initialOverviewFocusV,
    cam,
    triggerDirectorFocus,
    bpRoot,
    brRoot,
    execAssets,
    boardroomAssets,
    sprites,
    chairSprites,
    chairEntities,
    agents,
    screenPowerByExec,
    propAlphasByExec,
    ensureAgentRenderState,
    getScreenPower,
    getPropAlphas,
    resolveRoleBadge,
    doorOpenAlpha,
    prevDoorOpenState,
    swapImgIfChanged,
    toValidSpriteKey,
    applyPackInternal,
    particles,
    assetQueue,
    cancelIdleWarmup,
    switchActiveRoom,
    toActorState,
    buildSnapshot,
    computeStageRect,
    drawPatch,
    hitTestInteractiveDeskProp,
  };
}

export type ExecScene = ReturnType<typeof createExecScene>;

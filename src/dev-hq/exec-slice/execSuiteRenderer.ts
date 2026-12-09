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

import {
  BOARDROOM_CURTAIN_PATCH_UV,
  BOARDROOM_DOOR_OCCLUSION_DEPTH_V,
  BOARDROOM_DOOR_PATCH_UV,
  BOARDROOM_DOOR_THRESHOLD_UV,
  BOARDROOM_DOORWAY_CORRIDOR_POLY,
  BOARDROOM_INTERIOR_FLOOR_POLY,
  BOARDROOM_LOGO_LIGHT_UV,
  BOARDROOM_OBSTACLE_POLYS,
  BOARDROOM_OLED_PATCH_UV,
  BOARDROOM_OLED_SCREEN_QUAD,
  BOARDROOM_SEATS,
  BOARDROOM_TABLE_LAPTOP_UVS,
  BOARDROOM_TABLE_OCCLUSION_DEPTH_V,
  BOARDROOM_WINDOW_GLASS_POLY,
  buildBoardroomWalkmaskGrid,
  type RoomId,
} from './boardroomSceneData.ts';
import {
  createInitialExecutiveAgents,
  dispatchExecutiveAction,
  recallAllToExecSuite,
  setExecutiveDeskProp,
  stepExecutiveAutonomousLife,
  triggerBoardroomCouncilAll,
  triggerHuddleAll,
  type AutonomousDecisionLog,
  type MultiRoomNavGrids,
  type SimExecutiveAgent,
  type SliceWeatherKind,
} from './execAutonomousLife.ts';
import {
  buildSuiteWalkmaskGrid,
  DESK_PROP_IDS,
  DESK_PROP_LABELS_KO,
  EXEC_CURTAIN_PATCH_UV,
  EXEC_DESK_COFFEE_STEAM_UV,
  EXEC_DESK_PATCH_UVS,
  EXEC_DESK_PROP_RECTS,
  EXEC_DOOR_PATCH_UV,
  EXEC_DOOR_THRESHOLD_UV,
  EXEC_ESPRESSO_SPOT_UV,
  EXEC_LIT_SCREEN_PATCHES,
  EXEC_LOGO_LIGHT_UV,
  EXEC_OCCLUSION_LAYERS,
  EXEC_SCREEN_QUADS,
  EXEC_SUITE_H,
  EXEC_SUITE_W,
  EXEC_TRIUMVIRATE_BLUEPRINTS,
  SUITE_DOORWAY_CORRIDOR_POLY,
  SUITE_INTERIOR_FLOOR_POLY,
  SUITE_OBSTACLE_POLYS,
  SUITE_WINDOW_GLASS_POLY,
  type DeskId,
  type DeskPropId,
  type DeskPropState,
  type DeskVisualState,
  type ExecId,
  type UVPoint,
  type UVRect,
} from './execSuiteSceneData.ts';

export type SliceCameraPreset =
  | 'ALL'
  | 'CEO'
  | 'ARO'
  | 'CTO'
  | 'DOOR'
  | 'ESPRESSO'
  | 'WINDOW'
  | 'TABLE'
  | 'OLED';

export type SliceAppEventKind =
  | 'meeting-laptop'
  | 'boardroom-council'
  | 'recall-exec-suite'
  | 'busy-sprint'
  | 'espresso-break'
  | 'exec-huddle';

export type LightsMode = 'auto' | 'on' | 'off';

export interface ExecLiveActorState {
  readonly id: ExecId;
  readonly roomId: RoomId;
  readonly seatedInBoardroom: boolean;
  readonly name: string;
  readonly nickname: string;
  readonly roleKo: string;
  readonly laptopModelKo: string;
  readonly hasDualMonitor: boolean;
  readonly portraitSrc: string;
  readonly statusKo: string;
  readonly activity: 'SEATED' | 'WALKING' | 'ACTIVITY';
  readonly deskState: DeskVisualState;
  readonly deskProps: DeskPropState;
  readonly screenPoweredOn: boolean;
  readonly carryingLaptop: boolean;
  readonly carryingCoffee: boolean;
  readonly hasCoffeeOnDesk: boolean;
  readonly workIntensity: number;
}

export interface ExecSuiteSnapshot {
  readonly activeRoomId: RoomId;
  readonly followActorId: ExecId | null;
  readonly roomCounts: Record<RoomId, number>;
  readonly boardroomOledActive: boolean;
  readonly actors: ExecLiveActorState[];
  readonly doorOpen: boolean;
  readonly curtainsClosed: boolean;
  readonly lightsActive: boolean;
  readonly logs: readonly AutonomousDecisionLog[];
}

export interface ExecSuiteController {
  setActiveRoom: (roomId: RoomId) => void;
  setFollowActor: (actorId: ExecId | null) => void;
  toggleDeskProp: (actorId: ExecId, prop: DeskPropId, value?: boolean) => void;
  setSolarHour: (hour: number) => void;
  setWeather: (weather: SliceWeatherKind) => void;
  setCurtainsClosed: (closed: boolean) => void;
  setLightsMode: (mode: LightsMode) => void;
  setShowWalkmask: (show: boolean) => void;
  focusPreset: (preset: SliceCameraPreset) => void;
  triggerAppEvent: (kind: SliceAppEventKind) => void;
  handlePlatformBridgeEvent: (ev: {
    agentId: string;
    action: string;
    sourceApp?: string;
    title: string;
    workIntensity?: number;
    curtainsClosed?: boolean;
    lightsMode?: LightsMode;
    deskProps?: Partial<DeskPropState>;
  }) => void;
  syncExternalTelemetry: (events: readonly { actorId: string; textKo: string }[]) => void;
  getSnapshot: () => ExecSuiteSnapshot;
  destroy: () => void;
}

interface WeatherParticle {
  u: number;
  v: number;
  speed: number;
  size: number;
  drift: number;
}

interface StageRect {
  ox: number;
  oy: number;
  drawW: number;
  drawH: number;
  scale: number;
}

interface PortalHitBox {
  x: number;
  y: number;
  w: number;
  h: number;
  targetRoomId: RoomId;
}

function loadImg(src: string): HTMLImageElement {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  return img;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / Math.max(1e-6, b - a));
  return t * t * (3 - 2 * t);
}

function computeSolarWeights(hour: number): { day: number; golden: number; noir: number } {
  const h = ((hour % 24) + 24) % 24;
  let golden = 0;
  let noir = 0;
  if (h >= 19.5 || h < 5.2) {
    noir = 1;
  } else if (h >= 16.0 && h < 19.5) {
    const t = (h - 16.0) / 3.5;
    golden = Math.sin(t * Math.PI);
    noir = smoothstep(17.2, 19.5, h);
  } else if (h >= 5.2 && h < 8.5) {
    const t = (h - 5.2) / 3.3;
    golden = Math.sin(t * Math.PI) * 0.85;
    noir = 1 - smoothstep(5.2, 7.3, h);
  }
  const day = clamp01(1 - Math.max(noir, golden * 0.85));
  return { day, golden, noir };
}

function blendHex(a: [number, number, number], b: [number, number, number], t: number): string {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r}, ${g}, ${bl})`;
}

export function mountExecSuiteSlice(
  canvas: HTMLCanvasElement,
  options: {
    initialRoomId?: RoomId;
    initialHour?: number;
    initialWeather?: SliceWeatherKind;
    onSelectActor?: (actor: ExecLiveActorState | null) => void;
    onSnapshot?: (snap: ExecSuiteSnapshot) => void;
  } = {}
): ExecSuiteController {
  const ctx = canvas.getContext('2d')!;
  const navGrids: MultiRoomNavGrids = {
    'exec-suite': buildSuiteWalkmaskGrid(),
    'boardroom-suite': buildBoardroomWalkmaskGrid(),
  };

  let activeRoomId: RoomId = options.initialRoomId ?? 'exec-suite';
  let followActorId: ExecId | null = null;
  let roomFadeAlpha = 0; // Smooth 350ms room switch cross-fade veil
  let solarHour = options.initialHour ?? 20.5;
  let weather: SliceWeatherKind = options.initialWeather ?? 'clear';
  let curtainsClosed = false;
  let curtainAlpha = 0;
  let lightsMode: LightsMode = 'auto';
  let lightsAlpha = 1;
  let boardroomOledAlpha = 0;
  let showWalkmask = false;
  let selectedId: ExecId | null = null;
  let lightningFlash = 0;
  let portalHitBox: PortalHitBox | null = null;

  const logs: AutonomousDecisionLog[] = [
    {
      id: 'init-1',
      timeLabel: '방금',
      actorNickname: 'Forge',
      reasonKo: '스페이스 블랙 16" 프로 + 27" 듀얼모니터 활성화 (멀티룸 자동문 연동)',
    },
  ];
  let logSeq = 2;

  function pushLog(actorNickname: string, reasonKo: string) {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    logs.unshift({
      id: `log-${logSeq++}`,
      timeLabel: `${hh}:${mm}`,
      actorNickname,
      reasonKo,
    });
    if (logs.length > 16) logs.length = 16;
  }

  const cam = {
    focusU: 0.5,
    focusV: 0.52,
    zoom: 1.0,
    targetU: 0.5,
    targetV: 0.52,
    targetZoom: 1.0,
  };

  // Load BOTH `exec-suite` and `boardroom-suite` pixel-locked assets + shared 24 chroma-key sprites
  const bpRoot = '/assets/dev-hq/exec-slice';
  const brRoot = '/assets/dev-hq/boardroom-slice';

  const execAssets = {
    bg: {
      day: loadImg(`${bpRoot}/suite-day-closed.webp`),
      golden: loadImg(`${bpRoot}/suite-golden-closed.webp`),
      noir: loadImg(`${bpRoot}/suite-noir-closed.webp`),
    },
    doorOpen: {
      noir: loadImg(`${bpRoot}/door-open-noir.webp`),
      day: loadImg(`${bpRoot}/door-open-day.webp`),
    },
    curtain: {
      noir: loadImg(`${bpRoot}/curtain-noir.webp`),
      day: loadImg(`${bpRoot}/curtain-day.webp`),
    },
    logoLight: loadImg(`${bpRoot}/light-logo-noir.webp`),
    deskPatches: {
      ceo: {
        busyNoir: loadImg(`${bpRoot}/desk-ceo-busy-noir.webp`),
        busyDay: loadImg(`${bpRoot}/desk-ceo-busy-day.webp`),
        nolaptopNoir: loadImg(`${bpRoot}/desk-ceo-nolaptop-noir.webp`),
        nolaptopDay: loadImg(`${bpRoot}/desk-ceo-nolaptop-day.webp`),
        litNoir: loadImg(`${bpRoot}/desk-ceo-lit-noir.webp`),
      },
      aro: {
        busyNoir: loadImg(`${bpRoot}/desk-aro-busy-noir.webp`),
        busyDay: loadImg(`${bpRoot}/desk-aro-busy-day.webp`),
        nolaptopNoir: loadImg(`${bpRoot}/desk-aro-nolaptop-noir.webp`),
        nolaptopDay: loadImg(`${bpRoot}/desk-aro-nolaptop-day.webp`),
        litNoir: loadImg(`${bpRoot}/desk-aro-lit-noir.webp`),
      },
      cto: {
        busyNoir: loadImg(`${bpRoot}/desk-cto-busy-noir.webp`),
        busyDay: loadImg(`${bpRoot}/desk-cto-busy-day.webp`),
        nolaptopNoir: loadImg(`${bpRoot}/desk-cto-nolaptop-noir.webp`),
        nolaptopDay: loadImg(`${bpRoot}/desk-cto-nolaptop-day.webp`),
        litNoir: loadImg(`${bpRoot}/desk-cto-lit-noir.webp`),
      },
    },
    occ: {
      ceo: {
        cleanNoir: loadImg(`${bpRoot}/occ-ceo-desk-noir.webp`),
        cleanDay: loadImg(`${bpRoot}/occ-ceo-desk-day.webp`),
        busyNoir: loadImg(`${bpRoot}/occ-ceo-busy-noir.webp`),
        busyDay: loadImg(`${bpRoot}/occ-ceo-busy-day.webp`),
        nolaptopNoir: loadImg(`${bpRoot}/occ-ceo-nolaptop-noir.webp`),
        nolaptopDay: loadImg(`${bpRoot}/occ-ceo-nolaptop-day.webp`),
      },
      aro: {
        cleanNoir: loadImg(`${bpRoot}/occ-aro-desk-noir.webp`),
        cleanDay: loadImg(`${bpRoot}/occ-aro-desk-day.webp`),
        busyNoir: loadImg(`${bpRoot}/occ-aro-busy-noir.webp`),
        busyDay: loadImg(`${bpRoot}/occ-aro-busy-day.webp`),
        nolaptopNoir: loadImg(`${bpRoot}/occ-aro-nolaptop-noir.webp`),
        nolaptopDay: loadImg(`${bpRoot}/occ-aro-nolaptop-day.webp`),
      },
      cto: {
        cleanNoir: loadImg(`${bpRoot}/occ-cto-desk-noir.webp`),
        cleanDay: loadImg(`${bpRoot}/occ-cto-desk-day.webp`),
        busyNoir: loadImg(`${bpRoot}/occ-cto-busy-noir.webp`),
        busyDay: loadImg(`${bpRoot}/occ-cto-busy-day.webp`),
        nolaptopNoir: loadImg(`${bpRoot}/occ-cto-nolaptop-noir.webp`),
        nolaptopDay: loadImg(`${bpRoot}/occ-cto-nolaptop-day.webp`),
      },
      doorClosed: {
        noir: loadImg(`${bpRoot}/occ-door-wall-closed-noir.webp`),
        day: loadImg(`${bpRoot}/occ-door-wall-closed-day.webp`),
      },
      doorOpen: {
        noir: loadImg(`${bpRoot}/occ-door-wall-open-noir.webp`),
        day: loadImg(`${bpRoot}/occ-door-wall-open-day.webp`),
      },
    },
    litScreens: {
      ceoLaptop: loadImg(`${bpRoot}/props/${EXEC_LIT_SCREEN_PATCHES.ceoLaptop.file}`),
      aroLaptop: loadImg(`${bpRoot}/props/${EXEC_LIT_SCREEN_PATCHES.aroLaptop.file}`),
      ctoLaptop: loadImg(`${bpRoot}/props/${EXEC_LIT_SCREEN_PATCHES.ctoLaptop.file}`),
      ctoMonitor: loadImg(`${bpRoot}/props/${EXEC_LIT_SCREEN_PATCHES.ctoMonitor.file}`),
    },
    modularProps: {
      ceo: {
        coffee: loadImg(`${bpRoot}/props/prop-ceo-coffee.webp`),
        notebook: loadImg(`${bpRoot}/props/prop-ceo-notebook.webp`),
        tablet: loadImg(`${bpRoot}/props/prop-ceo-tablet.webp`),
        documents: loadImg(`${bpRoot}/props/prop-ceo-documents.webp`),
        headphones: loadImg(`${bpRoot}/props/prop-ceo-headphones.webp`),
      },
      aro: {
        coffee: loadImg(`${bpRoot}/props/prop-aro-coffee.webp`),
        notebook: loadImg(`${bpRoot}/props/prop-aro-notebook.webp`),
        tablet: loadImg(`${bpRoot}/props/prop-aro-tablet.webp`),
        documents: loadImg(`${bpRoot}/props/prop-aro-documents.webp`),
        headphones: loadImg(`${bpRoot}/props/prop-aro-headphones.webp`),
      },
      cto: {
        coffee: loadImg(`${bpRoot}/props/prop-cto-coffee.webp`),
        notebook: loadImg(`${bpRoot}/props/prop-cto-notebook.webp`),
        tablet: loadImg(`${bpRoot}/props/prop-cto-tablet.webp`),
        documents: loadImg(`${bpRoot}/props/prop-cto-documents.webp`),
        headphones: loadImg(`${bpRoot}/props/prop-cto-headphones.webp`),
      },
    } as Record<DeskId, Record<DeskPropId, HTMLImageElement>>,
  };

  const boardroomAssets = {
    bg: {
      day: loadImg(`${brRoot}/boardroom-day-closed.webp`),
      golden: loadImg(`${brRoot}/boardroom-golden-closed.webp`),
      noir: loadImg(`${brRoot}/boardroom-noir-closed.webp`),
    },
    doorOpen: {
      noir: loadImg(`${brRoot}/door-open-noir.webp`),
      day: loadImg(`${brRoot}/door-open-day.webp`),
    },
    curtain: {
      noir: loadImg(`${brRoot}/curtain-noir.webp`),
      day: loadImg(`${brRoot}/curtain-day.webp`),
    },
    logoLight: loadImg(`${brRoot}/light-logo-noir.webp`),
    oledActive: {
      noir: loadImg(`${brRoot}/oled-active-noir.webp`),
      day: loadImg(`${brRoot}/oled-active-day.webp`),
    },
    tableLaptops: {
      ceo: loadImg(`${brRoot}/laptop-ceo.webp`),
      aro: loadImg(`${brRoot}/laptop-aro.webp`),
      cto: loadImg(`${brRoot}/laptop-cto.webp`),
    },
    occ: {
      table: {
        noir: loadImg(`${brRoot}/occ-boardroom-table-noir.webp`),
        day: loadImg(`${brRoot}/occ-boardroom-table-day.webp`),
      },
      doorClosed: {
        noir: loadImg(`${brRoot}/occ-door-wall-closed-noir.webp`),
        day: loadImg(`${brRoot}/occ-door-wall-closed-day.webp`),
      },
      doorOpen: {
        noir: loadImg(`${brRoot}/occ-door-wall-open-noir.webp`),
        day: loadImg(`${brRoot}/occ-door-wall-open-day.webp`),
      },
    },
  };

  const sprites = new Map<string, HTMLImageElement>();
  for (const bp of EXEC_TRIUMVIRATE_BLUEPRINTS) {
    for (const k of ['walk-0', 'walk-1', 'walk-2', 'walk-3', 'carry', 'type-0', 'type-1', 'type-2']) {
      const key = `${bp.spriteKey}-${k}`;
      sprites.set(key, loadImg(`${bpRoot}/sprites-v2/${key}.webp`));
    }
  }

  const agents: SimExecutiveAgent[] = createInitialExecutiveAgents(20261209);
  const screenPowerByExec: Record<ExecId, number> = {
    'exec-ceo': 1,
    'exec-aro': 1,
    'exec-cto': 1,
  };
  const propAlphasByExec: Record<ExecId, Record<DeskPropId, number>> = {
    'exec-ceo': { coffee: 0, notebook: 1, tablet: 0, documents: 1, headphones: 0 },
    'exec-aro': { coffee: 0, notebook: 0, tablet: 1, documents: 0, headphones: 0 },
    'exec-cto': { coffee: 1, notebook: 1, tablet: 0, documents: 0, headphones: 1 },
  };
  const doorOpenAlpha: Record<RoomId, number> = {
    'exec-suite': 0,
    'boardroom-suite': 0,
  };
  let lastSnapshotTs = 0;

  const particles: WeatherParticle[] = Array.from({ length: 72 }, (_, i) => ({
    u: 0.23 + ((i * 37) % 100) * 0.0025,
    v: 0.12 + ((i * 53) % 100) * 0.0046,
    speed: 0.18 + (i % 7) * 0.045,
    size: 1.2 + (i % 4) * 0.7,
    drift: -0.04 + (i % 5) * 0.015,
  }));

  function switchActiveRoom(nextRoom: RoomId, resetCamera = true) {
    if (activeRoomId === nextRoom) return;
    activeRoomId = nextRoom;
    roomFadeAlpha = 0.88;
    if (resetCamera && !followActorId) {
      cam.targetU = 0.5;
      cam.targetV = 0.52;
      cam.targetZoom = 1.0;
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
      roleKo: a.bp.roleKo,
      laptopModelKo: a.bp.laptopModelKo,
      hasDualMonitor: a.bp.hasDualMonitor,
      portraitSrc: a.bp.portraitSrc,
      statusKo: a.statusKo,
      activity: a.activity,
      deskState: a.deskState,
      deskProps: { ...a.deskProps },
      screenPoweredOn: screenPowerByExec[a.bp.id] > 0.35,
      carryingLaptop: a.carryingLaptop,
      carryingCoffee: a.carryingCoffee,
      hasCoffeeOnDesk: a.deskProps.coffee,
      workIntensity: Math.round(a.drives.workIntensity),
    };
  }

  function buildSnapshot(): ExecSuiteSnapshot {
    const roomCounts: Record<RoomId, number> = { 'exec-suite': 0, 'boardroom-suite': 0 };
    for (const a of agents) {
      roomCounts[a.roomId] += 1;
    }
    return {
      activeRoomId,
      followActorId,
      roomCounts,
      boardroomOledActive: boardroomOledAlpha > 0.3,
      actors: agents.map(toActorState),
      doorOpen: doorOpenAlpha[activeRoomId] > 0.3,
      curtainsClosed,
      lightsActive: lightsAlpha > 0.35,
      logs: [...logs],
    };
  }

  function computeStageRect(vpW: number, vpH: number): StageRect {
    const padX = vpW < 640 ? 0.98 : 0.96;
    const padY = vpH < 640 ? 0.92 : 0.94;
    const baseScale = Math.min((vpW * padX) / EXEC_SUITE_W, (vpH * padY) / EXEC_SUITE_H);
    const scale = baseScale * cam.zoom;
    const drawW = EXEC_SUITE_W * scale;
    const drawH = EXEC_SUITE_H * scale;
    const ox = vpW * 0.5 - cam.focusU * drawW;
    const oy = vpH * 0.5 - cam.focusV * drawH;
    return { ox, oy, drawW, drawH, scale };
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

  // Interactive pan / zoom / click-to-select / click doorway portal to switch room
  let dragging = false;
  let moved = false;
  let lastX = 0;
  let lastY = 0;

  const onDown = (e: PointerEvent) => {
    dragging = true;
    moved = false;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    const cx = e.clientX - box.left;
    const cy = e.clientY - box.top;
    if (!dragging) {
      const overPortal =
        portalHitBox !== null &&
        cx >= portalHitBox.x &&
        cx <= portalHitBox.x + portalHitBox.w &&
        cy >= portalHitBox.y &&
        cy <= portalHitBox.y + portalHitBox.h;
      canvas.style.cursor = overPortal ? 'pointer' : 'grab';
      return;
    }
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    if (Math.hypot(dx, dy) > 4) {
      moved = true;
      followActorId = null; // Manual pan releases camera follow
    }
    lastX = e.clientX;
    lastY = e.clientY;
    const rect = computeStageRect(canvas.clientWidth || 1280, canvas.clientHeight || 720);
    cam.targetU = Math.max(0.2, Math.min(0.8, cam.targetU - dx / rect.drawW));
    cam.targetV = Math.max(0.2, Math.min(0.85, cam.targetV - dy / rect.drawH));
    cam.focusU = cam.targetU;
    cam.focusV = cam.targetV;
  };
  const onUp = (e: PointerEvent) => {
    dragging = false;
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (!moved) {
      const box = canvas.getBoundingClientRect();
      const cx = e.clientX - box.left;
      const cy = e.clientY - box.top;

      // 1. Check direct click on interactive automatic doorway portal pill
      if (
        portalHitBox &&
        cx >= portalHitBox.x &&
        cx <= portalHitBox.x + portalHitBox.w &&
        cy >= portalHitBox.y &&
        cy <= portalHitBox.y + portalHitBox.h
      ) {
        followActorId = null;
        switchActiveRoom(portalHitBox.targetRoomId, true);
        return;
      }

      // 2. Check click on visible executive in active room
      const rect = computeStageRect(box.width, box.height);
      let hit: SimExecutiveAgent | null = null;
      let bestDist = 48;
      for (const ag of agents) {
        if (ag.roomId !== activeRoomId) continue;
        const sx = rect.ox + ag.u * rect.drawW;
        const sy = rect.oy + ag.v * rect.drawH - ag.bp.heightRatio * rect.drawH * 0.5;
        const d = Math.hypot(cx - sx, cy - sy);
        if (d < bestDist) {
          bestDist = d;
          hit = ag;
        }
      }
      selectedId = hit ? hit.bp.id : null;
      options.onSelectActor?.(hit ? toActorState(hit) : null);
    }
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    cam.targetZoom = Math.max(0.95, Math.min(3.0, cam.targetZoom * factor));
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  function stepFrame(dt: number) {
    // Follow-Agent smooth camera tracking across rooms
    if (followActorId) {
      const targetAg = agents.find((a) => a.bp.id === followActorId);
      if (targetAg) {
        if (targetAg.roomId !== activeRoomId) {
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

    if (roomFadeAlpha > 0) {
      roomFadeAlpha = Math.max(0, roomFadeAlpha - dt * 2.9); // ~340ms smooth cross-fade
    }

    // Step ALL executives continuously across BOTH rooms!
    stepExecutiveAutonomousLife(agents, navGrids, dt, {
      weather,
      solarHour,
      curtainsClosed,
      setCurtainsClosed: (closed) => {
        curtainsClosed = closed;
      },
      pushLog,
      onRoomTransfer: (ag, _fromRoom, toRoom) => {
        if (followActorId === ag.bp.id) {
          switchActiveRoom(toRoom, false);
          pushLog(ag.bp.nickname, `따라가기 카메라 → ${toRoom === 'boardroom-suite' ? '대회의실' : '임원실'} 자동 전환`);
        }
      },
    });

    // Smooth curtain slide
    const targetCurtain = curtainsClosed ? 1 : 0;
    curtainAlpha += (targetCurtain - curtainAlpha) * Math.min(1, dt * 3.8);
    if (curtainAlpha < 0.004) curtainAlpha = 0;
    if (curtainAlpha > 0.996) curtainAlpha = 1;

    // Sunset architectural lighting & iNVTRY wall logo backlight
    const solar = computeSolarWeights(solarHour);
    const autoLights = clamp01(solar.noir * 1.15 + solar.golden * 0.52 + (weather === 'thunderstorm' ? 0.45 : 0));
    const targetLights = lightsMode === 'on' ? 1 : lightsMode === 'off' ? 0 : autoLights;
    lightsAlpha += (targetLights - lightsAlpha) * Math.min(1, dt * 3.2);

    // Ultra-wide Boardroom OLED Presentation Screen auto-activates when >=1 executive enters Boardroom!
    const hasBoardroomOccupant = agents.some((a) => a.roomId === 'boardroom-suite');
    const targetOled = hasBoardroomOccupant ? 1 : 0;
    boardroomOledAlpha += (targetOled - boardroomOledAlpha) * Math.min(1, dt * 3.6);
    if (boardroomOledAlpha < 0.005) boardroomOledAlpha = 0;
    if (boardroomOledAlpha > 0.995) boardroomOledAlpha = 1;

    // 1:1 synchronized per-executive screen power (ON strictly when seated at desk with laptop!)
    // & smooth per-item modular desk prop fade animations
    for (const ag of agents) {
      const targetPower =
        ag.roomId === 'exec-suite' && ag.activity === 'SEATED' && ag.deskState !== 'nolaptop' ? 1 : 0;
      const curPower = screenPowerByExec[ag.bp.id];
      const rate = targetPower > curPower ? 6.5 : 8.0; // crisp wake (~180ms) & instant sleep on stand-up
      let nextPower = curPower + (targetPower - curPower) * Math.min(1, dt * rate);
      if (nextPower < 0.005) nextPower = 0;
      if (nextPower > 0.995) nextPower = 1;
      screenPowerByExec[ag.bp.id] = nextPower;

      const pMap = propAlphasByExec[ag.bp.id];
      for (const pid of DESK_PROP_IDS) {
        const tgt = ag.deskProps[pid] ? 1 : 0;
        let nextA = pMap[pid] + (tgt - pMap[pid]) * Math.min(1, dt * 5.8);
        if (nextA < 0.005) nextA = 0;
        if (nextA > 0.995) nextA = 1;
        pMap[pid] = nextA;
      }
    }

    // Independent automatic sliding glass door proximity sensors per room
    const thresholds: Record<RoomId, UVPoint> = {
      'exec-suite': EXEC_DOOR_THRESHOLD_UV,
      'boardroom-suite': BOARDROOM_DOOR_THRESHOLD_UV,
    };
    for (const rid of ['exec-suite', 'boardroom-suite'] as const) {
      let nearest = Infinity;
      for (const ag of agents) {
        if (ag.roomId !== rid || ag.activity === 'SEATED' || ag.seatedInBoardroom) continue;
        const d = Math.hypot(ag.u - thresholds[rid].u, ag.v - thresholds[rid].v);
        if (d < nearest) nearest = d;
      }
      const targetDoor = nearest < 0.098 ? 1 : 0;
      doorOpenAlpha[rid] += (targetDoor - doorOpenAlpha[rid]) * Math.min(1, dt * 7.5);
      if (doorOpenAlpha[rid] < 0.005) doorOpenAlpha[rid] = 0;
      if (doorOpenAlpha[rid] > 0.995) doorOpenAlpha[rid] = 1;
    }

    // Window weather particles
    for (const p of particles) {
      const speedMult = weather === 'snow' ? 0.25 : weather === 'yellow_dust' || weather === 'fog' ? 0.14 : 1.0;
      p.v += p.speed * speedMult * dt;
      p.u += (weather === 'yellow_dust' ? 0.055 : p.drift) * dt;
      if (p.v > 0.58) {
        p.v = 0.12;
        p.u = 0.23 + Math.random() * 0.25;
      }
      if (p.u > 0.48) p.u = 0.23;
      if (p.u < 0.22) p.u = 0.47;
    }
    if (weather === 'thunderstorm') {
      if (lightningFlash > 0) lightningFlash = Math.max(0, lightningFlash - dt * 4.5);
      else if (Math.random() < dt * 0.35) lightningFlash = 0.92;
    } else {
      lightningFlash = 0;
    }

    const now = performance.now();
    if (now - lastSnapshotTs > 350) {
      lastSnapshotTs = now;
      options.onSnapshot?.(buildSnapshot());
    }
  }

  function renderWindowWeather(rect: StageRect, now: number, windowPoly: readonly UVPoint[]) {
    if (curtainAlpha > 0.97) return;
    ctx.save();
    ctx.beginPath();
    windowPoly.forEach((p, idx) => {
      const sx = rect.ox + p.u * rect.drawW;
      const sy = rect.oy + p.v * rect.drawH;
      if (idx === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    });
    ctx.closePath();
    ctx.clip();

    if (weather === 'rain' || weather === 'thunderstorm') {
      ctx.fillStyle = weather === 'thunderstorm' ? 'rgba(15, 23, 42, 0.38)' : 'rgba(30, 41, 59, 0.22)';
      ctx.fillRect(rect.ox, rect.oy, rect.drawW, rect.drawH);
      ctx.strokeStyle = 'rgba(203, 224, 245, 0.52)';
      ctx.lineWidth = Math.max(1, 1.15 * rect.scale);
      for (const p of particles) {
        const sx = rect.ox + p.u * rect.drawW;
        const sy = rect.oy + p.v * rect.drawH;
        const len = (11 + p.size * 5) * rect.scale;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - len * 0.24, sy + len);
        ctx.stroke();
      }
      if (lightningFlash > 0.05) {
        ctx.fillStyle = `rgba(224, 242, 254, ${lightningFlash * 0.65})`;
        ctx.fillRect(rect.ox, rect.oy, rect.drawW, rect.drawH);
      }
    } else if (weather === 'snow') {
      ctx.fillStyle = 'rgba(219, 234, 254, 0.14)';
      ctx.fillRect(rect.ox, rect.oy, rect.drawW, rect.drawH);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      for (const p of particles) {
        const sx = rect.ox + (p.u + Math.sin(now * 0.002 + p.size * 5) * 0.005) * rect.drawW;
        const sy = rect.oy + p.v * rect.drawH;
        ctx.beginPath();
        ctx.arc(sx, sy, p.size * 1.45 * rect.scale, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (weather === 'yellow_dust') {
      ctx.fillStyle = 'rgba(202, 138, 4, 0.34)';
      ctx.fillRect(rect.ox, rect.oy, rect.drawW, rect.drawH);
      ctx.fillStyle = 'rgba(234, 179, 8, 0.42)';
      for (const p of particles) {
        const sx = rect.ox + p.u * rect.drawW;
        const sy = rect.oy + p.v * rect.drawH;
        ctx.beginPath();
        ctx.arc(sx, sy, p.size * 2.2 * rect.scale, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (weather === 'fog') {
      ctx.fillStyle = 'rgba(226, 232, 240, 0.44)';
      ctx.fillRect(rect.ox, rect.oy, rect.drawW, rect.drawH);
    }

    ctx.restore();
  }

  function renderSolarShafts(rect: StageRect, solar: { day: number; golden: number; noir: number }) {
    const sunStrength =
      (solar.day * 0.75 + solar.golden * 1.0) *
      (1 - curtainAlpha) *
      (weather === 'rain' || weather === 'thunderstorm' ? 0.15 : 1);
    if (sunStrength <= 0.04) return;

    const hourNorm = clamp01((solarHour - 7) / 11);
    const shiftU = 0.09 + hourNorm * 0.12;
    const shiftV = 0.12 + (1 - Math.abs(hourNorm - 0.5) * 2) * 0.07;

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const isWarm = solar.golden > 0.25 || weather === 'yellow_dust';
    const colRgb = weather === 'yellow_dust' ? '234, 179, 8' : isWarm ? '253, 186, 116' : '255, 250, 235';
    const grad = ctx.createLinearGradient(
      rect.ox + 0.3 * rect.drawW,
      rect.oy + 0.34 * rect.drawH,
      rect.ox + (0.36 + shiftU) * rect.drawW,
      rect.oy + (0.48 + shiftV) * rect.drawH
    );
    grad.addColorStop(0, `rgba(${colRgb}, ${0.24 * sunStrength})`);
    grad.addColorStop(1, `rgba(${colRgb}, 0)`);
    ctx.fillStyle = grad;

    for (let i = 0; i < 3; i += 1) {
      const uA = 0.28 + i * 0.062;
      const vA = 0.49 - i * 0.048;
      const uB = uA + 0.048;
      const vB = vA - 0.036;
      ctx.beginPath();
      ctx.moveTo(rect.ox + uA * rect.drawW, rect.oy + vA * rect.drawH);
      ctx.lineTo(rect.ox + uB * rect.drawW, rect.oy + vB * rect.drawH);
      ctx.lineTo(rect.ox + (uB + shiftU) * rect.drawW, rect.oy + (vB + shiftV) * rect.drawH);
      ctx.lineTo(rect.ox + (uA + shiftU) * rect.drawW, rect.oy + (vA + shiftV) * rect.drawH);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function renderDeskScreenAndSteamForAgent(ag: SimExecutiveAgent, rect: StageRect, now: number) {
    const did: DeskId = ag.bp.deskId;
    const power = screenPowerByExec[ag.bp.id];

    // 1. Pixel-locked 0px-drift illuminated screens strictly synchronized to seated work state!
    //    When executive stands up or leaves desk -> power drops to 0 -> clean matte-black OFF glass!
    if (power > 0.01 && ag.deskState !== 'nolaptop') {
      if (did === 'ceo') {
        drawPatch(execAssets.litScreens.ceoLaptop, EXEC_LIT_SCREEN_PATCHES.ceoLaptop.uv, rect, power);
      } else if (did === 'aro') {
        drawPatch(execAssets.litScreens.aroLaptop, EXEC_LIT_SCREEN_PATCHES.aroLaptop.uv, rect, power);
      } else if (did === 'cto') {
        drawPatch(execAssets.litScreens.ctoLaptop, EXEC_LIT_SCREEN_PATCHES.ctoLaptop.uv, rect, power);
        drawPatch(execAssets.litScreens.ctoMonitor, EXEC_LIT_SCREEN_PATCHES.ctoMonitor.uv, rect, power);
      }

      // Whisper-subtle live typing activity shimmer strictly inside verified 0px-drift inner bezel quads
      for (const sq of EXEC_SCREEN_QUADS) {
        if (sq.deskId !== did) continue;
        ctx.save();
        ctx.beginPath();
        sq.quad.forEach((p, idx) => {
          const sx = rect.ox + p.u * rect.drawW;
          const sy = rect.oy + p.v * rect.drawH;
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
        const cadence = ag.drives.workIntensity > 68 ? 0.0085 : 0.0035;
        const shimmer = (0.04 + Math.abs(Math.sin(now * cadence + sq.quad[0].u * 25)) * 0.07) * power;
        ctx.fillStyle = `rgba(${sq.accentRgb}, ${shimmer})`;
        ctx.fill();
        ctx.restore();
      }
    }

    // 2. Render all 5 independent live modular desk props (coffee, notebook, tablet, documents, headphones)
    //    Works seamlessly in BOTH Noir & Daylight White AND even while laptop is carried away (`nolaptop`)!
    const pAlphas = propAlphasByExec[ag.bp.id];
    const deskPropImgs = execAssets.modularProps[did];
    const deskPropRects = EXEC_DESK_PROP_RECTS[did];
    for (const pid of DESK_PROP_IDS) {
      const a = pAlphas[pid];
      if (a > 0.01) {
        drawPatch(deskPropImgs[pid], deskPropRects[pid], rect, a);
      }
    }

    // 3. Rising warm steam directly from the rim of the porcelain espresso cup when `coffee` prop is placed!
    if (pAlphas.coffee > 0.3) {
      const sp = EXEC_DESK_COFFEE_STEAM_UV[did];
      const bx = rect.ox + sp.u * rect.drawW;
      const by = rect.oy + sp.v * rect.drawH;
      ctx.save();
      for (let k = 0; k < 2; k += 1) {
        const phase = (now * 0.0007 + k * 0.5) % 1;
        const sy = by - phase * 17 * rect.scale;
        const sx = bx + Math.sin(phase * Math.PI * 2 + k) * 2.5 * rect.scale;
        ctx.fillStyle = `rgba(255, 255, 255, ${(1 - phase) * 0.38 * pAlphas.coffee})`;
        ctx.beginPath();
        ctx.arc(sx, sy, (2.0 + phase * 2.3) * rect.scale, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function renderExecutiveSprite(
    ag: SimExecutiveAgent,
    rect: StageRect,
    sunShiftX: number,
    sunShadowOp: number
  ) {
    const sx = rect.ox + ag.u * rect.drawW;
    const sy = rect.oy + ag.v * rect.drawH;
    const targetH = ag.bp.heightRatio * rect.drawH;
    const isSeatedPose = ag.activity === 'SEATED' || ag.seatedInBoardroom;

    let spriteKey = `${ag.bp.spriteKey}-walk-0`;
    let flipX = false;
    let bob = 0;

    if (isSeatedPose) {
      const isBusy = ag.drives.workIntensity > 68 || ag.seatedInBoardroom;
      const phase = Math.floor(ag.typingClock) % (isBusy ? 4 : 3);
      const tIdx = isBusy ? (phase === 0 || phase === 2 ? 2 : 1) : phase === 1 ? 1 : 0;
      spriteKey = `${ag.bp.spriteKey}-type-${tIdx}`;
      flipX = false; // Exact seated angle matches both exec-suite AND boardroom chairs!
    } else if (ag.activity === 'WALKING') {
      const strideFrame = Math.floor(ag.strideDist * 38) % 4;
      spriteKey = ag.carryingLaptop ? `${ag.bp.spriteKey}-carry` : `${ag.bp.spriteKey}-walk-${strideFrame}`;
      flipX = ag.facingLeft;
      bob = Math.abs(Math.sin(ag.strideDist * 38 * (Math.PI * 0.5))) * (targetH * 0.028);
    } else {
      spriteKey = ag.carryingLaptop ? `${ag.bp.spriteKey}-carry` : `${ag.bp.spriteKey}-walk-1`;
      flipX = ag.facingLeft;
    }

    const sp = sprites.get(spriteKey);

    if (!isSeatedPose) {
      ctx.save();
      ctx.fillStyle = `rgba(0, 0, 0, ${sunShadowOp})`;
      ctx.beginPath();
      ctx.ellipse(sx + sunShiftX * 0.45, sy - 1, targetH * 0.23, targetH * 0.085, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (selectedId === ag.bp.id || followActorId === ag.bp.id) {
      ctx.save();
      ctx.strokeStyle = followActorId === ag.bp.id ? '#4ADE80' : '#D6B889';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(sx, sy - 2, targetH * 0.28, targetH * 0.105, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (sp && sp.complete && sp.naturalWidth > 0) {
      const drawW = targetH * (sp.naturalWidth / sp.naturalHeight);
      ctx.save();
      ctx.translate(sx, sy - bob);
      if (flipX) ctx.scale(-1, 1);
      ctx.drawImage(sp, -drawW * 0.5, -targetH, drawW, targetH);
      ctx.restore();

      if (ag.carryingCoffee && !isSeatedPose) {
        const mugX = sx + (ag.facingLeft ? -drawW * 0.3 : drawW * 0.3);
        const mugY = sy - targetH * 0.44 - bob;
        ctx.save();
        ctx.fillStyle = '#F5F5F4';
        ctx.strokeStyle = '#52525B';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(mugX - 3.5, mugY - 4.5, 7, 8, 1.5);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  function renderInteractivePortalPill(rect: StageRect, isNoirDom: boolean, vpW: number) {
    const targetRoom: RoomId = activeRoomId === 'exec-suite' ? 'boardroom-suite' : 'exec-suite';
    const targetCount = agents.filter((a) => a.roomId === targetRoom).length;
    const label =
      activeRoomId === 'exec-suite'
        ? `대회의실 이동 →${targetCount > 0 ? ` (${targetCount})` : ''}`
        : `← 임원실 복귀${targetCount > 0 ? ` (${targetCount})` : ''}`;
    const uiScale = vpW < 520 ? 0.8 : 1.0;
    const px = rect.ox + 0.326 * rect.drawW;
    const py = rect.oy + 0.848 * rect.drawH;

    ctx.save();
    ctx.font = `600 ${Math.round(11 * uiScale * 10) / 10}px Inter, -apple-system, sans-serif`;
    const tw = ctx.measureText(label).width + 20 * uiScale;
    const bh = 23 * uiScale;
    const rx = px - tw * 0.5;
    const ry = py - bh * 0.5;

    portalHitBox = { x: rx, y: ry, w: tw, h: bh, targetRoomId: targetRoom };

    ctx.fillStyle = isNoirDom ? 'rgba(18, 20, 25, 0.90)' : 'rgba(255, 255, 255, 0.94)';
    ctx.strokeStyle = targetCount > 0 ? 'rgba(74, 222, 128, 0.78)' : 'rgba(214, 184, 137, 0.65)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.roundRect(rx, ry, tw, bh, bh * 0.5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isNoirDom ? '#F4F4F5' : '#18181B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, px, py + 0.5);
    ctx.restore();
  }

  function render(now: number) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vpW = canvas.clientWidth || 1280;
    const vpH = canvas.clientHeight || 720;
    if (canvas.width !== Math.round(vpW * dpr) || canvas.height !== Math.round(vpH * dpr)) {
      canvas.width = Math.round(vpW * dpr);
      canvas.height = Math.round(vpH * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const solar = computeSolarWeights(solarHour);
    const isNoirDom = solar.noir >= 0.5;
    const backdropColor = blendHex([241, 242, 237], [14, 15, 18], solar.noir);
    ctx.fillStyle = backdropColor;
    ctx.fillRect(0, 0, vpW, vpH);

    const rect = computeStageRect(vpW, vpH);
    const isBoardroom = activeRoomId === 'boardroom-suite';
    const roomBg = isBoardroom ? boardroomAssets.bg : execAssets.bg;
    if (!roomBg.day.complete || roomBg.day.naturalWidth === 0) return;

    // Layer 0: Smooth 3-stage pixel-locked solar background (Day -> Golden Hour -> OLED Noir)
    ctx.drawImage(roomBg.day, rect.ox, rect.oy, rect.drawW, rect.drawH);
    if (solar.golden > 0.01 && roomBg.golden.complete) {
      ctx.save();
      ctx.globalAlpha = solar.golden;
      ctx.drawImage(roomBg.golden, rect.ox, rect.oy, rect.drawW, rect.drawH);
      ctx.restore();
    }
    if (solar.noir > 0.01 && roomBg.noir.complete) {
      ctx.save();
      ctx.globalAlpha = solar.noir;
      ctx.drawImage(roomBg.noir, rect.ox, rect.oy, rect.drawW, rect.drawH);
      ctx.restore();
    }

    // Layer 0.2: Glowing `iNVTRY` wall logo halo backlight
    if (lightsAlpha > 0.02) {
      const logoPulse = 0.88 + Math.sin(now * 0.0022) * 0.12;
      drawPatch(
        isBoardroom ? boardroomAssets.logoLight : execAssets.logoLight,
        isBoardroom ? BOARDROOM_LOGO_LIGHT_UV : EXEC_LOGO_LIGHT_UV,
        rect,
        lightsAlpha * logoPulse * (0.45 + solar.noir * 0.55)
      );
    }

    // Layer 0.25: Ultra-wide Boardroom OLED Presentation Screen (powers ON when executives occupy Boardroom!)
    if (isBoardroom && boardroomOledAlpha > 0.01) {
      drawPatch(
        isNoirDom ? boardroomAssets.oledActive.noir : boardroomAssets.oledActive.day,
        BOARDROOM_OLED_PATCH_UV,
        rect,
        boardroomOledAlpha
      );
      // Subtle animated golden/cyan telemetry scan pulse across active OLED wall
      const scanPulse = 0.06 + Math.sin(now * 0.0032) * 0.04;
      ctx.save();
      ctx.beginPath();
      BOARDROOM_OLED_SCREEN_QUAD.forEach((p, idx) => {
        const sx = rect.ox + p.u * rect.drawW;
        const sy = rect.oy + p.v * rect.drawH;
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
      ctx.fillStyle = `rgba(125, 211, 252, ${scanPulse * boardroomOledAlpha})`;
      ctx.fill();
      ctx.restore();
    }

    // Layer 0.3: Window-clipped Live `/app` Weather FX
    renderWindowWeather(rect, now, isBoardroom ? BOARDROOM_WINDOW_GLASS_POLY : SUITE_WINDOW_GLASS_POLY);

    // Layer 0.4: Progressive Sliding Architectural Curtains
    if (curtainAlpha > 0.01) {
      const curImg = isBoardroom
        ? isNoirDom
          ? boardroomAssets.curtain.noir
          : boardroomAssets.curtain.day
        : isNoirDom
          ? execAssets.curtain.noir
          : execAssets.curtain.day;
      const curUv = isBoardroom ? BOARDROOM_CURTAIN_PATCH_UV : EXEC_CURTAIN_PATCH_UV;
      if (curImg.complete && curImg.naturalWidth > 0) {
        const cx = rect.ox + curUv.u1 * rect.drawW;
        const cy = rect.oy + curUv.v1 * rect.drawH;
        const cw = (curUv.u2 - curUv.u1) * rect.drawW;
        const ch = (curUv.v2 - curUv.v1) * rect.drawH;
        const halfDraw = cw * 0.5 * curtainAlpha;
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx, cy, halfDraw + 2, ch);
        ctx.rect(cx + cw - halfDraw - 2, cy, halfDraw + 2, ch);
        ctx.clip();
        ctx.drawImage(curImg, cx, cy, cw, ch);
        ctx.restore();
      }
    }

    // Layer 0.5 (`exec-suite` only): `nolaptop` empty-mat swap when carried out + individual warm desk lamps!
    // (All modular props & 0px-drift lit screens layer cleanly inside the depth-sorted desk pass below!)
    if (!isBoardroom) {
      for (const ag of agents) {
        const did: DeskId = ag.bp.deskId;
        const dRect = EXEC_DESK_PATCH_UVS[did];
        const set = execAssets.deskPatches[did];
        if (ag.deskState === 'nolaptop') {
          drawPatch(isNoirDom ? set.nolaptopNoir : set.nolaptopDay, dRect, rect, 1);
        }
        if (lightsAlpha > 0.15 && (ag.deskLampActive || lightsMode === 'on') && isNoirDom) {
          drawPatch(set.litNoir, dRect, rect, lightsAlpha * (ag.deskState === 'nolaptop' ? 0.25 : 0.65));
        }
      }
    }

    // Layer 0.7: Pixel-Locked Feathered Open Automatic Sliding Door Patch (per active room!)
    const activeDoorAlpha = doorOpenAlpha[activeRoomId];
    if (activeDoorAlpha > 0.01) {
      const doorImg = isBoardroom
        ? isNoirDom
          ? boardroomAssets.doorOpen.noir
          : boardroomAssets.doorOpen.day
        : isNoirDom
          ? execAssets.doorOpen.noir
          : execAssets.doorOpen.day;
      drawPatch(doorImg, isBoardroom ? BOARDROOM_DOOR_PATCH_UV : EXEC_DOOR_PATCH_UV, rect, activeDoorAlpha);
    }

    // Optional Walkmask & A* Route Debug Layer for active room
    if (showWalkmask) {
      ctx.save();
      const drawPoly = (pts: readonly UVPoint[], fill: string, stroke: string) => {
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const sx = rect.ox + p.u * rect.drawW;
          const sy = rect.oy + p.v * rect.drawH;
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      };
      drawPoly(
        isBoardroom ? BOARDROOM_INTERIOR_FLOOR_POLY : SUITE_INTERIOR_FLOOR_POLY,
        'rgba(74, 222, 128, 0.14)',
        'rgba(74, 222, 128, 0.65)'
      );
      drawPoly(
        isBoardroom ? BOARDROOM_DOORWAY_CORRIDOR_POLY : SUITE_DOORWAY_CORRIDOR_POLY,
        'rgba(56, 189, 248, 0.18)',
        'rgba(56, 189, 248, 0.8)'
      );
      for (const obs of isBoardroom ? BOARDROOM_OBSTACLE_POLYS : SUITE_OBSTACLE_POLYS) {
        drawPoly(obs, 'rgba(248, 113, 113, 0.22)', 'rgba(248, 113, 113, 0.85)');
      }
      for (const ag of agents) {
        if (ag.roomId === activeRoomId && ag.activity === 'WALKING' && ag.path.length > 1) {
          ctx.strokeStyle = '#FACC15';
          ctx.lineWidth = 2.2;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ag.path.forEach((p, idx) => {
            const sx = rect.ox + p.u * rect.drawW;
            const sy = rect.oy + p.v * rect.drawH;
            if (idx === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          });
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      ctx.restore();
    }

    // Unified 2.5D Y-Depth Queue for visible executives + foreground occlusion layers
    type DrawItem = { depthV: number; draw: () => void };
    const queue: DrawItem[] = [];

    if (!isBoardroom) {
      const ceoAgent = agents.find((a) => a.bp.id === 'exec-ceo')!;
      const aroAgent = agents.find((a) => a.bp.id === 'exec-aro')!;
      const ctoAgent = agents.find((a) => a.bp.id === 'exec-cto')!;
      const pickDeskOcc = (
        set: {
          cleanNoir: HTMLImageElement;
          cleanDay: HTMLImageElement;
          nolaptopNoir: HTMLImageElement;
          nolaptopDay: HTMLImageElement;
        },
        st: DeskVisualState
      ) =>
        st === 'nolaptop'
          ? isNoirDom
            ? set.nolaptopNoir
            : set.nolaptopDay
          : isNoirDom
            ? set.cleanNoir
            : set.cleanDay;

      for (const occ of EXEC_OCCLUSION_LAYERS) {
        queue.push({
          depthV: occ.depthV,
          draw: () => {
            let img: HTMLImageElement;
            let deskOwner: SimExecutiveAgent | null = null;
            if (occ.id === 'ceo-desk') {
              img = pickDeskOcc(execAssets.occ.ceo, ceoAgent.deskState);
              deskOwner = ceoAgent;
            } else if (occ.id === 'aro-desk') {
              img = pickDeskOcc(execAssets.occ.aro, aroAgent.deskState);
              deskOwner = aroAgent;
            } else if (occ.id === 'cto-desk') {
              img = pickDeskOcc(execAssets.occ.cto, ctoAgent.deskState);
              deskOwner = ctoAgent;
            } else {
              img =
                activeDoorAlpha > 0.35
                  ? isNoirDom
                    ? execAssets.occ.doorOpen.noir
                    : execAssets.occ.doorOpen.day
                  : isNoirDom
                    ? execAssets.occ.doorClosed.noir
                    : execAssets.occ.doorClosed.day;
            }
            if (img.complete && img.naturalWidth > 0) {
              ctx.drawImage(img, rect.ox, rect.oy, rect.drawW, rect.drawH);
            }
            if (deskOwner) {
              renderDeskScreenAndSteamForAgent(deskOwner, rect, now);
            }
          },
        });
      }
    } else {
      // Boardroom Foreground Occlusion #1: Monolithic Travertine Table + Seated Executives' Bespoke Laptops!
      queue.push({
        depthV: BOARDROOM_TABLE_OCCLUSION_DEPTH_V,
        draw: () => {
          const tableImg = isNoirDom ? boardroomAssets.occ.table.noir : boardroomAssets.occ.table.day;
          if (tableImg.complete && tableImg.naturalWidth > 0) {
            ctx.drawImage(tableImg, rect.ox, rect.oy, rect.drawW, rect.drawH);
          }
          // Render each seated executive's bespoke laptop onto the cream travertine table!
          for (const ag of agents) {
            if (ag.roomId === 'boardroom-suite' && ag.seatedInBoardroom) {
              const laptopImg = boardroomAssets.tableLaptops[ag.bp.deskId];
              drawPatch(laptopImg, BOARDROOM_TABLE_LAPTOP_UVS[ag.bp.deskId], rect, 1);
            }
          }
        },
      });
      // Boardroom Foreground Occlusion #2: Automatic Door Wall Header & Jambs
      queue.push({
        depthV: BOARDROOM_DOOR_OCCLUSION_DEPTH_V,
        draw: () => {
          const img =
            activeDoorAlpha > 0.35
              ? isNoirDom
                ? boardroomAssets.occ.doorOpen.noir
                : boardroomAssets.occ.doorOpen.day
              : isNoirDom
                ? boardroomAssets.occ.doorClosed.noir
                : boardroomAssets.occ.doorClosed.day;
          if (img.complete && img.naturalWidth > 0) {
            ctx.drawImage(img, rect.ox, rect.oy, rect.drawW, rect.drawH);
          }
        },
      });
    }

    const sunShiftX = ((solarHour - 12.5) / 6) * 8 * rect.scale;
    const sunShadowOp = isNoirDom ? 0.36 : 0.24 * (1 - curtainAlpha * 0.45);

    const visibleAgents = agents.filter((a) => a.roomId === activeRoomId);
    for (const ag of visibleAgents) {
      queue.push({
        depthV: ag.v,
        draw: () => renderExecutiveSprite(ag, rect, sunShiftX, sunShadowOp),
      });
    }

    queue.sort((a, b) => a.depthV - b.depthV);
    for (const item of queue) item.draw();

    // Volumetric solar sun shafts sweeping over floor & table
    renderSolarShafts(rect, solar);

    // Interactive Portal Doorway Switcher Pill right at the automatic glass door
    renderInteractivePortalPill(rect, isNoirDom, vpW);

    // Crisp Apple HIG name tags & live speech bubbles for executives in active room
    const isNarrow = vpW < 520;
    const uiScale = isNarrow ? 0.72 : 1.0;
    for (const ag of visibleAgents) {
      const sx = rect.ox + ag.u * rect.drawW;
      const sy = rect.oy + ag.v * rect.drawH;
      const targetH = ag.bp.heightRatio * rect.drawH;
      const badgeY = sy - targetH - 12 * uiScale;

      ctx.save();
      const roleShort = ag.bp.id === 'exec-ceo' ? 'CEO' : ag.bp.id === 'exec-aro' ? 'ARO' : 'CTO';
      const label = `${ag.bp.nickname} · ${roleShort}`;
      ctx.font = `600 ${Math.round(10.5 * uiScale * 10) / 10}px Inter, -apple-system, sans-serif`;
      const tw = ctx.measureText(label).width + 16 * uiScale;
      const bh = 18 * uiScale;
      ctx.fillStyle = isNoirDom ? 'rgba(15, 17, 21, 0.86)' : 'rgba(255, 255, 255, 0.92)';
      ctx.strokeStyle =
        followActorId === ag.bp.id
          ? '#4ADE80'
          : selectedId === ag.bp.id
            ? '#D6B889'
            : isNoirDom
              ? 'rgba(255,255,255,0.16)'
              : 'rgba(24,24,27,0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(sx - tw * 0.5, badgeY - bh * 0.5, tw, bh, bh * 0.5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle =
        ag.activity !== 'SEATED' ? '#4ADE80' : ag.drives.workIntensity > 68 ? '#F59E0B' : '#A1A1AA';
      ctx.beginPath();
      ctx.arc(sx - tw * 0.5 + 7.5 * uiScale, badgeY, 2.4 * uiScale, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isNoirDom ? '#F4F4F5' : '#18181B';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, sx - tw * 0.5 + 13 * uiScale, badgeY + 0.5);

      if (ag.speech) {
        const speechText =
          isNarrow && ag.speech.length > 18 ? `${ag.speech.slice(0, 17)}…` : ag.speech;
        ctx.font = `600 ${Math.round((isNarrow ? 9.5 : 11) * 10) / 10}px Inter, -apple-system, sans-serif`;
        const sw = ctx.measureText(speechText).width + (isNarrow ? 12 : 18);
        const sh = isNarrow ? 18 : 22;
        const sbY = badgeY - (isNarrow ? 19 : 24);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
        ctx.strokeStyle = 'rgba(24, 24, 27, 0.16)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(sx - sw * 0.5, sbY - sh * 0.5, sw, sh, sh * 0.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#18181B';
        ctx.textAlign = 'center';
        ctx.fillText(speechText, sx, sbY + 0.5);
      }
      ctx.restore();
    }

    // Smooth 350ms Apple-style cross-fade veil on room switch
    if (roomFadeAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = roomFadeAlpha;
      ctx.fillStyle = backdropColor;
      ctx.fillRect(0, 0, vpW, vpH);
      ctx.restore();
    }
  }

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
      followActorId = null;
      switchActiveRoom(roomId, true);
    },
    setFollowActor(actorId) {
      followActorId = actorId;
      if (actorId) {
        const ag = agents.find((a) => a.bp.id === actorId);
        if (ag && ag.roomId !== activeRoomId) {
          switchActiveRoom(ag.roomId, false);
        }
      } else {
        cam.targetU = 0.5;
        cam.targetV = 0.52;
        cam.targetZoom = 1.0;
      }
      options.onSnapshot?.(buildSnapshot());
    },
    toggleDeskProp(actorId, prop, value) {
      const ag = agents.find((a) => a.bp.id === actorId);
      if (!ag) return;
      const next = typeof value === 'boolean' ? value : !ag.deskProps[prop];
      setExecutiveDeskProp(ag, prop, next);
      pushLog(
        ag.bp.nickname,
        `책상 소품 [${DESK_PROP_LABELS_KO[prop]}] ${next ? '배치 완료' : '정리 완료'}`
      );
      options.onSnapshot?.(buildSnapshot());
    },
    setSolarHour(h) {
      solarHour = ((h % 24) + 24) % 24;
    },
    setWeather(w) {
      weather = w;
    },
    setCurtainsClosed(closed) {
      curtainsClosed = closed;
      pushLog('의장님', closed ? '전 층 커튼 닫기 실행' : '전 층 커튼 열기 실행');
    },
    setLightsMode(mode) {
      lightsMode = mode;
    },
    setShowWalkmask(show) {
      showWalkmask = show;
    },
    focusPreset(preset) {
      followActorId = null;
      if (preset === 'ALL') {
        cam.targetU = 0.5;
        cam.targetV = 0.52;
        cam.targetZoom = 1.0;
      } else if (preset === 'CEO') {
        cam.targetU = activeRoomId === 'boardroom-suite' ? 0.55 : 0.545;
        cam.targetV = activeRoomId === 'boardroom-suite' ? 0.53 : 0.455;
        cam.targetZoom = 2.3;
      } else if (preset === 'ARO') {
        cam.targetU = activeRoomId === 'boardroom-suite' ? 0.47 : 0.415;
        cam.targetV = activeRoomId === 'boardroom-suite' ? 0.62 : 0.565;
        cam.targetZoom = 2.3;
      } else if (preset === 'CTO') {
        cam.targetU = activeRoomId === 'boardroom-suite' ? 0.59 : 0.585;
        cam.targetV = activeRoomId === 'boardroom-suite' ? 0.67 : 0.665;
        cam.targetZoom = 2.3;
      } else if (preset === 'TABLE') {
        cam.targetU = 0.52;
        cam.targetV = 0.57;
        cam.targetZoom = 2.15;
      } else if (preset === 'OLED') {
        cam.targetU = 0.635;
        cam.targetV = 0.365;
        cam.targetZoom = 2.25;
      } else if (preset === 'DOOR') {
        cam.targetU = 0.355;
        cam.targetV = 0.71;
        cam.targetZoom = 2.4;
      } else if (preset === 'ESPRESSO') {
        cam.targetU = 0.705;
        cam.targetV = 0.565;
        cam.targetZoom = 2.35;
      } else if (preset === 'WINDOW') {
        cam.targetU = 0.38;
        cam.targetV = 0.36;
        cam.targetZoom = 2.15;
      }
    },
    triggerAppEvent(kind) {
      const ceo = agents.find((a) => a.bp.id === 'exec-ceo')!;
      const aro = agents.find((a) => a.bp.id === 'exec-aro')!;
      const cto = agents.find((a) => a.bp.id === 'exec-cto')!;

      if (kind === 'boardroom-council') {
        triggerBoardroomCouncilAll(agents, navGrids, pushLog);
      } else if (kind === 'recall-exec-suite') {
        recallAllToExecSuite(agents, navGrids, pushLog);
      } else if (kind === 'meeting-laptop') {
        dispatchExecutiveAction(
          aro,
          navGrids,
          BOARDROOM_SEATS[aro.bp.id].standUV,
          'MEETING_LAPTOP_OUT',
          '스타라이트 노트북 챙겨 대회의실 다녀오겠습니다!',
          '개인 노트북 지참 · 자동문 통과 대회의실 이동',
          { carryingLaptop: true, targetRoomId: 'boardroom-suite', holdSec: 12 }
        );
        pushLog('Mirror', '스타라이트 화이트 노트북 지참 → 자동문 통과 · 대회의실 이동');
      } else if (kind === 'busy-sprint') {
        for (const ag of agents) {
          ag.drives.workIntensity = 94;
          setExecutiveDeskProp(ag, 'coffee', true);
          setExecutiveDeskProp(ag, 'notebook', true);
          setExecutiveDeskProp(ag, 'tablet', true);
          setExecutiveDeskProp(ag, 'headphones', true);
          if (ag.roomId === 'exec-suite' && ag.activity === 'SEATED') {
            ag.deskState = 'busy';
            ag.coffeeRemainingSec = 65;
            ag.statusKo = `${ag.bp.laptopModelKo} 초집중 스프린트 중`;
          }
        }
        cto.speech = '듀얼모니터 점등 · 커피·노트·태블릿·헤드폰 풀세팅!';
        ceo.speech = '의장님 보고안 최종 점검 들어갑니다.';
        pushLog('Forge', '전 임원 집중 스프린트(듀얼모니터 1:1 점등 + 커피·노트·태블릿·헤드폰 배치)');
      } else if (kind === 'espresso-break') {
        const pick = agents.find((a) => a.roomId === 'exec-suite' && a.activity === 'SEATED') ?? cto;
        dispatchExecutiveAction(
          pick,
          navGrids,
          EXEC_ESPRESSO_SPOT_UV,
          'ESPRESSO',
          '에스프레소 한 잔 내려서 책상으로 가져갈게요.',
          '에스프레소 바 이동 중',
          { targetRoomId: 'exec-suite' }
        );
        pushLog(pick.bp.nickname, '에스프레소 바 이동 → 커피 추출 후 책상 배치');
      } else if (kind === 'exec-huddle') {
        triggerHuddleAll(agents, navGrids, pushLog);
      }
      options.onSnapshot?.(buildSnapshot());
    },
    handlePlatformBridgeEvent(ev) {
      const ag =
        agents.find((a) => a.bp.id === ev.agentId || a.bp.nickname.toLowerCase() === ev.agentId.toLowerCase()) ??
        agents[2];
      const action = ev.action.toUpperCase();
      const tag = ev.sourceApp ? `[${ev.sourceApp}] ` : '';

      // Apply any explicit live modular desk props sent via Webhook / MCP!
      if (ev.deskProps) {
        for (const pid of DESK_PROP_IDS) {
          if (typeof ev.deskProps[pid] === 'boolean') {
            setExecutiveDeskProp(ag, pid, ev.deskProps[pid]!);
          }
        }
      }
      if (action === 'APPROVAL_REQUEST') {
        setExecutiveDeskProp(ag, 'documents', true);
      }
      if (action === 'DESK_PROPS') {
        ag.statusKo = `${tag}${ev.title}`;
        ag.speech = ev.title.slice(0, 38);
        pushLog(ag.bp.nickname, `${tag}${ev.title}`);
        options.onSnapshot?.(buildSnapshot());
        return;
      }

      if (action === 'CURTAIN' && typeof ev.curtainsClosed === 'boolean') {
        curtainsClosed = ev.curtainsClosed;
        pushLog(ag.bp.nickname, `${tag}외부 연동 → 커튼 ${ev.curtainsClosed ? '닫기' : '열기'}`);
        return;
      }
      if (action === 'LIGHTS' && ev.lightsMode) {
        lightsMode = ev.lightsMode;
        pushLog(ag.bp.nickname, `${tag}외부 연동 → 조명 모드(${ev.lightsMode})`);
        return;
      }
      if (action === 'MEETING') {
        dispatchExecutiveAction(
          ag,
          navGrids,
          BOARDROOM_SEATS[ag.bp.id].standUV,
          'MEETING_LAPTOP_OUT',
          ev.title,
          `${tag}${ev.title}`,
          { carryingLaptop: true, targetRoomId: 'boardroom-suite', holdSec: 12 }
        );
        pushLog(ag.bp.nickname, `${tag}외부 회의 이벤트 → 노트북 지참 대회의실 이동`);
        return;
      }
      if (action === 'BREAK') {
        dispatchExecutiveAction(
          ag,
          navGrids,
          EXEC_ESPRESSO_SPOT_UV,
          'ESPRESSO',
          ev.title,
          `${tag}${ev.title}`,
          { targetRoomId: 'exec-suite' }
        );
        pushLog(ag.bp.nickname, `${tag}휴식 이벤트 → 에스프레소 바 이동`);
        return;
      }

      ag.drives.workIntensity = ev.workIntensity ?? 92;
      ag.statusKo = `${tag}${ev.title}`;
      ag.speech = ev.title.slice(0, 38);
      if (ag.roomId === 'exec-suite' && ag.activity === 'SEATED') {
        ag.deskState = 'busy';
      }
      pushLog(ag.bp.nickname, `${tag}${ev.title}`);
      options.onSnapshot?.(buildSnapshot());
    },
    syncExternalTelemetry(events) {
      for (const ev of events) {
        const ag = agents.find((a) => a.bp.id === ev.actorId);
        if (!ag) continue;
        ag.statusKo = ev.textKo;
        ag.drives.workIntensity = 88;
        if (ag.roomId === 'exec-suite' && ag.activity === 'SEATED') {
          ag.deskState = 'busy';
          ag.speech = ev.textKo.slice(0, 34);
        }
      }
    },
    getSnapshot: buildSnapshot,
    destroy() {
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('wheel', onWheel);
    },
  };
}

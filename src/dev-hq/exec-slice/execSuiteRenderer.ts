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

import type { OfficePackManifest } from '../../office-platform/officePackSchema.ts';
import {
  BOARDROOM_CEO_LAPTOP_LID_POLY,
  BOARDROOM_CHAIR_BACKREST_UVS,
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
  BOARDROOM_TABLE_LAPTOP_UVS,
  BOARDROOM_TABLE_OCCLUSION_DEPTH_V,
  BOARDROOM_WINDOW_GLASS_POLY,
  buildBoardroomWalkmaskGrid,
  resolveBoardroomSeat,
  type RoomId,
} from './boardroomSceneData.ts';
import {
  createInitialChairEntities,
  loadChairSpriteBank,
  renderBoardroomFrontSeatBackrest,
  renderChairBackrestLayer,
  renderChairBaseLayer,
  updateChairEntities,
} from './chairEntities.ts';
import {
  computeSceneLighting,
  drawRelitExecutiveSprite,
  renderDynamicCharacterShadow,
  renderTabletopLaptopShadow,
  type SceneLightingState,
} from './dynamicLightingShadows.ts';
import {
  applyBrainDecisionToAgent,
  createAgentFromBlueprint,
  createInitialExecutiveAgents,
  describeAgentActionLocationKo,
  dispatchExecutiveAction,
  recallAllToExecSuite,
  setExecutiveDeskProp,
  stepExecutiveAutonomousLife,
  triggerBoardroomCouncilAll,
  triggerHuddleAll,
  type AutonomousDecisionLog,
  type ExternalBrainDecision,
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
  isFixedDeskId,
  SUITE_DOORWAY_CORRIDOR_POLY,
  SUITE_INTERIOR_FLOOR_POLY,
  SUITE_OBSTACLE_POLYS,
  SUITE_WINDOW_GLASS_POLY,
  type AgentSlotType,
  type DeskId,
  type DeskPropId,
  type DeskPropState,
  type DeskVisualState,
  type ExecActorBlueprint,
  type ExecId,
  type FixedDeskId,
  type UVPoint,
  type UVRect,
} from './execSuiteSceneData.ts';
import {
  buildWalkmaskGridFromPolys,
  renderBoardroomLiveOledWall,
  renderCustomWallBrandLogo,
  type OledWarRoomTelemetry,
} from './officeCanvasOverlays.ts';
import { createOfficeSoundscape, type OfficeSoundCue } from './officeSoundscape.ts';
import {
  applyPanDelta,
  applyPinchGesture,
  applyZoomAtScreenPoint,
  clampStageCamera,
  clampStageZoom,
  computeIdealOverviewZoom,
  computeResponsiveStageRect,
  DEFAULT_STAGE_FOCUS_U,
  DEFAULT_STAGE_FOCUS_V,
  type StageRect,
} from './stageCameraMath.ts';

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
  readonly roleBadge: string;
  readonly slotType: AgentSlotType;
  readonly hasFixedDesk: boolean;
  readonly roleKo: string;
  readonly laptopModelKo: string;
  readonly hasDualMonitor: boolean;
  readonly portraitSrc: string;
  readonly statusKo: string;
  readonly latestExternalUrl: string | null;
  readonly latestSourceApp: string | null;
  readonly activity: 'SEATED' | 'WALKING' | 'ACTIVITY';
  readonly deskState: DeskVisualState;
  readonly deskProps: DeskPropState;
  readonly screenPoweredOn: boolean;
  readonly carryingLaptop: boolean;
  readonly carryingCoffee: boolean;
  readonly hasCoffeeOnDesk: boolean;
  readonly workIntensity: number;
  readonly caffeineNeed: number;
  readonly fatigue: number;
  readonly u: number;
  readonly v: number;
  readonly lastBrainThought: string | null;
  readonly lastBrainModel: string | null;
  readonly projectArea: string | null;
  readonly targetRef: string | null;
  readonly actionMeaningKo: string | null;
  readonly actionLocationLabelKo: string;
}

export interface ExecSuiteSnapshot {
  readonly activeRoomId: RoomId;
  readonly followActorId: ExecId | null;
  readonly roomCounts: Record<RoomId, number>;
  readonly boardroomOledActive: boolean;
  readonly soundEnabled: boolean;
  readonly autoDirectorEnabled: boolean;
  readonly autonomousRoamEnabled: boolean;
  readonly brandName: string;
  readonly actors: ExecLiveActorState[];
  readonly doorOpen: boolean;
  readonly curtainsClosed: boolean;
  readonly lightsActive: boolean;
  readonly zoom: number;
  readonly logs: readonly AutonomousDecisionLog[];
}

export interface PlatformBridgeVisualEvent {
  readonly agentId: string;
  readonly action: string;
  readonly moveAction?: string;
  readonly projectArea?: string | null;
  readonly targetRef?: string | null;
  readonly meaningKo?: string | null;
  readonly sourceApp?: string;
  readonly title: string;
  readonly externalUrl?: string | null;
  readonly workIntensity?: number;
  readonly curtainsClosed?: boolean;
  readonly lightsMode?: LightsMode;
  readonly deskProps?: Partial<DeskPropState>;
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
  setSoundEnabled: (enabled: boolean) => void;
  setAutoDirector: (enabled: boolean) => void;
  setAutonomousRoam: (enabled: boolean) => void;
  applyOfficePack: (pack: OfficePackManifest) => void;
  setOledTelemetry: (telemetry: OledWarRoomTelemetry) => void;
  playSoundCue: (cue: OfficeSoundCue) => void;
  triggerRelayBriefing: (headline: string, sourceApp?: string) => void;
  focusPreset: (preset: SliceCameraPreset) => void;
  zoomBy: (factor: number) => void;
  resetCamera: () => void;
  triggerAppEvent: (kind: SliceAppEventKind) => void;
  applyAgentBrainDecision: (agentId: ExecId, decision: ExternalBrainDecision, meta?: { modelId?: string }) => void;
  setThinkingAgent: (agentId: ExecId | null) => void;
  setInspectorOpen: (open: boolean) => void;
  walkAgentToPoint: (agentId: ExecId, u: number, v: number, speech?: string) => void;
  handlePlatformBridgeEvent: (ev: PlatformBridgeVisualEvent) => void;
  hydrateExternalEvents: (events: readonly PlatformBridgeVisualEvent[]) => void;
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

interface PortalHitBox {
  x: number;
  y: number;
  w: number;
  h: number;
  targetRoomId: RoomId;
}

const EXEC_SLICE_ASSET_VER = 'chair6';

/**
 * Seated sprites compress leg length into ~82-94% of standing height; scaling them by
 * per-character posture ratios preserves 1:1 head & shoulder proportions between standing and seated.
 */
const SEATED_HEIGHT_SCALE: Record<'anchor' | 'mirror' | 'forge', number> = {
  anchor: 0.94,
  mirror: 0.86,
  forge: 0.83,
};

/** Upright back face of CEO Anchor's silver laptop screen lid only (never clips the keyboard deck). */
const CEO_LAPTOP_LID_POLY: readonly UVPoint[] = [
  { u: 0.528, v: 0.399 },
  { u: 0.5475, v: 0.417 },
  { u: 0.5465, v: 0.444 },
  { u: 0.529, v: 0.431 },
];

function withExecAssetVer(src: string): string {
  if (!src.includes('/assets/dev-hq/exec-slice/') || src.includes('?v=')) return src;
  return `${src}?v=${EXEC_SLICE_ASSET_VER}`;
}

function loadImg(src: string): HTMLImageElement {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = withExecAssetVer(src);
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
    officePack?: OfficePackManifest;
    onSelectActor?: (actor: ExecLiveActorState | null) => void;
    onClickDeskProp?: (actorId: ExecId, prop: DeskPropId) => void;
    onPeerSpoke?: (event: {
      speakerId: ExecId;
      speakerNickname: string;
      listenerId: ExecId;
      message: string;
    }) => void;
    onSnapshot?: (snap: ExecSuiteSnapshot) => void;
  } = {}
): ExecSuiteController {
  const ctx = canvas.getContext('2d')!;
  const navGrids: MultiRoomNavGrids = {
    'exec-suite': buildSuiteWalkmaskGrid(),
    'boardroom-suite': buildBoardroomWalkmaskGrid(),
  };

  let activePack: OfficePackManifest | null = options.officePack ?? null;
  let activeRoomId: RoomId = options.initialRoomId ?? 'exec-suite';
  let followActorId: ExecId | null = null;
  let inspectorOpen = false;
  let inspectorShiftU = 0;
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
  let thinkingAgentId: ExecId | null = null;
  let lightningFlash = 0;
  let portalHitBox: PortalHitBox | null = null;

  // Option A Day 5: 2.5D Depth Parallax + Auto-Director Camera + 0KB Soundscape
  const soundscape = createOfficeSoundscape();
  let autoDirectorEnabled = true;
  let autonomousRoamEnabled = true;
  let manualCameraUntilTs = 0;
  let directorHoldUntilTs = 0;
  let directorActive = false;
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

  let oledTelemetry: OledWarRoomTelemetry = {
    brandName: activePack?.tenant.brandName || 'iNVTRY',
    accentHex: activePack?.tenant.accentHex || '#D6B889',
    pendingApprovals: 0,
    pendingCommands: 0,
    latestHeadline: '6대 실전 커넥터(GitHub · Antigravity · Stitch · Browser · Cloudflare · GCP) 대기 중',
    integrations: {},
  };

  const actorExternalUrlByExec = new Map<string, string | null>();
  const actorSourceAppByExec = new Map<string, string | null>();
  const relayTimers: ReturnType<typeof setTimeout>[] = [];

  const logs: AutonomousDecisionLog[] = [
    {
      id: 'init-1',
      timeLabel: '방금',
      actorNickname: 'Forge',
      reasonKo: '스페이스 블랙 16" 프로 + 27" 듀얼모니터 활성화 (실전 브리지 연결)',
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
  let hasSyncedInitialLayoutZoom = false;

  const cam = {
    focusU: 0.5,
    focusV: initialOverviewFocusV,
    zoom: initialOverviewZoom,
    targetU: 0.5,
    targetV: initialOverviewFocusV,
    targetZoom: initialOverviewZoom,
  };

  function triggerDirectorFocus(u: number, v: number, zoom = 1.72, holdMs = 2600) {
    if (!autoDirectorEnabled || followActorId) return;
    const nowMs = performance.now();
    if (nowMs < manualCameraUntilTs) return;
    cam.targetU = Math.max(0.28, Math.min(0.72, u));
    cam.targetV = Math.max(0.32, Math.min(0.74, v));
    cam.targetZoom = zoom;
    directorActive = true;
    directorHoldUntilTs = nowMs + holdMs;
  }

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
    } as Record<FixedDeskId, Record<DeskPropId, HTMLImageElement>>,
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
    chairBackrests: {
      aro: {
        noir: loadImg(`${brRoot}/chair-br-aro-backrest-noir.webp`),
        day: loadImg(`${brRoot}/chair-br-aro-backrest-day.webp`),
      },
      cto: {
        noir: loadImg(`${brRoot}/chair-br-cto-backrest-noir.webp`),
        day: loadImg(`${brRoot}/chair-br-cto-backrest-day.webp`),
      },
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

  const chairSprites = loadChairSpriteBank(loadImg);
  const chairEntities = createInitialChairEntities();
  const agents: SimExecutiveAgent[] = createInitialExecutiveAgents(20261209);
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
  let lastSnapshotTs = 0;
  let lastAppliedPackSignature = '';

  function swapImgIfChanged(target: HTMLImageElement, nextUrl?: string): HTMLImageElement {
    if (!nextUrl || target.getAttribute('data-src') === nextUrl) return target;
    const im = loadImg(nextUrl);
    im.setAttribute('data-src', nextUrl);
    return im;
  }

  function toValidSpriteKey(raw: string): 'anchor' | 'mirror' | 'forge' {
    if (raw === 'mirror' || raw === 'forge' || raw === 'anchor') return raw;
    return 'anchor';
  }

  function applyPackInternal(nextPack: OfficePackManifest) {
    const sig = [
      nextPack.packId,
      nextPack.updatedAtIso,
      nextPack.tenant.tenantId,
      nextPack.tenant.brandName,
      nextPack.tenant.customWallLogoText || '',
      nextPack.agents
        .map((a) => `${a.id}:${a.name}:${a.nickname}:${a.roleBadge || ''}:${a.slotType || ''}:${a.seatUV.u.toFixed(3)}`)
        .join(','),
    ].join('|');
    if (sig === lastAppliedPackSignature) {
      return;
    }
    lastAppliedPackSignature = sig;

    activePack = nextPack;
    oledTelemetry = {
      ...oledTelemetry,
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

    // 2. Dynamically reconcile 1..6 agents (preserving verified 0px-drift 1..3 seats + adding/removing 4..6 slots!)
    const desiredPackAgents = nextPack.agents.slice(0, 6);
    const nextAgents: SimExecutiveAgent[] = [];

    desiredPackAgents.forEach((pSpec, idx) => {
      const existing = agents.find((a) => a.bp.id === pSpec.id);
      const safeDeskId: DeskId = isFixedDeskId(pSpec.deskId) ? pSpec.deskId : 'none';
      const safeSlotType: AgentSlotType =
        pSpec.slotType ?? (isFixedDeskId(safeDeskId) ? 'exec-desk' : 'boardroom-seat');
      const nextBp: ExecActorBlueprint = {
        id: pSpec.id,
        deskId: safeDeskId,
        spriteKey: toValidSpriteKey(pSpec.spriteKey),
        name: pSpec.name,
        nickname: pSpec.nickname,
        roleBadge: pSpec.roleBadge,
        slotType: safeSlotType,
        roleKo: pSpec.roleKo,
        roleEn: pSpec.roleEn,
        laptopModelKo: pSpec.laptopModelKo,
        hasDualMonitor: pSpec.hasDualMonitor,
        portraitSrc: pSpec.portraitSrc,
        seatUV: { ...pSpec.seatUV },
        standUV: { ...pSpec.standUV },
        visitUV: { ...pSpec.visitUV },
        heightRatio: pSpec.heightRatio,
        defaultStatusKo: pSpec.defaultStatusKo,
      };

      if (existing) {
        existing.slotIndex = idx;
        Object.assign(existing.bp, nextBp);
        if (existing.roomId === 'exec-suite' && existing.activity === 'SEATED' && safeSlotType === 'exec-desk') {
          existing.u = pSpec.seatUV.u;
          existing.v = pSpec.seatUV.v;
          if (!actorSourceAppByExec.get(existing.bp.id)) {
            existing.statusKo = pSpec.defaultStatusKo;
          }
        }
        ensureAgentRenderState(existing);
        nextAgents.push(existing);
      } else {
        const spawned = createAgentFromBlueprint(nextBp, idx);
        ensureAgentRenderState(spawned);
        nextAgents.push(spawned);
      }
    });

    agents.length = 0;
    agents.push(...nextAgents);

    if (selectedId && !agents.some((a) => a.bp.id === selectedId)) {
      selectedId = null;
      options.onSelectActor?.(null);
    }
    if (followActorId && !agents.some((a) => a.bp.id === followActorId)) {
      followActorId = null;
    }

    pushLog(
      nextPack.tenant.brandName,
      `화이트라벨 팩 [${nextPack.packId}] (${agents.length}명) 실시간 바인딩 완료`
    );
    options.onSnapshot?.(buildSnapshot());
  }

  if (activePack) {
    applyPackInternal(activePack);
  }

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
      soundEnabled: soundscape.isEnabled(),
      autoDirectorEnabled,
      autonomousRoamEnabled,
      brandName: activePack?.tenant.brandName || 'iNVTRY',
      actors: agents.map(toActorState),
      doorOpen: doorOpenAlpha[activeRoomId] > 0.3,
      curtainsClosed,
      lightsActive: lightsAlpha > 0.35,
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
    const desktopInspectorOffset = vpW >= 860 && cam.zoom > 1.2 ? inspectorShiftU : 0;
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
    if (activeRoomId !== 'exec-suite') return null;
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

  const onDown = (e: PointerEvent) => {
    const pt = getLocalPoint(e);
    activePointers.set(e.pointerId, { x: pt.x, y: pt.y });
    if (activePointers.size === 1) {
      moved = false;
      pinchGestureActive = false;
    } else if (activePointers.size >= 2) {
      moved = true;
      pinchGestureActive = true;
      followActorId = null;
      directorActive = false;
      manualCameraUntilTs = performance.now() + 18000;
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
        portalHitBox !== null &&
        pt.x >= portalHitBox.x &&
        pt.x <= portalHitBox.x + portalHitBox.w &&
        pt.y >= portalHitBox.y &&
        pt.y <= portalHitBox.y + portalHitBox.h;
      const rect = computeStageRect(pt.vpW, pt.vpH);
      const overProp = !overPortal && hitTestInteractiveDeskProp(pt.x, pt.y, rect) !== null;
      canvas.style.cursor = overPortal || overProp ? 'pointer' : 'grab';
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
        followActorId = null;
        directorActive = false;
        manualCameraUntilTs = performance.now() + 18000;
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
      followActorId = null;
      directorActive = false;
      manualCameraUntilTs = performance.now() + 16000;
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
      followActorId = null;
      directorActive = false;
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

    // 1. Direct click on interactive automatic doorway portal pill
    if (
      portalHitBox &&
      cx >= portalHitBox.x &&
      cx <= portalHitBox.x + portalHitBox.w &&
      cy >= portalHitBox.y &&
      cy <= portalHitBox.y + portalHitBox.h
    ) {
      followActorId = null;
      directorActive = false;
      soundscape.playCue('door');
      switchActiveRoom(portalHitBox.targetRoomId, true);
      return;
    }

    const rect = computeStageRect(pt.vpW, pt.vpH);

    // 2. Spatial Affordance: Direct click on physical desk approval dossier or tablet!
    const propHit = hitTestInteractiveDeskProp(cx, cy, rect);
    if (propHit) {
      selectedId = propHit.actor.bp.id;
      options.onSelectActor?.(toActorState(propHit.actor));
      options.onClickDeskProp?.(propHit.actor.bp.id, propHit.prop);
      soundscape.playCue('command');
      return;
    }

    // 3. Direct click on visible executive in active room
    let hit: SimExecutiveAgent | null = null;
    let bestDist = 48;
    for (const ag of agents) {
      if (ag.roomId !== activeRoomId) continue;
      const sx = rect.ox + ag.u * rect.drawW;
      const isSeatedHit = ag.activity === 'SEATED' || ag.seatedInBoardroom;
      const hitH =
        ag.bp.heightRatio * rect.drawH * (isSeatedHit ? SEATED_HEIGHT_SCALE[ag.bp.spriteKey] : 1);
      const sy = rect.oy + ag.v * rect.drawH - hitH * 0.5;
      const d = Math.hypot(cx - sx, cy - sy);
      if (d < bestDist) {
        bestDist = d;
        hit = ag;
      }
    }
    selectedId = hit ? hit.bp.id : null;
    options.onSelectActor?.(hit ? toActorState(hit) : null);
  };

  const onCancel = (e: PointerEvent) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) {
      pinchGestureActive = false;
    }
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    followActorId = null;
    directorActive = false;
    manualCameraUntilTs = performance.now() + 16000;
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

  function stepFrame(dt: number) {
    // Smooth 2.5D pointer parallax
    const pLerp = Math.min(1, dt * 4.2);
    parallax.x += (parallax.targetX - parallax.x) * pLerp;
    parallax.y += (parallax.targetY - parallax.y) * pLerp;

    // Auto-Director gentle return to full wide view after cinematic focus hold
    const nowPerf = performance.now();
    if (directorActive && !followActorId && nowPerf > directorHoldUntilTs) {
      directorActive = false;
      cam.targetU = 0.5;
      cam.targetV = getDefaultOverviewFocusV();
      cam.targetZoom = getDefaultOverviewZoom();
    }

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
    const targetInspectorShift = inspectorOpen ? 0.055 : 0;
    inspectorShiftU += (targetInspectorShift - inspectorShiftU) * Math.min(1, dt * 6);

    if (roomFadeAlpha > 0) {
      roomFadeAlpha = Math.max(0, roomFadeAlpha - dt * 2.9); // ~340ms smooth cross-fade
    }

    // Step executives continuously (in live-only mode, idle seated agents stay at desks awaiting real external work!)
    if (autonomousRoamEnabled) {
      stepExecutiveAutonomousLife(agents, navGrids, dt, {
        weather,
        solarHour,
        curtainsClosed,
        setCurtainsClosed: (closed) => {
          curtainsClosed = closed;
          soundscape.syncAmbience({ weather, curtainsClosed });
        },
        pushLog,
        onRoomTransfer: (ag, _fromRoom, toRoom) => {
          if (followActorId === ag.bp.id) {
            switchActiveRoom(toRoom, false);
            pushLog(ag.bp.nickname, `따라가기 카메라 → ${toRoom === 'boardroom-suite' ? '대회의실' : '임원실'} 자동 전환`);
          }
        },
      });
    } else {
      // Live-only operations mode: still advance any active walks/dispatched tasks & typing animation without random roaming!
      for (const ag of agents) {
        if (ag.activity === 'SEATED' && ag.phase === 'IDLE') {
          ag.typingClock += dt * (ag.drives.workIntensity > 68 ? 4.4 : 2.1);
        } else {
          stepExecutiveAutonomousLife([ag], navGrids, dt, {
            weather,
            solarHour,
            curtainsClosed,
            setCurtainsClosed: (closed) => {
              curtainsClosed = closed;
            },
            pushLog,
          });
        }
      }
    }

    // Step independent 2-layer chair roll-out & swivel kinematics
    updateChairEntities(chairEntities, agents, dt);

    // Smooth curtain slide
    const targetCurtain = curtainsClosed ? 1 : 0;
    curtainAlpha += (targetCurtain - curtainAlpha) * Math.min(1, dt * 3.8);
    if (curtainAlpha < 0.004) curtainAlpha = 0;
    if (curtainAlpha > 0.996) curtainAlpha = 1;

    // Sunset architectural lighting & brand wall logo backlight
    const solar = computeSolarWeights(solarHour);
    const autoLights = clamp01(solar.noir * 1.15 + solar.golden * 0.52 + (weather === 'thunderstorm' ? 0.45 : 0));
    const targetLights = lightsMode === 'on' ? 1 : lightsMode === 'off' ? 0 : autoLights;
    lightsAlpha += (targetLights - lightsAlpha) * Math.min(1, dt * 3.2);

    // Boardroom Live War-Room OLED Wall powers ON when viewing Boardroom OR when executives occupy it!
    const hasBoardroomOccupant = agents.some((a) => a.roomId === 'boardroom-suite');
    const targetOled = hasBoardroomOccupant ? 1 : activeRoomId === 'boardroom-suite' ? 0.9 : 0;
    boardroomOledAlpha += (targetOled - boardroomOledAlpha) * Math.min(1, dt * 3.6);
    if (boardroomOledAlpha < 0.005) boardroomOledAlpha = 0;
    if (boardroomOledAlpha > 0.995) boardroomOledAlpha = 1;

    // 1:1 synchronized per-executive screen power & smooth per-item modular desk prop fades
    for (const ag of agents) {
      const targetPower =
        isFixedDeskId(ag.bp.deskId) &&
        ag.roomId === 'exec-suite' &&
        ag.activity === 'SEATED' &&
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
      if (isNowOpen && !prevDoorOpenState[rid] && rid === activeRoomId) {
        soundscape.playCue('door');
      }
      prevDoorOpenState[rid] = isNowOpen;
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

    if (nowPerf - lastSnapshotTs > 350) {
      lastSnapshotTs = nowPerf;
      options.onSnapshot?.(buildSnapshot());
    }
  }

  function renderWindowWeather(rect: StageRect, now: number, windowPoly: readonly UVPoint[]) {
    if (curtainAlpha > 0.97) return;
    // Counter-parallax on distant outdoor weather creates natural 2.5D window depth!
    const skyOffsetX = prefersReducedMotion ? 0 : -parallax.x * 11 * rect.scale;
    const skyOffsetY = prefersReducedMotion ? 0 : -parallax.y * 6 * rect.scale;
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
    ctx.translate(skyOffsetX, skyOffsetY);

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
    if (!isFixedDeskId(ag.bp.deskId)) return;
    const did: FixedDeskId = ag.bp.deskId;
    const power = getScreenPower(ag.bp.id);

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
    const pAlphas = getPropAlphas(ag.bp.id);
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

  function getEffectiveAgentHeight(ag: SimExecutiveAgent, rect: StageRect): number {
    const isSeatedPose = ag.activity === 'SEATED' || ag.seatedInBoardroom;
    const scale = isSeatedPose ? SEATED_HEIGHT_SCALE[ag.bp.spriteKey] : 1;
    return ag.bp.heightRatio * rect.drawH * scale;
  }

  function resolveExecutivePose(ag: SimExecutiveAgent, targetH: number): {
    spriteKey: string;
    flipX: boolean;
    bob: number;
    isSeatedPose: boolean;
  } {
    const isSeatedPose = ag.activity === 'SEATED' || ag.seatedInBoardroom;
    let spriteKey = `${ag.bp.spriteKey}-walk-0`;
    let flipX = false;
    let bob = 0;

    if (isSeatedPose) {
      if (ag.bp.spriteKey === 'anchor') {
        // Anchor faces the camera directly; type-1/type-2 droop head & eyelids like nodding off.
        // Keep upright alert type-0 posture with subtle breathing/typing rhythm and rare brief keyboard glance.
        const cycle = Math.floor(ag.typingClock * 0.75) % 16;
        spriteKey = cycle === 15 ? 'anchor-type-1' : 'anchor-type-0';
        bob = Math.sin(ag.typingClock * 1.6) * (targetH * 0.004);
      } else {
        const isBusy = ag.drives.workIntensity > 68 || ag.seatedInBoardroom;
        const phase = Math.floor(ag.typingClock) % (isBusy ? 4 : 3);
        const tIdx = isBusy ? (phase === 0 || phase === 2 ? 2 : 1) : phase === 1 ? 1 : 0;
        spriteKey = `${ag.bp.spriteKey}-type-${tIdx}`;
      }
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
    return { spriteKey, flipX, bob, isSeatedPose };
  }

  /**
   * Renders CEO Anchor's full connected upper body, sleeves, wrists & typing hands strictly
   * IN FRONT OF his walnut desk occlusion (depthV 0.499 > ceo-desk 0.495) along his natural
   * forearm underside while keeping his lap/legs hidden behind the desk and clipping ONLY
   * the upright back face of his silver laptop screen lid when the laptop is present.
   */
  function renderCeoHandsOverDesk(
    ag: SimExecutiveAgent,
    rect: StageRect,
    lighting: SceneLightingState,
    inBoardroom = false
  ) {
    const targetH = getEffectiveAgentHeight(ag, rect);
    const { spriteKey, bob } = resolveExecutivePose(ag, targetH);
    const sp = sprites.get(spriteKey);
    if (!sp || !sp.complete || sp.naturalWidth <= 0) return;

    const sx = rect.ox + ag.u * rect.drawW;
    const sy = rect.oy + ag.v * rect.drawH;
    const drawW = targetH * (sp.naturalWidth / sp.naturalHeight);
    const leftX = sx - drawW * 0.5;
    const topY = sy - bob - targetH;

    ctx.save();
    // Clip out ONLY the upright back face of the silver laptop lid when Anchor's laptop is present
    const lidPoly = inBoardroom ? BOARDROOM_CEO_LAPTOP_LID_POLY : CEO_LAPTOP_LID_POLY;
    if (inBoardroom || ag.deskState !== 'nolaptop') {
      ctx.beginPath();
      ctx.rect(rect.ox, rect.oy, rect.drawW, rect.drawH);
      lidPoly.forEach((p, idx) => {
        const px = rect.ox + p.u * rect.drawW;
        const py = rect.oy + p.v * rect.drawH;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.clip('evenodd');
    }

    // Soft grounded tabletop shadow beneath Anchor's hands & forearms
    const [sr, sg, sb] = lighting.shadowRgb;
    ctx.save();
    ctx.fillStyle = `rgba(${sr}, ${sg}, ${sb}, ${Math.min(0.24, lighting.laptopShadowOpacity * 0.6)})`;
    ctx.beginPath();
    ctx.ellipse(
      leftX + drawW * 0.56,
      topY + targetH * (inBoardroom ? 0.508 : 0.520),
      drawW * 0.14,
      targetH * 0.014,
      inBoardroom ? 0.36 : -0.08,
      0,
      Math.PI * 2
    );
    ctx.fill();
    ctx.restore();

    // Clip Anchor's upper body + sleeves + typing hands over the desk/table while keeping
    // his lower jacket skirt & lap cleanly occluded behind the desk/table bevel!
    ctx.beginPath();
    if (inBoardroom) {
      // Follow the isometric diagonal back-edge of the travertine conference table cleanly,
      // dipping smoothly around his typing forearms & left hand onto the keyboard deck!
      ctx.moveTo(leftX - 2, topY - 2);
      ctx.lineTo(leftX + drawW + 2, topY - 2);
      ctx.lineTo(leftX + drawW + 2, topY + targetH * 0.505);
      ctx.lineTo(leftX + drawW * 0.80, topY + targetH * 0.510);
      ctx.lineTo(leftX + drawW * 0.64, topY + targetH * 0.528);
      ctx.lineTo(leftX + drawW * 0.45, topY + targetH * 0.516);
      ctx.lineTo(leftX + drawW * 0.30, topY + targetH * 0.488);
      ctx.lineTo(leftX - 2, topY + targetH * 0.460);
    } else {
      ctx.moveTo(leftX - 2, topY - 2);
      ctx.lineTo(leftX + drawW + 2, topY - 2);
      ctx.lineTo(leftX + drawW + 2, topY + targetH * 0.524);
      ctx.lineTo(leftX + drawW * 0.72, topY + targetH * 0.524);
      ctx.lineTo(leftX + drawW * 0.56, topY + targetH * 0.518);
      ctx.lineTo(leftX + drawW * 0.43, topY + targetH * 0.506);
      ctx.lineTo(leftX + drawW * 0.34, topY + targetH * 0.508);
      ctx.lineTo(leftX - 2, topY + targetH * 0.508);
    }
    ctx.closePath();
    ctx.clip();

    drawRelitExecutiveSprite({
      ctx,
      spriteImg: sp,
      leftX,
      topY,
      drawW,
      targetH,
      flipX: false,
      lighting,
      deskLampLit: !inBoardroom && (ag.deskLampActive || lightsMode === 'on'),
      boardroomOledLit: inBoardroom && boardroomOledAlpha > 0.3,
    });
    ctx.restore();
  }

  function renderExecutiveSprite(
    ag: SimExecutiveAgent,
    rect: StageRect,
    lighting: SceneLightingState,
    floorClipPolys: readonly (readonly UVPoint[])[]
  ) {
    const sx = rect.ox + ag.u * rect.drawW;
    const sy = rect.oy + ag.v * rect.drawH;
    const targetH = getEffectiveAgentHeight(ag, rect);
    const { spriteKey, flipX, bob, isSeatedPose } = resolveExecutivePose(ag, targetH);

    const sp = sprites.get(spriteKey);
    const drawW = sp && sp.complete && sp.naturalWidth > 0 ? targetH * (sp.naturalWidth / sp.naturalHeight) : targetH * 0.52;

    renderDynamicCharacterShadow({
      ctx,
      spriteKey,
      spriteImg: sp,
      sx,
      sy,
      drawW,
      targetH,
      flipX,
      isSeatedPose,
      roomId: activeRoomId,
      actorSpriteGroup: ag.bp.spriteKey,
      lighting,
      rect,
      floorClipPolys,
    });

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
      drawRelitExecutiveSprite({
        ctx,
        spriteImg: sp,
        leftX: sx - drawW * 0.5,
        topY: sy - bob - targetH,
        drawW,
        targetH,
        flipX,
        lighting,
        deskLampLit: activeRoomId === 'exec-suite' && isSeatedPose && (ag.deskLampActive || lightsMode === 'on'),
        boardroomOledLit: activeRoomId === 'boardroom-suite' && boardroomOledAlpha > 0.3,
      });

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

    if (!hasSyncedInitialLayoutZoom && canvas.clientWidth > 0 && canvas.clientHeight > 0) {
      hasSyncedInitialLayoutZoom = true;
      if (manualCameraUntilTs === 0 && !followActorId && !directorActive) {
        const idealZoom = computeIdealOverviewZoom(vpW, vpH, EXEC_SUITE_W, EXEC_SUITE_H);
        const idealFocusV = idealZoom > 1.05 ? 0.5 : 0.52;
        cam.zoom = idealZoom;
        cam.targetZoom = idealZoom;
        cam.focusV = idealFocusV;
        cam.targetV = idealFocusV;
        emitZoomSnapshotIfChanged(true);
      }
    }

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

    // Layer 0.05: Seamless backdrop edge feathering (eliminates faint 16:9 image borders on portrait OLED screens)
    {
      const bgR = Math.round(241 + (14 - 241) * solar.noir);
      const bgG = Math.round(242 + (15 - 242) * solar.noir);
      const bgB = Math.round(237 + (18 - 237) * solar.noir);
      const solidBg = `rgba(${bgR},${bgG},${bgB},1)`;
      const clearBg = `rgba(${bgR},${bgG},${bgB},0)`;
      const featherX = Math.max(14, Math.round(rect.drawW * 0.04));
      const featherY = Math.max(16, Math.round(rect.drawH * 0.058));

      const topGrad = ctx.createLinearGradient(0, rect.oy - 2, 0, rect.oy + featherY);
      topGrad.addColorStop(0, solidBg);
      topGrad.addColorStop(1, clearBg);
      ctx.fillStyle = topGrad;
      ctx.fillRect(rect.ox - 2, rect.oy - 2, rect.drawW + 4, featherY + 2);

      const botGrad = ctx.createLinearGradient(0, rect.oy + rect.drawH + 2, 0, rect.oy + rect.drawH - featherY);
      botGrad.addColorStop(0, solidBg);
      botGrad.addColorStop(1, clearBg);
      ctx.fillStyle = botGrad;
      ctx.fillRect(rect.ox - 2, rect.oy + rect.drawH - featherY, rect.drawW + 4, featherY + 4);

      const leftGrad = ctx.createLinearGradient(rect.ox - 2, 0, rect.ox + featherX, 0);
      leftGrad.addColorStop(0, solidBg);
      leftGrad.addColorStop(1, clearBg);
      ctx.fillStyle = leftGrad;
      ctx.fillRect(rect.ox - 2, rect.oy - 2, featherX + 2, rect.drawH + 4);

      const rightGrad = ctx.createLinearGradient(rect.ox + rect.drawW + 2, 0, rect.ox + rect.drawW - featherX, 0);
      rightGrad.addColorStop(0, solidBg);
      rightGrad.addColorStop(1, clearBg);
      ctx.fillStyle = rightGrad;
      ctx.fillRect(rect.ox + rect.drawW - featherX, rect.oy - 2, featherX + 4, rect.drawH + 4);
    }

    const activeMeta = roomMeta[activeRoomId];
    const customLogoText =
      activePack?.tenant.customWallLogoText ||
      (activePack && activePack.tenant.brandName !== 'iNVTRY' ? activePack.tenant.brandName : '');

    // Layer 0.2: Glowing baked `iNVTRY` wall logo halo OR zero-code White-Label Customer Isometric Wall Logo!
    if (customLogoText) {
      renderCustomWallBrandLogo(ctx, activeMeta.logoLightUV, rect, {
        brandText: customLogoText,
        subtext: activePack?.tenant.customWallLogoSubtext,
        accentHex: activePack?.tenant.accentHex || '#38BDF8',
        isNoirDom,
        lightsAlpha,
        isBoardroom,
        now,
      });
    } else if (lightsAlpha > 0.02) {
      const logoPulse = 0.88 + Math.sin(now * 0.0022) * 0.12;
      drawPatch(
        isBoardroom ? boardroomAssets.logoLight : execAssets.logoLight,
        activeMeta.logoLightUV,
        rect,
        lightsAlpha * logoPulse * (0.45 + solar.noir * 0.55)
      );
    }

    // Layer 0.25: Ultra-wide Boardroom OLED Live War-Room Telemetry Wall (6 Real Production Systems!)
    if (isBoardroom && boardroomOledAlpha > 0.01) {
      drawPatch(
        isNoirDom ? boardroomAssets.oledActive.noir : boardroomAssets.oledActive.day,
        BOARDROOM_OLED_PATCH_UV,
        rect,
        boardroomOledAlpha
      );
      renderBoardroomLiveOledWall(ctx, BOARDROOM_OLED_SCREEN_QUAD, rect, boardroomOledAlpha, oledTelemetry, now);
    }

    // Layer 0.3: Window-clipped Live `/app` Weather FX (uses dynamic pack windowGlassPoly)
    renderWindowWeather(rect, now, activeMeta.windowGlassPoly);

    // Layer 0.4: Progressive Sliding Architectural Curtains
    if (curtainAlpha > 0.01) {
      const curImg = isBoardroom
        ? isNoirDom
          ? boardroomAssets.curtain.noir
          : boardroomAssets.curtain.day
        : isNoirDom
          ? execAssets.curtain.noir
          : execAssets.curtain.day;
      const curUv = activeMeta.curtainPatchUV;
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
    if (!isBoardroom) {
      for (const ag of agents) {
        if (!isFixedDeskId(ag.bp.deskId)) continue;
        const did: FixedDeskId = ag.bp.deskId;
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
      drawPatch(doorImg, activeMeta.doorPatchUV, rect, activeDoorAlpha);
    }

    // Optional Walkmask & A* Route Debug Layer driven directly by active `OfficePackManifest`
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
      activeMeta.walkablePolys.forEach((poly, idx) => {
        drawPoly(
          poly,
          idx === 0 ? 'rgba(74, 222, 128, 0.14)' : 'rgba(56, 189, 248, 0.18)',
          idx === 0 ? 'rgba(74, 222, 128, 0.65)' : 'rgba(56, 189, 248, 0.8)'
        );
      });
      for (const obs of activeMeta.obstaclePolys) {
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

    const sceneLighting = computeSceneLighting({
      solarHour,
      solar,
      weather,
      curtainAlpha,
      lightsAlpha,
      isBoardroom,
      boardroomOledActive: boardroomOledAlpha > 0.3,
    });
    const floorClipPolys = isBoardroom
      ? [BOARDROOM_INTERIOR_FLOOR_POLY, BOARDROOM_DOORWAY_CORRIDOR_POLY]
      : [SUITE_INTERIOR_FLOOR_POLY, SUITE_DOORWAY_CORRIDOR_POLY];

    if (!isBoardroom) {
      const ceoAgent = agents.find((a) => a.bp.deskId === 'ceo') ?? null;
      const aroAgent = agents.find((a) => a.bp.deskId === 'aro') ?? null;
      const ctoAgent = agents.find((a) => a.bp.deskId === 'cto') ?? null;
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
              img = pickDeskOcc(execAssets.occ.ceo, ceoAgent?.deskState ?? 'clean');
              deskOwner = ceoAgent;
            } else if (occ.id === 'aro-desk') {
              img = pickDeskOcc(execAssets.occ.aro, aroAgent?.deskState ?? 'clean');
              deskOwner = aroAgent;
            } else if (occ.id === 'cto-desk') {
              img = pickDeskOcc(execAssets.occ.cto, ctoAgent?.deskState ?? 'clean');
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

      // Independent 2-Layer Photorealistic Chair Entities (Base behind executive, Backrest IN FRONT of seated ARO & CTO!)
      for (const deskId of ['ceo', 'aro', 'cto'] as const) {
        const ch = chairEntities[deskId];
        const dvOffset = ch.spec.pushVectorUV.dv * ch.pushOut;
        queue.push({
          depthV: ch.spec.baseDepthV + dvOffset,
          draw: () => renderChairBaseLayer(ctx, ch, chairSprites, rect, isNoirDom),
        });
        if (ch.spec.backrestDepthV !== null) {
          queue.push({
            depthV: ch.spec.backrestDepthV + dvOffset,
            draw: () => renderChairBackrestLayer(ctx, ch, chairSprites, rect, isNoirDom),
          });
        }
      }
    } else {
      // Boardroom Foreground Occlusion #1: Monolithic Travertine Table + Grounded Laptop Contact Shadows + Bespoke Laptops!
      queue.push({
        depthV: BOARDROOM_TABLE_OCCLUSION_DEPTH_V,
        draw: () => {
          const tableImg = isNoirDom ? boardroomAssets.occ.table.noir : boardroomAssets.occ.table.day;
          if (tableImg.complete && tableImg.naturalWidth > 0) {
            ctx.drawImage(tableImg, rect.ox, rect.oy, rect.drawW, rect.drawH);
          }
          // Render light-grounded shadow + bespoke laptop onto the cream travertine table for each seated executive!
          for (const ag of agents) {
            if (ag.roomId === 'boardroom-suite' && ag.seatedInBoardroom && isFixedDeskId(ag.bp.deskId)) {
              const laptopUv = BOARDROOM_TABLE_LAPTOP_UVS[ag.bp.deskId];
              renderTabletopLaptopShadow(ctx, laptopUv, sceneLighting, rect);
              const laptopImg = boardroomAssets.tableLaptops[ag.bp.deskId];
              drawPatch(laptopImg, laptopUv, rect, 1);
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

    const visibleAgents = agents.filter((a) => a.roomId === activeRoomId);
    for (const ag of visibleAgents) {
      queue.push({
        depthV: ag.v,
        draw: () => renderExecutiveSprite(ag, rect, sceneLighting, floorClipPolys),
      });
      if (!isBoardroom && ag.bp.spriteKey === 'anchor' && ag.activity === 'SEATED') {
        queue.push({
          depthV: 0.499,
          draw: () => renderCeoHandsOverDesk(ag, rect, sceneLighting, false),
        });
      }
      if (isBoardroom && ag.bp.spriteKey === 'anchor' && ag.seatedInBoardroom) {
        queue.push({
          depthV: BOARDROOM_TABLE_OCCLUSION_DEPTH_V + 0.002,
          draw: () => renderCeoHandsOverDesk(ag, rect, sceneLighting, true),
        });
      }
      if (isBoardroom && ag.seatedInBoardroom && ag.v >= 0.61) {
        queue.push({
          depthV: ag.v + 0.014,
          draw: () => {
            if (ag.bp.deskId === 'aro' || ag.bp.deskId === 'cto') {
              const pair = boardroomAssets.chairBackrests[ag.bp.deskId];
              const img = isNoirDom ? pair.noir : pair.day;
              if (img.complete && img.naturalWidth > 0) {
                drawPatch(img, BOARDROOM_CHAIR_BACKREST_UVS[ag.bp.deskId], rect, 1);
                return;
              }
            }
            renderBoardroomFrontSeatBackrest(ctx, ag, rect, isNoirDom);
          },
        });
      }
    }

    queue.sort((a, b) => a.depthV - b.depthV);
    for (const item of queue) item.draw();

    // Volumetric solar sun shafts sweeping over floor & table
    renderSolarShafts(rect, solar);

    // Interactive Portal Doorway Switcher Pill right at the automatic glass door
    renderInteractivePortalPill(rect, isNoirDom, vpW);

    // Crisp Apple HIG name tags (silent stage: zero speech bubbles above characters)
    const isNarrow = vpW < 520;
    const uiScale = isNarrow ? 0.72 : 1.0;
    for (const ag of visibleAgents) {
      const sx = rect.ox + ag.u * rect.drawW;
      const sy = rect.oy + ag.v * rect.drawH;
      const targetH = getEffectiveAgentHeight(ag, rect);
      const badgeY = sy - targetH - 12 * uiScale;
      const isThinking = thinkingAgentId === ag.bp.id;

      ctx.save();
      const roleShort = resolveRoleBadge(ag.bp);
      const label = `${ag.bp.nickname} · ${roleShort}`;
      ctx.font = `600 ${Math.round(10.5 * uiScale * 10) / 10}px Inter, -apple-system, sans-serif`;
      const tw = ctx.measureText(label).width + 16 * uiScale;
      const bh = 18 * uiScale;
      ctx.fillStyle = isNoirDom ? 'rgba(15, 17, 21, 0.86)' : 'rgba(255, 255, 255, 0.92)';
      ctx.strokeStyle =
        followActorId === ag.bp.id
          ? '#4ADE80'
          : isThinking
            ? `rgba(253, 230, 138, ${(0.55 + Math.sin(now * 0.008) * 0.35).toFixed(2)})`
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

      ctx.fillStyle = isThinking
        ? '#FDE68A'
        : ag.activity !== 'SEATED'
          ? '#4ADE80'
          : ag.drives.workIntensity > 68
            ? '#F59E0B'
            : '#A1A1AA';
      ctx.beginPath();
      ctx.arc(sx - tw * 0.5 + 7.5 * uiScale, badgeY, (isThinking ? 2.8 : 2.4) * uiScale, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isNoirDom ? '#F4F4F5' : '#18181B';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, sx - tw * 0.5 + 13 * uiScale, badgeY + 0.5);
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
      directorActive = false;
      switchActiveRoom(roomId, true);
    },
    setFollowActor(actorId) {
      followActorId = actorId;
      directorActive = false;
      if (actorId) {
        const ag = agents.find((a) => a.bp.id === actorId);
        if (ag && ag.roomId !== activeRoomId) {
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
        `책상 소품 [${DESK_PROP_LABELS_KO[prop]}] ${next ? '배치 완료' : '정리 완료'}`
      );
      options.onSnapshot?.(buildSnapshot());
    },
    setSolarHour(h) {
      solarHour = ((h % 24) + 24) % 24;
    },
    setWeather(w) {
      weather = w;
      soundscape.syncAmbience({ weather, curtainsClosed });
    },
    setCurtainsClosed(closed) {
      curtainsClosed = closed;
      soundscape.syncAmbience({ weather, curtainsClosed });
      pushLog('의장님', closed ? '전 층 커튼 닫기 실행' : '전 층 커튼 열기 실행');
    },
    setLightsMode(mode) {
      lightsMode = mode;
    },
    setShowWalkmask(show) {
      showWalkmask = show;
    },
    setSoundEnabled(enabled) {
      soundscape.setEnabled(enabled);
      soundscape.syncAmbience({ weather, curtainsClosed });
      if (enabled) soundscape.playCue('command');
      options.onSnapshot?.(buildSnapshot());
    },
    setAutoDirector(enabled) {
      autoDirectorEnabled = Boolean(enabled);
      if (!autoDirectorEnabled) directorActive = false;
      options.onSnapshot?.(buildSnapshot());
    },
    setAutonomousRoam(enabled) {
      autonomousRoamEnabled = Boolean(enabled);
      pushLog('시스템', autonomousRoamEnabled ? '자율 생활 AI 활성 (일상 루틴 포함)' : '실업무 전용 모드 (랜덤 산책 정지)');
      options.onSnapshot?.(buildSnapshot());
    },
    applyOfficePack(nextPack) {
      applyPackInternal(nextPack);
    },
    setOledTelemetry(nextTelemetry) {
      oledTelemetry = nextTelemetry;
    },
    playSoundCue(cue) {
      soundscape.playCue(cue);
    },
    triggerRelayBriefing(headline, sourceApp = 'live-ops') {
      while (relayTimers.length > 0) {
        const t = relayTimers.pop();
        if (t !== undefined) clearTimeout(t);
      }
      const cleanHeadline = headline.trim().slice(0, 42) || '실시간 이벤트 브리핑';
      const cto = agents.find((a) => a.bp.id === 'exec-cto') ?? agents[agents.length - 1];
      const aro = agents.find((a) => a.bp.id === 'exec-aro') ?? agents[Math.min(1, agents.length - 1)];
      const ceo = agents.find((a) => a.bp.id === 'exec-ceo') ?? agents[0];

      const steps: Array<{ ag: SimExecutiveAgent | undefined; delayMs: number; line: string }> = [
        { ag: cto, delayMs: 0, line: `[${sourceApp}] ${cleanHeadline} 기술 지표 확인 중` },
        { ag: aro, delayMs: 1800, line: `보안·품질 게이트 교차 검증 완료했습니다.` },
        { ag: ceo, delayMs: 3600, line: `의장님 결재·조치 요약 준비 완료했습니다.` },
      ];

      for (const step of steps) {
        if (!step.ag) continue;
        const target = step.ag;
        const timer = setTimeout(() => {
          target.speech = null;
          target.statusKo = step.line;
          target.drives.workIntensity = Math.max(target.drives.workIntensity, 88);
          if (target.roomId === activeRoomId) {
            triggerDirectorFocus(target.u, target.v - 0.04, 1.66, 1500);
          }
          options.onSnapshot?.(buildSnapshot());
        }, step.delayMs);
        relayTimers.push(timer);
      }
      pushLog('3자 릴레이', `${cto?.bp.nickname ?? 'Forge'} → ${aro?.bp.nickname ?? 'Mirror'} → ${ceo?.bp.nickname ?? 'Anchor'}: ${cleanHeadline}`);
    },
    focusPreset(preset) {
      followActorId = null;
      directorActive = false;
      manualCameraUntilTs = performance.now() + 12000;
      if (preset === 'ALL') {
        cam.targetU = 0.5;
        cam.targetV = getDefaultOverviewFocusV();
        cam.targetZoom = getDefaultOverviewZoom();
      } else if (preset === 'CEO') {
        cam.targetU = activeRoomId === 'boardroom-suite' ? 0.55 : 0.545;
        cam.targetV = activeRoomId === 'boardroom-suite' ? 0.53 : 0.455;
        cam.targetZoom = 2.15;
      } else if (preset === 'ARO') {
        cam.targetU = activeRoomId === 'boardroom-suite' ? 0.47 : 0.415;
        cam.targetV = activeRoomId === 'boardroom-suite' ? 0.62 : 0.565;
        cam.targetZoom = 2.15;
      } else if (preset === 'CTO') {
        // Safe-area calibrated so Anchor's top nameplate & Forge's desk stay completely unclipped
        cam.targetU = activeRoomId === 'boardroom-suite' ? 0.59 : 0.585;
        cam.targetV = activeRoomId === 'boardroom-suite' ? 0.65 : 0.630;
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
      followActorId = null;
      directorActive = false;
      manualCameraUntilTs = performance.now() + 16000;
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
      followActorId = null;
      directorActive = false;
      manualCameraUntilTs = performance.now() + 12000;
      cam.targetU = DEFAULT_STAGE_FOCUS_U;
      cam.targetV = getDefaultOverviewFocusV();
      cam.targetZoom = getDefaultOverviewZoom();
      emitZoomSnapshotIfChanged(true);
    },
    triggerAppEvent(kind) {
      const ceo = agents.find((a) => a.bp.id === 'exec-ceo') ?? agents[0];
      const aro = agents.find((a) => a.bp.id === 'exec-aro') ?? agents[Math.min(1, agents.length - 1)];
      const cto = agents.find((a) => a.bp.id === 'exec-cto') ?? agents[agents.length - 1];

      if (kind === 'boardroom-council') {
        triggerBoardroomCouncilAll(agents, navGrids, pushLog);
        soundscape.playCue('door');
      } else if (kind === 'recall-exec-suite') {
        recallAllToExecSuite(agents, navGrids, pushLog);
        soundscape.playCue('door');
      } else if (kind === 'meeting-laptop' && aro) {
        dispatchExecutiveAction(
          aro,
          navGrids,
          resolveBoardroomSeat(aro.bp.id, Math.max(0, aro.slotIndex - 3)).standUV,
          'MEETING_LAPTOP_OUT',
          '스타라이트 노트북 챙겨 대회의실 다녀오겠습니다!',
          '개인 노트북 지참 · 자동문 통과 대회의실 이동',
          { carryingLaptop: true, targetRoomId: 'boardroom-suite', holdSec: 12 }
        );
        pushLog(aro.bp.nickname, '개인 노트북 지참 → 자동문 통과 · 대회의실 이동');
      } else if (kind === 'busy-sprint') {
        for (const ag of agents) {
          ag.drives.workIntensity = 94;
          if (isFixedDeskId(ag.bp.deskId)) {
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
        }
        soundscape.playCue('command');
        pushLog(cto?.bp.nickname ?? 'Forge', '전 임원 집중 스프린트(듀얼모니터 1:1 점등 + 소품 풀세팅)');
      } else if (kind === 'espresso-break') {
        const pick = agents.find((a) => a.roomId === 'exec-suite' && a.activity === 'SEATED') ?? cto;
        if (pick) {
          dispatchExecutiveAction(
            pick,
            navGrids,
            EXEC_ESPRESSO_SPOT_UV,
            'ESPRESSO',
            '',
            '에스프레소 바 이동 중',
            { targetRoomId: 'exec-suite' }
          );
          soundscape.playCue('espresso');
          pushLog(pick.bp.nickname, '에스프레소 바 이동 → 커피 추출 후 책상 배치');
        }
      } else if (kind === 'exec-huddle') {
        triggerHuddleAll(agents, navGrids, pushLog);
      }
      options.onSnapshot?.(buildSnapshot());
    },
    applyAgentBrainDecision(agentId, decision, meta = {}) {
      const ag = agents.find((a) => a.bp.id === agentId);
      if (!ag) return;
      applyBrainDecisionToAgent(ag, agents, navGrids, decision, { pushLog, curtainsClosed }, { modelId: meta.modelId });
      options.onSnapshot?.(buildSnapshot());
    },
    setThinkingAgent(agentId) {
      thinkingAgentId = agentId;
    },
    setInspectorOpen(open) {
      inspectorOpen = Boolean(open);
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
        '자유 위치 이동 중',
        { targetRoomId: 'exec-suite', holdSec: 6.0 }
      );
      pushLog(ag.bp.nickname, `임의 좌표 (${Math.round(u * 100)}, ${Math.round(v * 100)}) 이동`);
      options.onSnapshot?.(buildSnapshot());
    },
    handlePlatformBridgeEvent(ev) {
      const ag =
        agents.find((a) => a.bp.id === ev.agentId || a.bp.nickname.toLowerCase() === ev.agentId.toLowerCase()) ??
        agents[agents.length - 1] ??
        agents[0];
      if (!ag) return;
      const action = ev.action.toUpperCase();
      const tag = ev.sourceApp ? `[${ev.sourceApp}] ` : '';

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
        if (ag.roomId === activeRoomId) {
          triggerDirectorFocus(ag.u, ag.v - 0.04, 1.78, 2800);
        }
      } else if (action === 'ALERT') {
        if (isFixedDeskId(ag.bp.deskId)) setExecutiveDeskProp(ag, 'documents', true);
        soundscape.playCue('alert');
        if (ag.roomId === activeRoomId) {
          triggerDirectorFocus(ag.u, ag.v - 0.04, 1.82, 3000);
        }
      } else if (ev.sourceApp === 'human-command' || ev.sourceApp === 'gemini-brief') {
        soundscape.playCue('command');
        if (ag.roomId === activeRoomId) {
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
          { pushLog, curtainsClosed }
        );
        if (rawMoveAction === 'BOARDROOM') soundscape.playCue('door');
        else if (rawMoveAction === 'COFFEE') soundscape.playCue('espresso');
        else soundscape.playCue('command');
        options.onSnapshot?.(buildSnapshot());
        return;
      }

      if (action === 'DESK_PROPS') {
        ag.statusKo = `${tag}${ev.title}`;
        ag.speech = null;
        pushLog(ag.bp.nickname, `${tag}${ev.title}`);
        options.onSnapshot?.(buildSnapshot());
        return;
      }

      if (action === 'CURTAIN' && typeof ev.curtainsClosed === 'boolean') {
        curtainsClosed = ev.curtainsClosed;
        soundscape.syncAmbience({ weather, curtainsClosed });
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
          resolveBoardroomSeat(ag.bp.id, Math.max(0, ag.slotIndex - 3)).standUV,
          'MEETING_LAPTOP_OUT',
          '',
          `${tag}${ev.title}`,
          { carryingLaptop: true, targetRoomId: 'boardroom-suite', holdSec: 12 }
        );
        soundscape.playCue('door');
        pushLog(ag.bp.nickname, `${tag}외부 회의 이벤트 → 노트북 지참 대회의실 이동`);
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
          { targetRoomId: 'exec-suite' }
        );
        soundscape.playCue('espresso');
        pushLog(ag.bp.nickname, `${tag}휴식 이벤트 → 에스프레소 바 이동`);
        return;
      }

      ag.drives.workIntensity = ev.workIntensity ?? 92;
      ag.statusKo = `${tag}${ev.title}`;
      ag.speech = null;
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
        const ag =
          agents.find((a) => a.bp.id === ev.agentId || a.bp.nickname.toLowerCase() === ev.agentId.toLowerCase()) ??
          agents[agents.length - 1] ??
          agents[0];
        if (!ag || seen.has(ag.bp.id)) continue;
        seen.add(ag.bp.id);
        const tag = ev.sourceApp ? `[${ev.sourceApp}] ` : '';
        ag.statusKo = `${tag}${ev.title}`;
        ag.speech = null;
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
        if (!ag) continue;
        ag.statusKo = ev.textKo;
        ag.drives.workIntensity = 88;
        if (ag.roomId === 'exec-suite' && ag.activity === 'SEATED' && isFixedDeskId(ag.bp.deskId)) {
          ag.deskState = 'busy';
          ag.speech = null;
        }
      }
    },
    getSnapshot: buildSnapshot,
    destroy() {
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

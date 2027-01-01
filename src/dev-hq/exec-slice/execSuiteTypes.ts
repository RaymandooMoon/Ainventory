import type { HqAgentSourceKind } from '../../shared/hqAgentEvent.ts';
import type { BoardOffice, BoardSpeech } from './devLiveBoardModel.ts';
/** Public and shared types for the exec-suite renderer modules. */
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
import { type RoomId } from './boardroomSceneData.ts';
import {
  type AutonomousDecisionLog,
  type ExternalBrainDecision,
  type SliceWeatherKind,
  type SliceWeatherLevel,
} from './execAutonomousLife.ts';
import {
  type AgentSlotType,
  type DeskPropId,
  type DeskPropState,
  type DeskVisualState,
  type ExecId,
} from './execSuiteSceneData.ts';
import { type OledWarRoomTelemetry } from './officeCanvasOverlays.ts';
import { type OfficeSoundCue } from './officeSoundscape.ts';
import { type SpatialInteractiveZone } from './execSpatialHotspots.ts';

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
  readonly roleEn?: string;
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
  readonly actionLocationLabel?: string;
  readonly statusSource: HqAgentSourceKind;
  readonly speechSource: HqAgentSourceKind;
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

export type ActorStatusTone = 'working' | 'break' | 'blocked' | 'approval' | 'idle';

export interface ActorStatusChip {
  readonly tone: ActorStatusTone;
  readonly text: string;
  readonly source?: HqAgentSourceKind;
}

export interface PlatformBridgeVisualEvent {
  readonly agentId: string;
  readonly action: string;
  readonly moveAction?: string;
  readonly projectArea?: string | null;
  readonly targetRef?: string | null;
  readonly meaningKo?: string | null;
  readonly sourceApp?: string;
  readonly sourceKind?: HqAgentSourceKind;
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
  setWeather: (weather: SliceWeatherKind, level?: SliceWeatherLevel) => void;
  setWeatherLevel: (level: SliceWeatherLevel) => void;
  setCurtainsClosed: (closed: boolean) => void;
  setLightsMode: (mode: LightsMode) => void;
  setShowWalkmask: (show: boolean) => void;
  setSoundEnabled: (enabled: boolean) => void;
  setAutoDirector: (enabled: boolean) => void;
  setAutonomousRoam: (enabled: boolean) => void;
  applyOfficePack: (pack: OfficePackManifest, accessScope?: string) => void;
  setOledTelemetry: (telemetry: OledWarRoomTelemetry) => void;
  playSoundCue: (cue: OfficeSoundCue) => void;
  triggerRelayBriefing: (headline: string, sourceApp?: string, sourceKind?: HqAgentSourceKind) => void;
  focusPreset: (preset: SliceCameraPreset) => void;
  zoomBy: (factor: number) => void;
  resetCamera: () => void;
  triggerAppEvent: (kind: SliceAppEventKind) => void;
  applyAgentBrainDecision: (agentId: ExecId, decision: ExternalBrainDecision, meta?: { modelId?: string }) => void;
  setThinkingAgent: (agentId: ExecId | null) => void;
  setInspectorOpen: (open: boolean) => void;
  setInteractiveMode: (opts: { props: boolean; zones: boolean }) => void;
  setBoardOffice: (office: BoardOffice | null, speech: BoardSpeech, more: string) => void;
  setActorStatusChips: (chips: Readonly<Record<string, ActorStatusChip>>) => void;
  walkAgentToPoint: (agentId: ExecId, u: number, v: number, speech?: string) => void;
  handlePlatformBridgeEvent: (ev: PlatformBridgeVisualEvent) => void;
  hydrateExternalEvents: (events: readonly PlatformBridgeVisualEvent[]) => void;
  syncExternalTelemetry: (events: readonly { actorId: string; textKo: string; sourceKind?: HqAgentSourceKind }[]) => void;
  getSnapshot: () => ExecSuiteSnapshot;
  destroy: () => void;
}

export interface WeatherParticle {
  u: number;
  v: number;
  speed: number;
  size: number;
  drift: number;
}

export interface PortalHitBox {
  x: number;
  y: number;
  w: number;
  h: number;
  targetRoomId: RoomId;
}

/** Mutable scene state shared by the renderer modules (formerly closure `let`s). */
export interface ExecSceneMutableState {
  locale: 'ko' | 'en';
  activePack: OfficePackManifest | null;
  activeRoomId: RoomId;
  followActorId: ExecId | null;
  inspectorOpen: boolean;
  inspectorShiftU: number;
  interactivePropsEnabled: boolean;
  interactiveZonesEnabled: boolean;
  roomFadeAlpha: number;
  solarHour: number;
  weather: SliceWeatherKind;
  weatherLevel: SliceWeatherLevel;
  curtainsClosed: boolean;
  curtainAlpha: number;
  lightsMode: LightsMode;
  lightsAlpha: number;
  boardroomOledAlpha: number;
  showWalkmask: boolean;
  selectedId: ExecId | null;
  thinkingAgentId: ExecId | null;
  lightningFlash: number;
  portalHitBox: PortalHitBox | null;
  autoDirectorEnabled: boolean;
  autonomousRoamEnabled: boolean;
  manualCameraUntilTs: number;
  directorHoldUntilTs: number;
  directorActive: boolean;
  oledTelemetry: OledWarRoomTelemetry;
  logSeq: number;
  hasSyncedInitialLayoutZoom: boolean;
  lastSnapshotTs: number;
  lastAppliedPackSignature: string;
  lastAppliedAccessScope?: string;
  /** Per-actor status pill above the name tag (white-label tenants such as Mooncrew); empty = silent stage. */
  boardOffice?: BoardOffice | null;
  boardSpeech?: BoardSpeech;
  moreLabel?: string;
  speechHits?: Array<{ id: ExecId; x: number; y: number; w: number; h: number }>;
  statusChips: Readonly<Record<string, ActorStatusChip>>;
}

export type ExecSuiteMountOptions = {
    locale?: 'ko' | 'en';
    initialRoomId?: RoomId;
    initialHour?: number;
    initialWeather?: SliceWeatherKind;
    initialWeatherLevel?: SliceWeatherLevel;
    officePack?: OfficePackManifest;
    interactivePropsEnabled?: boolean;
    interactiveZonesEnabled?: boolean;
    onSelectActor?: (actor: ExecLiveActorState | null) => void;
    onClickDeskProp?: (actorId: ExecId, prop: DeskPropId) => void;
    onClickSpatialZone?: (zone: SpatialInteractiveZone) => void;
    onPeerSpoke?: (event: {
      speakerId: ExecId;
      speakerNickname: string;
      listenerId: ExecId;
      message: string;
    }) => void;
    onSnapshot?: (snap: ExecSuiteSnapshot) => void;
  };

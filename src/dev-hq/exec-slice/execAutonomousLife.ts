/**
 * Fully Autonomous Multi-Room Utility AI & Dynamic Daily Desk Engine.
 *
 * Drives emergent, unscripted human-like behavior across connected pre-rendered rooms
 * (`exec-suite` <-> `boardroom-suite`):
 * - Internal drives per executive: caffeineNeed, fatigue, socialNeed, workIntensity.
 * - Environmental awareness: reacts autonomously to live weather (yellow dust, rain, snow, storm),
 *   solar time-of-day, and curtain open/closed state.
 * - Seamless cross-room door travel: when heading to a meeting or Triumvirate Boardroom Council,
 *   executives pick up their personal laptop (`deskState = 'nolaptop'`), walk through `exec-suite`'s
 *   automatic glass door, cross into `boardroom-suite` through its automatic glass door, walk around
 *   the monolithic travertine table, sit into their baked boardroom chair with their laptop placed
 *   on the table, power ON the ultra-wide OLED presentation wall, and later walk back to their desk.
 */

import type { HqAgentSourceKind } from '../../shared/hqAgentEvent.ts';
import type { BoardOffice } from './devLiveBoardModel.ts';
import { advanceWalk } from './execWalk.ts';
import {
  BOARDROOM_OUTSIDE_LANDING_UV,
  BOARDROOM_WINDOW_CURTAIN_SPOT_UV,
  resolveBoardroomSeat,
  buildBoardroomWalkmaskGrid,
  type RoomId,
} from './boardroomSceneData.ts';
import {
  EXEC_ESPRESSO_SPOT_UV,
  EXEC_FREE_ROAM_ZONES,
  EXEC_HUDDLE_SPOTS,
  EXEC_OUTSIDE_LANDING_UV,
  EXEC_TRIUMVIRATE_BLUEPRINTS,
  EXEC_WINDOW_CURTAIN_SPOT_UV,
  findNearestWalkableNear,
  findWalkmaskPath,
  hasLineOfSight,
  isFixedDeskId,
  isGridCellWalkable,
  sampleRandomWalkablePoint,
  type DeskPropId,
  type DeskPropState,
  type DeskVisualState,
  type ExecActorBlueprint,
  type FreeRoamZoneId,
  type UVPoint,
  type WalkmaskNavGrid,
} from './execSuiteSceneData.ts';

/** `haze` = 미세먼지 (fine-particle pollution); `yellow_dust` = 황사 (mineral dust). */
export type SliceWeatherKind = 'clear' | 'rain' | 'snow' | 'yellow_dust' | 'haze' | 'thunderstorm' | 'fog';
/** 3-step weather intensity level (1 = light, 2 = medium, 3 = heavy). */
export type SliceWeatherLevel = 1 | 2 | 3;

export type MultiRoomNavGrids = Record<RoomId, WalkmaskNavGrid>;

export type AutonomousIntentKind =
  | 'NONE'
  | 'FREE_ROAM'
  | 'ESPRESSO'
  | 'MEETING_LAPTOP_OUT'
  | 'BOARDROOM_COUNCIL'
  | 'CURTAIN_CLOSE'
  | 'CURTAIN_OPEN'
  | 'WINDOW_GAZE'
  | 'PEER_CHAT'
  | 'HUDDLE'
  | 'TIDY_DESK';

export interface ExternalBrainDecision {
  readonly action:
    | 'WORK_AT_DESK'
    | 'WORK_FOCUS'
    | 'FREE_ROAM'
    | 'APPROACH_PEER'
    | 'REPLY_PEER'
    | 'ESPRESSO'
    | 'COFFEE'
    | 'WINDOW_GAZE'
    | 'WINDOW'
    | 'BOARDROOM'
    | 'RETURN_DESK'
    | 'CURTAIN_TOGGLE'
    | 'TIDY_DESK';
  readonly targetZone?: FreeRoamZoneId | 'random_floor' | 'desk' | 'boardroom' | 'peer' | null;
  readonly targetPeerId?: string | null;
  readonly freeU?: number | null;
  readonly freeV?: number | null;
  readonly holdSec?: number | null;
  readonly mood?: string | null;
  readonly projectArea?: string | null;
  readonly targetRef?: string | null;
  readonly meaningKo?: string | null;
  readonly speech?: string | null;
  readonly thought?: string | null;
  readonly nextThinkSec?: number;
}

export interface AutonomousDecisionLog {
  readonly id: string;
  readonly timeLabel: string;
  readonly actorNickname: string;
  readonly reasonKo: string;
}

export interface ExecutiveDrives {
  caffeineNeed: number; // 0..100
  fatigue: number; // 0..100
  socialNeed: number; // 0..100
  workIntensity: number; // 0..100
}

export interface SimExecutiveAgent {
  readonly bp: ExecActorBlueprint;
  /** Stable slot index (0..5) used to assign spare boardroom chairs & huddle spots */
  slotIndex: number;
  roomId: RoomId;
  targetRoomId: RoomId;
  /** True while seated in their assigned chair at the Grand Boardroom travertine table */
  seatedInBoardroom: boolean;
  /** Custom hold duration in seconds once seated in the Boardroom */
  boardroomHoldSec: number;
  u: number;
  v: number;
  facingLeft: boolean;
  activity: 'SEATED' | 'WALKING' | 'ACTIVITY';
  phase: 'IDLE' | 'GOING_TARGET' | 'AT_TARGET' | 'RETURNING';
  intent: AutonomousIntentKind;
  path: UVPoint[];
  pathIdx: number;
  /** Accumulated walking distance driving real 4-frame leg stride animation */
  strideDist: number;
  /** Seated typing cadence clock */
  typingClock: number;
  timer: number;
  speech: string | null;
  speechSource: HqAgentSourceKind;
  statusKo: string;
  statusSource: HqAgentSourceKind;
  carryingLaptop: boolean;
  carryingCoffee: boolean;
  /** Dynamic laptop presence state in `exec-suite` (`clean`/`busy` vs `nolaptop`) */
  deskState: DeskVisualState;
  /** Independent live modular objects physically placed on this executive's desk */
  deskProps: DeskPropState;
  hasCoffeeOnDesk: boolean;
  coffeeRemainingSec: number;
  /** Individual desk lamp on/off (turns on automatically when seated in exec-suite after sunset) */
  deskLampActive: boolean;
  /** Peer ID being approached for emergent 1:1 conversation */
  targetPeerId: string | null;
  /** Latest autonomous thought, real-project meaning & model ID from per-agent LLM Brain */
  lastBrainThought: string | null;
  lastBrainModel: string | null;
  projectArea: string | null;
  targetRef: string | null;
  actionMeaningKo: string | null;
  drives: ExecutiveDrives;
}

export function describeAgentActionLocationKo(ag: SimExecutiveAgent): string {
  if (ag.roomId === 'boardroom-suite') {
    if (ag.seatedInBoardroom) return '대회의실 · 착석 검토';
    return ag.activity === 'WALKING' ? '대회의실 이동 중' : '대회의실 활동';
  }
  if (ag.activity === 'WALKING') {
    if (ag.targetRoomId === 'boardroom-suite' || ag.intent === 'BOARDROOM_COUNCIL' || ag.intent === 'MEETING_LAPTOP_OUT') {
      return '대회의실로 이동 중';
    }
    if (ag.intent === 'WINDOW_GAZE' || ag.intent === 'CURTAIN_CLOSE' || ag.intent === 'CURTAIN_OPEN') {
      return '창가로 이동 중';
    }
    if (ag.intent === 'ESPRESSO') return '커피바로 이동 중';
    if (ag.phase === 'RETURNING') return '자리로 복귀 중';
    return '임원실 이동 중';
  }
  if (ag.activity === 'ACTIVITY') {
    if (ag.intent === 'WINDOW_GAZE' || ag.intent === 'CURTAIN_CLOSE' || ag.intent === 'CURTAIN_OPEN') {
      return '창가 · 외부 점검';
    }
    if (ag.intent === 'ESPRESSO') return '커피바 · 리프레시';
    return '임원실 · 현장 점검';
  }
  if (ag.statusSource === 'staged') return '책상 · 연출 대기';
  return ag.drives.workIntensity >= 68 ? '책상 · 집중 작업' : '책상 · 착석 대기';
}

export interface AutonomousEnvContext {
  readonly boardOffice?: BoardOffice | null;
  readonly reducedMotion?: boolean;
  readonly weather: SliceWeatherKind;
  readonly solarHour: number; // 0..24
  readonly curtainsClosed: boolean;
  readonly setCurtainsClosed: (closed: boolean) => void;
  readonly pushLog: (actorNickname: string, reasonKo: string) => void;
  readonly onRoomTransfer?: (agent: SimExecutiveAgent, fromRoom: RoomId, toRoom: RoomId) => void;
  readonly onPeerSpoke?: (speaker: SimExecutiveAgent, listener: SimExecutiveAgent, message: string) => void;
}

let cachedFallbackBoardroomGrid: WalkmaskNavGrid | null = null;

function resolveNavGrids(input: WalkmaskNavGrid | MultiRoomNavGrids): MultiRoomNavGrids {
  if ('exec-suite' in input && 'boardroom-suite' in input) {
    return input;
  }
  if (!cachedFallbackBoardroomGrid) {
    cachedFallbackBoardroomGrid = buildBoardroomWalkmaskGrid();
  }
  return {
    'exec-suite': input,
    'boardroom-suite': cachedFallbackBoardroomGrid,
  };
}

/** Deterministic-friendly lightweight PRNG */
function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getAgentBoardroomSeat(agent: SimExecutiveAgent) {
  return resolveBoardroomSeat(agent.bp.id, Math.max(0, agent.slotIndex - 3));
}

export function setExecutiveDeskProp(agent: SimExecutiveAgent, prop: DeskPropId, active: boolean): void {
  agent.deskProps[prop] = active;
  if (prop === 'coffee') {
    agent.hasCoffeeOnDesk = active;
    agent.coffeeRemainingSec = active ? Math.max(agent.coffeeRemainingSec, 55) : 0;
  }
}

export function createAgentFromBlueprint(
  bp: ExecActorBlueprint,
  idx: number,
  rng: () => number = createRng(20261209 + idx * 97)
): SimExecutiveAgent {
  const slotType = bp.slotType ?? (isFixedDeskId(bp.deskId) ? 'exec-desk' : 'boardroom-seat');
  const isBoardroomResident = slotType === 'boardroom-seat';
  const isLoungeRoamer = slotType === 'lounge-roam';
  const startBusy = idx === 2 ? true : rng() > 0.42;
  const initialProps: DeskPropState =
    idx === 0
      ? { coffee: false, notebook: true, tablet: false, documents: true, headphones: false }
      : idx === 1
        ? { coffee: false, notebook: false, tablet: true, documents: false, headphones: false }
        : idx === 2
          ? { coffee: true, notebook: true, tablet: false, documents: false, headphones: true }
          : { coffee: false, notebook: true, tablet: false, documents: false, headphones: false };

  const brSeat = resolveBoardroomSeat(bp.id, Math.max(0, idx - 3));
  const loungeSpot = EXEC_HUDDLE_SPOTS[idx % EXEC_HUDDLE_SPOTS.length] ?? bp.standUV;

  return {
    bp: { ...bp, slotType },
    slotIndex: idx,
    roomId: isBoardroomResident ? 'boardroom-suite' : 'exec-suite',
    targetRoomId: isBoardroomResident ? 'boardroom-suite' : 'exec-suite',
    seatedInBoardroom: isBoardroomResident,
    boardroomHoldSec: isBoardroomResident ? 26.0 : 9.0,
    u: isBoardroomResident ? brSeat.seatUV.u : isLoungeRoamer ? loungeSpot.u : bp.seatUV.u,
    v: isBoardroomResident ? brSeat.seatUV.v : isLoungeRoamer ? loungeSpot.v : bp.seatUV.v,
    facingLeft: false,
    activity: isBoardroomResident ? 'ACTIVITY' : isLoungeRoamer ? 'ACTIVITY' : 'SEATED',
    phase: isBoardroomResident || isLoungeRoamer ? 'AT_TARGET' : 'IDLE',
    intent: isBoardroomResident ? 'BOARDROOM_COUNCIL' : 'NONE',
    path: [],
    pathIdx: 0,
    strideDist: 0,
    typingClock: idx * 1.3,
    timer: isBoardroomResident ? 24 + idx * 4 : 11 + idx * 6.5 + rng() * 5.5,
    speech: null,
    speechSource: 'staged',
    statusKo: '연출 · 자리 대기',
    statusSource: 'staged',
    carryingLaptop: false,
    carryingCoffee: false,
    deskState: isFixedDeskId(bp.deskId) ? (startBusy ? 'busy' : 'clean') : 'clean',
    deskProps: initialProps,
    hasCoffeeOnDesk: initialProps.coffee,
    coffeeRemainingSec: initialProps.coffee ? 50 + rng() * 30 : 0,
    deskLampActive: false,
    targetPeerId: null,
    lastBrainThought: null,
    lastBrainModel: null,
    projectArea: null,
    targetRef: null,
    actionMeaningKo: null,
    drives: {
      caffeineNeed: 32 + rng() * 36,
      fatigue: 18 + rng() * 28,
      socialNeed: 25 + rng() * 38,
      workIntensity: startBusy ? 72 + rng() * 22 : 42 + rng() * 28,
    },
  };
}

export function createInitialExecutiveAgents(seed = Date.now()): SimExecutiveAgent[] {
  const rng = createRng(seed);
  return EXEC_TRIUMVIRATE_BLUEPRINTS.map((bp, idx) => createAgentFromBlueprint(bp, idx, rng));
}

function getStandOrigin(agent: SimExecutiveAgent): UVPoint {
  if (agent.roomId === 'boardroom-suite' && agent.seatedInBoardroom) {
    return getAgentBoardroomSeat(agent).standUV;
  }
  if (agent.roomId === 'exec-suite' && agent.activity === 'SEATED') {
    return agent.bp.standUV;
  }
  return { u: agent.u, v: agent.v };
}

// Keep the route tied to the walkmask on which it was planned. A pack switch can
// replace the grid without replacing the actor, so replan before the next step.
const plans = new WeakMap<SimExecutiveAgent, { grid: WalkmaskNavGrid; destination: UVPoint }>();

function landing(room: RoomId): UVPoint {
  return room === 'exec-suite' ? EXEC_OUTSIDE_LANDING_UV : BOARDROOM_OUTSIDE_LANDING_UV;
}

function beginRoute(agent: SimExecutiveAgent, grids: MultiRoomNavGrids, target: RoomId, destination: UVPoint): boolean {
  const grid = grids[agent.roomId];
  const crossing = agent.roomId !== target;
  const path = findWalkmaskPath(grid, getStandOrigin(agent), crossing ? landing(agent.roomId) : destination);
  if (!path.length) return false;
  if (crossing) {
    // A blocked portal must not turn into a teleport from the nearest available floor tile.
    const exit = landing(agent.roomId);
    const entry = landing(target);
    if (!isGridCellWalkable(grid, exit.u, exit.v) || !isGridCellWalkable(grids[target], entry.u, entry.v)) return false;
    if (!findWalkmaskPath(grids[target], entry, destination).length) return false;
  }
  plans.set(agent, { grid, destination });
  agent.seatedInBoardroom = false;
  agent.targetRoomId = target;
  agent.u = path[0].u;
  agent.v = path[0].v;
  agent.path = path;
  agent.pathIdx = 0;
  agent.activity = 'WALKING';
  return true;
}

function stopAtObstacle(agent: SimExecutiveAgent): void {
  agent.activity = 'ACTIVITY';
  agent.phase = 'AT_TARGET';
  agent.intent = 'NONE';
  agent.timer = 3;
  agent.statusKo = '이동 경로 확인 중';
}

export function dispatchExecutiveAction(
  agent: SimExecutiveAgent,
  navInput: WalkmaskNavGrid | MultiRoomNavGrids,
  destUV: UVPoint,
  intent: AutonomousIntentKind,
  speech: string,
  statusKo: string,
  options: {
    carryingLaptop?: boolean;
    carryingCoffee?: boolean;
    targetRoomId?: RoomId;
    holdSec?: number;
    targetPeerId?: string | null;
    source?: HqAgentSourceKind;
  } = {}
): void {
  const grids = resolveNavGrids(navInput);
  const targetRoom: RoomId =
    options.targetRoomId ??
    (intent === 'MEETING_LAPTOP_OUT' || intent === 'BOARDROOM_COUNCIL' ? 'boardroom-suite' : 'exec-suite');

  const meeting = intent === 'MEETING_LAPTOP_OUT' || intent === 'BOARDROOM_COUNCIL';
  const destination = targetRoom === 'boardroom-suite' && meeting ? getAgentBoardroomSeat(agent).standUV : destUV;
  if (!beginRoute(agent, grids, targetRoom, destination)) return;
  const source: HqAgentSourceKind = options.source ?? 'staged';
  agent.targetPeerId = options.targetPeerId ?? null;
  if (typeof options.holdSec === 'number') {
    agent.boardroomHoldSec = options.holdSec;
  }

  agent.phase = 'GOING_TARGET';
  agent.intent = intent;
  agent.speech = null;
  agent.speechSource = source;
  agent.statusKo = statusKo;
  agent.statusSource = source;
  agent.carryingLaptop = Boolean(options.carryingLaptop || targetRoom === 'boardroom-suite');
  agent.carryingCoffee = Boolean(options.carryingCoffee);
  if (agent.carryingLaptop && isFixedDeskId(agent.bp.deskId)) {
    agent.deskState = 'nolaptop';
  }
}

export function returnExecutiveToDesk(
  agent: SimExecutiveAgent,
  navInput: WalkmaskNavGrid | MultiRoomNavGrids,
  speech: string | null,
  options: { carryingLaptop?: boolean; carryingCoffee?: boolean; source?: HqAgentSourceKind } = {}
): void {
  const grids = resolveNavGrids(navInput);
  const source: HqAgentSourceKind = options.source ?? 'staged';
  // Dynamic boardroom-resident agents (slots 4-6 with slotType === 'boardroom-seat') return to their boardroom seat!
  if (agent.bp.slotType === 'boardroom-seat') {
    const brSeat = getAgentBoardroomSeat(agent);
    if (!beginRoute(agent, grids, 'boardroom-suite', brSeat.standUV)) return;
    agent.phase = 'GOING_TARGET';
    agent.intent = 'BOARDROOM_COUNCIL';
    agent.boardroomHoldSec = 26;
    agent.speech = null;
    agent.speechSource = source;
    agent.carryingLaptop = true;
    agent.carryingCoffee = Boolean(options.carryingCoffee);
    agent.statusKo = '대회의실 워룸 복귀 중';
    agent.statusSource = source;
    return;
  }

  const execHomeUV =
    agent.bp.slotType === 'lounge-roam'
      ? EXEC_HUDDLE_SPOTS[agent.slotIndex % EXEC_HUDDLE_SPOTS.length] ?? agent.bp.standUV
      : agent.bp.standUV;
  if (!beginRoute(agent, grids, 'exec-suite', execHomeUV)) return;
  agent.phase = 'RETURNING';
  agent.speech = null;
  agent.speechSource = source;
  agent.carryingLaptop = Boolean(options.carryingLaptop || agent.roomId === 'boardroom-suite');
  agent.carryingCoffee = Boolean(options.carryingCoffee);
  agent.statusKo = agent.carryingCoffee
    ? '에스프레소 머그 챙겨 자리로 복귀 중'
    : agent.carryingLaptop
      ? `${agent.bp.laptopModelKo} 들고 임원실 복귀 중`
      : '자리로 복귀 중';
  agent.statusSource = source;
}

function chooseAutonomousBehavior(
  agent: SimExecutiveAgent,
  allAgents: readonly SimExecutiveAgent[],
  grids: MultiRoomNavGrids,
  env: AutonomousEnvContext,
  rng: () => number
): void {
  const busyWalkers = allAgents.filter((a) => a.activity !== 'SEATED' && !a.seatedInBoardroom).length;
  if (busyWalkers >= Math.max(3, allAgents.length)) {
    agent.timer = 3.5 + rng() * 4;
    return;
  }

  // 1. Weather & Sunlight Reactive Autonomous Curtain Control (silent)
  const harshWeather = env.weather === 'yellow_dust' || env.weather === 'thunderstorm';
  const lateNight = env.solarHour >= 21.0 || env.solarHour < 5.5;
  const pleasantDay = env.weather === 'clear' && env.solarHour >= 8.5 && env.solarHour <= 17.5;

  if (!env.curtainsClosed && (harshWeather || lateNight) && rng() < 0.45) {
    env.pushLog(agent.bp.nickname, `환경 감지(${env.weather}) → 창가 이동 후 커튼 자율 닫기`);
    dispatchExecutiveAction(agent, grids, EXEC_WINDOW_CURTAIN_SPOT_UV, 'CURTAIN_CLOSE', '', '창가 이동 · 커튼 자율 조절 중');
    return;
  }

  if (env.curtainsClosed && pleasantDay && rng() < 0.38) {
    env.pushLog(agent.bp.nickname, '맑은 채광 감지 → 커튼 자율 열기');
    dispatchExecutiveAction(agent, grids, EXEC_WINDOW_CURTAIN_SPOT_UV, 'CURTAIN_OPEN', '', '창가 이동 · 커튼 여는 중');
    return;
  }

  // 2. Silent organic free-will utility scoring (zero scripted peer chatter!)
  const scores: { kind: AutonomousIntentKind; score: number }[] = [
    { kind: 'FREE_ROAM', score: 56 + agent.drives.fatigue * 0.35 + rng() * 34 },
    { kind: 'ESPRESSO', score: agent.drives.caffeineNeed + (agent.hasCoffeeOnDesk ? -38 : 10) + rng() * 20 },
    { kind: 'MEETING_LAPTOP_OUT', score: 34 + (agent.drives.workIntensity > 70 ? 14 : 0) + rng() * 22 },
    { kind: 'WINDOW_GAZE', score: agent.drives.fatigue + (env.curtainsClosed ? -28 : 14) + rng() * 22 },
    { kind: 'TIDY_DESK', score: agent.deskState === 'busy' && !agent.hasCoffeeOnDesk ? 44 + rng() * 18 : 8 },
  ];
  scores.sort((a, b) => b.score - a.score);
  const top = scores[0].kind;

  if (top === 'FREE_ROAM') {
    const dest = sampleRandomWalkablePoint(grids['exec-suite'], rng, {
      minDistFrom: { u: agent.u, v: agent.v },
      minDist: 0.085,
      avoidExterior: true,
    });
    env.pushLog(agent.bp.nickname, `자유 산책 (${Math.round(dest.u * 100)}, ${Math.round(dest.v * 100)}) 이동`);
    dispatchExecutiveAction(
      agent,
      grids,
      dest,
      'FREE_ROAM',
      '',
      '임원실 자유 산책 · 사색 중',
      { holdSec: 5.5 + rng() * 6.0 }
    );
    return;
  }

  if (top === 'TIDY_DESK') {
    agent.deskState = 'clean';
    agent.deskProps.notebook = false;
    agent.deskProps.tablet = false;
    agent.deskProps.documents = false;
    agent.deskProps.headphones = false;
    agent.drives.workIntensity = Math.max(35, agent.drives.workIntensity - 25);
    agent.speech = null;
    agent.speechSource = 'staged';
    agent.statusKo = '책상 정돈 및 다음 준비 (연출)';
    agent.statusSource = 'staged';
    agent.timer = 11 + rng() * 9;
    env.pushLog(agent.bp.nickname, '업무 라운드 마무리 → 노트·서류·헤드폰 자율 정돈');
    return;
  }

  if (top === 'ESPRESSO') {
    env.pushLog(agent.bp.nickname, `카페인 욕구 ${Math.round(agent.drives.caffeineNeed)}% → 에스프레소 바 자율 이동`);
    dispatchExecutiveAction(
      agent,
      grids,
      EXEC_ESPRESSO_SPOT_UV,
      'ESPRESSO',
      '',
      '에스프레소 바 이동 중'
    );
    return;
  }

  if (top === 'MEETING_LAPTOP_OUT') {
    env.pushLog(agent.bp.nickname, `${agent.bp.laptopModelKo} 지참 → 자동문 통과 · 대회의실 이동`);
    dispatchExecutiveAction(
      agent,
      grids,
      getAgentBoardroomSeat(agent).standUV,
      'MEETING_LAPTOP_OUT',
      '',
      '개인 노트북 지참 · 대회의실 이동 중',
      { carryingLaptop: true, targetRoomId: 'boardroom-suite', holdSec: 9.5 + rng() * 5 }
    );
    return;
  }

  const windowDest = sampleRandomWalkablePoint(grids['exec-suite'], rng, {
    nearUV: EXEC_WINDOW_CURTAIN_SPOT_UV,
    maxRadius: 0.048,
    avoidExterior: true,
  });
  env.pushLog(agent.bp.nickname, `피로도 ${Math.round(agent.drives.fatigue)}% → 창가 리프레시`);
  dispatchExecutiveAction(
    agent,
    grids,
    windowDest,
    'WINDOW_GAZE',
    '',
    '창가 전망 보며 휴식 중'
  );
}

/**
 * Executes an independent per-agent LLM Brain decision (from `/agents/:agentId/think`)
 * into real silent free-will navigation, curtain/desk adjustments, coffee/window breaks, or deep desk focus.
 */
export function applyBrainDecisionToAgent(
  agent: SimExecutiveAgent,
  allAgents: readonly SimExecutiveAgent[],
  navInput: WalkmaskNavGrid | MultiRoomNavGrids,
  decision: ExternalBrainDecision,
  env: Pick<AutonomousEnvContext, 'pushLog'> & Partial<Pick<AutonomousEnvContext, 'curtainsClosed'>>,
  meta: { modelId?: string; rng?: () => number; source?: HqAgentSourceKind } = {}
): void {
  const grids = resolveNavGrids(navInput);
  const rng = meta.rng ?? Math.random;
  const source: HqAgentSourceKind = meta.source ?? 'self_reported';
  const thought = decision.thought?.trim() || null;
  const meaning = decision.meaningKo?.trim() || thought;
  if (thought) agent.lastBrainThought = thought;
  if (meaning) agent.actionMeaningKo = meaning;
  if (decision.projectArea) agent.projectArea = decision.projectArea.trim();
  if (decision.targetRef !== undefined) agent.targetRef = decision.targetRef?.trim() || null;
  if (meta.modelId) agent.lastBrainModel = meta.modelId;
  // Silent free will: never populate canvas speech bubbles
  agent.speech = null;
  agent.speechSource = source;
  agent.statusSource = source;

  const holdSec =
    typeof decision.holdSec === 'number' && Number.isFinite(decision.holdSec)
      ? Math.max(4.0, Math.min(20, decision.holdSec))
      : Math.max(4.5, Math.min(18, Number(decision.nextThinkSec) ? Number(decision.nextThinkSec) * 0.35 : 7.0));
  const nextTimerSec = Math.max(12, Math.min(38, Number(decision.nextThinkSec) || 20));

  const isBoardroomResident = agent.bp.slotType === 'boardroom-seat';

  if (decision.action === 'CURTAIN_TOGGLE') {
    const intent: AutonomousIntentKind = env.curtainsClosed ? 'CURTAIN_OPEN' : 'CURTAIN_CLOSE';
    dispatchExecutiveAction(
      agent,
      grids,
      isBoardroomResident ? BOARDROOM_WINDOW_CURTAIN_SPOT_UV : EXEC_WINDOW_CURTAIN_SPOT_UV,
      intent,
      '',
      thought ? thought.slice(0, 34) : intent === 'CURTAIN_OPEN' ? '자율 판단 · 창가 커튼 열기' : '자율 판단 · 창가 커튼 닫기',
      { targetRoomId: isBoardroomResident ? 'boardroom-suite' : 'exec-suite', holdSec: 2.4, source }
    );
    env.pushLog(agent.bp.nickname, `[자율 의지] ${thought || (intent === 'CURTAIN_OPEN' ? '커튼 열기 결정' : '커튼 닫기 결정')}`);
    return;
  }

  if (decision.action === 'TIDY_DESK') {
    if (isBoardroomResident && agent.roomId === 'boardroom-suite' && agent.seatedInBoardroom) {
      agent.statusKo = thought ? thought.slice(0, 34) : '대회의실 작업 노트 정돈 완료';
      agent.timer = nextTimerSec;
      env.pushLog(agent.bp.nickname, `[자율 의지] ${thought || '대회의실 자리 정돈 완료'}`);
      return;
    }
    if (agent.roomId === 'exec-suite' && agent.activity === 'SEATED') {
      agent.deskState = 'clean';
      agent.deskProps.notebook = false;
      agent.deskProps.tablet = false;
      agent.deskProps.documents = false;
      agent.deskProps.headphones = false;
      agent.drives.workIntensity = Math.max(38, agent.drives.workIntensity - 18);
      agent.statusKo = thought ? thought.slice(0, 34) : '책상 정돈 및 다음 집중 준비 중';
      agent.timer = nextTimerSec;
      env.pushLog(agent.bp.nickname, `[자율 의지] ${thought || '책상 정돈 완료'}`);
      return;
    }
    returnExecutiveToDesk(agent, grids, null, { source });
    agent.statusKo = thought ? thought.slice(0, 34) : '책상 정돈하러 자리 복귀 중';
    env.pushLog(agent.bp.nickname, `[자율 의지] ${thought || '책상 정돈을 위해 자리 복귀'}`);
    return;
  }

  if (decision.action === 'WORK_AT_DESK' || decision.action === 'WORK_FOCUS' || decision.action === 'RETURN_DESK') {
    if (isBoardroomResident && agent.roomId === 'boardroom-suite' && agent.seatedInBoardroom) {
      agent.statusKo = thought ? thought.slice(0, 34) : agent.bp.defaultStatusKo;
      agent.drives.workIntensity = Math.min(96, Math.max(68, agent.drives.workIntensity + 14));
      agent.timer = nextTimerSec;
      env.pushLog(agent.bp.nickname, `[자율 의지] ${thought || '대회의실 집중 작업 유지'}`);
      return;
    }
    if (agent.roomId === 'exec-suite' && agent.activity === 'SEATED') {
      agent.statusKo = thought ? thought.slice(0, 34) : `${agent.bp.laptopModelKo} 자율 집중 작업 중`;
      agent.drives.workIntensity = Math.min(96, Math.max(68, agent.drives.workIntensity + 14));
      if (isFixedDeskId(agent.bp.deskId)) {
        agent.deskState = 'busy';
      }
      agent.timer = nextTimerSec;
      env.pushLog(agent.bp.nickname, `[자율 의지] ${thought || '자리 집중 작업 유지'}`);
      return;
    }
    returnExecutiveToDesk(agent, grids, null, { source });
    if (thought) agent.statusKo = thought.slice(0, 34);
    env.pushLog(agent.bp.nickname, `[자율 의지] ${thought || '자리로 복귀'}`);
    return;
  }

  if (decision.action === 'BOARDROOM') {
    if (isBoardroomResident && agent.roomId === 'boardroom-suite' && agent.seatedInBoardroom) {
      agent.statusKo = thought ? thought.slice(0, 34) : agent.bp.defaultStatusKo;
      agent.timer = Math.max(nextTimerSec, holdSec + 8);
      env.pushLog(agent.bp.nickname, `[자율 의지] ${thought || '대회의실 근무 유지'}`);
      return;
    }
    dispatchExecutiveAction(
      agent,
      grids,
      getAgentBoardroomSeat(agent).standUV,
      'MEETING_LAPTOP_OUT',
      '',
      thought ? thought.slice(0, 34) : '대회의실 이동 중',
      { carryingLaptop: true, targetRoomId: 'boardroom-suite', holdSec: Math.max(10, holdSec + 4), source }
    );
    env.pushLog(agent.bp.nickname, `[자율 의지] ${thought || '대회의실로 이동'}`);
    return;
  }

  if (decision.action === 'ESPRESSO' || decision.action === 'COFFEE') {
    if (isBoardroomResident) {
      agent.statusKo = thought ? thought.slice(0, 34) : '대회의실 짧은 휴식 및 작업 정리 중';
      agent.timer = nextTimerSec;
      env.pushLog(agent.bp.nickname, `[자율 의지] ${thought || '대회의실 자리 휴식'}`);
      return;
    }
    dispatchExecutiveAction(
      agent,
      grids,
      EXEC_ESPRESSO_SPOT_UV,
      'ESPRESSO',
      '',
      thought ? thought.slice(0, 34) : '에스프레소 바 이동 중',
      { targetRoomId: 'exec-suite', holdSec: 3.6, source }
    );
    env.pushLog(agent.bp.nickname, `[자율 의지] ${thought || '에스프레소 바 이동'}`);
    return;
  }

  if (decision.action === 'WINDOW_GAZE' || decision.action === 'WINDOW') {
    const targetRoom: RoomId = isBoardroomResident ? 'boardroom-suite' : 'exec-suite';
    const dest = sampleRandomWalkablePoint(grids[targetRoom], rng, {
      nearUV: isBoardroomResident ? BOARDROOM_WINDOW_CURTAIN_SPOT_UV : EXEC_WINDOW_CURTAIN_SPOT_UV,
      maxRadius: 0.052,
      avoidExterior: true,
    });
    dispatchExecutiveAction(
      agent,
      grids,
      dest,
      'WINDOW_GAZE',
      '',
      thought ? thought.slice(0, 34) : '창가에서 생각 정리 중',
      { targetRoomId: targetRoom, holdSec, source }
    );
    env.pushLog(agent.bp.nickname, `[자율 의지] ${thought || '창가 리프레시'}`);
    return;
  }

  if (decision.action === 'REPLY_PEER') {
    agent.statusKo = thought ? thought.slice(0, 34) : '업무 조율 중';
    agent.timer = Math.max(agent.timer, 8.0);
    env.pushLog(agent.bp.nickname, `[자율 의지] ${thought || '업무 맥락 반영'}`);
    return;
  }

  // Default / FREE_ROAM (also silently absorbs any legacy APPROACH_PEER):
  // Unrestricted floor movement inside the agent's home room!
  const roamRoom: RoomId = isBoardroomResident ? 'boardroom-suite' : 'exec-suite';
  const rawZone = decision.targetZone;
  const knownZone =
    !isBoardroomResident && rawZone && rawZone in EXEC_FREE_ROAM_ZONES
      ? (rawZone as Exclude<FreeRoamZoneId, 'random'>)
      : null;
  const anchor = knownZone ? EXEC_FREE_ROAM_ZONES[knownZone] : undefined;
  const customFreeUV =
    typeof decision.freeU === 'number' &&
    typeof decision.freeV === 'number' &&
    isGridCellWalkable(grids[roamRoom], decision.freeU, decision.freeV)
      ? { u: decision.freeU, v: decision.freeV }
      : typeof decision.freeU === 'number' && typeof decision.freeV === 'number'
        ? findNearestWalkableNear(grids[roamRoom], { u: decision.freeU, v: decision.freeV }, 0.06, rng)
        : null;
  const dest =
    customFreeUV ??
    sampleRandomWalkablePoint(grids[roamRoom], rng, {
      nearUV: anchor,
      maxRadius: anchor ? 0.072 : undefined,
      minDistFrom: { u: agent.u, v: agent.v },
      minDist: 0.07,
      avoidExterior: true,
    });
  dispatchExecutiveAction(
    agent,
    grids,
    dest,
    'FREE_ROAM',
    '',
    thought ? thought.slice(0, 34) : isBoardroomResident ? '대회의실 동선 점검 중' : `임원실 자유 산책 (${knownZone ?? '오피스'})`,
    { targetRoomId: roamRoom, holdSec, source }
  );
  env.pushLog(
    agent.bp.nickname,
    `[자율 의지] ${thought || `자유 동선 이동 (${Math.round(dest.u * 100)}, ${Math.round(dest.v * 100)})`}`
  );
}

/**
 * Soft personal-space repulsion so freely-roaming agents sidestep each other
 * smoothly instead of walking through one another, while staying strictly inside the walkmask.
 */
function safeSidestep(agent: SimExecutiveAgent, grid: WalkmaskNavGrid, point: UVPoint): boolean {
  const next = agent.activity === 'WALKING' ? agent.path[agent.pathIdx] : null;
  return hasLineOfSight(grid, agent, point) && (!next || hasLineOfSight(grid, point, next));
}

function applyAgentSeparation(agents: SimExecutiveAgent[], grids: MultiRoomNavGrids, dt: number): void {
  const minDist = 0.046;
  const strength = Math.min(1, dt * 4.5);
  for (let i = 0; i < agents.length; i += 1) {
    const a = agents[i];
    if (a.activity === 'SEATED' || a.seatedInBoardroom) continue;
    for (let j = i + 1; j < agents.length; j += 1) {
      const b = agents[j];
      if (b.roomId !== a.roomId || b.activity === 'SEATED' || b.seatedInBoardroom) continue;
      const du = b.u - a.u;
      const dv = b.v - a.v;
      const dist = Math.hypot(du, dv);
      if (dist >= minDist || dist < 0.0005) continue;
      const push = (minDist - dist) * 0.5 * strength;
      const nx = du / dist;
      const ny = dv / dist;
      const grid = grids[a.roomId];
      const nextAU = a.u - nx * push;
      const nextAV = a.v - ny * push;
      const nextBU = b.u + nx * push;
      const nextBV = b.v + ny * push;
      if (safeSidestep(a, grid, { u: nextAU, v: nextAV })) {
        a.u = nextAU;
        a.v = nextAV;
      }
      if (safeSidestep(b, grid, { u: nextBU, v: nextBV })) {
        b.u = nextBU;
        b.v = nextBV;
      }
    }
  }
}

/** Keep the existing walking path until the board changes its destination. */
function followBoard(
  ag: SimExecutiveAgent, grids: MultiRoomNavGrids, env: AutonomousEnvContext,
  assignment: NonNullable<BoardOffice[string]>, dt: number, evening: boolean,
): boolean {
  const meeting = assignment.mode === 'meeting';
  const working = assignment.mode === 'work';
  const room = meeting ? 'boardroom-suite' : 'exec-suite';
  const arrived = meeting ? ag.seatedInBoardroom : ag.activity === 'SEATED' && ag.roomId === room;
  if (!arrived && env.reducedMotion) {
    const seat = meeting ? getAgentBoardroomSeat(ag).seatUV : ag.bp.seatUV;
    plans.delete(ag);
    Object.assign(ag, seat, {
      roomId: room, targetRoomId: room, seatedInBoardroom: meeting, path: [], pathIdx: 0,
      activity: meeting ? 'ACTIVITY' : 'SEATED', phase: meeting ? 'AT_TARGET' : 'IDLE',
      intent: meeting ? 'BOARDROOM_COUNCIL' : 'NONE', carryingCoffee: false, carryingLaptop: false,
    });
  } else if (!arrived) {
    const enRoute = ag.activity === 'WALKING' && ag.targetRoomId === room &&
      (meeting ? ag.intent === 'BOARDROOM_COUNCIL' : ag.phase === 'RETURNING');
    if (!enRoute && meeting) {
      dispatchExecutiveAction(ag, grids, getAgentBoardroomSeat(ag).standUV, 'BOARDROOM_COUNCIL', '', assignment.statusKo, { source: assignment.source });
    } else if (!enRoute) {
      returnExecutiveToDesk(ag, grids, null, { carryingLaptop: ag.carryingLaptop, source: assignment.source });
    }
    return ag.activity !== 'WALKING';
  }
  ag.speech = null;
  ag.speechSource = assignment.source;
  ag.statusKo = assignment.statusKo;
  ag.statusSource = assignment.source;
  ag.actionMeaningKo = assignment.statusKo;
  ag.drives.workIntensity = working ? 90 : 0;
  ag.deskState = meeting ? 'nolaptop' : working ? 'busy' : 'clean';
  ag.deskLampActive = !meeting && evening;
  if (working && !env.reducedMotion) ag.typingClock += dt * 5.2;
  else ag.typingClock = 0;
  return true;
}

export function stepExecutiveAutonomousLife(
  agents: SimExecutiveAgent[],
  navInput: WalkmaskNavGrid | MultiRoomNavGrids,
  dt: number,
  env: AutonomousEnvContext,
  rng: () => number = Math.random
): void {
  const grids = resolveNavGrids(navInput);
  const isEvening = env.solarHour >= 17.5 || env.solarHour < 6.5;

  for (const ag of agents) {
    const assignment = env.boardOffice?.[ag.bp.id];
    if (assignment && followBoard(ag, grids, env, assignment, dt, isEvening)) continue;
    if (ag.activity === 'SEATED' && ag.roomId === 'exec-suite') {
      ag.typingClock += dt * (ag.drives.workIntensity > 68 ? 5.2 : 2.3);
      ag.drives.caffeineNeed = Math.min(100, ag.drives.caffeineNeed + dt * 1.4);
      ag.drives.fatigue = Math.min(100, ag.drives.fatigue + dt * 1.1);
      ag.drives.socialNeed = Math.min(100, ag.drives.socialNeed + dt * 0.9);
      ag.deskLampActive = isEvening && isFixedDeskId(ag.bp.deskId);
      if (ag.deskProps.coffee) {
        ag.hasCoffeeOnDesk = true;
        ag.coffeeRemainingSec -= dt;
        ag.drives.caffeineNeed = Math.max(8, ag.drives.caffeineNeed - dt * 1.6);
        if (ag.coffeeRemainingSec <= 0) {
          ag.hasCoffeeOnDesk = false;
          ag.deskProps.coffee = false;
        }
      }
      if (isFixedDeskId(ag.bp.deskId) && ag.deskState === 'clean' && ag.drives.workIntensity > 66) {
        ag.deskState = 'busy';
      }
    } else if (ag.seatedInBoardroom) {
      ag.typingClock += dt * 4.4;
      ag.deskLampActive = false;
    } else {
      ag.deskLampActive = false;
    }

    if (ag.activity === 'WALKING') {
      const plan = plans.get(ag);
      if (plan && plan.grid !== grids[ag.roomId] && !beginRoute(ag, grids, ag.targetRoomId, plan.destination)) {
        stopAtObstacle(ag);
        continue;
      }
      if (!ag.path[ag.pathIdx]) {
        stopAtObstacle(ag);
        continue;
      }
      if (advanceWalk(ag, dt)) {
        if (ag.roomId !== ag.targetRoomId && plan) {
          const from = ag.roomId;
          const target = ag.targetRoomId;
          const entry = landing(target);
          const grid = grids[target];
          const next = findWalkmaskPath(grid, entry, plan.destination);
          if (!isGridCellWalkable(grid, entry.u, entry.v) || !next.length) {
            stopAtObstacle(ag);
            continue;
          }
          plans.set(ag, { grid, destination: plan.destination });
          ag.roomId = target;
          ag.u = entry.u;
          ag.v = entry.v;
          ag.path = next;
          ag.pathIdx = 0;
          ag.statusKo = target === 'boardroom-suite'
            ? '대회의실 자동문 통과 · 회의 좌석 착석 이동 중'
            : '임원실 자동문 통과 · 이동 중';
          env.onRoomTransfer?.(ag, from, target);
          continue;
        }
        plans.delete(ag);
        if (ag.phase === 'RETURNING') {
          const finishedIntent = ag.intent;
          ag.roomId = 'exec-suite';
          ag.seatedInBoardroom = false;
          if (ag.bp.slotType === 'lounge-roam') {
            ag.activity = 'ACTIVITY';
            ag.phase = 'AT_TARGET';
            ag.intent = 'NONE';
            ag.carryingCoffee = false;
            ag.carryingLaptop = false;
            ag.speech = null;
            ag.statusKo = ag.bp.defaultStatusKo;
            ag.timer = 9 + rng() * 8;
          } else {
            ag.u = ag.bp.seatUV.u;
            ag.v = ag.bp.seatUV.v;
            ag.activity = 'SEATED';
            ag.phase = 'IDLE';
            if (ag.carryingCoffee && isFixedDeskId(ag.bp.deskId)) {
              setExecutiveDeskProp(ag, 'coffee', true);
              ag.coffeeRemainingSec = 65;
              ag.deskState = 'busy';
              ag.drives.caffeineNeed = 12;
              env.pushLog(ag.bp.nickname, '에스프레소 머그 책상 배치 (실시간 소품 추가)');
            } else if (ag.carryingLaptop && isFixedDeskId(ag.bp.deskId)) {
              ag.deskState = ag.drives.workIntensity > 60 ? 'busy' : 'clean';
              ag.deskProps.notebook = true;
              env.pushLog(ag.bp.nickname, '회의 복귀 → 노트북 거치 및 회의 노트 펼침');
            } else if (finishedIntent === 'PEER_CHAT' && isFixedDeskId(ag.bp.deskId)) {
              ag.deskProps.notebook = true;
              ag.deskProps.tablet = true;
            }
            ag.carryingCoffee = false;
            ag.carryingLaptop = false;
            ag.intent = 'NONE';
            ag.speech = null;
            ag.speechSource = 'staged';
            ag.statusKo = '연출 · 자리 대기';
            ag.statusSource = 'staged';
            ag.timer = 8 + rng() * 10;
          }
        } else {
          // Arrived at target destination!
          ag.activity = 'ACTIVITY';
          ag.phase = 'AT_TARGET';
          if (ag.roomId === 'boardroom-suite' && (ag.intent === 'MEETING_LAPTOP_OUT' || ag.intent === 'BOARDROOM_COUNCIL')) {
            const seat = getAgentBoardroomSeat(ag);
            ag.u = seat.seatUV.u;
            ag.v = seat.seatUV.v;
            ag.seatedInBoardroom = true;
            // Placed personal laptop onto the travertine conference table!
            ag.carryingLaptop = false;
            ag.speech = null;
            ag.speechSource = 'staged';
            ag.statusKo = '대회의실 착석 (연출)';
            ag.statusSource = 'staged';
            ag.timer = ag.boardroomHoldSec;
            env.pushLog(ag.bp.nickname, '대회의실 착석 · 개인 노트북 거치 및 OLED 스크린 활성화');
          } else if (ag.intent === 'CURTAIN_CLOSE') {
            env.setCurtainsClosed(true);
            ag.speech = null;
            ag.speechSource = 'staged';
            ag.statusKo = '커튼 닫기 완료';
            ag.statusSource = 'staged';
            ag.timer = 2.0;
          } else if (ag.intent === 'CURTAIN_OPEN') {
            env.setCurtainsClosed(false);
            ag.speech = null;
            ag.speechSource = 'staged';
            ag.statusKo = '커튼 열기 완료';
            ag.statusSource = 'staged';
            ag.timer = 2.0;
          } else if (ag.intent === 'ESPRESSO') {
            ag.speech = null;
            ag.speechSource = 'staged';
            ag.statusKo = '에스프레소 추출 중';
            ag.statusSource = 'staged';
            ag.carryingCoffee = true;
            ag.timer = 3.2;
          } else if (ag.intent === 'FREE_ROAM') {
            ag.speech = null;
            ag.drives.fatigue = Math.max(8, ag.drives.fatigue - 16);
            ag.timer = Math.max(4.2, Math.min(12.0, ag.boardroomHoldSec || 6.0));
          } else if (ag.intent === 'WINDOW_GAZE') {
            ag.speech = null;
            ag.drives.fatigue = 12;
            ag.timer = Math.max(4.0, Math.min(10.0, ag.boardroomHoldSec || 4.8));
          } else {
            ag.speech = null;
            ag.timer = 4.2;
          }
        }
      }
    } else if (ag.activity === 'ACTIVITY') {
      ag.timer -= dt;
      if (ag.timer <= 0) {
        if (ag.bp.slotType === 'boardroom-seat' && ag.roomId === 'boardroom-suite' && ag.seatedInBoardroom) {
          // Boardroom-resident staff stay stationed in the Grand Boardroom war room
          ag.timer = 22 + rng() * 14;
          ag.speech = null;
          continue;
        }
        if (ag.bp.slotType === 'lounge-roam' && ag.roomId === 'exec-suite' && ag.intent === 'NONE') {
          chooseAutonomousBehavior(ag, agents, grids, env, rng);
          continue;
        }
        // Organic free-roam chaining: 45% of the time stroll directly to another spot instead of snapping back to desk!
        if (ag.intent === 'FREE_ROAM' && ag.roomId === 'exec-suite' && rng() < 0.45) {
          chooseAutonomousBehavior(ag, agents, grids, env, rng);
          continue;
        }
        const carryCoffee = ag.intent === 'ESPRESSO';
        const fromBoardroom = ag.roomId === 'boardroom-suite';
        const carryLaptop = fromBoardroom || ag.intent === 'MEETING_LAPTOP_OUT' || ag.intent === 'BOARDROOM_COUNCIL';
        returnExecutiveToDesk(
          ag,
          grids,
          null,
          { carryingCoffee: carryCoffee, carryingLaptop: carryLaptop }
        );
      }
    } else {
      // SEATED in exec-suite: count down to next autonomous decision
      ag.timer -= dt;
      if (ag.timer <= 0) {
        const needsCurtainReaction =
          !env.curtainsClosed && (env.weather === 'yellow_dust' || env.weather === 'thunderstorm');
        if (!needsCurtainReaction && rng() < 0.32) {
          const goIntense = ag.drives.workIntensity <= 65;
          ag.drives.workIntensity = goIntense ? 78 + rng() * 20 : 40 + rng() * 20;
          if (isFixedDeskId(ag.bp.deskId)) {
            ag.deskState = goIntense ? 'busy' : 'clean';
            if (goIntense) {
              if (ag.bp.id === 'exec-cto') ag.deskProps.headphones = true;
              else if (ag.bp.id === 'exec-aro') ag.deskProps.tablet = true;
              else ag.deskProps.notebook = true;
            }
          }
          ag.speech = null;
          ag.speechSource = 'staged';
          ag.statusKo = '연출 · 자리 대기';
          ag.statusSource = 'staged';
          ag.timer = 11 + rng() * 9;
        } else {
          chooseAutonomousBehavior(ag, agents, grids, env, rng);
        }
      }
    }
  }

  // Smooth personal-space separation for walking/standing agents
  applyAgentSeparation(agents, grids, dt);
}

export function triggerHuddleAll(
  agents: SimExecutiveAgent[],
  navInput: WalkmaskNavGrid | MultiRoomNavGrids,
  pushLog: (nick: string, reason: string) => void
): void {
  const grids = resolveNavGrids(navInput);
  const execSuiteAgents = agents.filter((ag) => ag.bp.slotType !== 'boardroom-seat');
  execSuiteAgents.forEach((ag, i) => {
    if (ag.roomId === 'boardroom-suite') {
      returnExecutiveToDesk(ag, grids, null, { carryingLaptop: true });
      return;
    }
    dispatchExecutiveAction(
      ag,
      grids,
      EXEC_HUDDLE_SPOTS[i % EXEC_HUDDLE_SPOTS.length] ?? EXEC_HUDDLE_SPOTS[0],
      'HUDDLE',
      '',
      `전원(${execSuiteAgents.length}명) 스탠드업 허들 진행 중`,
      { targetRoomId: 'exec-suite' }
    );
  });
  pushLog(agents[0]?.bp.nickname ?? 'Anchor', `임원실 ${execSuiteAgents.length}명 중앙 스탠드업 허들 소집`);
}

export function triggerBoardroomCouncilAll(
  agents: SimExecutiveAgent[],
  navInput: WalkmaskNavGrid | MultiRoomNavGrids,
  pushLog: (nick: string, reason: string) => void
): void {
  const grids = resolveNavGrids(navInput);
  agents.forEach((ag) => {
    if (ag.roomId === 'boardroom-suite' && ag.seatedInBoardroom) {
      ag.timer = 18;
      ag.speech = null;
      return;
    }
    dispatchExecutiveAction(
      ag,
      grids,
      getAgentBoardroomSeat(ag).standUV,
      'BOARDROOM_COUNCIL',
      '',
      '개인 노트북 지참 · 대회의실 임원 회의 소집 이동 중',
      { carryingLaptop: true, targetRoomId: 'boardroom-suite', holdSec: 18 }
    );
  });
  pushLog(agents[0]?.bp.nickname ?? 'Anchor', '전 에이전트 대회의실 소집 → 개인 노트북 지참 후 자동문 통과');
}

export function recallAllToExecSuite(
  agents: SimExecutiveAgent[],
  navInput: WalkmaskNavGrid | MultiRoomNavGrids,
  pushLog: (nick: string, reason: string) => void
): void {
  const grids = resolveNavGrids(navInput);
  let moved = 0;
  for (const ag of agents) {
    if (ag.bp.slotType === 'boardroom-seat') continue;
    if (ag.roomId === 'boardroom-suite' || ag.targetRoomId === 'boardroom-suite') {
      returnExecutiveToDesk(ag, grids, null, { carryingLaptop: true });
      moved += 1;
    }
  }
  if (moved > 0) {
    pushLog(agents[0]?.bp.nickname ?? 'Anchor', `대회의실 회의 종료 → ${moved}명 임원실 복귀 지시`);
  }
}

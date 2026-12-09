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

import {
  BOARDROOM_OUTSIDE_LANDING_UV,
  resolveBoardroomSeat,
  buildBoardroomWalkmaskGrid,
  type RoomId,
} from './boardroomSceneData.ts';
import {
  EXEC_ESPRESSO_SPOT_UV,
  EXEC_HUDDLE_SPOTS,
  EXEC_OUTSIDE_LANDING_UV,
  EXEC_TRIUMVIRATE_BLUEPRINTS,
  EXEC_WINDOW_CURTAIN_SPOT_UV,
  findWalkmaskPath,
  isFixedDeskId,
  type DeskPropId,
  type DeskPropState,
  type DeskVisualState,
  type ExecActorBlueprint,
  type UVPoint,
  type WalkmaskNavGrid,
} from './execSuiteSceneData.ts';

export type SliceWeatherKind = 'clear' | 'rain' | 'snow' | 'yellow_dust' | 'thunderstorm' | 'fog';

export type MultiRoomNavGrids = Record<RoomId, WalkmaskNavGrid>;

export type AutonomousIntentKind =
  | 'NONE'
  | 'ESPRESSO'
  | 'MEETING_LAPTOP_OUT'
  | 'BOARDROOM_COUNCIL'
  | 'CURTAIN_CLOSE'
  | 'CURTAIN_OPEN'
  | 'WINDOW_GAZE'
  | 'PEER_CHAT'
  | 'HUDDLE'
  | 'TIDY_DESK';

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
  statusKo: string;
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
  drives: ExecutiveDrives;
}

export interface AutonomousEnvContext {
  readonly weather: SliceWeatherKind;
  readonly solarHour: number; // 0..24
  readonly curtainsClosed: boolean;
  readonly setCurtainsClosed: (closed: boolean) => void;
  readonly pushLog: (actorNickname: string, reasonKo: string) => void;
  readonly onRoomTransfer?: (agent: SimExecutiveAgent, fromRoom: RoomId, toRoom: RoomId) => void;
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

function getAgentBoardroomSeat(agent: SimExecutiveAgent) {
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
    timer: isBoardroomResident ? 24 + idx * 4 : 4.5 + idx * 3.8 + rng() * 3.5,
    speech: null,
    statusKo: isBoardroomResident || isLoungeRoamer ? bp.defaultStatusKo : startBusy ? `${bp.laptopModelKo} 집중 작업 중` : bp.defaultStatusKo,
    carryingLaptop: false,
    carryingCoffee: false,
    deskState: isFixedDeskId(bp.deskId) ? (startBusy ? 'busy' : 'clean') : 'clean',
    deskProps: initialProps,
    hasCoffeeOnDesk: initialProps.coffee,
    coffeeRemainingSec: initialProps.coffee ? 50 + rng() * 30 : 0,
    deskLampActive: false,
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

export function dispatchExecutiveAction(
  agent: SimExecutiveAgent,
  navInput: WalkmaskNavGrid | MultiRoomNavGrids,
  destUV: UVPoint,
  intent: AutonomousIntentKind,
  speech: string,
  statusKo: string,
  options: { carryingLaptop?: boolean; carryingCoffee?: boolean; targetRoomId?: RoomId; holdSec?: number } = {}
): void {
  const grids = resolveNavGrids(navInput);
  const targetRoom: RoomId =
    options.targetRoomId ??
    (intent === 'MEETING_LAPTOP_OUT' || intent === 'BOARDROOM_COUNCIL' ? 'boardroom-suite' : 'exec-suite');

  const startUV = getStandOrigin(agent);
  agent.seatedInBoardroom = false;
  agent.targetRoomId = targetRoom;
  if (typeof options.holdSec === 'number') {
    agent.boardroomHoldSec = options.holdSec;
  }

  // If moving across rooms, first route to current room's exterior door landing!
  const effectiveDest =
    agent.roomId !== targetRoom
      ? agent.roomId === 'exec-suite'
        ? EXEC_OUTSIDE_LANDING_UV
        : BOARDROOM_OUTSIDE_LANDING_UV
      : targetRoom === 'boardroom-suite'
        ? getAgentBoardroomSeat(agent).standUV
        : destUV;

  const route = findWalkmaskPath(grids[agent.roomId], startUV, effectiveDest);
  agent.u = startUV.u;
  agent.v = startUV.v;
  agent.path = route;
  agent.pathIdx = 0;
  agent.activity = 'WALKING';
  agent.phase = 'GOING_TARGET';
  agent.intent = intent;
  agent.speech = speech;
  agent.statusKo = statusKo;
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
  options: { carryingLaptop?: boolean; carryingCoffee?: boolean } = {}
): void {
  const grids = resolveNavGrids(navInput);
  const startUV = getStandOrigin(agent);

  // Dynamic boardroom-resident agents (slots 4-6 with slotType === 'boardroom-seat') return to their boardroom seat!
  if (agent.bp.slotType === 'boardroom-seat') {
    const brSeat = getAgentBoardroomSeat(agent);
    agent.seatedInBoardroom = false;
    agent.targetRoomId = 'boardroom-suite';
    agent.u = startUV.u;
    agent.v = startUV.v;
    const firstLegDest = agent.roomId === 'exec-suite' ? EXEC_OUTSIDE_LANDING_UV : brSeat.standUV;
    agent.path = findWalkmaskPath(grids[agent.roomId], startUV, firstLegDest);
    agent.pathIdx = 0;
    agent.activity = 'WALKING';
    agent.phase = 'GOING_TARGET';
    agent.intent = 'BOARDROOM_COUNCIL';
    agent.boardroomHoldSec = 26;
    agent.speech = speech ?? '대회의실 워룸 자리로 복귀합니다.';
    agent.carryingLaptop = true;
    agent.carryingCoffee = Boolean(options.carryingCoffee);
    agent.statusKo = '대회의실 워룸 복귀 중';
    return;
  }

  agent.seatedInBoardroom = false;
  agent.targetRoomId = 'exec-suite';
  agent.u = startUV.u;
  agent.v = startUV.v;

  // If currently in Boardroom, walk out through Boardroom's automatic sliding door first!
  const execHomeUV =
    agent.bp.slotType === 'lounge-roam'
      ? EXEC_HUDDLE_SPOTS[agent.slotIndex % EXEC_HUDDLE_SPOTS.length] ?? agent.bp.standUV
      : agent.bp.standUV;
  const firstLegDest = agent.roomId === 'boardroom-suite' ? BOARDROOM_OUTSIDE_LANDING_UV : execHomeUV;
  const route = findWalkmaskPath(grids[agent.roomId], startUV, firstLegDest);
  agent.path = route;
  agent.pathIdx = 0;
  agent.activity = 'WALKING';
  agent.phase = 'RETURNING';
  agent.speech = speech;
  agent.carryingLaptop = Boolean(options.carryingLaptop || agent.roomId === 'boardroom-suite');
  agent.carryingCoffee = Boolean(options.carryingCoffee);
  agent.statusKo = agent.carryingCoffee
    ? '에스프레소 머그 챙겨 자리로 복귀 중'
    : agent.carryingLaptop
      ? `${agent.bp.laptopModelKo} 들고 임원실 복귀 중`
      : '자리로 복귀 중';
}

function chooseAutonomousBehavior(
  agent: SimExecutiveAgent,
  allAgents: readonly SimExecutiveAgent[],
  grids: MultiRoomNavGrids,
  env: AutonomousEnvContext,
  rng: () => number
): void {
  const busyWalkers = allAgents.filter((a) => a.activity !== 'SEATED' && !a.seatedInBoardroom).length;
  if (busyWalkers >= 2) {
    agent.timer = 4 + rng() * 5;
    return;
  }

  // 1. Weather & Sunlight Reactive Autonomous Curtain Control!
  const harshWeather = env.weather === 'yellow_dust' || env.weather === 'thunderstorm';
  const lateNight = env.solarHour >= 21.0 || env.solarHour < 5.5;
  const pleasantDay = env.weather === 'clear' && env.solarHour >= 8.5 && env.solarHour <= 17.5;

  if (!env.curtainsClosed && (harshWeather || lateNight) && rng() < 0.62) {
    const msg =
      env.weather === 'yellow_dust'
        ? '황사가 심해지네요. 창문 커튼 닫아둘게요.'
        : env.weather === 'thunderstorm'
          ? '번개가 세게 치네요, 커튼 좀 칠게요.'
          : '밤이 늦었네요. 커튼을 닫아두겠습니다.';
    env.pushLog(agent.bp.nickname, `환경 감지(${env.weather}) → 창가 이동 후 커튼 자율 닫기`);
    dispatchExecutiveAction(agent, grids, EXEC_WINDOW_CURTAIN_SPOT_UV, 'CURTAIN_CLOSE', msg, '창가 이동 · 커튼 자율 조절 중');
    return;
  }

  if (env.curtainsClosed && pleasantDay && rng() < 0.45) {
    env.pushLog(agent.bp.nickname, '맑은 채광 감지 → 커튼 자율 열기');
    dispatchExecutiveAction(
      agent,
      grids,
      EXEC_WINDOW_CURTAIN_SPOT_UV,
      'CURTAIN_OPEN',
      '햇살이 좋네요, 커튼 좀 열어둘게요.',
      '창가 이동 · 커튼 여는 중'
    );
    return;
  }

  // 2. Utility scoring across human needs!
  const scores: { kind: AutonomousIntentKind; score: number }[] = [
    { kind: 'ESPRESSO', score: agent.drives.caffeineNeed + (agent.hasCoffeeOnDesk ? -35 : 15) + rng() * 18 },
    { kind: 'MEETING_LAPTOP_OUT', score: 44 + (agent.drives.workIntensity > 65 ? 18 : 0) + rng() * 24 },
    { kind: 'PEER_CHAT', score: agent.drives.socialNeed + rng() * 20 },
    { kind: 'WINDOW_GAZE', score: agent.drives.fatigue + (env.curtainsClosed ? -30 : 12) + rng() * 18 },
    { kind: 'TIDY_DESK', score: agent.deskState === 'busy' && !agent.hasCoffeeOnDesk ? 54 + rng() * 20 : 10 },
  ];
  scores.sort((a, b) => b.score - a.score);
  const top = scores[0].kind;

  if (top === 'TIDY_DESK') {
    agent.deskState = 'clean';
    agent.deskProps.notebook = false;
    agent.deskProps.tablet = false;
    agent.deskProps.documents = false;
    agent.deskProps.headphones = false;
    agent.drives.workIntensity = Math.max(35, agent.drives.workIntensity - 25);
    agent.speech = '책상 위 자료 깔끔하게 정돈했습니다.';
    agent.statusKo = '책상 정돈 및 다음 업무 준비 중';
    agent.timer = 7 + rng() * 7;
    env.pushLog(agent.bp.nickname, '업무 라운드 마무리 → 노트·서류·헤드폰 자율 정돈');
    return;
  }

  if (top === 'ESPRESSO') {
    const lines = [
      '카페인 보충하러 에스프레소 한 잔만요.',
      '따뜻한 라떼 한 잔 뽑고 올게요.',
      '집중력이 떨어지네요, 커피 한 잔 내려야겠어요.',
    ];
    env.pushLog(agent.bp.nickname, `카페인 욕구 ${Math.round(agent.drives.caffeineNeed)}% → 에스프레소 바 자율 이동`);
    dispatchExecutiveAction(
      agent,
      grids,
      EXEC_ESPRESSO_SPOT_UV,
      'ESPRESSO',
      lines[Math.floor(rng() * lines.length)],
      '에스프레소 바 이동 중'
    );
    return;
  }

  if (top === 'MEETING_LAPTOP_OUT') {
    const lines = [
      `${agent.bp.laptopModelKo.split(' ')[0]} 노트북 챙겨 대회의실 다녀오겠습니다.`,
      '대회의실 OLED 브리핑 준비하러 노트북 들고 이동합니다.',
      '노트북 챙겨서 대회의실 자료 검토하고 올게요.',
    ];
    env.pushLog(agent.bp.nickname, `${agent.bp.laptopModelKo} 지참 → 자동문 통과 · 대회의실 이동`);
    dispatchExecutiveAction(
      agent,
      grids,
      getAgentBoardroomSeat(agent).standUV,
      'MEETING_LAPTOP_OUT',
      lines[Math.floor(rng() * lines.length)],
      '개인 노트북 지참 · 대회의실 이동 중',
      { carryingLaptop: true, targetRoomId: 'boardroom-suite', holdSec: 8.5 + rng() * 4 }
    );
    return;
  }

  if (top === 'PEER_CHAT') {
    const peers = allAgents.filter(
      (p) => p.bp.id !== agent.bp.id && p.roomId === 'exec-suite' && p.activity === 'SEATED'
    );
    const peer = peers[Math.floor(rng() * peers.length)];
    if (peer) {
      env.pushLog(agent.bp.nickname, `소통 욕구 ${Math.round(agent.drives.socialNeed)}% → ${peer.bp.nickname} 책상 자율 방문`);
      dispatchExecutiveAction(
        agent,
        grids,
        peer.bp.visitUV,
        'PEER_CHAT',
        `${peer.bp.nickname}님, 방금 올라온 건 잠깐 얘기 나눌까요?`,
        `${peer.bp.nickname}님과 1:1 즉석 논의 중`
      );
      return;
    }
  }

  const weatherLine =
    env.weather === 'rain'
      ? '창밖 빗소리 들으니 머리 식히기 좋네요.'
      : env.weather === 'snow'
        ? '밖에 눈이 예쁘게 내리네요, 잠깐만 쉬었다 갈게요.'
        : env.solarHour >= 16.5 && env.solarHour <= 19.2
          ? '노을 빛이 임원실까지 들어오네요.'
          : '잠깐 창밖 보며 스트레칭 좀 할게요.';
  env.pushLog(agent.bp.nickname, `피로도 ${Math.round(agent.drives.fatigue)}% → 창가 리프레시`);
  dispatchExecutiveAction(
    agent,
    grids,
    EXEC_WINDOW_CURTAIN_SPOT_UV,
    'WINDOW_GAZE',
    weatherLine,
    '창가 전망 보며 휴식 중'
  );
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
      const pt = ag.path[ag.pathIdx];
      if (!pt) {
        ag.activity = ag.bp.slotType === 'lounge-roam' ? 'ACTIVITY' : 'SEATED';
        continue;
      }
      const du = pt.u - ag.u;
      const dv = pt.v - ag.v;
      const dist = Math.hypot(du, dv);
      const speed = 0.086; // Natural human stride across rooms
      if (Math.abs(du) > 0.001) {
        ag.facingLeft = du < 0;
      }
      const step = Math.min(dist, speed * dt);
      ag.strideDist += step;

      if (dist <= speed * dt) {
        ag.u = pt.u;
        ag.v = pt.v;
        ag.pathIdx += 1;
        if (ag.pathIdx >= ag.path.length) {
          // Cross-room portal handoff when exiting exec-suite -> entering boardroom-suite!
          if (ag.phase === 'GOING_TARGET' && ag.roomId === 'exec-suite' && ag.targetRoomId === 'boardroom-suite') {
            ag.roomId = 'boardroom-suite';
            ag.u = BOARDROOM_OUTSIDE_LANDING_UV.u;
            ag.v = BOARDROOM_OUTSIDE_LANDING_UV.v;
            const seatSpec = getAgentBoardroomSeat(ag);
            ag.path = findWalkmaskPath(grids['boardroom-suite'], BOARDROOM_OUTSIDE_LANDING_UV, seatSpec.standUV);
            ag.pathIdx = 0;
            ag.statusKo = '대회의실 자동문 통과 · 회의 좌석 착석 이동 중';
            env.onRoomTransfer?.(ag, 'exec-suite', 'boardroom-suite');
            continue;
          }

          // Cross-room portal handoff when exiting boardroom-suite -> returning to exec-suite!
          if (ag.phase === 'RETURNING' && ag.roomId === 'boardroom-suite' && ag.targetRoomId === 'exec-suite') {
            ag.roomId = 'exec-suite';
            ag.u = EXEC_OUTSIDE_LANDING_UV.u;
            ag.v = EXEC_OUTSIDE_LANDING_UV.v;
            const destInExec =
              ag.bp.slotType === 'lounge-roam'
                ? EXEC_HUDDLE_SPOTS[ag.slotIndex % EXEC_HUDDLE_SPOTS.length] ?? ag.bp.standUV
                : ag.bp.standUV;
            ag.path = findWalkmaskPath(grids['exec-suite'], EXEC_OUTSIDE_LANDING_UV, destInExec);
            ag.pathIdx = 0;
            ag.statusKo = `${ag.bp.laptopModelKo} 들고 임원실 자리 복귀 중`;
            env.onRoomTransfer?.(ag, 'boardroom-suite', 'exec-suite');
            continue;
          }

          if (ag.phase === 'RETURNING') {
            const finishedIntent = ag.intent;
            ag.roomId = 'exec-suite';
            ag.seatedInBoardroom = false;
            if (ag.bp.slotType === 'lounge-roam') {
              const loungeSpot = EXEC_HUDDLE_SPOTS[ag.slotIndex % EXEC_HUDDLE_SPOTS.length] ?? ag.bp.standUV;
              ag.u = loungeSpot.u;
              ag.v = loungeSpot.v;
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
              ag.statusKo =
                ag.deskState === 'busy'
                  ? `${ag.bp.laptopModelKo} 집중 작업 중`
                  : ag.bp.defaultStatusKo;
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
              ag.speech =
                ag.intent === 'BOARDROOM_COUNCIL'
                  ? ag.bp.id === 'exec-ceo'
                    ? 'OLED 대시보드 켰습니다. 전사 우선순위 의결하죠.'
                    : ag.bp.id === 'exec-aro'
                      ? '감사·품질 게이트 핵심 지표 화면에 공유했습니다.'
                      : ag.bp.id === 'exec-cto'
                        ? '아키텍처 로드맵 및 실시간 빌드 메트릭 띄웠습니다.'
                        : `${ag.bp.nickname} · 워룸 지표 모니터링 중입니다.`
                  : '대회의실 OLED 화면 보며 검토 진행 중입니다.';
              ag.statusKo =
                ag.bp.slotType === 'boardroom-seat'
                  ? ag.bp.defaultStatusKo
                  : '대회의실 착석 · OLED 스크린 브리핑 진행 중';
              ag.timer = ag.boardroomHoldSec;
              env.pushLog(ag.bp.nickname, '대회의실 착석 · 개인 노트북 거치 및 OLED 스크린 활성화');
            } else if (ag.intent === 'CURTAIN_CLOSE') {
              env.setCurtainsClosed(true);
              ag.speech = '커튼 깔끔하게 닫았습니다.';
              ag.timer = 2.0;
            } else if (ag.intent === 'CURTAIN_OPEN') {
              env.setCurtainsClosed(false);
              ag.speech = '커튼 열었더니 훨씬 환하네요.';
              ag.timer = 2.0;
            } else if (ag.intent === 'ESPRESSO') {
              ag.speech = '갓 내린 에스프레소 향 좋네요!';
              ag.carryingCoffee = true;
              ag.timer = 3.2;
            } else if (ag.intent === 'PEER_CHAT') {
              ag.drives.socialNeed = 10;
              ag.timer = 3.6;
            } else if (ag.intent === 'WINDOW_GAZE') {
              ag.drives.fatigue = 12;
              ag.timer = 3.8;
            } else {
              ag.timer = 4.0;
            }
          }
        }
      } else {
        ag.u += (du / dist) * speed * dt;
        ag.v += (dv / dist) * speed * dt;
      }
    } else if (ag.activity === 'ACTIVITY') {
      ag.timer -= dt;
      if (ag.timer <= 0) {
        if (ag.bp.slotType === 'boardroom-seat' && ag.roomId === 'boardroom-suite' && ag.seatedInBoardroom) {
          // Boardroom-resident agents mostly stay in war room, occasionally grabbing espresso in exec-suite
          if (rng() < 0.35) {
            dispatchExecutiveAction(
              ag,
              grids,
              EXEC_ESPRESSO_SPOT_UV,
              'ESPRESSO',
              '에스프레소 한 잔 뽑고 대회의실로 돌아올게요.',
              '에스프레소 바 이동 중',
              { targetRoomId: 'exec-suite', carryingLaptop: false }
            );
          } else {
            ag.timer = 20 + rng() * 14;
            ag.speech = null;
          }
          continue;
        }
        if (ag.bp.slotType === 'lounge-roam' && ag.roomId === 'exec-suite' && ag.intent === 'NONE') {
          chooseAutonomousBehavior(ag, agents, grids, env, rng);
          continue;
        }
        const carryCoffee = ag.intent === 'ESPRESSO';
        const fromBoardroom = ag.roomId === 'boardroom-suite';
        const carryLaptop = fromBoardroom || ag.intent === 'MEETING_LAPTOP_OUT' || ag.intent === 'BOARDROOM_COUNCIL';
        returnExecutiveToDesk(
          ag,
          grids,
          carryCoffee
            ? '커피 챙겨서 자리로 돌아갑니다.'
            : fromBoardroom
              ? '회의 마쳤습니다. 노트북 챙겨 임원실로 복귀합니다.'
              : null,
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
          ag.statusKo = goIntense ? `${ag.bp.laptopModelKo} 고속 집중 작업 중` : ag.bp.defaultStatusKo;
          ag.timer = 5 + rng() * 6;
        } else {
          chooseAutonomousBehavior(ag, agents, grids, env, rng);
        }
      }
    }
  }
}

export function triggerHuddleAll(
  agents: SimExecutiveAgent[],
  navInput: WalkmaskNavGrid | MultiRoomNavGrids,
  pushLog: (nick: string, reason: string) => void
): void {
  const grids = resolveNavGrids(navInput);
  const msgs = [
    '전원 긴급 동기화 시작합시다.',
    '품질 게이트 지표 공유드립니다.',
    '배포 파이프라인 현황 바로 보고하겠습니다.',
    '워룸 관제 지표 합류 보고드립니다.',
  ];
  agents.forEach((ag, i) => {
    if (ag.roomId === 'boardroom-suite') {
      returnExecutiveToDesk(ag, grids, '임원실 허들 합류하러 복귀합니다.', { carryingLaptop: true });
      return;
    }
    dispatchExecutiveAction(
      ag,
      grids,
      EXEC_HUDDLE_SPOTS[i % EXEC_HUDDLE_SPOTS.length] ?? EXEC_HUDDLE_SPOTS[0],
      'HUDDLE',
      msgs[i % msgs.length] ?? '합류하겠습니다.',
      `전원(${agents.length}명) 스탠드업 허들 진행 중`,
      { targetRoomId: 'exec-suite' }
    );
  });
  pushLog(agents[0]?.bp.nickname ?? 'Anchor', `임원·에이전트 ${agents.length}명 중앙 스탠드업 허들 소집`);
}

export function triggerBoardroomCouncilAll(
  agents: SimExecutiveAgent[],
  navInput: WalkmaskNavGrid | MultiRoomNavGrids,
  pushLog: (nick: string, reason: string) => void
): void {
  const grids = resolveNavGrids(navInput);
  const msgs = [
    '샴페인 실버 노트북 챙겼습니다. 대회의실로 이동하죠.',
    '스타라이트 노트북 챙겨 대회의실 합류합니다.',
    '스페이스 블랙 프로 챙겨서 OLED 브리핑 준비하겠습니다.',
    '워룸 브리핑 합류하겠습니다.',
  ];
  agents.forEach((ag, i) => {
    if (ag.roomId === 'boardroom-suite' && ag.seatedInBoardroom) {
      ag.timer = 18;
      ag.speech = '대회의실 좌석 준비 완료됐습니다.';
      return;
    }
    dispatchExecutiveAction(
      ag,
      grids,
      getAgentBoardroomSeat(ag).standUV,
      'BOARDROOM_COUNCIL',
      msgs[i % msgs.length] ?? '대회의실로 이동합니다.',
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
      returnExecutiveToDesk(ag, grids, '회의 종료! 노트북 챙겨 임원실로 돌아갑니다.', { carryingLaptop: true });
      moved += 1;
    }
  }
  if (moved > 0) {
    pushLog(agents[0]?.bp.nickname ?? 'Anchor', `대회의실 회의 종료 → ${moved}명 임원실 복귀 지시`);
  }
}

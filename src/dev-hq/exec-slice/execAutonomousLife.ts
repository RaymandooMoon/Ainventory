/**
 * Fully Autonomous Utility AI & Dynamic Daily Desk Engine for Executive Suite Vertical Slice.
 *
 * Drives emergent, unscripted human-like behavior without hardcoded fixed routines:
 * - Internal drives per executive: caffeineNeed, fatigue, socialNeed, workIntensity, deskClutter.
 * - Environmental awareness: reacts autonomously to live weather (yellow dust, rain, snow, storm),
 *   solar time-of-day, and curtain open/closed state (e.g., walks to window and closes curtains!).
 * - Dynamic daily desks: desks naturally transition between `clean` (tidy morning), `busy`
 *   (active binders, glowing laptop + dual monitor, steaming espresso mug), and `nolaptop`
 *   (when executive picks up their personal laptop to attend an outside meeting through the auto-door).
 */

import {
  EXEC_ESPRESSO_SPOT_UV,
  EXEC_HUDDLE_SPOTS,
  EXEC_OUTSIDE_LANDING_UV,
  EXEC_TRIUMVIRATE_BLUEPRINTS,
  EXEC_WINDOW_CURTAIN_SPOT_UV,
  findWalkmaskPath,
  type DeskVisualState,
  type ExecActorBlueprint,
  type ExecId,
  type UVPoint,
  type WalkmaskNavGrid,
} from './execSuiteSceneData.ts';

export type SliceWeatherKind = 'clear' | 'rain' | 'snow' | 'yellow_dust' | 'thunderstorm' | 'fog';

export type AutonomousIntentKind =
  | 'NONE'
  | 'ESPRESSO'
  | 'MEETING_LAPTOP_OUT'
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
  workIntensity: number; // 0..100 (high -> intense fast typing + busy desk)
}

export interface SimExecutiveAgent {
  readonly bp: ExecActorBlueprint;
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
  /** Dynamic daily desk state (evolves autonomously throughout the day!) */
  deskState: DeskVisualState;
  hasCoffeeOnDesk: boolean;
  coffeeRemainingSec: number;
  /** Individual desk lamp on/off (turns on automatically when seated after sunset) */
  deskLampActive: boolean;
  drives: ExecutiveDrives;
}

export interface AutonomousEnvContext {
  readonly weather: SliceWeatherKind;
  readonly solarHour: number; // 0..24
  readonly curtainsClosed: boolean;
  readonly setCurtainsClosed: (closed: boolean) => void;
  readonly pushLog: (actorNickname: string, reasonKo: string) => void;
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

export function createInitialExecutiveAgents(seed = Date.now()): SimExecutiveAgent[] {
  const rng = createRng(seed);
  // Real daily desks start with distinct organic morning/afternoon variation per executive!
  return EXEC_TRIUMVIRATE_BLUEPRINTS.map((bp, idx) => {
    const startBusy = idx === 2 ? true : rng() > 0.42; // Forge typically starts with dual-monitor coding active
    const startCoffee = startBusy && rng() > 0.35;
    return {
      bp,
      u: bp.seatUV.u,
      v: bp.seatUV.v,
      facingLeft: false,
      activity: 'SEATED',
      phase: 'IDLE',
      intent: 'NONE',
      path: [],
      pathIdx: 0,
      strideDist: 0,
      typingClock: idx * 1.3,
      timer: 4.5 + idx * 3.8 + rng() * 3.5,
      speech: null,
      statusKo: startBusy ? `${bp.laptopModelKo} 집중 작업 중` : bp.defaultStatusKo,
      carryingLaptop: false,
      carryingCoffee: false,
      deskState: startBusy ? 'busy' : 'clean',
      hasCoffeeOnDesk: startCoffee,
      coffeeRemainingSec: startCoffee ? 35 + rng() * 40 : 0,
      deskLampActive: false,
      drives: {
        caffeineNeed: 32 + rng() * 36,
        fatigue: 18 + rng() * 28,
        socialNeed: 25 + rng() * 38,
        workIntensity: startBusy ? 72 + rng() * 22 : 42 + rng() * 28,
      },
    };
  });
}

export function dispatchExecutiveAction(
  agent: SimExecutiveAgent,
  navGrid: WalkmaskNavGrid,
  destUV: UVPoint,
  intent: AutonomousIntentKind,
  speech: string,
  statusKo: string,
  options: { carryingLaptop?: boolean; carryingCoffee?: boolean } = {}
): void {
  const startUV = agent.activity === 'SEATED' ? agent.bp.standUV : { u: agent.u, v: agent.v };
  const route = findWalkmaskPath(navGrid, startUV, destUV);
  agent.u = startUV.u;
  agent.v = startUV.v;
  agent.path = route;
  agent.pathIdx = 0;
  agent.activity = 'WALKING';
  agent.phase = 'GOING_TARGET';
  agent.intent = intent;
  agent.speech = speech;
  agent.statusKo = statusKo;
  agent.carryingLaptop = Boolean(options.carryingLaptop);
  agent.carryingCoffee = Boolean(options.carryingCoffee);
  // Taking their personal laptop physically removes it from their desk mat!
  if (agent.carryingLaptop) {
    agent.deskState = 'nolaptop';
  }
}

export function returnExecutiveToDesk(
  agent: SimExecutiveAgent,
  navGrid: WalkmaskNavGrid,
  speech: string | null,
  options: { carryingLaptop?: boolean; carryingCoffee?: boolean } = {}
): void {
  const route = findWalkmaskPath(navGrid, { u: agent.u, v: agent.v }, agent.bp.standUV);
  agent.path = route;
  agent.pathIdx = 0;
  agent.activity = 'WALKING';
  agent.phase = 'RETURNING';
  agent.speech = speech;
  agent.carryingLaptop = Boolean(options.carryingLaptop);
  agent.carryingCoffee = Boolean(options.carryingCoffee);
  agent.statusKo = agent.carryingCoffee
    ? '에스프레소 머그 챙겨 자리로 복귀 중'
    : agent.carryingLaptop
      ? `${agent.bp.laptopModelKo} 들고 복귀 중`
      : '자리로 복귀 중';
}

function chooseAutonomousBehavior(
  agent: SimExecutiveAgent,
  allAgents: readonly SimExecutiveAgent[],
  navGrid: WalkmaskNavGrid,
  env: AutonomousEnvContext,
  rng: () => number
): void {
  const busyWalkers = allAgents.filter((a) => a.activity !== 'SEATED').length;
  // Keep room natural & uncrowded (max 2 walking at once autonomously)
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
    dispatchExecutiveAction(agent, navGrid, EXEC_WINDOW_CURTAIN_SPOT_UV, 'CURTAIN_CLOSE', msg, '창가 이동 · 커튼 자율 조절 중');
    return;
  }

  if (env.curtainsClosed && pleasantDay && rng() < 0.45) {
    env.pushLog(agent.bp.nickname, '맑은 채광 감지 → 커튼 자율 열기');
    dispatchExecutiveAction(
      agent,
      navGrid,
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
    { kind: 'MEETING_LAPTOP_OUT', score: 42 + (agent.drives.workIntensity > 65 ? 18 : 0) + rng() * 24 },
    { kind: 'PEER_CHAT', score: agent.drives.socialNeed + rng() * 20 },
    { kind: 'WINDOW_GAZE', score: agent.drives.fatigue + (env.curtainsClosed ? -30 : 12) + rng() * 18 },
    { kind: 'TIDY_DESK', score: agent.deskState === 'busy' && !agent.hasCoffeeOnDesk ? 54 + rng() * 20 : 10 },
  ];
  scores.sort((a, b) => b.score - a.score);
  const top = scores[0].kind;

  if (top === 'TIDY_DESK') {
    agent.deskState = 'clean';
    agent.drives.workIntensity = Math.max(35, agent.drives.workIntensity - 25);
    agent.speech = '오전 자료 정돈 좀 했습니다.';
    agent.statusKo = '책상 정돈 및 다음 업무 준비 중';
    agent.timer = 7 + rng() * 7;
    env.pushLog(agent.bp.nickname, '업무 라운드 마무리 → 책상 자율 정돈 (깔끔 모드)');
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
      navGrid,
      EXEC_ESPRESSO_SPOT_UV,
      'ESPRESSO',
      lines[Math.floor(rng() * lines.length)],
      '에스프레소 바 이동 중'
    );
    return;
  }

  if (top === 'MEETING_LAPTOP_OUT') {
    const lines = [
      `${agent.bp.laptopModelKo.split(' ')[0]} 노트북 챙겨 회의실 다녀오겠습니다.`,
      '외부 부서 리뷰 미팅 있어서 노트북 들고 나갑니다.',
      '노트북 챙겨서 잠깐 협업 다녀올게요.',
    ];
    env.pushLog(agent.bp.nickname, `${agent.bp.laptopModelKo} 지참 → 자동문 통과 외근/회의`);
    dispatchExecutiveAction(
      agent,
      navGrid,
      EXEC_OUTSIDE_LANDING_UV,
      'MEETING_LAPTOP_OUT',
      lines[Math.floor(rng() * lines.length)],
      '개인 노트북 지참 · 자동문 통과 회의 이동',
      { carryingLaptop: true }
    );
    return;
  }

  if (top === 'PEER_CHAT') {
    const peers = allAgents.filter((p) => p.bp.id !== agent.bp.id && p.activity === 'SEATED');
    const peer = peers[Math.floor(rng() * peers.length)];
    if (peer) {
      env.pushLog(agent.bp.nickname, `소통 욕구 ${Math.round(agent.drives.socialNeed)}% → ${peer.bp.nickname} 책상 자율 방문`);
      dispatchExecutiveAction(
        agent,
        navGrid,
        peer.bp.visitUV,
        'PEER_CHAT',
        `${peer.bp.nickname}님, 방금 올라온 건 잠깐 얘기 나눌까요?`,
        `${peer.bp.nickname}님과 1:1 즉석 논의 중`
      );
      return;
    }
  }

  // Fallback: Window Gaze / Stretch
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
    navGrid,
    EXEC_WINDOW_CURTAIN_SPOT_UV,
    'WINDOW_GAZE',
    weatherLine,
    '창가 전망 보며 휴식 중'
  );
}

export function stepExecutiveAutonomousLife(
  agents: SimExecutiveAgent[],
  navGrid: WalkmaskNavGrid,
  dt: number,
  env: AutonomousEnvContext,
  rng: () => number = Math.random
): void {
  const isEvening = env.solarHour >= 17.5 || env.solarHour < 6.5;

  for (const ag of agents) {
    // Organic drive evolution
    if (ag.activity === 'SEATED') {
      ag.typingClock += dt * (ag.drives.workIntensity > 68 ? 5.2 : 2.3);
      ag.drives.caffeineNeed = Math.min(100, ag.drives.caffeineNeed + dt * 1.4);
      ag.drives.fatigue = Math.min(100, ag.drives.fatigue + dt * 1.1);
      ag.drives.socialNeed = Math.min(100, ag.drives.socialNeed + dt * 0.9);
      ag.deskLampActive = isEvening;
      // Sip desk coffee gradually until mug finishes
      if (ag.hasCoffeeOnDesk) {
        ag.coffeeRemainingSec -= dt;
        ag.drives.caffeineNeed = Math.max(8, ag.drives.caffeineNeed - dt * 1.6);
        if (ag.coffeeRemainingSec <= 0) {
          ag.hasCoffeeOnDesk = false;
        }
      }
      // Autonomously escalate into busy sprint mode periodically!
      if (ag.deskState === 'clean' && ag.drives.workIntensity > 66) {
        ag.deskState = 'busy';
      }
    } else {
      ag.deskLampActive = false;
    }

    if (ag.activity === 'WALKING') {
      const pt = ag.path[ag.pathIdx];
      if (!pt) {
        ag.activity = 'SEATED';
        continue;
      }
      const du = pt.u - ag.u;
      const dv = pt.v - ag.v;
      const dist = Math.hypot(du, dv);
      const speed = 0.082; // Natural human walking pace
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
          if (ag.phase === 'RETURNING') {
            ag.u = ag.bp.seatUV.u;
            ag.v = ag.bp.seatUV.v;
            ag.activity = 'SEATED';
            ag.phase = 'IDLE';
            // Restore desk laptop & add coffee mug if returning with coffee!
            if (ag.carryingCoffee) {
              ag.hasCoffeeOnDesk = true;
              ag.coffeeRemainingSec = 55;
              ag.deskState = 'busy';
              ag.drives.caffeineNeed = 12;
            } else if (ag.carryingLaptop) {
              ag.deskState = ag.drives.workIntensity > 60 ? 'busy' : 'clean';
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
          } else {
            // Arrived at activity destination!
            ag.activity = 'ACTIVITY';
            ag.phase = 'AT_TARGET';
            if (ag.intent === 'CURTAIN_CLOSE') {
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
            } else if (ag.intent === 'MEETING_LAPTOP_OUT') {
              ag.speech = '회의실 미팅 완료! 임원실로 복귀합니다.';
              ag.timer = 2.8;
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
        const carryCoffee = ag.intent === 'ESPRESSO';
        const carryLaptop = ag.intent === 'MEETING_LAPTOP_OUT';
        returnExecutiveToDesk(
          ag,
          navGrid,
          carryCoffee ? '커피 챙겨서 자리로 돌아갑니다.' : carryLaptop ? '노트북 챙겨서 복귀 중입니다.' : null,
          { carryingCoffee: carryCoffee, carryingLaptop: carryLaptop }
        );
      }
    } else {
      // SEATED: count down to next autonomous decision
      ag.timer -= dt;
      if (ag.timer <= 0) {
        const needsCurtainReaction =
          !env.curtainsClosed && (env.weather === 'yellow_dust' || env.weather === 'thunderstorm');
        if (!needsCurtainReaction && rng() < 0.32) {
          ag.drives.workIntensity = ag.drives.workIntensity > 65 ? 40 + rng() * 20 : 75 + rng() * 22;
          ag.deskState = ag.drives.workIntensity > 65 ? 'busy' : 'clean';
          ag.statusKo =
            ag.drives.workIntensity > 65
              ? `${ag.bp.laptopModelKo} 고속 집중 작업 중`
              : ag.bp.defaultStatusKo;
          ag.timer = 5 + rng() * 6;
        } else {
          chooseAutonomousBehavior(ag, agents, navGrid, env, rng);
        }
      }
    }
  }
}

export function triggerHuddleAll(
  agents: SimExecutiveAgent[],
  navGrid: WalkmaskNavGrid,
  pushLog: (nick: string, reason: string) => void
): void {
  const msgs = [
    '임원 3인 긴급 동기화 시작합시다.',
    '품질 게이트 지표 공유드립니다.',
    '배포 파이프라인 현황 바로 보고하겠습니다.',
  ];
  agents.forEach((ag, i) => {
    dispatchExecutiveAction(
      ag,
      navGrid,
      EXEC_HUDDLE_SPOTS[i] ?? EXEC_HUDDLE_SPOTS[0],
      'HUDDLE',
      msgs[i] ?? '합류하겠습니다.',
      '임원 3인 스탠드업 허들 진행 중'
    );
  });
  pushLog('Anchor', '임원 3인 중앙 스탠드업 허들 소집');
}

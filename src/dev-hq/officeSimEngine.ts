/**
 * Deterministic 60FPS `Game Dev Story`-style Isometric Office Simulation Engine (`24x18` grid).
 * Zero `Math.random()` inside simulation steps — uses pure Mulberry32 PRNG for reproducible tests.
 */

import type {
  DevHqCameraZone,
  DevHqUnifiedLeader,
  IsoFacing,
  OfficeSimCamera,
  OfficeSimState,
  SimActor,
  SimLogEntry,
  SimPopup,
  SimPopupKind,
  TileCoord,
} from './devHqTypes';

export const GRID_COLS = 24;
export const GRID_ROWS = 18;
export const TILE_W = 64;
export const TILE_H = 32;
export const HALF_TILE_W = 32;
export const HALF_TILE_H = 16;

export function isDevHqPathname(pathname: string): boolean {
  const clean = String(pathname || '').trim();
  return (
    clean === '/dev' ||
    clean === '/dev/' ||
    clean === '/dev/index.html' ||
    /\/dev(?:\/|\/index\.html)?$/.test(clean)
  );
}

export interface OfficeRoomZone {
  id: string;
  labelKo: string;
  labelEn: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  floorTone: 'boardroom' | 'exec' | 'cto' | 'ceo' | 'aro' | 'lounge';
}

export const OFFICE_ROOMS: readonly OfficeRoomZone[] = [
  { id: 'COUNCIL_BOARDROOM', labelKo: '전사 대회의실 (18.0x)', labelEn: 'Grand Boardroom (18.0x)', x1: 1, y1: 1, x2: 7, y2: 4, floorTone: 'boardroom' },
  { id: 'EXECUTIVE_SUITE', labelKo: '삼권분립 임원실', labelEn: 'Triumvirate Lounge', x1: 1, y1: 5, x2: 7, y2: 7, floorTone: 'exec' },
  { id: 'STUDIO_CLIENT', labelKo: '디자인 · 클라이언트', labelEn: 'Design & Client Bay', x1: 10, y1: 1, x2: 15, y2: 4, floorTone: 'cto' },
  { id: 'ENGINE_CORE', labelKo: '3D 옷장 · 비전 스튜디오', labelEn: '3D Wardrobe & Vision', x1: 10, y1: 5, x2: 15, y2: 7, floorTone: 'cto' },
  { id: 'QC_LAB', labelKo: 'QC · 900+ 검증실', labelEn: 'QC Lab (900+ Checks)', x1: 18, y1: 1, x2: 22, y2: 3, floorTone: 'cto' },
  { id: 'SECURITY_CLOUD', labelKo: '보안 · 클라우드', labelEn: 'Security & Cloud', x1: 18, y1: 4, x2: 22, y2: 7, floorTone: 'cto' },
  { id: 'FINANCE_TREASURY', labelKo: '재무 · 자금실', labelEn: 'Finance & Treasury', x1: 1, y1: 10, x2: 7, y2: 12, floorTone: 'ceo' },
  { id: 'GROWTH_SALES', labelKo: '마케팅 · 세일즈', labelEn: 'Marketing & B2B Sales', x1: 1, y1: 13, x2: 7, y2: 16, floorTone: 'ceo' },
  { id: 'ARO_COACHING', labelKo: 'ARO 평가 · 인재실', labelEn: 'ARO Eval & Talent', x1: 10, y1: 10, x2: 15, y2: 13, floorTone: 'aro' },
  { id: 'ARO_AUDIT', labelKo: '내부통제 · 회의록감사실', labelEn: 'Internal Audit & Minutes', x1: 10, y1: 14, x2: 15, y2: 16, floorTone: 'aro' },
  { id: 'ESPRESSO_LOUNGE', labelKo: '에스프레소 · 트로피 라운지', labelEn: 'Espresso & Kudos Lounge', x1: 18, y1: 10, x2: 22, y2: 16, floorTone: 'lounge' },
] as const;

export const ESPRESSO_SLOTS: readonly TileCoord[] = [
  { tx: 20, ty: 11 },
  { tx: 20, ty: 12 },
  { tx: 19, ty: 14 },
  { tx: 20, ty: 15 },
];

export const BOARDROOM_SEATS: readonly TileCoord[] = [
  { tx: 3, ty: 1 },
  { tx: 4, ty: 1 },
  { tx: 5, ty: 1 },
  { tx: 6, ty: 1 },
  { tx: 6, ty: 2 },
  { tx: 6, ty: 3 },
  { tx: 6, ty: 4 },
  { tx: 5, ty: 4 },
  { tx: 4, ty: 4 },
  { tx: 3, ty: 4 },
  { tx: 2, ty: 4 },
  { tx: 2, ty: 3 },
  { tx: 2, ty: 2 },
  { tx: 2, ty: 1 },
  { tx: 1, ty: 2 },
  { tx: 7, ty: 2 },
];

const STATIC_PROP_TILES = new Set<string>([
  '3,2', '4,2', '5,2', '3,3', '4,3', '5,3', // Grand Boardroom circular table
  '10,6', '11,6', // 3D Wardrobe racks & mannequin stage
  '22,1', '22,4', '22,5', // Test LED rack & Cloud server towers
  '21,11', '21,12', '22,13', // Espresso bar & ARO Trophy cabinet
]);

export function stepRng(seed: number): { value: number; nextSeed: number } {
  const nextSeed = (seed + 0x6d2b79f5) >>> 0;
  let t = nextSeed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, nextSeed };
}

export function worldToScreen(
  tx: number,
  ty: number,
  tz: number,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number
): { sx: number; sy: number } {
  const isoX = (tx - ty) * HALF_TILE_W;
  const isoY = (tx + ty) * HALF_TILE_H - tz;
  return {
    sx: (isoX - camera.x) * camera.zoom + vpW * 0.5,
    sy: (isoY - camera.y) * camera.zoom + vpH * 0.16,
  };
}

export function screenToWorld(
  sx: number,
  sy: number,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number
): { fx: number; fy: number } {
  const u = (sx - vpW * 0.5) / camera.zoom + camera.x;
  const v = (sy - vpH * 0.16) / camera.zoom + camera.y;
  return {
    fx: (u / HALF_TILE_W + v / HALF_TILE_H) * 0.5,
    fy: (v / HALF_TILE_H - u / HALF_TILE_W) * 0.5,
  };
}

export function getCameraPresetForZone(zone: DevHqCameraZone, isMobile: boolean): {
  targetX: number;
  targetY: number;
  targetZoom: number;
} {
  const baseZoom = isMobile ? 0.52 : 0.74;
  if (zone === 'BOARDROOM') return { targetX: -36, targetY: 48, targetZoom: baseZoom * 1.48 };
  if (zone === 'CTO') return { targetX: 255, targetY: 165, targetZoom: baseZoom * 1.35 };
  if (zone === 'CEO') return { targetX: -220, targetY: 175, targetZoom: baseZoom * 1.35 };
  if (zone === 'ARO') return { targetX: 20, targetY: 270, targetZoom: baseZoom * 1.36 };
  return { targetX: isMobile ? 48 : 70, targetY: isMobile ? 70 : 88, targetZoom: baseZoom };
}

function tileKey(tx: number, ty: number): string {
  return `${tx},${ty}`;
}

function isCorridorTile(tx: number, ty: number): boolean {
  return ty === 8 || ty === 9 || tx === 8 || tx === 9 || tx === 16 || tx === 17;
}

export function findOfficePath(
  start: TileCoord,
  goal: TileCoord,
  blockedDesks: ReadonlySet<string>
): TileCoord[] {
  const sx = Math.round(start.tx);
  const sy = Math.round(start.ty);
  const gx = Math.round(goal.tx);
  const gy = Math.round(goal.ty);
  if (sx === gx && sy === gy) return [];

  const gScore = new Map<string, number>();
  const cameFrom = new Map<string, TileCoord>();
  const open: Array<{ tx: number; ty: number; f: number }> = [];

  const startKey = tileKey(sx, sy);
  gScore.set(startKey, 0);
  open.push({ tx: sx, ty: sy, f: Math.abs(gx - sx) + Math.abs(gy - sy) });

  const dirs: ReadonlyArray<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  while (open.length > 0) {
    open.sort((a, b) => a.f - b.f);
    const current = open.shift();
    if (!current) break;
    if (current.tx === gx && current.ty === gy) {
      const path: TileCoord[] = [];
      let cur: TileCoord | undefined = { tx: gx, ty: gy };
      while (cur && !(cur.tx === sx && cur.ty === sy)) {
        path.push(cur);
        cur = cameFrom.get(tileKey(cur.tx, cur.ty));
      }
      return path.reverse();
    }

    const curKey = tileKey(current.tx, current.ty);
    const curG = gScore.get(curKey) ?? 9999;

    for (const [dx, dy] of dirs) {
      const nx = current.tx + dx;
      const ny = current.ty + dy;
      if (nx < 1 || nx >= GRID_COLS - 1 || ny < 1 || ny >= GRID_ROWS - 1) continue;
      const nKey = tileKey(nx, ny);
      const isGoal = nx === gx && ny === gy;
      if (!isGoal && (STATIC_PROP_TILES.has(nKey) || blockedDesks.has(nKey))) continue;

      const stepCost = isCorridorTile(nx, ny) ? 1.0 : 1.24;
      const tentativeG = curG + stepCost;
      if (tentativeG < (gScore.get(nKey) ?? 99999)) {
        cameFrom.set(nKey, { tx: current.tx, ty: current.ty });
        gScore.set(nKey, tentativeG);
        const h = Math.abs(gx - nx) + Math.abs(gy - ny);
        open.push({ tx: nx, ty: ny, f: tentativeG + h });
      }
    }
  }

  return [{ tx: gx, ty: gy }];
}

function formatSimClock(elapsedSec: number): string {
  const totalMinutes = (9 * 60 + Math.floor(elapsedSec * 2)) % (24 * 60);
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function resolveFacingForStep(
  fromTx: number,
  fromTy: number,
  toTx: number,
  toTy: number,
  fallback: IsoFacing
): IsoFacing {
  const dx = toTx - fromTx;
  const dy = toTy - fromTy;
  if (dx === 0 && dy === 0) return fallback;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? 'SE' : 'NW';
  }
  return dy >= 0 ? 'SW' : 'NE';
}

export function createInitialOfficeSimState(
  leaders: DevHqUnifiedLeader[],
  initialSeed = 20261207
): OfficeSimState {
  let seed = initialSeed >>> 0;
  const actors: SimActor[] = leaders.map((leader, idx) => {
    const r1 = stepRng(seed);
    seed = r1.nextSeed;
    const r2 = stepRng(seed);
    seed = r2.nextSeed;
    const [sx, sy] = leader.character.seatTile;
    return {
      id: leader.id,
      leader,
      tx: sx,
      ty: sy,
      facing: leader.character.facing,
      state: 'TYPING_AT_DESK',
      subPhase: 'ACTIVE',
      path: [],
      pathIndex: 0,
      stepProgress: 0,
      speedTilesPerSec: 3.2,
      stateTimerSec: 0,
      workTickTimerSec: 1.0 + r1.value * 2.0,
      collabCooldownSec: 1.2 + idx * 0.7 + r2.value * 2.0,
      stamina: Math.max(68, leader.character.stats.staminaMax - Math.floor(idx * 1.3)),
      focus: Math.floor(25 + r1.value * 45),
      liveKudos: leader.kudosCount,
      targetPeerId: null,
      espressoSlotIndex: idx % ESPRESSO_SLOTS.length,
      bubbleTextKo: idx < 3 ? leader.character.workBubblesKo[0] ?? null : null,
      bubbleTextEn: idx < 3 ? leader.character.workBubblesEn[0] ?? null : null,
      bubbleTtlSec: idx < 3 ? 4.2 : 0,
      voteCastWeight: 0,
    };
  });

  const initialLogs: SimLogEntry[] = [
    {
      id: 1,
      timeLabel: '09:00',
      textKo: 'Aegis가 900+ 자동 품질 검증을 통과했습니다 (+TECH 15)',
      textEn: 'Aegis cleared 900+ automated verification checks (+TECH 15)',
      kind: 'TECH',
    },
    {
      id: 2,
      timeLabel: '09:02',
      textKo: 'Mirror(ARO)가 Prism에게 칭찬 +1을 수여했습니다 (+DESIGN 18)',
      textEn: 'Mirror (ARO) awarded Kudos +1 to Prism (+DESIGN 18)',
      kind: 'KUDOS',
    },
    {
      id: 3,
      timeLabel: '09:04',
      textKo: '대회의실 18.0x 삼권분립 정족수 대기 정상',
      textEn: 'Grand Boardroom 18.0x weighted quorum ready',
      kind: 'COUNCIL',
    },
  ];

  return {
    rngSeed: seed,
    elapsedSec: 0,
    speedMultiplier: 1,
    pointsTech: 908,
    pointsDesign: 142,
    pointsBiz: 118,
    pointsAudit: 98,
    moralePct: 99,
    actors,
    popups: [],
    logs: initialLogs,
    nextPopupId: 1,
    nextLogId: 4,
    boardVote: {
      active: false,
      topicKo: '제1호 가상 사옥 릴리즈 품질 및 원가 감찰 결의',
      topicEn: 'Virtual HQ Release Quality & Margin Guard Resolution',
      talliedWeight: 0,
      totalEligibleWeight: 18.0,
      nextVoterRank: 1,
      phase: 'IDLE',
      holdSec: 0,
    },
    autoBoardTimerSec: 52,
    aroPatrolTimerSec: 8,
  };
}

function buildBlockedDeskSet(actors: readonly SimActor[]): Set<string> {
  const blocked = new Set<string>();
  for (const a of actors) {
    blocked.add(tileKey(a.leader.character.deskTile[0], a.leader.character.deskTile[1]));
  }
  return blocked;
}

function pushLog(
  logs: SimLogEntry[],
  nextId: number,
  elapsedSec: number,
  textKo: string,
  textEn: string,
  kind: SimLogEntry['kind']
): { logs: SimLogEntry[]; nextLogId: number } {
  const entry: SimLogEntry = {
    id: nextId,
    timeLabel: formatSimClock(elapsedSec),
    textKo,
    textEn,
    kind,
  };
  return {
    logs: [...logs.slice(-14), entry],
    nextLogId: nextId + 1,
  };
}

export function conveneBoardVote(
  state: OfficeSimState,
  topicKo = '전사 분기 품질 · 공헌이익 기준선 합동 결의',
  topicEn = 'Company-Wide Quality & Contribution Margin Resolution'
): OfficeSimState {
  if (state.boardVote.active) return state;
  const blocked = buildBlockedDeskSet(state.actors);
  const nextActors = state.actors.map((actor, index) => {
    const targetSeat = BOARDROOM_SEATS[index % BOARDROOM_SEATS.length];
    const path = findOfficePath({ tx: actor.tx, ty: actor.ty }, targetSeat, blocked);
    return {
      ...actor,
      state: 'WALKING_TO_BOARDROOM' as const,
      subPhase: 'APPROACHING' as const,
      path,
      pathIndex: 0,
      stepProgress: 0,
      speedTilesPerSec: 3.9,
      voteCastWeight: 0,
      bubbleTextKo: index === 0 ? '대회의실 18.0x 표결 집결!' : actor.bubbleTextKo,
      bubbleTextEn: index === 0 ? 'All 16 seats to Grand Boardroom!' : actor.bubbleTextEn,
      bubbleTtlSec: index === 0 ? 3.2 : actor.bubbleTtlSec,
    };
  });

  const logUpdate = pushLog(
    state.logs,
    state.nextLogId,
    state.elapsedSec,
    `대회의실 18.0x 표결 소집: ${topicKo}`,
    `Grand Boardroom 18.0x summoned: ${topicEn}`,
    'COUNCIL'
  );

  return {
    ...state,
    actors: nextActors,
    logs: logUpdate.logs,
    nextLogId: logUpdate.nextLogId,
    boardVote: {
      active: true,
      topicKo,
      topicEn,
      talliedWeight: 0,
      totalEligibleWeight: 18.0,
      nextVoterRank: 1,
      phase: 'GATHERING',
      holdSec: 0,
    },
  };
}

export function injectChairmanDirective(state: OfficeSimState, directiveText: string): OfficeSimState {
  const clean = directiveText.trim().slice(0, 80);
  if (!clean) return state;
  const withLog = pushLog(
    state.logs,
    state.nextLogId,
    state.elapsedSec,
    `[의장 하달] ${clean}`,
    `[Chairman Directive] ${clean}`,
    'CHAIRMAN'
  );
  const nextActors = state.actors.map((a) =>
    a.id === 'exec-ceo'
      ? {
          ...a,
          bubbleTextKo: `의장 지시 수령: ${clean.slice(0, 20)}`,
          bubbleTextEn: `Chairman order received!`,
          bubbleTtlSec: 5.0,
        }
      : a
  );
  return conveneBoardVote(
    {
      ...state,
      actors: nextActors,
      logs: withLog.logs,
      nextLogId: withLog.nextLogId,
    },
    `의장 지시 집행 결의: ${clean.slice(0, 32)}`,
    `Chairman Directive Vote: ${clean.slice(0, 32)}`
  );
}

function advanceAlongPath(actor: SimActor, dtSec: number): { actor: SimActor; arrived: boolean } {
  if (actor.path.length === 0 || actor.pathIndex >= actor.path.length) {
    return { actor, arrived: true };
  }
  const target = actor.path[actor.pathIndex];
  const nextProgress = actor.stepProgress + dtSec * actor.speedTilesPerSec;
  if (nextProgress < 1) {
    const prevTile =
      actor.pathIndex === 0
        ? { tx: Math.round(actor.tx), ty: Math.round(actor.ty) }
        : actor.path[actor.pathIndex - 1];
    const tx = prevTile.tx + (target.tx - prevTile.tx) * nextProgress;
    const ty = prevTile.ty + (target.ty - prevTile.ty) * nextProgress;
    return {
      actor: {
        ...actor,
        tx,
        ty,
        stepProgress: nextProgress,
        facing: resolveFacingForStep(prevTile.tx, prevTile.ty, target.tx, target.ty, actor.facing),
      },
      arrived: false,
    };
  }

  const nextIdx = actor.pathIndex + 1;
  const arrived = nextIdx >= actor.path.length;
  return {
    actor: {
      ...actor,
      tx: target.tx,
      ty: target.ty,
      pathIndex: nextIdx,
      stepProgress: 0,
    },
    arrived,
  };
}

function pickPrimaryStatKind(actor: SimActor): { kind: SimPopupKind; delta: number } {
  const s = actor.leader.character.stats;
  if (s.audit >= s.tech && s.audit >= s.design && s.audit >= s.business) {
    return { kind: 'AUDIT', delta: Math.max(8, Math.round(s.audit / 7)) };
  }
  if (s.design >= s.tech && s.design >= s.business) {
    return { kind: 'DESIGN', delta: Math.max(9, Math.round(s.design / 6)) };
  }
  if (s.business >= s.tech) {
    return { kind: 'BIZ', delta: Math.max(8, Math.round(s.business / 7)) };
  }
  return { kind: 'TECH', delta: Math.max(10, Math.round(s.tech / 6)) };
}

export function stepOfficeSimulation(prevState: OfficeSimState, rawDtSec: number): OfficeSimState {
  if (prevState.speedMultiplier === 0) return prevState;
  const dtSec = Math.min(0.1, Math.max(0.001, rawDtSec)) * prevState.speedMultiplier;

  let seed = prevState.rngSeed;
  const elapsedSec = prevState.elapsedSec + dtSec;
  let pointsTech = prevState.pointsTech;
  let pointsDesign = prevState.pointsDesign;
  let pointsBiz = prevState.pointsBiz;
  let pointsAudit = prevState.pointsAudit;
  let nextPopupId = prevState.nextPopupId;
  const popups: SimPopup[] = prevState.popups
    .map((p) => ({ ...p, ageSec: p.ageSec + dtSec }))
    .filter((p) => p.ageSec < p.ttlSec);

  const emitPopup = (kind: SimPopupKind, label: string, tx: number, ty: number) => {
    popups.push({
      id: nextPopupId,
      kind,
      label,
      tx,
      ty,
      ageSec: 0,
      ttlSec: 1.35,
    });
    nextPopupId += 1;
  };

  let state = prevState;
  let autoBoardTimerSec = prevState.autoBoardTimerSec - dtSec;
  if (!state.boardVote.active && autoBoardTimerSec <= 0) {
    state = conveneBoardVote(state);
    autoBoardTimerSec = 68;
  }

  let logs = state.logs;
  let nextLogId = state.nextLogId;
  const blocked = buildBlockedDeskSet(state.actors);
  let boardVote = { ...state.boardVote };
  let aroPatrolTimerSec = state.aroPatrolTimerSec - dtSec;

  const updatedActors: SimActor[] = state.actors.map((rawActor): SimActor => {
    let actor: SimActor = {
      ...rawActor,
      bubbleTtlSec: Math.max(0, rawActor.bubbleTtlSec - dtSec),
      collabCooldownSec: Math.max(0, rawActor.collabCooldownSec - dtSec),
    };
    if (actor.bubbleTtlSec === 0) {
      actor = { ...actor, bubbleTextKo: null, bubbleTextEn: null };
    }

    if (actor.state === 'WALKING_TO_BOARDROOM') {
      const moved = advanceAlongPath(actor, dtSec);
      actor = moved.actor;
      if (moved.arrived) {
        actor = { ...actor, state: 'COUNCIL_VOTE', subPhase: 'ACTIVE', stateTimerSec: 0 };
      }
      return actor;
    }

    if (actor.state === 'COUNCIL_VOTE') {
      return actor;
    }

    if (actor.state === 'TYPING_AT_DESK' || actor.state === 'FEVER_BURST') {
      const isFever = actor.state === 'FEVER_BURST';
      const workRate = isFever ? 2.1 : 1.0;
      const nextWorkTimer = actor.workTickTimerSec - dtSec * workRate;
      const nextStamina = isFever ? actor.stamina : Math.max(12, actor.stamina - dtSec * 1.15);
      const nextFocus = isFever ? actor.focus : Math.min(100, actor.focus + dtSec * 4.5);
      let nextStateTimer = actor.stateTimerSec + dtSec;

      actor = {
        ...actor,
        stamina: nextStamina,
        focus: nextFocus,
        workTickTimerSec: nextWorkTimer,
        stateTimerSec: nextStateTimer,
      };

      if (nextWorkTimer <= 0) {
        const gain = pickPrimaryStatKind(actor);
        if (gain.kind === 'TECH') pointsTech += 1;
        if (gain.kind === 'DESIGN') pointsDesign += gain.delta;
        if (gain.kind === 'BIZ') pointsBiz += gain.delta;
        if (gain.kind === 'AUDIT') pointsAudit += 1;
        emitPopup(gain.kind, `+${gain.kind} ${gain.delta}`, actor.tx, actor.ty);

        const rBubble = stepRng(seed);
        seed = rBubble.nextSeed;
        if (rBubble.value < 0.24 && !actor.bubbleTextKo) {
          const idx = rBubble.value < 0.12 ? 0 : 1;
          actor = {
            ...actor,
            bubbleTextKo: actor.leader.character.workBubblesKo[idx] ?? actor.leader.character.workBubblesKo[0] ?? null,
            bubbleTextEn: actor.leader.character.workBubblesEn[idx] ?? actor.leader.character.workBubblesEn[0] ?? null,
            bubbleTtlSec: 3.4,
          };
        }
        actor = { ...actor, workTickTimerSec: 2.8 + rBubble.value * 2.2 };
      }

      if (isFever && nextStateTimer >= 6.0) {
        return { ...actor, state: 'TYPING_AT_DESK', focus: 0, stateTimerSec: 0 };
      }
      if (!isFever && nextFocus >= 100 && nextStamina >= 40) {
        emitPopup('TECH', 'FEVER!', actor.tx, actor.ty);
        return { ...actor, state: 'FEVER_BURST', stateTimerSec: 0 };
      }
      if (!isFever && nextStamina <= 42) {
        const slot = ESPRESSO_SLOTS[actor.espressoSlotIndex % ESPRESSO_SLOTS.length];
        const path = findOfficePath({ tx: actor.tx, ty: actor.ty }, slot, blocked);
        return {
          ...actor,
          state: 'ESPRESSO_BREAK',
          subPhase: 'APPROACHING',
          path,
          pathIndex: 0,
          stepProgress: 0,
          speedTilesPerSec: 3.1,
        };
      }
      if (!isFever && actor.collabCooldownSec <= 0 && actor.id !== 'exec-aro') {
        const rPeer = stepRng(seed);
        seed = rPeer.nextSeed;
        if (rPeer.value < 0.68) {
          const peerIdx = Math.floor(rPeer.value * 100) % state.actors.length;
          const peer = state.actors[peerIdx];
          if (peer && peer.id !== actor.id && peer.state === 'TYPING_AT_DESK') {
            const [vx, vy] = peer.leader.character.visitTile;
            const path = findOfficePath({ tx: actor.tx, ty: actor.ty }, { tx: vx, ty: vy }, blocked);
            return {
              ...actor,
              state: 'WALKING_TO_PEER',
              subPhase: 'APPROACHING',
              targetPeerId: peer.id,
              path,
              pathIndex: 0,
              stepProgress: 0,
              speedTilesPerSec: 3.2,
              collabCooldownSec: 10,
            };
          }
        }
        actor = { ...actor, collabCooldownSec: 5 };
      }
      return actor;
    }

    if (actor.state === 'WALKING_TO_PEER') {
      const moved = advanceAlongPath(actor, dtSec);
      actor = moved.actor;
      if (moved.arrived) {
        actor = {
          ...actor,
          state: 'PEER_DIALOGUE',
          subPhase: 'ACTIVE',
          stateTimerSec: 0,
          bubbleTextKo: actor.leader.character.workBubblesKo[0] ?? '실무 수치 교차 확인!',
          bubbleTextEn: actor.leader.character.workBubblesEn[0] ?? 'Cross-checking metrics!',
          bubbleTtlSec: 3.2,
        };
      }
      return actor;
    }

    if (actor.state === 'PEER_DIALOGUE') {
      if (actor.subPhase === 'ACTIVE') {
        const t = actor.stateTimerSec + dtSec;
        if (t >= 3.2) {
          emitPopup('AUDIT', '+SYNC 10', actor.tx, actor.ty);
          const [hx, hy] = actor.leader.character.seatTile;
          const path = findOfficePath({ tx: actor.tx, ty: actor.ty }, { tx: hx, ty: hy }, blocked);
          return {
            ...actor,
            subPhase: 'RETURNING',
            path,
            pathIndex: 0,
            stepProgress: 0,
            stateTimerSec: 0,
          };
        }
        return { ...actor, stateTimerSec: t };
      }
      const moved = advanceAlongPath(actor, dtSec);
      actor = moved.actor;
      if (moved.arrived) {
        return {
          ...actor,
          state: 'TYPING_AT_DESK',
          subPhase: 'ACTIVE',
          facing: actor.leader.character.facing,
          targetPeerId: null,
        };
      }
      return actor;
    }

    if (actor.state === 'ARO_KUDOS_VISIT') {
      if (actor.subPhase === 'APPROACHING') {
        const moved = advanceAlongPath(actor, dtSec);
        actor = moved.actor;
        if (moved.arrived) {
          emitPopup('KUDOS', 'KUDOS +1', actor.tx, actor.ty);
          return {
            ...actor,
            subPhase: 'ACTIVE',
            stateTimerSec: 0,
            bubbleTextKo: '근거가 명확하네요! 칭찬 +1!',
            bubbleTextEn: 'Clean evidence! Kudos +1!',
            bubbleTtlSec: 2.8,
          };
        }
        return actor;
      }
      if (actor.subPhase === 'ACTIVE') {
        const t = actor.stateTimerSec + dtSec;
        if (t >= 2.5) {
          const [hx, hy] = actor.leader.character.seatTile;
          const path = findOfficePath({ tx: actor.tx, ty: actor.ty }, { tx: hx, ty: hy }, blocked);
          return { ...actor, subPhase: 'RETURNING', path, pathIndex: 0, stepProgress: 0 };
        }
        return { ...actor, stateTimerSec: t };
      }
      const moved = advanceAlongPath(actor, dtSec);
      actor = moved.actor;
      if (moved.arrived) {
        return {
          ...actor,
          state: 'TYPING_AT_DESK',
          subPhase: 'ACTIVE',
          facing: actor.leader.character.facing,
          targetPeerId: null,
        };
      }
      return actor;
    }

    if (actor.state === 'ESPRESSO_BREAK') {
      if (actor.subPhase === 'APPROACHING') {
        const moved = advanceAlongPath(actor, dtSec);
        actor = moved.actor;
        if (moved.arrived) {
          return {
            ...actor,
            subPhase: 'ACTIVE',
            stateTimerSec: 0,
            bubbleTextKo: '에스프레소 한 잔 충전!',
            bubbleTextEn: 'Quick espresso recharge!',
            bubbleTtlSec: 2.8,
          };
        }
        return actor;
      }
      if (actor.subPhase === 'ACTIVE') {
        const t = actor.stateTimerSec + dtSec;
        const refilled = Math.min(actor.leader.character.stats.staminaMax, actor.stamina + dtSec * 22);
        if (t >= 3.2 || refilled >= actor.leader.character.stats.staminaMax) {
          const [hx, hy] = actor.leader.character.seatTile;
          const path = findOfficePath({ tx: actor.tx, ty: actor.ty }, { tx: hx, ty: hy }, blocked);
          return {
            ...actor,
            stamina: actor.leader.character.stats.staminaMax,
            subPhase: 'RETURNING',
            path,
            pathIndex: 0,
            stepProgress: 0,
          };
        }
        return { ...actor, stamina: refilled, stateTimerSec: t };
      }
      const moved = advanceAlongPath(actor, dtSec);
      actor = moved.actor;
      if (moved.arrived) {
        return {
          ...actor,
          state: 'TYPING_AT_DESK',
          subPhase: 'ACTIVE',
          facing: actor.leader.character.facing,
        };
      }
      return actor;
    }

    return actor;
  });

  // ARO Patrol trigger (Mirror or Spark walks to inspect & praise colleagues including CEO/CTO)
  if (!boardVote.active && aroPatrolTimerSec <= 0) {
    aroPatrolTimerSec = 11;
    const patrollerIdx = updatedActors.findIndex(
      (a) => (a.id === 'exec-aro' || a.id === 'dept-aro-eval') && a.state === 'TYPING_AT_DESK'
    );
    if (patrollerIdx >= 0) {
      const rTarget = stepRng(seed);
      seed = rTarget.nextSeed;
      const candidates = updatedActors.filter(
        (a) => a.id !== updatedActors[patrollerIdx].id && a.state === 'TYPING_AT_DESK'
      );
      if (candidates.length > 0) {
        const target = candidates[Math.floor(rTarget.value * candidates.length)];
        const patroller = updatedActors[patrollerIdx];
        const [vx, vy] = target.leader.character.visitTile;
        const path = findOfficePath({ tx: patroller.tx, ty: patroller.ty }, { tx: vx, ty: vy }, blocked);
        updatedActors[patrollerIdx] = {
          ...patroller,
          state: 'ARO_KUDOS_VISIT',
          subPhase: 'APPROACHING',
          targetPeerId: target.id,
          path,
          pathIndex: 0,
          stepProgress: 0,
          speedTilesPerSec: 3.4,
        };
        const tIdx = updatedActors.findIndex((a) => a.id === target.id);
        if (tIdx >= 0) {
          updatedActors[tIdx] = {
            ...updatedActors[tIdx],
            liveKudos: updatedActors[tIdx].liveKudos + 1,
            stamina: Math.min(
              updatedActors[tIdx].leader.character.stats.staminaMax,
              updatedActors[tIdx].stamina + 20
            ),
          };
          const logRes = pushLog(
            logs,
            nextLogId,
            elapsedSec,
            `${patroller.leader.nickname}(ARO)가 ${target.leader.nickname}에게 칭찬 +1 수여`,
            `${patroller.leader.nickname} (ARO) awarded Kudos +1 to ${target.leader.nickname}`,
            'KUDOS'
          );
          logs = logRes.logs;
          nextLogId = logRes.nextLogId;
        }
      }
    }
  }

  // Boardroom sequential 18.0x roll-call state machine
  if (boardVote.active) {
    if (boardVote.phase === 'GATHERING') {
      const seatedCount = updatedActors.filter((a) => a.state === 'COUNCIL_VOTE').length;
      if (seatedCount >= Math.min(12, updatedActors.length)) {
        boardVote = { ...boardVote, phase: 'VOTING', holdSec: 0 };
      }
    } else if (boardVote.phase === 'VOTING') {
      const nextHold = boardVote.holdSec + dtSec;
      if (nextHold >= 0.28) {
        const voterIdx = updatedActors.findIndex((a) => a.leader.draftOrder === boardVote.nextVoterRank);
        if (voterIdx >= 0) {
          const voter = updatedActors[voterIdx];
          const w = voter.leader.votingWeight;
          updatedActors[voterIdx] = {
            ...voter,
            voteCastWeight: w,
            bubbleTextKo: `찬성 +${w.toFixed(1)}x!`,
            bubbleTextEn: `AYE +${w.toFixed(1)}x!`,
            bubbleTtlSec: 2.2,
          };
          emitPopup('AUDIT', `+${w.toFixed(1)}x`, voter.tx, voter.ty);
          boardVote = {
            ...boardVote,
            talliedWeight: Math.round((boardVote.talliedWeight + w) * 10) / 10,
            nextVoterRank: boardVote.nextVoterRank + 1,
            holdSec: 0,
          };
        } else {
          boardVote = { ...boardVote, phase: 'PASSED', holdSec: 0 };
          const logRes = pushLog(
            logs,
            nextLogId,
            elapsedSec,
            `[전사 회의록 가결] ${boardVote.talliedWeight.toFixed(1)}x / 18.0x 만장일치 (ARO 감찰 확인)`,
            `[Minutes Passed] ${boardVote.talliedWeight.toFixed(1)}x / 18.0x Unanimous (ARO Attested)`,
            'COUNCIL'
          );
          logs = logRes.logs;
          nextLogId = logRes.nextLogId;
        }
      } else {
        boardVote = { ...boardVote, holdSec: nextHold };
      }
    } else if (boardVote.phase === 'PASSED') {
      const nextHold = boardVote.holdSec + dtSec;
      if (nextHold >= 2.4) {
        for (let i = 0; i < updatedActors.length; i += 1) {
          const a = updatedActors[i];
          const [hx, hy] = a.leader.character.seatTile;
          const path = findOfficePath({ tx: a.tx, ty: a.ty }, { tx: hx, ty: hy }, blocked);
          updatedActors[i] = {
            ...a,
            state: 'PEER_DIALOGUE',
            subPhase: 'RETURNING',
            path,
            pathIndex: 0,
            stepProgress: 0,
            speedTilesPerSec: 3.6,
            stamina: Math.min(a.leader.character.stats.staminaMax, a.stamina + 15),
          };
        }
        boardVote = { ...boardVote, active: false, phase: 'IDLE', holdSec: 0 };
      } else {
        boardVote = { ...boardVote, holdSec: nextHold };
      }
    }
  }

  return {
    ...state,
    rngSeed: seed,
    elapsedSec,
    pointsTech,
    pointsDesign,
    pointsBiz,
    pointsAudit,
    actors: updatedActors,
    popups,
    logs,
    nextPopupId,
    nextLogId,
    boardVote,
    autoBoardTimerSec,
    aroPatrolTimerSec,
  };
}

export function pickActorAtScreenPoint(
  sx: number,
  sy: number,
  actors: readonly SimActor[],
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number
): string | null {
  const sorted = [...actors].sort((a, b) => b.tx + b.ty - (a.tx + a.ty));
  const hitRadiusX = Math.max(24, 24 * camera.zoom);
  const hitRadiusY = Math.max(30, 32 * camera.zoom);

  for (const actor of sorted) {
    const pos = worldToScreen(actor.tx, actor.ty, 18, camera, vpW, vpH);
    const dx = (sx - pos.sx) / hitRadiusX;
    const dy = (sy - pos.sy) / hitRadiusY;
    if (dx * dx + dy * dy <= 1.15) {
      return actor.id;
    }
  }

  const ground = screenToWorld(sx, sy, camera, vpW, vpH);
  const gx = Math.round(ground.fx);
  const gy = Math.round(ground.fy);
  const byDesk = actors.find((a) => {
    const [stx, sty] = a.leader.character.seatTile;
    const [dtx, dty] = a.leader.character.deskTile;
    return (stx === gx && sty === gy) || (dtx === gx && dty === gy);
  });
  return byDesk ? byDesk.id : null;
}

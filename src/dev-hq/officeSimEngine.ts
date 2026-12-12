/**
 * Deterministic 60FPS `Game Dev Story`-style Isometric Office Simulation Engine (`24x18` grid).
 * Zero `Math.random()` inside simulation steps — uses pure Mulberry32 PRNG for reproducible tests.
 */

import type {
  DevHqCameraZone,
  DevHqLiveOperationsDto,
  DevHqUnifiedLeader,
  IsoFacing,
  OfficeSimCamera,
  OfficeSimState,
  SimActor,
  SimDialogueEntry,
  SimLogEntry,
  SimPopup,
  SimPopupKind,
  TileCoord,
} from './devHqTypes';
import {
  getAssignedDeskProfile,
  loadInitialDeskDecorMap,
  persistDeskDecorMap,
} from './deskDecorCatalog.ts';

export const GRID_COLS = 24;
export const GRID_ROWS = 18;
export const TILE_W = 64;
export const TILE_H = 32;
export const HALF_TILE_W = 32;
export const HALF_TILE_H = 16;

/** `/dev` now opens the executive suite; the former 16-person office moved to `/dev-office`. */
export function isDevOfficePathname(pathname: string): boolean {
  return /\/dev-office(?:\/|\/index\.html)?$/.test(String(pathname || '').trim());
}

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
  { id: 'COUNCIL_BOARDROOM', labelKo: '전사 대회의실', labelEn: 'Grand Boardroom', x1: 1, y1: 1, x2: 7, y2: 4, floorTone: 'boardroom' },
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
      state: 'IDLE_AT_DESK',
      subPhase: 'ACTIVE',
      path: [],
      pathIndex: 0,
      stepProgress: 0,
      speedTilesPerSec: 3.2,
      stateTimerSec: 0,
      workTickTimerSec: 0,
      collabCooldownSec: 0,
      stamina: leader.character.stats.staminaMax,
      focus: 0,
      liveKudos: leader.kudosCount,
      targetPeerId: null,
      espressoSlotIndex: idx % ESPRESSO_SLOTS.length,
      bubbleTextKo: null,
      bubbleTextEn: null,
      bubbleTtlSec: 0,
      voteCastWeight: 0,
      activeTaskId: null,
      activeTaskTitleKo: null,
      activeTaskTitleEn: null,
    };
  });

  const initialLogs: SimLogEntry[] = [
    {
      id: 1,
      timeLabel: 'LIVE',
      textKo: '업무 대기 중입니다. 새 배포나 지시가 들어오면 담당 부서가 바로 움직입니다.',
      textEn: 'Standing by. Teams move as soon as a new build, commit, or directive arrives.',
      kind: 'COUNCIL',
    },
  ];

  const nowClock = new Date().toTimeString().slice(0, 5);
  const initialDialogues: SimDialogueEntry[] = [
    {
      id: 1,
      timeLabel: nowClock,
      fromId: 'exec-ceo',
      fromName: 'Anchor',
      fromRoleKo: 'CEO (2.0x)',
      toId: 'ALL',
      toName: '전 임직원',
      toRoleKo: '16인 전사',
      messageKo: '현재 진행 중인 작업이 없어 각자 자리에서 대기하고 있습니다. 새 업무나 의장님 지시가 들어오면 담당 부서가 바로 협업을 시작합니다.',
      messageEn: 'Everyone is waiting at their desks. Teams will start collaborating as soon as new work or a Chairman directive arrives.',
      channel: 'OPS',
    },
  ];

  return {
    rngSeed: seed,
    elapsedSec: 0,
    speedMultiplier: 1,
    pointsTech: 909,
    pointsDesign: 142,
    pointsBiz: 118,
    pointsAudit: 98,
    moralePct: 100,
    actors,
    popups: [],
    logs: initialLogs,
    dialogues: initialDialogues,
    nextPopupId: 1,
    nextLogId: 2,
    nextDialogueId: 2,
    boardVote: {
      active: false,
      topicKo: '전사 품질 · 원가 감찰 합동 결의',
      topicEn: 'Company-Wide Quality & Margin Guard Resolution',
      talliedWeight: 0,
      totalEligibleWeight: 18.0,
      nextVoterRank: 1,
      phase: 'IDLE',
      holdSec: 0,
    },
    autoBoardTimerSec: Number.POSITIVE_INFINITY,
    aroPatrolTimerSec: Number.POSITIVE_INFINITY,
    deskDecorByActor: loadInitialDeskDecorMap(),
  };
}

/**
 * Lets an employee place their next needed personal item on their assigned desk
 * and announces in AIN Talk exactly what they needed and why.
 */
export function decorateActorDesk(state: OfficeSimState, actorId: string): OfficeSimState {
  const actor = state.actors.find((a) => a.id === actorId);
  if (!actor) return state;
  const profile = getAssignedDeskProfile(actorId);
  const current = state.deskDecorByActor?.[actorId] || [];
  const nextItem = profile.items.find((item) => !current.includes(item.id));
  if (!nextItem) return state;

  const nextMap: Record<string, string[]> = {
    ...state.deskDecorByActor,
    [actorId]: [...current, nextItem.id],
  };
  persistDeskDecorMap(nextMap);

  const nextActors = state.actors.map((a) =>
    a.id === actorId
      ? {
          ...a,
          bubbleTextKo: `${nextItem.nameKo} 배치 완료!`,
          bubbleTextEn: `Placed ${nextItem.nameEn}!`,
          bubbleTtlSec: 4.2,
        }
      : a
  );

  const logRes = pushLog(
    state.logs,
    state.nextLogId,
    state.elapsedSec,
    `[책상 꾸미기] ${actor.leader.nickname}: ${nextItem.nameKo} 배치`,
    `[Desk Decor] ${actor.leader.nickname}: placed ${nextItem.nameEn}`,
    'DESIGN'
  );
  const dlgRes = pushDialogue(state.dialogues, state.nextDialogueId, {
    fromId: actor.id,
    fromName: actor.leader.nickname,
    fromRoleKo: actor.leader.roleKo,
    toId: 'ALL',
    toName: '전 임직원',
    toRoleKo: '16인 전사',
    messageKo: `[내 책상 꾸미기 · ${nextItem.nameKo}] ${nextItem.reasonKo}`,
    messageEn: `[Desk Setup · ${nextItem.nameEn}] ${nextItem.reasonEn}`,
    channel: 'COLLAB',
  });

  return {
    ...state,
    actors: nextActors,
    deskDecorByActor: nextMap,
    logs: logRes.logs,
    nextLogId: logRes.nextLogId,
    dialogues: dlgRes.dialogues,
    nextDialogueId: dlgRes.nextDialogueId,
  };
}

function pushDialogue(
  dialogues: SimDialogueEntry[],
  nextId: number,
  entry: Omit<SimDialogueEntry, 'id' | 'timeLabel'>
): { dialogues: SimDialogueEntry[]; nextDialogueId: number } {
  const timeLabel = new Date().toTimeString().slice(0, 5);
  return {
    dialogues: [...dialogues.slice(-39), { id: nextId, timeLabel, ...entry }],
    nextDialogueId: nextId + 1,
  };
}

/**
 * Reconciles real server-reported operational tasks (`GITHUB_ACTIONS`, `GIT_COMMIT`,
 * `CHAIRMAN_DIRECTIVE`, `CBT_FEEDBACK`, `STITCH_MCP`, `AGENT_TASK`) onto the 16 leaders.
 * Employees with NO active real work stay calmly seated in `IDLE_AT_DESK`.
 */
export function syncRealOperationsToSim(
  state: OfficeSimState,
  liveOps?: DevHqLiveOperationsDto | null
): OfficeSimState {
  if (!liveOps) return state;
  const activeTasks = Array.isArray(liveOps.activeTasks) ? liveOps.activeTasks : [];
  const taskByActor = new Map<string, (typeof activeTasks)[number]>();
  for (const task of activeTasks) {
    for (const actorId of task.actorIds) {
      if (!taskByActor.has(actorId)) {
        taskByActor.set(actorId, task);
      }
    }
  }

  const blocked = buildBlockedDeskSet(state.actors);
  let logs = state.logs;
  let nextLogId = state.nextLogId;
  let dialogues = state.dialogues;
  let nextDialogueId = state.nextDialogueId;
  let changed = false;

  const nextActors = state.actors.map((actor): SimActor => {
    // Do not interrupt an explicit Chairman-convened Boardroom roll-call
    if (state.boardVote.active || actor.state === 'WALKING_TO_BOARDROOM' || actor.state === 'COUNCIL_VOTE') {
      return actor;
    }

    const assigned = taskByActor.get(actor.id) ?? null;

    if (!assigned) {
      if (!actor.activeTaskId && (actor.state === 'IDLE_AT_DESK' || actor.state === 'ESPRESSO_BREAK' || actor.state === 'PEER_DIALOGUE')) {
        return actor;
      }
      // Real task finished: walk back to desk if away, else settle into calm IDLE_AT_DESK
      changed = true;
      const [hx, hy] = actor.leader.character.seatTile;
      const isAway = Math.abs(actor.tx - hx) > 0.25 || Math.abs(actor.ty - hy) > 0.25;
      if (isAway && actor.subPhase !== 'RETURNING') {
        const path = findOfficePath({ tx: actor.tx, ty: actor.ty }, { tx: hx, ty: hy }, blocked);
        return {
          ...actor,
          state: 'PEER_DIALOGUE',
          subPhase: 'RETURNING',
          path,
          pathIndex: 0,
          stepProgress: 0,
          activeTaskId: null,
          activeTaskTitleKo: null,
          activeTaskTitleEn: null,
          bubbleTextKo: null,
          bubbleTextEn: null,
          bubbleTtlSec: 0,
        };
      }
      return {
        ...actor,
        state: 'IDLE_AT_DESK',
        subPhase: 'ACTIVE',
        path: [],
        pathIndex: 0,
        stepProgress: 0,
        targetPeerId: null,
        activeTaskId: null,
        activeTaskTitleKo: null,
        activeTaskTitleEn: null,
        bubbleTextKo: null,
        bubbleTextEn: null,
        bubbleTtlSec: 0,
      };
    }

    // Already executing this exact real task
    if (actor.activeTaskId === assigned.id) {
      return actor;
    }

    // Newly assigned real task!
    changed = true;
    const collabPeer =
      assigned.collaboratorId && assigned.collaboratorId !== actor.id
        ? state.actors.find((a) => a.id === assigned.collaboratorId) ?? null
        : null;

    const logRes = pushLog(
      logs,
      nextLogId,
      state.elapsedSec,
      `[${actor.leader.nickname}] ${assigned.titleKo}`,
      `[${actor.leader.nickname}] ${assigned.titleEn}`,
      assigned.source === 'CHAIRMAN_DIRECTIVE' ? 'CHAIRMAN' : 'TECH'
    );
    logs = logRes.logs;
    nextLogId = logRes.nextLogId;

    const dRes = pushDialogue(dialogues, nextDialogueId, {
      fromId: actor.id,
      fromName: actor.leader.nickname,
      fromRoleKo: actor.leader.roleKo,
      toId: collabPeer ? collabPeer.id : 'exec-ceo',
      toName: collabPeer ? collabPeer.leader.nickname : 'Anchor',
      toRoleKo: collabPeer ? collabPeer.leader.roleKo : 'CEO (2.0x)',
      messageKo: collabPeer
        ? `${assigned.titleKo} — 직접 자리로 이동해 검토 협의하겠습니다.`
        : `${assigned.titleKo} — 현재 자리에서 즉시 처리 착수했습니다.`,
      messageEn: collabPeer
        ? `${assigned.titleEn} — walking over to sync directly.`
        : `${assigned.titleEn} — executing at workstation now.`,
      channel: assigned.source === 'CHAIRMAN_DIRECTIVE' ? 'CHAIRMAN' : collabPeer ? 'COLLAB' : 'OPS',
    });
    dialogues = dRes.dialogues;
    nextDialogueId = dRes.nextDialogueId;

    if (collabPeer) {
      const [vx, vy] = collabPeer.leader.character.visitTile;
      const path = findOfficePath({ tx: actor.tx, ty: actor.ty }, { tx: vx, ty: vy }, blocked);
      return {
        ...actor,
        state: 'WALKING_TO_PEER',
        subPhase: 'APPROACHING',
        targetPeerId: collabPeer.id,
        path,
        pathIndex: 0,
        stepProgress: 0,
        speedTilesPerSec: 3.3,
        activeTaskId: assigned.id,
        activeTaskTitleKo: assigned.titleKo,
        activeTaskTitleEn: assigned.titleEn,
        bubbleTextKo: assigned.titleKo.slice(0, 34),
        bubbleTextEn: assigned.titleEn.slice(0, 34),
        bubbleTtlSec: 6.0,
      };
    }

    return {
      ...actor,
      state: 'WORKING_TASK',
      subPhase: 'ACTIVE',
      targetPeerId: null,
      activeTaskId: assigned.id,
      activeTaskTitleKo: assigned.titleKo,
      activeTaskTitleEn: assigned.titleEn,
      bubbleTextKo: assigned.titleKo.slice(0, 34),
      bubbleTextEn: assigned.titleEn.slice(0, 34),
      bubbleTtlSec: 6.0,
    };
  });

  if (!changed) return state;
  return {
    ...state,
    actors: nextActors,
    logs,
    dialogues,
    nextLogId,
    nextDialogueId,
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
      bubbleTextKo: index === 0 ? '전사 회의 시작합니다!' : actor.bubbleTextKo,
      bubbleTextEn: index === 0 ? 'All-hands meeting starting!' : actor.bubbleTextEn,
      bubbleTtlSec: index === 0 ? 3.2 : actor.bubbleTtlSec,
    };
  });

  const logUpdate = pushLog(
    state.logs,
    state.nextLogId,
    state.elapsedSec,
    `전사 회의 소집: ${topicKo}`,
    `All-hands meeting convened: ${topicEn}`,
    'COUNCIL'
  );
  const dUpdate = pushDialogue(state.dialogues, state.nextDialogueId, {
    fromId: 'exec-ceo',
    fromName: 'Anchor',
    fromRoleKo: 'CEO',
    toId: 'ALL',
    toName: '전 임직원',
    toRoleKo: '16인 전사',
    messageKo: `전사 회의를 소집합니다. 안건: ${topicKo}`,
    messageEn: `Calling an all-hands meeting. Agenda: ${topicEn}`,
    channel: 'COUNCIL',
  });

  return {
    ...state,
    actors: nextActors,
    logs: logUpdate.logs,
    dialogues: dUpdate.dialogues,
    nextLogId: logUpdate.nextLogId,
    nextDialogueId: dUpdate.nextDialogueId,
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
  const withDlg = pushDialogue(state.dialogues, state.nextDialogueId, {
    fromId: 'chairman',
    fromName: 'Byungoh Moon',
    fromRoleKo: '의장 (100% 지분)',
    toId: 'exec-ceo',
    toName: 'Anchor',
    toRoleKo: 'CEO (2.0x)',
    messageKo: clean,
    messageEn: clean,
    channel: 'CHAIRMAN',
  });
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
      dialogues: withDlg.dialogues,
      nextLogId: withLog.nextLogId,
      nextDialogueId: withDlg.nextDialogueId,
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

  const state = prevState;
  const autoBoardTimerSec = prevState.autoBoardTimerSec;
  let logs = state.logs;
  let nextLogId = state.nextLogId;
  let dialogues = state.dialogues;
  let nextDialogueId = state.nextDialogueId;
  const blocked = buildBlockedDeskSet(state.actors);
  let boardVote = { ...state.boardVote };
  const aroPatrolTimerSec = state.aroPatrolTimerSec;

  const updatedActors: SimActor[] = state.actors.map((rawActor): SimActor => {
    let actor: SimActor = {
      ...rawActor,
      bubbleTtlSec: Math.max(0, rawActor.bubbleTtlSec - dtSec),
      collabCooldownSec: Math.max(0, rawActor.collabCooldownSec - dtSec),
    };
    if (actor.bubbleTtlSec === 0) {
      actor = { ...actor, bubbleTextKo: null, bubbleTextEn: null };
    }

    // Human-like autonomous office life when on standby (pantry espresso breaks & casual peer chats)
    if (actor.state === 'IDLE_AT_DESK') {
      const nextTimer = actor.stateTimerSec + dtSec;
      const activeHumanBreaks = state.actors.filter(
        (a) => !a.activeTaskId && (a.state === 'ESPRESSO_BREAK' || a.state === 'PEER_DIALOGUE')
      ).length;
      const triggerSec = 10 + (actor.leader.draftOrder % 6) * 2.5;
      if (!boardVote.active && activeHumanBreaks < 3 && actor.collabCooldownSec <= 0 && nextTimer >= triggerSec) {
        const rPick = stepRng(seed);
        seed = rPick.nextSeed;
        const rSlot = stepRng(seed);
        seed = rSlot.nextSeed;
        const rNext = stepRng(seed);
        seed = rNext.nextSeed;
        const nextCooldown = 16 + rNext.value * 22;

        if (rPick.value < 0.62) {
          // Visit Espresso Pantry Lounge (탕비실) through automatic/manual doors
          const slot = ESPRESSO_SLOTS[Math.floor(rSlot.value * ESPRESSO_SLOTS.length) % ESPRESSO_SLOTS.length];
          const path = findOfficePath({ tx: actor.tx, ty: actor.ty }, slot, blocked);
          const pantryLinesKo = [
            '아이스 아메리카노 한 잔만 뽑아올게요.',
            '탕비실 잠깐 다녀올게요!',
            '물 한 잔 마시고 스트레칭 좀 할게요.',
            '에스프레소 향 좋네요, 한 잔만요!',
          ];
          const pantryLinesEn = [
            'Grabbing a quick iced Americano.',
            'Heading to the espresso pantry!',
            'Quick water & stretch break.',
            'Time for a fresh espresso shot!',
          ];
          const lIdx = Math.floor(rSlot.value * pantryLinesKo.length) % pantryLinesKo.length;
          return {
            ...actor,
            state: 'ESPRESSO_BREAK',
            subPhase: 'APPROACHING',
            path,
            pathIndex: 0,
            stepProgress: 0,
            stateTimerSec: 0,
            collabCooldownSec: nextCooldown,
            bubbleTextKo: pantryLinesKo[lIdx],
            bubbleTextEn: pantryLinesEn[lIdx],
            bubbleTtlSec: 3.6,
          };
        }

        // Casual human check-in at a colleague's desk
        const peers = state.actors.filter((p) => p.id !== actor.id && p.state === 'IDLE_AT_DESK');
        if (peers.length > 0) {
          const peer = peers[Math.floor(rSlot.value * peers.length) % peers.length];
          const [vx, vy] = peer.leader.character.visitTile;
          const path = findOfficePath({ tx: actor.tx, ty: actor.ty }, { tx: vx, ty: vy }, blocked);
          return {
            ...actor,
            state: 'PEER_DIALOGUE',
            subPhase: 'APPROACHING',
            targetPeerId: peer.id,
            path,
            pathIndex: 0,
            stepProgress: 0,
            stateTimerSec: 0,
            collabCooldownSec: nextCooldown,
            bubbleTextKo: `${peer.leader.nickname}님, 커피 한 잔 하실래요?`,
            bubbleTextEn: `Hey ${peer.leader.nickname}, quick coffee chat?`,
            bubbleTtlSec: 3.4,
          };
        }
      }
      return { ...actor, stateTimerSec: nextTimer };
    }

    // Real Active Work at Desk (driven by GitHub CI, commit, Chairman directive, or P0 report)
    if (actor.state === 'WORKING_TASK' || actor.state === 'TYPING_AT_DESK' || actor.state === 'FEVER_BURST') {
      const nextStateTimer = actor.stateTimerSec + dtSec;
      return {
        ...actor,
        state: 'WORKING_TASK',
        stateTimerSec: nextStateTimer,
      };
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

    if (actor.state === 'WALKING_TO_PEER') {
      const moved = advanceAlongPath(actor, dtSec);
      actor = moved.actor;
      if (moved.arrived) {
        const peer = actor.targetPeerId ? state.actors.find((a) => a.id === actor.targetPeerId) : null;
        if (peer) {
          const dRes = pushDialogue(dialogues, nextDialogueId, {
            fromId: peer.id,
            fromName: peer.leader.nickname,
            fromRoleKo: peer.leader.roleKo,
            toId: actor.id,
            toName: actor.leader.nickname,
            toRoleKo: actor.leader.roleKo,
            messageKo: `공유 확인했습니다 (${actor.activeTaskTitleKo ?? '실무 안건'}). 기준에 맞춰 바로 반영·검증 진행해 주세요.`,
            messageEn: `Synced on ${actor.activeTaskTitleEn ?? 'live task'}. Proceed with verification and update.`,
            channel: 'COLLAB',
          });
          dialogues = dRes.dialogues;
          nextDialogueId = dRes.nextDialogueId;
        }
        actor = {
          ...actor,
          state: 'PEER_DIALOGUE',
          subPhase: 'ACTIVE',
          stateTimerSec: 0,
          bubbleTextKo: actor.activeTaskTitleKo?.slice(0, 34) ?? '실무 협의 진행 중',
          bubbleTextEn: actor.activeTaskTitleEn?.slice(0, 34) ?? 'Real-time handoff sync',
          bubbleTtlSec: 3.4,
        };
      }
      return actor;
    }

    if (actor.state === 'PEER_DIALOGUE') {
      if (actor.subPhase === 'ACTIVE') {
        const t = actor.stateTimerSec + dtSec;
        if (t >= 3.2) {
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
          state: actor.activeTaskId ? 'WORKING_TASK' : 'IDLE_AT_DESK',
          subPhase: 'ACTIVE',
          facing: actor.leader.character.facing,
          targetPeerId: null,
        };
      }
      return actor;
    }

    if (actor.state === 'ARO_KUDOS_VISIT' || actor.state === 'ESPRESSO_BREAK') {
      const moved = advanceAlongPath(actor, dtSec);
      actor = moved.actor;
      if (moved.arrived) {
        return {
          ...actor,
          state: actor.activeTaskId ? 'WORKING_TASK' : 'IDLE_AT_DESK',
          subPhase: 'ACTIVE',
          facing: actor.leader.character.facing,
          targetPeerId: null,
        };
      }
      return actor;
    }

    return actor;
  });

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
            `[전사 회의 의결] 만장일치 통과 (감사 확인 완료)`,
            `[Minutes Passed] Unanimous approval (ARO Attested)`,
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

  const nextState: OfficeSimState = {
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
    dialogues,
    nextPopupId,
    nextLogId,
    nextDialogueId,
    boardVote,
    autoBoardTimerSec,
    aroPatrolTimerSec,
  };

  // Periodically let a staff member place a needed personal item on their assigned desk & explain in AIN Talk
  if (Math.floor(elapsedSec / 45) > Math.floor(state.elapsedSec / 45) && !boardVote.active) {
    const eligible = updatedActors.filter((a) => {
      const prof = getAssignedDeskProfile(a.id);
      const placed = nextState.deskDecorByActor?.[a.id] || [];
      return prof.items.some((item) => !placed.includes(item.id));
    });
    if (eligible.length > 0) {
      const pickIdx = Math.floor(elapsedSec / 45) % eligible.length;
      return decorateActorDesk(nextState, eligible[pickIdx].id);
    }
  }

  return nextState;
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

/**
 * Calibrated Google Stitch HD Stage Artwork & 32-Portrait Asset Registry for `ainvtry.com/dev`.
 * Maps all 16 leaders, Grand Boardroom 18.0x seats, Espresso Lounge, and camera zone presets
 * to exact normalized `(u, v)` coordinates on both `stage-pixel-tycoon.webp` (1376x768)
 * and `stage-clay-diorama.webp` (1376x768).
 */

import type {
  DevHqCameraZone,
  DevHqSkinMode,
  OfficeSimCamera,
  SimActor,
} from './devHqTypes';

export const STAGE_IMG_W = 1376;
export const STAGE_IMG_H = 768;

export interface StagePointUV {
  u: number;
  v: number;
}

export const STAGE_IMAGE_URLS: Record<DevHqSkinMode, string> = {
  'pixel-tycoon': '/assets/dev-hq/stage-pixel-empty-v2.webp',
  'clay-diorama': '/assets/dev-hq/stage-clay-empty-v2.webp',
};

export function getPortraitUrl(nickname: string, skin: DevHqSkinMode): string {
  const slug = String(nickname || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const folder = skin === 'pixel-tycoon' ? 'pixel' : 'clay';
  return `/assets/dev-hq/portraits/${folder}/${slug || 'anchor'}.webp`;
}

export type SpritePoseKind = 'seated' | 'stand' | 'walk';

export function getSpriteUrl(
  nickname: string,
  skin: DevHqSkinMode,
  pose: SpritePoseKind = 'stand'
): string {
  const slug = String(nickname || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const folder = skin === 'pixel-tycoon' ? 'pixel' : 'clay';
  const base = slug || 'anchor';
  if (pose === 'seated') return `/assets/dev-hq/sprites/${folder}/${base}-seated.webp?v=2`;
  if (pose === 'walk') return `/assets/dev-hq/sprites/${folder}/${base}-walk.webp?v=2`;
  return `/assets/dev-hq/sprites/${folder}/${base}.webp?v=2`;
}

export interface DeskSeatAnchor {
  u: number;
  v: number;
  facingLeft: boolean;
  /** True when the desk surface sits in front of the character's knees from camera perspective */
  deskInFront?: boolean;
}

// Calibrated to the exact empty rolling chair cushions in unoccupied `stage-pixel-empty-v2.webp` (fixes CBT #25)
const PIXEL_DESK_ANCHORS: Record<string, DeskSeatAnchor> = {
  // Executive Triumvirate (upper-left warm wood executive suite — seated on chairs behind/beside desks)
  'exec-ceo': { u: 0.136, v: 0.222, facingLeft: false, deskInFront: true },
  'exec-aro': { u: 0.236, v: 0.194, facingLeft: false, deskInFront: true },
  'exec-cto': { u: 0.305, v: 0.214, facingLeft: true, deskInFront: true },
  // CTO 6 Departments (right dark charcoal 3D Fashion Atelier & engineering rolling chairs)
  'dept-cto-3d-ai': { u: 0.638, v: 0.488, facingLeft: false, deskInFront: false },
  'dept-cto-stitch': { u: 0.764, v: 0.652, facingLeft: true, deskInFront: false },
  'dept-cto-client': { u: 0.816, v: 0.628, facingLeft: true, deskInFront: false },
  'dept-cto-backend': { u: 0.862, v: 0.548, facingLeft: false, deskInFront: true },
  'dept-cto-qc': { u: 0.916, v: 0.588, facingLeft: false, deskInFront: true },
  'dept-cto-security': { u: 0.854, v: 0.722, facingLeft: false, deskInFront: true },
  // CEO 4 Direct Departments (lower-left warm wood finance & growth rolling chairs)
  'dept-ceo-finance': { u: 0.196, v: 0.665, facingLeft: true, deskInFront: false },
  'dept-ceo-treasury': { u: 0.262, v: 0.618, facingLeft: true, deskInFront: false },
  'dept-ceo-marketing': { u: 0.145, v: 0.848, facingLeft: false, deskInFront: false },
  'dept-ceo-sales': { u: 0.218, v: 0.902, facingLeft: false, deskInFront: false },
  // ARO 3 Departments (lower-left center audit island rolling chairs)
  'dept-aro-eval': { u: 0.338, v: 0.772, facingLeft: true, deskInFront: false },
  'dept-aro-talent': { u: 0.388, v: 0.735, facingLeft: true, deskInFront: false },
  'dept-aro-audit': { u: 0.422, v: 0.795, facingLeft: true, deskInFront: false },
};

// Calibrated to the exact empty matte-white chair cushions in unoccupied `stage-clay-empty-v2.webp` (Variant D)
const CLAY_DESK_ANCHORS: Record<string, DeskSeatAnchor> = {
  // Executive Triumvirate (upper executive workstations — seated squarely on white chairs)
  'exec-ceo': { u: 0.386, v: 0.262, facingLeft: false, deskInFront: true },
  'exec-aro': { u: 0.456, v: 0.205, facingLeft: true, deskInFront: true },
  'exec-cto': { u: 0.530, v: 0.162, facingLeft: true, deskInFront: true },
  // CTO 6 Departments (left fashion atelier + right dual-monitor engineering wing)
  'dept-cto-3d-ai': { u: 0.188, v: 0.490, facingLeft: false, deskInFront: false },
  'dept-cto-stitch': { u: 0.262, v: 0.520, facingLeft: false, deskInFront: false },
  'dept-cto-client': { u: 0.738, v: 0.422, facingLeft: true, deskInFront: true },
  'dept-cto-backend': { u: 0.798, v: 0.382, facingLeft: true, deskInFront: true },
  'dept-cto-qc': { u: 0.822, v: 0.512, facingLeft: true, deskInFront: true },
  'dept-cto-security': { u: 0.876, v: 0.472, facingLeft: true, deskInFront: true },
  // CEO 4 Direct Departments (lower-right office & lower-left sunlit lounge)
  'dept-ceo-finance': { u: 0.835, v: 0.665, facingLeft: false, deskInFront: true },
  'dept-ceo-treasury': { u: 0.885, v: 0.635, facingLeft: true, deskInFront: true },
  'dept-ceo-marketing': { u: 0.352, v: 0.805, facingLeft: false, deskInFront: false },
  'dept-ceo-sales': { u: 0.445, v: 0.858, facingLeft: true, deskInFront: false },
  // ARO 3 Departments (center-lower lounge & bar stools)
  'dept-aro-eval': { u: 0.492, v: 0.735, facingLeft: false, deskInFront: true },
  'dept-aro-talent': { u: 0.585, v: 0.822, facingLeft: false, deskInFront: true },
  'dept-aro-audit': { u: 0.625, v: 0.846, facingLeft: false, deskInFront: true },
};

export const BOARDROOM_CENTER_UV: Record<DevHqSkinMode, StagePointUV> = {
  'pixel-tycoon': { u: 0.525, v: 0.205 },
  'clay-diorama': { u: 0.515, v: 0.490 },
};

export const ESPRESSO_CENTER_UV: Record<DevHqSkinMode, StagePointUV> = {
  'pixel-tycoon': { u: 0.565, v: 0.855 },
  'clay-diorama': { u: 0.610, v: 0.785 },
};

export function getActorDeskAnchor(actorId: string, skin: DevHqSkinMode): DeskSeatAnchor {
  const table = skin === 'pixel-tycoon' ? PIXEL_DESK_ANCHORS : CLAY_DESK_ANCHORS;
  return table[actorId] ?? { u: 0.5, v: 0.5, facingLeft: false, deskInFront: false };
}

export function getActorDeskUV(actorId: string, skin: DevHqSkinMode): StagePointUV {
  const anchor = getActorDeskAnchor(actorId, skin);
  return { u: anchor.u, v: anchor.v };
}

export function getBoardroomSeatUV(draftOrder: number, skin: DevHqSkinMode): StagePointUV {
  const center = BOARDROOM_CENTER_UV[skin];
  const angle = ((draftOrder - 1) / 16) * Math.PI * 2 - Math.PI * 0.5;
  const rx = skin === 'pixel-tycoon' ? 0.085 : 0.068;
  const ry = skin === 'pixel-tycoon' ? 0.064 : 0.056;
  return {
    u: center.u + Math.cos(angle) * rx,
    v: center.v + Math.sin(angle) * ry,
  };
}

interface NavNode {
  id: string;
  u: number;
  v: number;
  neighbors: readonly string[];
}

// Architectural doorway & corridor waypoints for `stage-pixel-empty-v2.webp` (strictly through open doorway gaps)
const PIXEL_NAV_NODES: ReadonlyArray<NavNode> = [
  { id: 'CORR_EXEC_GATE', u: 0.382, v: 0.318, neighbors: ['EXEC_INSIDE', 'BOARD_INSIDE', 'CORR_MID_1'] },
  { id: 'EXEC_INSIDE', u: 0.322, v: 0.258, neighbors: ['CORR_EXEC_GATE'] },
  { id: 'BOARD_INSIDE', u: 0.442, v: 0.275, neighbors: ['CORR_EXEC_GATE'] },
  { id: 'CORR_MID_1', u: 0.435, v: 0.398, neighbors: ['CORR_EXEC_GATE', 'CORR_MID_2'] },
  { id: 'CORR_MID_2', u: 0.525, v: 0.482, neighbors: ['CORR_MID_1', 'CEO_DOOR', 'CORR_CTO_GATE'] },
  { id: 'CEO_DOOR', u: 0.478, v: 0.548, neighbors: ['CORR_MID_2', 'AISLE_ARO', 'AISLE_CEO_LEFT'] },
  { id: 'AISLE_ARO', u: 0.365, v: 0.670, neighbors: ['CEO_DOOR', 'AISLE_CEO_LEFT'] },
  { id: 'AISLE_CEO_LEFT', u: 0.245, v: 0.720, neighbors: ['CEO_DOOR', 'AISLE_ARO'] },
  { id: 'CORR_CTO_GATE', u: 0.610, v: 0.558, neighbors: ['CORR_MID_2', 'CTO_DOOR_IN', 'CORR_SE'] },
  { id: 'CTO_DOOR_IN', u: 0.635, v: 0.512, neighbors: ['CORR_CTO_GATE', 'AISLE_CTO_ENG'] },
  { id: 'AISLE_CTO_ENG', u: 0.755, v: 0.585, neighbors: ['CTO_DOOR_IN'] },
  { id: 'CORR_SE', u: 0.675, v: 0.642, neighbors: ['CORR_CTO_GATE', 'DOOR_ESPRESSO'] },
  { id: 'DOOR_ESPRESSO', u: 0.575, v: 0.745, neighbors: ['CORR_SE'] },
];

// Architectural doorway, hallway & staircase waypoints for `stage-clay-empty-v2.webp` (zero wall clipping)
const CLAY_NAV_NODES: ReadonlyArray<NavNode> = [
  { id: 'CLAY_UPPER_HALL', u: 0.565, v: 0.255, neighbors: ['CLAY_BOARD_DOOR', 'CLAY_ATELIER_DOOR'] },
  { id: 'CLAY_ATELIER_DOOR', u: 0.340, v: 0.460, neighbors: ['CLAY_UPPER_HALL', 'CLAY_BOARD_DOOR'] },
  { id: 'CLAY_BOARD_DOOR', u: 0.605, v: 0.390, neighbors: ['CLAY_UPPER_HALL', 'CLAY_ATELIER_DOOR', 'CLAY_CTO_HALL', 'CLAY_STAIRS_TOP'] },
  { id: 'CLAY_CTO_HALL', u: 0.675, v: 0.430, neighbors: ['CLAY_BOARD_DOOR', 'CLAY_STAIRS_TOP'] },
  { id: 'CLAY_STAIRS_TOP', u: 0.640, v: 0.545, neighbors: ['CLAY_BOARD_DOOR', 'CLAY_CTO_HALL', 'CLAY_STAIRS_BOT'] },
  { id: 'CLAY_STAIRS_BOT', u: 0.720, v: 0.620, neighbors: ['CLAY_STAIRS_TOP', 'CLAY_LOWER_RIGHT', 'CLAY_LOUNGE_HALL'] },
  { id: 'CLAY_LOWER_RIGHT', u: 0.795, v: 0.650, neighbors: ['CLAY_STAIRS_BOT'] },
  { id: 'CLAY_LOUNGE_HALL', u: 0.555, v: 0.720, neighbors: ['CLAY_STAIRS_BOT'] },
];

function getActorHomeWaypointId(actorId: string, skin: DevHqSkinMode): string {
  if (skin === 'pixel-tycoon') {
    if (actorId.startsWith('exec-')) return 'EXEC_INSIDE';
    if (actorId.startsWith('dept-cto-')) return actorId === 'dept-cto-3d-ai' ? 'CTO_DOOR_IN' : 'AISLE_CTO_ENG';
    if (actorId.startsWith('dept-ceo-')) return 'AISLE_CEO_LEFT';
    return 'AISLE_ARO';
  }
  if (actorId.startsWith('exec-')) return 'CLAY_UPPER_HALL';
  if (actorId === 'dept-cto-3d-ai' || actorId === 'dept-cto-stitch') return 'CLAY_ATELIER_DOOR';
  if (actorId.startsWith('dept-cto-')) return 'CLAY_CTO_HALL';
  if (actorId === 'dept-ceo-finance' || actorId === 'dept-ceo-treasury') return 'CLAY_LOWER_RIGHT';
  return 'CLAY_LOUNGE_HALL';
}

function findNavWaypoints(startNodeId: string, goalNodeId: string, skin: DevHqSkinMode): StagePointUV[] {
  const nodes = skin === 'pixel-tycoon' ? PIXEL_NAV_NODES : CLAY_NAV_NODES;
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  if (startNodeId === goalNodeId) {
    const n = nodeMap.get(startNodeId);
    return n ? [{ u: n.u, v: n.v }] : [];
  }
  const dist = new Map<string, number>([[startNodeId, 0]]);
  const prev = new Map<string, string>();
  const unvisited = new Set(nodes.map((n) => n.id));

  while (unvisited.size > 0) {
    let bestId: string | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const id of unvisited) {
      const d = dist.get(id) ?? Number.POSITIVE_INFINITY;
      if (d < bestDist) {
        bestDist = d;
        bestId = id;
      }
    }
    if (!bestId || bestDist === Number.POSITIVE_INFINITY) break;
    if (bestId === goalNodeId) break;
    unvisited.delete(bestId);

    const cur = nodeMap.get(bestId);
    if (!cur) continue;
    for (const nbId of cur.neighbors) {
      if (!unvisited.has(nbId)) continue;
      const nb = nodeMap.get(nbId);
      if (!nb) continue;
      const alt = bestDist + Math.hypot(nb.u - cur.u, nb.v - cur.v);
      if (alt < (dist.get(nbId) ?? Number.POSITIVE_INFINITY)) {
        dist.set(nbId, alt);
        prev.set(nbId, bestId);
      }
    }
  }

  const out: StagePointUV[] = [];
  let walk: string | undefined = goalNodeId;
  while (walk) {
    const n = nodeMap.get(walk);
    if (n) out.push({ u: n.u, v: n.v });
    if (walk === startNodeId) break;
    walk = prev.get(walk);
  }
  return out.reverse();
}

function interpolatePolyline(
  points: readonly StagePointUV[],
  frac: number
): { u: number; v: number; facingLeft: boolean } {
  if (points.length === 0) return { u: 0.5, v: 0.5, facingLeft: false };
  if (points.length === 1) return { u: points[0].u, v: points[0].v, facingLeft: false };

  const clamped = Math.max(0, Math.min(1, frac));
  const segLens: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const d = Math.hypot(points[i + 1].u - points[i].u, points[i + 1].v - points[i].v);
    segLens.push(d);
    totalLen += d;
  }
  if (totalLen <= 0.0001) {
    const last = points[points.length - 1];
    return { u: last.u, v: last.v, facingLeft: false };
  }

  let targetDist = clamped * totalLen;
  for (let i = 0; i < segLens.length; i += 1) {
    const segLen = segLens[i];
    if (targetDist <= segLen || i === segLens.length - 1) {
      const t = segLen > 0 ? Math.min(1, targetDist / segLen) : 1;
      const a = points[i];
      const b = points[i + 1];
      return {
        u: a.u + (b.u - a.u) * t,
        v: a.v + (b.v - a.v) * t,
        facingLeft: b.u < a.u,
      };
    }
    targetDist -= segLen;
  }
  const last = points[points.length - 1];
  return { u: last.u, v: last.v, facingLeft: false };
}

export interface StageActorPose {
  u: number;
  v: number;
  facingLeft: boolean;
  deskInFront?: boolean;
}

/**
 * Computes an actor's live `(u, v)` coordinate and horizontal facing direction on the
 * unoccupied Stitch stage, routing strictly along real doorways, corridors, and staircases
 * so characters NEVER cut through architectural walls.
 */
export function resolveActorStagePose(
  actor: SimActor,
  allActors: readonly SimActor[],
  skin: DevHqSkinMode
): StageActorPose {
  const anchor = getActorDeskAnchor(actor.id, skin);
  const home = { u: anchor.u, v: anchor.v };
  const homeNode = getActorHomeWaypointId(actor.id, skin);
  const boardNode = skin === 'pixel-tycoon' ? 'BOARD_INSIDE' : 'CLAY_BOARD_DOOR';
  const cafeNode = skin === 'pixel-tycoon' ? 'DOOR_ESPRESSO' : 'CLAY_LOUNGE_HALL';

  const pathLen = actor.path.length;
  const moveFrac =
    pathLen > 0 ? Math.min(1, (actor.pathIndex + actor.stepProgress) / pathLen) : 1;

  if (actor.state === 'COUNCIL_VOTE') {
    const seat = getBoardroomSeatUV(actor.leader.draftOrder, skin);
    const center = BOARDROOM_CENTER_UV[skin];
    return { u: seat.u, v: seat.v, facingLeft: seat.u > center.u, deskInFront: seat.v < center.v };
  }
  if (actor.state === 'WALKING_TO_BOARDROOM') {
    const seat = getBoardroomSeatUV(actor.leader.draftOrder, skin);
    const poly: StagePointUV[] = [home, ...findNavWaypoints(homeNode, boardNode, skin), seat];
    return interpolatePolyline(poly, moveFrac);
  }
  if (actor.state === 'ESPRESSO_BREAK') {
    const cafe = ESPRESSO_CENTER_UV[skin];
    const slotOff = (actor.espressoSlotIndex - 1.5) * 0.018;
    const target = { u: cafe.u + slotOff, v: cafe.v + (actor.espressoSlotIndex % 2) * 0.015 };
    if (actor.subPhase === 'APPROACHING') {
      const poly: StagePointUV[] = [home, ...findNavWaypoints(homeNode, cafeNode, skin), target];
      return interpolatePolyline(poly, moveFrac);
    }
    if (actor.subPhase === 'RETURNING') {
      const poly: StagePointUV[] = [target, ...findNavWaypoints(cafeNode, homeNode, skin), home];
      return interpolatePolyline(poly, moveFrac);
    }
    return { u: target.u, v: target.v, facingLeft: false };
  }
  if (
    actor.state === 'WALKING_TO_PEER' ||
    actor.state === 'PEER_DIALOGUE' ||
    actor.state === 'ARO_KUDOS_VISIT'
  ) {
    const peer = actor.targetPeerId ? allActors.find((a) => a.id === actor.targetPeerId) : null;
    if (peer) {
      const peerHome = getActorDeskUV(peer.id, skin);
      const peerNode = getActorHomeWaypointId(peer.id, skin);
      const target = { u: peerHome.u + 0.025, v: peerHome.v + 0.02 };
      if (actor.state === 'WALKING_TO_PEER' || actor.subPhase === 'APPROACHING') {
        const poly: StagePointUV[] = [home, ...findNavWaypoints(homeNode, peerNode, skin), target];
        return interpolatePolyline(poly, moveFrac);
      }
      if (actor.subPhase === 'RETURNING') {
        const poly: StagePointUV[] = [target, ...findNavWaypoints(peerNode, homeNode, skin), home];
        return interpolatePolyline(poly, moveFrac);
      }
      return { u: target.u, v: target.v, facingLeft: target.u > peerHome.u };
    }
    if (actor.subPhase === 'RETURNING') {
      // Returning from Boardroom vote back to desk through doorways/stairs
      const seat = getBoardroomSeatUV(actor.leader.draftOrder, skin);
      const poly: StagePointUV[] = [seat, ...findNavWaypoints(boardNode, homeNode, skin), home];
      return interpolatePolyline(poly, moveFrac);
    }
  }
  return { u: home.u, v: home.v, facingLeft: anchor.facingLeft, deskInFront: anchor.deskInFront };
}

export function resolveActorStageUV(
  actor: SimActor,
  allActors: readonly SimActor[],
  skin: DevHqSkinMode
): StagePointUV {
  const pose = resolveActorStagePose(actor, allActors, skin);
  return { u: pose.u, v: pose.v };
}

export interface StageDrawTransform {
  drawX: number;
  drawY: number;
  drawW: number;
  drawH: number;
  scale: number;
}

export function computeStageTransform(
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number
): StageDrawTransform {
  const isPortraitMobile = vpW < 768 && vpH > vpW;
  const fitScale = isPortraitMobile
    ? Math.max((vpW / STAGE_IMG_W) * 1.48, (vpH / STAGE_IMG_H) * 0.88)
    : Math.max(vpW / STAGE_IMG_W, vpH / STAGE_IMG_H) * 0.96;
  const scale = fitScale * camera.zoom;
  const drawW = STAGE_IMG_W * scale;
  const drawH = STAGE_IMG_H * scale;
  const drawX = (vpW - drawW) * 0.5 - camera.x * camera.zoom;
  const drawY = (vpH - drawH) * 0.5 - camera.y * camera.zoom;
  return { drawX, drawY, drawW, drawH, scale };
}

export function stageUVToScreen(
  uv: StagePointUV,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number
): { sx: number; sy: number } {
  const t = computeStageTransform(camera, vpW, vpH);
  return {
    sx: t.drawX + uv.u * t.drawW,
    sy: t.drawY + uv.v * t.drawH,
  };
}

export function getStageCameraPreset(
  zone: DevHqCameraZone,
  skin: DevHqSkinMode,
  isMobile: boolean
): { targetX: number; targetY: number; targetZoom: number } {
  if (zone === 'ALL') {
    return { targetX: 0, targetY: 0, targetZoom: isMobile ? 1.05 : 1.02 };
  }
  const focusZoom = isMobile ? 1.55 : 1.48;
  const focusUV: Record<Exclude<DevHqCameraZone, 'ALL'>, StagePointUV> =
    skin === 'pixel-tycoon'
      ? {
          BOARDROOM: { u: 0.52, v: 0.21 },
          CTO: { u: 0.80, v: 0.56 },
          CEO: { u: 0.21, v: 0.65 },
          ARO: { u: 0.36, v: 0.72 },
        }
      : {
          BOARDROOM: { u: 0.51, v: 0.49 },
          CTO: { u: 0.78, v: 0.44 },
          CEO: { u: 0.42, v: 0.24 },
          ARO: { u: 0.57, v: 0.78 },
        };

  const target = focusUV[zone];
  const baseSpanW = isMobile ? 540 : 1120;
  const baseSpanH = isMobile ? 320 : 620;
  return {
    targetX: (target.u - 0.5) * baseSpanW,
    targetY: (target.v - 0.5) * baseSpanH,
    targetZoom: focusZoom,
  };
}

export function pickActorOnStage(
  screenX: number,
  screenY: number,
  actors: readonly SimActor[],
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  skin: DevHqSkinMode
): string | null {
  let bestId: string | null = null;
  let bestDist = 42 * Math.max(0.8, camera.zoom);
  for (const actor of actors) {
    const uv = resolveActorStageUV(actor, actors, skin);
    const p = stageUVToScreen(uv, camera, vpW, vpH);
    const d = Math.hypot(screenX - p.sx, screenY - p.sy);
    if (d < bestDist) {
      bestDist = d;
      bestId = actor.id;
    }
  }
  return bestId;
}

// Browser-side non-blocking image cache for Stage artworks + 32 Character Portraits
const imageCache = new Map<string, HTMLImageElement>();

export function getCachedStageImage(skin: DevHqSkinMode): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const url = STAGE_IMAGE_URLS[skin];
  let img = imageCache.get(url);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.src = url;
    imageCache.set(url, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

export function getCachedPortraitImage(
  nickname: string,
  skin: DevHqSkinMode
): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const url = getPortraitUrl(nickname, skin);
  let img = imageCache.get(url);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.src = url;
    imageCache.set(url, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

export function getCachedSpriteImage(
  nickname: string,
  skin: DevHqSkinMode,
  pose: SpritePoseKind = 'stand'
): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const url = getSpriteUrl(nickname, skin, pose);
  let img = imageCache.get(url);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.src = url;
    imageCache.set(url, img);
  }
  if (img.complete && img.naturalWidth > 0) return img;
  if (pose !== 'stand') {
    return getCachedSpriteImage(nickname, skin, 'stand');
  }
  return null;
}

/**
 * iNVTRY Unified Dual-Shell (16-Tile 2K / 8K UHD Day-White <-> Sunset OLED Noir)
 * + Independent Nano Banana Pro Stitch Furniture Entity Engine.
 *
 * - Powers BOTH Isometric Pixel (`pixel-tycoon`) AND Isometric 3D Clay Diorama (`clay-diorama`).
 * - Renders pixel-locked Daylight-White and OLED-Noir 16-tile (4x4 2K = 7680x4320 8K UHD) empty
 *   architectural shells with viewport frustum culling, smoothly cross-fading walls from luminous
 *   white during the day to sleek OLED Noir black at sunset synced 1:1 with `/app` solar/weather state.
 * - Spawns ALL desks, 4-way swivel chairs, separated backrest occluders, personal laptops, personal
 *   desk props, and an auto-expanding Grand Boardroom (16 -> 24 -> 32+ seats) as independent Y-sorted entities.
 * - Renders bespoke self-chosen AI employee sprites with dual walking poses (`walk` carrying folded
 *   laptop for boardroom/peer dispatch vs. `walk-handsfree` for Espresso break / ARO Kudos visit).
 */

import type {
  DevHqCameraZone,
  DevHqLocale,
  DevHqSkinMode,
  OfficeSimCamera,
  OfficeSimState,
  SimActor,
} from './devHqTypes.ts';
import { getAssignedDeskProfile } from './deskDecorCatalog.ts';
import {
  computeStageTransform,
  getCachedLaptopImage,
  getCachedOfficeChairImage,
  getCachedSpriteImage,
  stageUVToScreen,
  type StageDrawTransform,
} from './officeStageAssets.ts';
import {
  computeShellNoirAlpha,
  computeSunShadowVector,
  createDefaultWeatherState,
  drawDirectionalEntityShadow,
  drawOfficeWeatherAndLightingOverlay,
  type DevHqWeatherState,
} from './officeWeatherShadowOverlay.ts';

export const SHELL_16_COLS = 4;
export const SHELL_16_ROWS = 4;

const imageCache = new Map<string, HTMLImageElement | 'error'>();

function getCachedImg(url: string): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const existing = imageCache.get(url);
  if (existing === 'error') return null;
  if (existing) {
    return existing.complete && existing.naturalWidth > 0 ? existing : null;
  }
  const img = new Image();
  img.decoding = 'async';
  img.onerror = () => {
    imageCache.set(url, 'error');
  };
  img.src = url;
  imageCache.set(url, img);
  return img.complete && img.naturalWidth > 0 ? img : null;
}

function skinFolder(skin: DevHqSkinMode): 'pixel' | 'clay' {
  return skin === 'pixel-tycoon' ? 'pixel' : 'clay';
}

export interface IsoModularWorkstation {
  readonly actorId: string;
  readonly u: number;
  readonly v: number;
  readonly facing: 'SE' | 'NW';
  readonly deskStyle: 'walnut' | 'oak' | 'alabaster' | 'carbon';
}

/**
 * Pixel (`nbp_pixel_hq_b` / `nbp_pixel_hq_b_day_white`) calibrated empty room workstations:
 * - Executive Triumvirate + ARO Audit: Center-bottom walnut herringbone glass suite (`u: 0.36..0.56, v: 0.61..0.82`)
 * - CEO 4 Business & Finance + CTO 6 3D Atelier: Upper-right expansive slate atelier hall (`u: 0.58..0.90, v: 0.32..0.57`)
 * - Grand Boardroom: Massive upper-left hall (`u: 0.12..0.44, v: 0.27..0.54`) reserved 100% for 16->32+ boardroom!
 */
export const PIXEL_MODULAR_WORKSTATIONS: readonly IsoModularWorkstation[] = [
  // Executive Triumvirate (walnut herringbone glass suite, north row facing SE)
  { actorId: 'exec-ceo', u: 0.405, v: 0.655, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'exec-aro', u: 0.455, v: 0.625, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'exec-cto', u: 0.505, v: 0.658, facing: 'SE', deskStyle: 'walnut' },

  // ARO 3 Audit & Talent Departments (walnut herringbone glass suite, south row facing NW)
  { actorId: 'dept-aro-audit', u: 0.422, v: 0.755, facing: 'NW', deskStyle: 'walnut' },
  { actorId: 'dept-aro-eval', u: 0.472, v: 0.785, facing: 'NW', deskStyle: 'walnut' },
  { actorId: 'dept-aro-talent', u: 0.522, v: 0.742, facing: 'NW', deskStyle: 'walnut' },

  // CEO 4 Business & Finance Departments (upper-right hall west bay)
  { actorId: 'dept-ceo-finance', u: 0.618, v: 0.415, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'dept-ceo-treasury', u: 0.668, v: 0.382, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'dept-ceo-marketing', u: 0.648, v: 0.488, facing: 'NW', deskStyle: 'walnut' },
  { actorId: 'dept-ceo-sales', u: 0.700, v: 0.455, facing: 'NW', deskStyle: 'walnut' },

  // CTO 6 Engineering & 3D Fashion Atelier Departments (upper-right hall east bay along runway alcove)
  { actorId: 'dept-cto-3d-ai', u: 0.728, v: 0.352, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-stitch', u: 0.782, v: 0.382, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-client', u: 0.836, v: 0.415, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-backend', u: 0.760, v: 0.468, facing: 'NW', deskStyle: 'carbon' },
  { actorId: 'dept-cto-qc', u: 0.812, v: 0.495, facing: 'NW', deskStyle: 'carbon' },
  { actorId: 'dept-cto-security', u: 0.864, v: 0.465, facing: 'NW', deskStyle: 'carbon' },
];

/**
 * 3D Clay (`nbp_clay_hq_b` / `nbp_clay_hq_b_day_white`) calibrated empty room workstations:
 * - Lower-left 3-bay herringbone wing (`u: 0.11..0.46, v: 0.47..0.77`): Executive 3 + CEO 4 + ARO 3
 * - Upper-right terrazzo 3D Fashion Atelier (`u: 0.60..0.89, v: 0.35..0.60`): CTO 6
 * - Grand Boardroom: Upper-left-center hall (`u: 0.24..0.52, v: 0.21..0.43`) reserved 100% for 16->32+ boardroom!
 */
export const CLAY_MODULAR_WORKSTATIONS: readonly IsoModularWorkstation[] = [
  // Executive Triumvirate (leftmost herringbone bay)
  { actorId: 'exec-ceo', u: 0.148, v: 0.542, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'exec-aro', u: 0.195, v: 0.508, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'exec-cto', u: 0.222, v: 0.572, facing: 'NW', deskStyle: 'walnut' },

  // CEO 4 Business & Finance Departments (middle herringbone bay)
  { actorId: 'dept-ceo-finance', u: 0.268, v: 0.585, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'dept-ceo-treasury', u: 0.312, v: 0.555, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'dept-ceo-marketing', u: 0.285, v: 0.655, facing: 'NW', deskStyle: 'walnut' },
  { actorId: 'dept-ceo-sales', u: 0.335, v: 0.625, facing: 'NW', deskStyle: 'walnut' },

  // ARO 3 Audit & Talent Departments (rightmost herringbone bay)
  { actorId: 'dept-aro-audit', u: 0.365, v: 0.672, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'dept-aro-eval', u: 0.412, v: 0.645, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'dept-aro-talent', u: 0.402, v: 0.722, facing: 'NW', deskStyle: 'walnut' },

  // CTO 6 Engineering & 3D Fashion Atelier Departments (upper-right terrazzo hall)
  { actorId: 'dept-cto-3d-ai', u: 0.675, v: 0.418, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-stitch', u: 0.735, v: 0.448, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-client', u: 0.798, v: 0.478, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-backend', u: 0.715, v: 0.525, facing: 'NW', deskStyle: 'carbon' },
  { actorId: 'dept-cto-qc', u: 0.775, v: 0.555, facing: 'NW', deskStyle: 'carbon' },
  { actorId: 'dept-cto-security', u: 0.838, v: 0.525, facing: 'NW', deskStyle: 'carbon' },
];

// Kept exported for backward-compatible unit test imports
export const ISO_MODULAR_WORKSTATIONS = PIXEL_MODULAR_WORKSTATIONS;

function getWorkstationListForSkin(skin: DevHqSkinMode): readonly IsoModularWorkstation[] {
  return skin === 'clay-diorama' ? CLAY_MODULAR_WORKSTATIONS : PIXEL_MODULAR_WORKSTATIONS;
}

export interface DynamicBoardroomSeat {
  readonly u: number;
  readonly v: number;
  readonly facing: 'SE' | 'NW';
  readonly ring: 'primary' | 'outer';
}

interface BoardroomGeometry {
  readonly startU: number;
  readonly startV: number;
  readonly endU: number;
  readonly endV: number;
  readonly centerU: number;
  readonly centerV: number;
}

function getBoardroomGeometry(skin: DevHqSkinMode): BoardroomGeometry {
  if (skin === 'clay-diorama') {
    return {
      startU: 0.285,
      startV: 0.345,
      endU: 0.445,
      endV: 0.265,
      centerU: 0.365,
      centerV: 0.305,
    };
  }
  return {
    startU: 0.148,
    startV: 0.455,
    endU: 0.378,
    endV: 0.325,
    centerU: 0.263,
    centerV: 0.390,
  };
}

/**
 * Dynamically expands Grand Boardroom seating from 16 -> 24 -> 32+ (up to 40) seats as new AI
 * employees are hired. Seats <=24 sit directly along the modular travertine conference table;
 * overflow seats >24 automatically spawn an outer executive gallery lounge ring.
 */
export function computeExpandableBoardroomSeats(
  totalCount: number,
  skin: DevHqSkinMode = 'pixel-tycoon'
): DynamicBoardroomSeat[] {
  const seatCount = Math.max(16, totalCount);
  const primaryCount = Math.min(24, seatCount);
  const outerCount = Math.max(0, seatCount - primaryCount);
  const perSide = Math.ceil(primaryCount / 2);
  const geom = getBoardroomGeometry(skin);
  const seats: DynamicBoardroomSeat[] = [];

  for (let i = 0; i < perSide; i += 1) {
    const t = perSide === 1 ? 0.5 : i / (perSide - 1);
    const baseU = geom.startU + (geom.endU - geom.startU) * t;
    const baseV = geom.startV + (geom.endV - geom.startV) * t;
    seats.push({ u: baseU - 0.018, v: baseV - 0.036, facing: 'SE', ring: 'primary' });
  }
  for (let i = 0; i < primaryCount - perSide; i += 1) {
    const t = perSide === 1 ? 0.5 : i / (perSide - 1);
    const baseU = geom.startU + (geom.endU - geom.startU) * t;
    const baseV = geom.startV + (geom.endV - geom.startV) * t;
    seats.push({ u: baseU + 0.022, v: baseV + 0.038, facing: 'NW', ring: 'primary' });
  }
  for (let i = 0; i < outerCount; i += 1) {
    const t = outerCount === 1 ? 0.5 : i / (outerCount - 1);
    const baseU = geom.startU + (geom.endU - geom.startU) * t;
    const baseV = geom.startV + (geom.endV - geom.startV) * t;
    seats.push({ u: baseU + 0.048, v: baseV + 0.072, facing: 'NW', ring: 'outer' });
  }
  return seats;
}

function getEspressoUV(skin: DevHqSkinMode): { u: number; v: number } {
  return skin === 'clay-diorama' ? { u: 0.655, v: 0.745 } : { u: 0.725, v: 0.765 };
}

export function getIsoModularCameraPreset(
  zone: DevHqCameraZone,
  isMobile: boolean,
  skin: DevHqSkinMode = 'pixel-tycoon'
): { targetX: number; targetY: number; targetZoom: number } {
  if (zone === 'ALL') {
    return { targetX: 0, targetY: 0, targetZoom: isMobile ? 1.05 : 1.02 };
  }
  const focusZoom = isMobile ? 1.65 : 1.6;
  const focusUV: Record<Exclude<DevHqCameraZone, 'ALL'>, { u: number; v: number }> =
    skin === 'clay-diorama'
      ? {
          BOARDROOM: { u: 0.37, v: 0.31 },
          CTO: { u: 0.74, v: 0.48 },
          CEO: { u: 0.25, v: 0.59 },
          ARO: { u: 0.39, v: 0.69 },
        }
      : {
          BOARDROOM: { u: 0.27, v: 0.39 },
          CTO: { u: 0.77, v: 0.45 },
          CEO: { u: 0.54, v: 0.54 },
          ARO: { u: 0.47, v: 0.72 },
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

interface ResolvedIsoActorPose {
  readonly u: number;
  readonly v: number;
  readonly facing: 'SE' | 'NW';
  readonly facingLeft: boolean;
  readonly isSeated: boolean;
  readonly isMoving: boolean;
  readonly isWorking: boolean;
  readonly isVoting: boolean;
  readonly isIdle: boolean;
}

function getWorkstationForActor(
  actorId: string,
  index: number,
  skin: DevHqSkinMode
): IsoModularWorkstation {
  const list = getWorkstationListForSkin(skin);
  const existing = list.find((ws) => ws.actorId === actorId);
  if (existing) return existing;
  const extraIdx = Math.max(0, index - list.length);
  return {
    actorId,
    u: 0.60 + (extraIdx % 4) * 0.055,
    v: 0.44 + Math.floor(extraIdx / 4) * 0.055,
    facing: extraIdx % 2 === 0 ? 'SE' : 'NW',
    deskStyle: 'carbon',
  };
}

function resolveIsoModularActorPose(
  actor: SimActor,
  allActors: readonly SimActor[],
  boardSeats: readonly DynamicBoardroomSeat[],
  skin: DevHqSkinMode
): ResolvedIsoActorPose {
  const idx = Math.max(0, allActors.findIndex((a) => a.id === actor.id));
  const ws = getWorkstationForActor(actor.id, idx, skin);
  const bSeat = boardSeats[idx % boardSeats.length];
  const espUV = getEspressoUV(skin);

  const isVoting = actor.state === 'COUNCIL_VOTE';
  const isMoving =
    actor.state === 'WALKING_TO_PEER' ||
    actor.state === 'WALKING_TO_BOARDROOM' ||
    (actor.subPhase !== 'ACTIVE' &&
      (actor.state === 'ARO_KUDOS_VISIT' ||
        actor.state === 'ESPRESSO_BREAK' ||
        actor.state === 'PEER_DIALOGUE'));
  const isWorking =
    actor.state === 'WORKING_TASK' ||
    actor.state === 'TYPING_AT_DESK' ||
    actor.state === 'PEER_DIALOGUE' ||
    isVoting;
  const isSeated =
    actor.state === 'IDLE_AT_DESK' ||
    actor.state === 'WORKING_TASK' ||
    actor.state === 'TYPING_AT_DESK' ||
    isVoting;
  const isIdle = actor.state === 'IDLE_AT_DESK';

  const pathRatio =
    actor.path.length > 0
      ? Math.max(0, Math.min(1, (actor.pathIndex + actor.stepProgress) / actor.path.length))
      : 0.5;

  if (isVoting) {
    return {
      u: bSeat.u,
      v: bSeat.v,
      facing: bSeat.facing,
      facingLeft: bSeat.facing === 'SE',
      isSeated: true,
      isMoving: false,
      isWorking: true,
      isVoting: true,
      isIdle: false,
    };
  }

  if (actor.state === 'WALKING_TO_BOARDROOM') {
    const u = ws.u + (bSeat.u - ws.u) * pathRatio;
    const v = ws.v + (bSeat.v - ws.v) * pathRatio;
    return {
      u,
      v,
      facing: bSeat.v < ws.v ? 'NW' : 'SE',
      facingLeft: bSeat.u < ws.u,
      isSeated: false,
      isMoving: true,
      isWorking: false,
      isVoting: false,
      isIdle: false,
    };
  }

  if (actor.state === 'ESPRESSO_BREAK') {
    const targetU = espUV.u + ((idx % 3) - 1) * 0.022;
    const targetV = espUV.v + 0.018;
    const p = actor.subPhase === 'ACTIVE' ? 1 : actor.subPhase === 'RETURNING' ? 1 - pathRatio : pathRatio;
    return {
      u: ws.u + (targetU - ws.u) * p,
      v: ws.v + (targetV - ws.v) * p,
      facing: 'SE',
      facingLeft: targetU < ws.u,
      isSeated: false,
      isMoving: actor.subPhase !== 'ACTIVE',
      isWorking: false,
      isVoting: false,
      isIdle: false,
    };
  }

  if (
    actor.state === 'WALKING_TO_PEER' ||
    actor.state === 'PEER_DIALOGUE' ||
    actor.state === 'ARO_KUDOS_VISIT'
  ) {
    const peerIdx = Math.max(0, allActors.findIndex((a) => a.id === actor.targetPeerId));
    const peerWs = getWorkstationForActor(actor.targetPeerId || 'exec-ceo', peerIdx, skin);
    const targetU = peerWs.u + (peerWs.u > ws.u ? -0.025 : 0.025);
    const targetV = peerWs.v + 0.015;
    const p = actor.subPhase === 'ACTIVE' ? 1 : actor.subPhase === 'RETURNING' ? 1 - pathRatio : pathRatio;
    return {
      u: ws.u + (targetU - ws.u) * p,
      v: ws.v + (targetV - ws.v) * p,
      facing: 'SE',
      facingLeft: targetU < ws.u,
      isSeated: false,
      isMoving: actor.subPhase !== 'ACTIVE',
      isWorking: actor.subPhase === 'ACTIVE',
      isVoting: false,
      isIdle: false,
    };
  }

  return {
    u: ws.u,
    v: ws.v,
    facing: ws.facing,
    facingLeft: false,
    isSeated,
    isMoving,
    isWorking,
    isVoting,
    isIdle,
  };
}

export function pickIsoModularActorAtScreen(
  canvasX: number,
  canvasY: number,
  actors: readonly SimActor[],
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  skin: DevHqSkinMode = 'pixel-tycoon'
): string | null {
  const boardSeats = computeExpandableBoardroomSeats(actors.length, skin);
  const tf = computeStageTransform(camera, vpW, vpH);
  const hitRadius = Math.max(22, 28 * tf.scale);
  let bestId: string | null = null;
  let bestDist = Infinity;

  for (const actor of actors) {
    const pose = resolveIsoModularActorPose(actor, actors, boardSeats, skin);
    const pos = stageUVToScreen({ u: pose.u, v: pose.v }, camera, vpW, vpH);
    const d = Math.hypot(canvasX - pos.sx, canvasY - (pos.sy - 14 * tf.scale));
    if (d <= hitRadius && d < bestDist) {
      bestId = actor.id;
      bestDist = d;
    }
  }
  return bestId;
}

function drawModularDeskSprite(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  scale: number,
  deskStyle: IsoModularWorkstation['deskStyle'],
  facing: 'SE' | 'NW',
  skin: DevHqSkinMode
): void {
  const folder = skinFolder(skin);
  const styleSlug = deskStyle === 'carbon' ? 'carbon' : 'walnut';
  const dirSlug = facing === 'SE' ? 'se' : 'sw';
  const deskImg = getCachedImg(`/assets/dev-hq/furniture/${folder}/desk-${styleSlug}-${dirSlug}.webp?v=4`);
  const s = Math.max(0.35, scale * 1.04);

  if (deskImg) {
    const targetW = 54 * s;
    const targetH = targetW / (deskImg.naturalWidth / deskImg.naturalHeight);
    ctx.save();
    ctx.imageSmoothingEnabled = skin === 'clay-diorama';
    ctx.drawImage(deskImg, sx - targetW * 0.5, sy - targetH * 0.58, targetW, targetH);
    ctx.restore();
    return;
  }

  // Fallback minimalist isometric slab while image streams in
  const hw = 24 * s;
  const hh = 12 * s;
  ctx.save();
  ctx.fillStyle = styleSlug === 'carbon' ? '#27272A' : '#8C6239';
  ctx.beginPath();
  ctx.moveTo(sx, sy - hh);
  ctx.lineTo(sx + hw, sy);
  ctx.lineTo(sx, sy + hh);
  ctx.lineTo(sx - hw, sy);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawExpandableBoardroomTable(
  ctx: CanvasRenderingContext2D,
  state: OfficeSimState,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  scale: number,
  skin: DevHqSkinMode
): void {
  const folder = skinFolder(skin);
  const geom = getBoardroomGeometry(skin);
  const s = Math.max(0.35, scale * 1.04);

  const pStart = stageUVToScreen({ u: geom.startU, v: geom.startV }, camera, vpW, vpH);
  const pEnd = stageUVToScreen({ u: geom.endU, v: geom.endV }, camera, vpW, vpH);
  const spanPx = Math.hypot(pEnd.sx - pStart.sx, pEnd.sy - pStart.sy);
  const targetW = (skin === 'clay-diorama' ? 68 : 82) * s;
  const seatCount = Math.max(16, state.actors.length);
  const minLeaves = seatCount <= 16 ? 5 : seatCount <= 24 ? 7 : 9;
  const totalParts = Math.max(minLeaves, Math.ceil(spanPx / Math.max(18, targetW * 0.42)) + 1);

  const capL = getCachedImg(`/assets/dev-hq/furniture/${folder}/boardroom-cap-left.webp?v=4`);
  const midLeaf = getCachedImg(`/assets/dev-hq/furniture/${folder}/boardroom-leaf-mid.webp?v=4`);
  const capR = getCachedImg(`/assets/dev-hq/furniture/${folder}/boardroom-cap-right.webp?v=4`);

  // Draw modular travertine+brass segments back-to-front (end -> start) with seamless overlap
  for (let i = totalParts - 1; i >= 0; i -= 1) {
    const t = totalParts === 1 ? 0.5 : i / (totalParts - 1);
    const u = geom.startU + (geom.endU - geom.startU) * t;
    const v = geom.startV + (geom.endV - geom.startV) * t;
    const pos = stageUVToScreen({ u, v }, camera, vpW, vpH);
    const sprite = i === 0 ? capL : i === totalParts - 1 ? capR : midLeaf;
    if (sprite) {
      const targetH = targetW / (sprite.naturalWidth / sprite.naturalHeight);
      ctx.save();
      ctx.imageSmoothingEnabled = skin === 'clay-diorama';
      ctx.drawImage(sprite, pos.sx - targetW * 0.5, pos.sy - targetH * 0.55, targetW, targetH);
      ctx.restore();
    }
  }
}

function drawIndependentIsoChair(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  facing: 'SE' | 'NW',
  scale: number,
  layer: 'full' | 'backrest-only',
  skin: DevHqSkinMode,
  isBoardroom = false
): void {
  const folder = skinFolder(skin);
  const s = Math.max(0.35, scale * 1.04);

  if (layer === 'backrest-only') {
    if (isBoardroom) return;
    const backImg = getCachedOfficeChairImage(skin);
    if (!backImg || backImg.naturalHeight <= 0) return;
    const bh = 21 * s;
    const bw = bh * (backImg.naturalWidth / backImg.naturalHeight);
    ctx.save();
    ctx.translate(sx + 2 * s, sy + 5 * s);
    ctx.imageSmoothingEnabled = skin === 'clay-diorama';
    ctx.drawImage(backImg, -bw * 0.5, -bh, bw, bh);
    ctx.restore();
    return;
  }

  const chairUrl = isBoardroom
    ? `/assets/dev-hq/furniture/${folder}/boardroom-chair.webp?v=4`
    : `/assets/dev-hq/furniture/${folder}/chair-${facing === 'SE' ? 'se' : 'nw'}.webp?v=4`;
  const chairImg = getCachedImg(chairUrl) || getCachedOfficeChairImage(skin);
  if (!chairImg || chairImg.naturalHeight <= 0) return;

  const chairH = (isBoardroom ? 29 : 31) * s;
  const chairW = chairH * (chairImg.naturalWidth / chairImg.naturalHeight);
  ctx.save();
  ctx.translate(sx, sy + 9 * s);
  if (isBoardroom && facing === 'NW') {
    ctx.scale(-1, 1);
  }
  ctx.imageSmoothingEnabled = skin === 'clay-diorama';
  ctx.drawImage(chairImg, -chairW * 0.5, -chairH, chairW, chairH);
  ctx.restore();
}

function draw16TileLayer(
  ctx: CanvasRenderingContext2D,
  shellKey: string,
  tf: StageDrawTransform,
  vpW: number,
  vpH: number,
  alpha: number
): void {
  if (alpha <= 0.005) return;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const preview = getCachedImg(`/assets/dev-hq/shell-16/${shellKey}/preview.webp?v=2`);
  if (preview) {
    ctx.drawImage(preview, tf.drawX, tf.drawY, tf.drawW, tf.drawH);
  }

  const tileW = tf.drawW / SHELL_16_COLS;
  const tileH = tf.drawH / SHELL_16_ROWS;
  for (let r = 0; r < SHELL_16_ROWS; r += 1) {
    const ty = tf.drawY + r * tileH;
    if (ty + tileH < -32 || ty > vpH + 32) continue;
    for (let c = 0; c < SHELL_16_COLS; c += 1) {
      const tx = tf.drawX + c * tileW;
      if (tx + tileW < -32 || tx > vpW + 32) continue;
      const tileImg = getCachedImg(`/assets/dev-hq/shell-16/${shellKey}/tile_r${r}_c${c}.webp?v=2`);
      if (!tileImg) continue;
      ctx.drawImage(tileImg, tx, ty, tileW + 0.6, tileH + 0.6);
    }
  }
  ctx.restore();
}

function lerpChannel(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

interface LabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function placeLabel(candidate: LabelRect, placed: LabelRect[]): LabelRect {
  const rect = { ...candidate };
  for (let i = 0; i < 6; i += 1) {
    const hit = placed.some(
      (p) =>
        rect.x < p.x + p.w + 4 &&
        rect.x + rect.w + 4 > p.x &&
        rect.y < p.y + p.h + 3 &&
        rect.y + rect.h + 3 > p.y
    );
    if (!hit) break;
    rect.y -= rect.h + 3;
  }
  placed.push(rect);
  return rect;
}

export function renderIsometricModularHqCanvas(
  ctx: CanvasRenderingContext2D,
  state: OfficeSimState,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  skin: DevHqSkinMode,
  locale: DevHqLocale,
  selectedActorId: string,
  weather?: DevHqWeatherState
): void {
  const activeWeather = weather ?? createDefaultWeatherState();
  const sun = computeSunShadowVector(activeWeather);
  const noirAlpha = computeShellNoirAlpha(activeWeather);
  const folder = skinFolder(skin);

  ctx.save();
  // Smooth outer backdrop matching Day-White <-> OLED Noir architectural shells
  if (skin === 'clay-diorama') {
    const r = lerpChannel(245, 5, noirAlpha);
    const g = lerpChannel(244, 5, noirAlpha);
    const b = lerpChannel(240, 7, noirAlpha);
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
  } else {
    ctx.fillStyle = '#000000';
  }
  ctx.fillRect(0, 0, vpW, vpH);

  const tf = computeStageTransform(camera, vpW, vpH);

  // 1. Pixel-Locked Dual-Shell 16-Tile 2K (8K UHD) Day-White <-> Sunset OLED Noir Cross-Fade
  if (noirAlpha < 0.995) {
    draw16TileLayer(ctx, `${folder}-day`, tf, vpW, vpH, 1.0);
  }
  if (noirAlpha > 0.005) {
    draw16TileLayer(ctx, `${folder}-night`, tf, vpW, vpH, noirAlpha);
  }

  // 2. Unified Isometric Y-Sorted Entity Render Queue
  type EntityItem = { sortV: number; tie: number; draw: () => void };
  const queue: EntityItem[] = [];
  const boardSeats = computeExpandableBoardroomSeats(state.actors.length, skin);
  const boardGeom = getBoardroomGeometry(skin);
  const actorById = new Map<string, SimActor>(state.actors.map((a) => [a.id, a]));
  const actorTopMap = new Map<string, { sx: number; sy: number; pose: ResolvedIsoActorPose }>();
  const workstations = getWorkstationListForSkin(skin);

  // 2a. Expandable Grand Boardroom Table + Dynamic Independent Chairs (16 -> 24 -> 32+ seats)
  queue.push({
    sortV: boardGeom.centerV,
    tie: 2,
    draw: () => drawExpandableBoardroomTable(ctx, state, camera, vpW, vpH, tf.scale, skin),
  });
  for (const bs of boardSeats) {
    const pos = stageUVToScreen({ u: bs.u, v: bs.v }, camera, vpW, vpH);
    queue.push({
      sortV: bs.v - 0.008,
      tie: 0,
      draw: () => drawIndependentIsoChair(ctx, pos.sx, pos.sy, bs.facing, tf.scale, 'full', skin, true),
    });
    if (bs.facing === 'NW') {
      queue.push({
        sortV: bs.v + 0.008,
        tie: 4,
        draw: () => drawIndependentIsoChair(ctx, pos.sx, pos.sy, bs.facing, tf.scale, 'backrest-only', skin, true),
      });
    }
  }

  // 2b. All Independent Workstations (Desks + Chairs + Laptops + Personal Stitch Props)
  const totalWorkstations = Math.max(workstations.length, state.actors.length);
  for (let i = 0; i < totalWorkstations; i += 1) {
    const ws =
      i < workstations.length
        ? workstations[i]
        : getWorkstationForActor(state.actors[i]?.id || `hire-${i}`, i, skin);
    const actor = actorById.get(ws.actorId);
    const pose = actor ? resolveIsoModularActorPose(actor, state.actors, boardSeats, skin) : null;
    const seatPos = stageUVToScreen({ u: ws.u, v: ws.v }, camera, vpW, vpH);

    const deskU = ws.facing === 'SE' ? ws.u + 0.017 : ws.u - 0.017;
    const deskV = ws.facing === 'SE' ? ws.v + 0.020 : ws.v - 0.020;
    const deskPos = stageUVToScreen({ u: deskU, v: deskV }, camera, vpW, vpH);

    queue.push({
      sortV: ws.v - 0.008,
      tie: 0,
      draw: () => drawIndependentIsoChair(ctx, seatPos.sx, seatPos.sy, ws.facing, tf.scale, 'full', skin),
    });

    queue.push({
      sortV: deskV,
      tie: 2,
      draw: () => {
        drawModularDeskSprite(ctx, deskPos.sx, deskPos.sy, tf.scale, ws.deskStyle, ws.facing, skin);
        const s = Math.max(0.35, tf.scale * 1.04);

        // Personal Stitch Laptop on desk only while employee is seated at desk
        if (actor && pose && pose.isSeated && !pose.isVoting) {
          const laptopImg = getCachedLaptopImage(skin, ws.facing === 'SE' ? 'open-back' : 'open-screen');
          if (laptopImg && laptopImg.naturalHeight > 0) {
            const lw = 18 * s;
            const lh = lw / (laptopImg.naturalWidth / laptopImg.naturalHeight);
            ctx.save();
            ctx.translate(deskPos.sx, deskPos.sy - 3 * s);
            ctx.imageSmoothingEnabled = skin === 'clay-diorama';
            ctx.drawImage(laptopImg, -lw * 0.5, -lh * 0.72, lw, lh);
            ctx.restore();
          }
        }

        // Personal Stitch Desk Props
        if (actor) {
          const placedIds = state.deskDecorByActor?.[actor.id] || [];
          const profile = getAssignedDeskProfile(actor.id);
          placedIds.forEach((itemId, pIdx) => {
            const item = profile.items.find((it) => it.id === itemId);
            if (!item) return;
            const propImg = getCachedImg(`/assets/dev-hq/props/${folder}/${item.propKind}.webp?v=4`);
            if (!propImg || propImg.naturalHeight <= 0) return;
            const size = 14 * s;
            const aspect = propImg.naturalWidth / propImg.naturalHeight;
            const dw = aspect >= 1 ? size : size * aspect;
            const dh = aspect >= 1 ? size / aspect : size;
            const ox = pIdx === 0 ? -13 * s : pIdx === 1 ? 13 * s : -6 * s;
            const oy = pIdx === 2 ? -6 * s : 1 * s;
            ctx.save();
            ctx.imageSmoothingEnabled = skin === 'clay-diorama';
            ctx.drawImage(propImg, deskPos.sx + ox - dw * 0.5, deskPos.sy + oy - dh * 0.85, dw, dh);
            ctx.restore();
          });
        }
      },
    });

    if (ws.facing === 'NW') {
      queue.push({
        sortV: ws.v + 0.008,
        tie: 4,
        draw: () => drawIndependentIsoChair(ctx, seatPos.sx, seatPos.sy, ws.facing, tf.scale, 'backrest-only', skin),
      });
    }
  }

  // 2c. All 16+ Live Characters (Self-Chosen Bespoke Sprites + True Dual Walk Motion)
  const charScale = Math.max(0.35, tf.scale * 1.04);
  for (const actor of state.actors) {
    const pose = resolveIsoModularActorPose(actor, state.actors, boardSeats, skin);
    const pos = stageUVToScreen({ u: pose.u, v: pose.v }, camera, vpW, vpH);
    const isSelected = actor.id === selectedActorId;

    queue.push({
      sortV: pose.v,
      tie: 1,
      draw: () => {
        const bounce = pose.isMoving
          ? Math.abs(Math.sin(state.elapsedSec * 11 + actor.leader.draftOrder)) * 3.5 * charScale
          : pose.isWorking && !pose.isVoting
            ? Math.sin(state.elapsedSec * 13 + actor.leader.draftOrder) * 0.6 * charScale
            : 0;
        const cx = pos.sx;
        const cy = pos.sy - bounce;

        drawDirectionalEntityShadow(
          ctx,
          pos.sx,
          pos.sy + 3 * charScale,
          10 * charScale,
          4.6 * charScale,
          charScale,
          sun
        );

        if (isSelected || pose.isMoving || pose.isWorking) {
          ctx.save();
          ctx.strokeStyle = isSelected ? '#D6B889' : pose.isMoving ? '#4ADE80' : 'rgba(74,222,128,0.55)';
          ctx.fillStyle = isSelected ? 'rgba(214,184,137,0.22)' : 'rgba(74,222,128,0.12)';
          ctx.lineWidth = isSelected ? 1.8 : 1.2;
          ctx.beginPath();
          ctx.ellipse(pos.sx, pos.sy + 3 * charScale, 12.5 * charScale, 5.8 * charScale, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }

        const carriesLaptop =
          pose.isMoving &&
          actor.state !== 'ESPRESSO_BREAK' &&
          actor.state !== 'ARO_KUDOS_VISIT';
        const desiredPose = pose.isSeated
          ? pose.facing === 'NW'
            ? 'seated-back'
            : 'seated'
          : pose.isMoving
            ? carriesLaptop
              ? 'walk'
              : 'walk-handsfree'
            : 'stand';
        const sprite = getCachedSpriteImage(actor.leader.nickname, skin, desiredPose);
        if (sprite && sprite.naturalHeight > 0) {
          const spriteH = (pose.isSeated ? 39 : 44) * charScale * (isSelected ? 1.06 : 1.0);
          const aspect = Math.min(1.15, Math.max(0.32, sprite.naturalWidth / sprite.naturalHeight));
          const spriteW = spriteH * aspect;
          const sinkY = pose.isSeated ? 7.5 * charScale : 3.0 * charScale;

          ctx.save();
          ctx.translate(cx, cy + sinkY);
          ctx.scale(pose.facingLeft ? -1 : 1, 1);
          ctx.imageSmoothingEnabled = skin === 'clay-diorama';
          ctx.drawImage(sprite, -spriteW * 0.5, -spriteH, spriteW, spriteH);
          ctx.restore();

          actorTopMap.set(actor.id, { sx: cx, sy: cy + sinkY - spriteH - 2 * charScale, pose });
        }
      },
    });
  }

  queue.sort((a, b) => (Math.abs(a.sortV - b.sortV) > 0.0002 ? a.sortV - b.sortV : a.tie - b.tie));
  for (const item of queue) {
    item.draw();
  }

  // 3. Espresso Machine Steam & 1:1 `/app` Live Weather / Yellow Dust / Sun Shafts Overlay
  const espPos = stageUVToScreen(getEspressoUV(skin), camera, vpW, vpH);
  for (let i = 0; i < 3; i += 1) {
    const phase = (state.elapsedSec * 0.75 + i * 0.33) % 1;
    const sx = espPos.sx + 5 * tf.scale + Math.sin(state.elapsedSec * 2.4 + i * 2) * 3 * tf.scale;
    const sy = espPos.sy - 14 * tf.scale - phase * 18 * tf.scale;
    ctx.fillStyle = `rgba(255,255,255,${((1 - phase) * 0.6).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(sx, sy, (2.1 + phase * 2.2) * tf.scale, 0, Math.PI * 2);
    ctx.fill();
  }
  drawOfficeWeatherAndLightingOverlay(ctx, activeWeather, tf, vpW, vpH, state.elapsedSec);

  // 4. Collision-Free Nameplates & Speech Bubbles
  const z = Math.max(0.78, Math.min(1.5, camera.zoom));
  const placed: LabelRect[] = [];
  const prioritized = [...state.actors].sort((a, b) => {
    const sa = (a.id === selectedActorId ? 100 : 0) + (a.leader.isExecutive ? 40 : 0);
    const sb = (b.id === selectedActorId ? 100 : 0) + (b.leader.isExecutive ? 40 : 0);
    return sb - sa;
  });

  for (const actor of prioritized) {
    const info = actorTopMap.get(actor.id);
    if (!info) continue;
    const isSelected = actor.id === selectedActorId;
    const isActive = info.pose.isMoving || info.pose.isWorking;
    const isDarkPill = actor.id === 'exec-ceo' || isSelected || noirAlpha > 0.5;
    const tagText = actor.leader.isExecutive
      ? `${actor.leader.nickname} (${actor.leader.officeOrWing})`
      : actor.leader.nickname;

    ctx.save();
    ctx.font = `600 ${Math.max(9.5, Math.round(10 * z))}px -apple-system, BlinkMacSystemFont, 'Pretendard', sans-serif`;
    const tw = ctx.measureText(tagText).width + 22 * z;
    const th = 17.5 * z;
    const rect = placeLabel(
      { x: info.sx - tw * 0.5, y: info.sy - th - 4 * z, w: tw, h: th },
      placed
    );
    ctx.fillStyle = isDarkPill ? 'rgba(20,20,24,0.92)' : 'rgba(255,255,255,0.94)';
    ctx.strokeStyle = isSelected
      ? '#D6B889'
      : isActive
        ? 'rgba(74,222,128,0.60)'
        : isDarkPill
          ? 'rgba(245,245,247,0.18)'
          : 'rgba(24,24,27,0.16)';
    ctx.lineWidth = isSelected ? 1.4 : 1;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 8.5 * z);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isActive ? '#4ADE80' : '#9CA3AF';
    ctx.beginPath();
    ctx.arc(rect.x + 8 * z, rect.y + rect.h * 0.5, 2.7 * z, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = isDarkPill ? '#F5F5F7' : '#18181B';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(tagText, rect.x + 14 * z, rect.y + rect.h * 0.5);
    ctx.restore();
  }

  let bubbles = 0;
  for (const actor of prioritized) {
    const text = locale === 'ko' ? actor.bubbleTextKo : actor.bubbleTextEn;
    if (!text || bubbles >= 2) continue;
    const info = actorTopMap.get(actor.id);
    if (!info) continue;
    bubbles += 1;
    ctx.save();
    ctx.font = `600 ${Math.max(9.5, Math.round(10 * z))}px -apple-system, BlinkMacSystemFont, 'Pretendard', sans-serif`;
    const bw = ctx.measureText(text).width + 16 * z;
    const bh = 20 * z;
    const rect = placeLabel(
      { x: Math.max(10, Math.min(vpW - bw - 10, info.sx - bw * 0.5)), y: Math.max(54, info.sy - 46 * z), w: bw, h: bh },
      placed
    );
    ctx.fillStyle = noirAlpha > 0.5 ? 'rgba(24,24,27,0.95)' : '#FFFFFF';
    ctx.strokeStyle = noirAlpha > 0.5 ? 'rgba(214,184,137,0.45)' : 'rgba(24,24,27,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 10 * z);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = noirAlpha > 0.5 ? '#F5F5F7' : '#18181B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
    ctx.restore();
  }

  ctx.restore();
}

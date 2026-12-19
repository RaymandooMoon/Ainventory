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
import {
  buildDoorwayWaypoints,
  computeDoorOpenRatios,
  drawAnimatedOfficeDoor,
  getOfficeDoorsForSkin,
  getRoomForActorWorkstation,
  sampleDoorwayPolyline,
  type UVPoint,
} from './officeDoorsAndRouting.ts';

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
 * Nano Banana 3 Pixel (`nb3_pixel_hq_night` / `nb3_pixel_hq_day`) calibrated empty room workstations:
 * - Executive Triumvirate + ARO Audit: Lower-left walnut herringbone glass suite (`u: 0.28..0.52, v: 0.65..0.84`)
 * - CEO 4 + CTO 6: Upper-right expansive slate 3D Fashion Atelier hall (`u: 0.57..0.85, v: 0.28..0.48`)
 * - Grand Boardroom: Upper-left hall (`u: 0.12..0.38, v: 0.25..0.52`) — 100% dedicated to 16->32+ boardroom!
 * - Espresso Pantry & Kudos Lounge (탕비실): Bottom-right marble room (`u: 0.72..0.90, v: 0.64..0.84`)!
 */
export const PIXEL_MODULAR_WORKSTATIONS: readonly IsoModularWorkstation[] = [
  // Executive Triumvirate (walnut herringbone glass suite, north row facing SE)
  { actorId: 'exec-ceo', u: 0.335, v: 0.715, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'exec-aro', u: 0.390, v: 0.680, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'exec-cto', u: 0.445, v: 0.712, facing: 'SE', deskStyle: 'walnut' },

  // ARO 3 Audit & Talent Departments (walnut herringbone glass suite, south row facing NW)
  { actorId: 'dept-aro-audit', u: 0.362, v: 0.798, facing: 'NW', deskStyle: 'walnut' },
  { actorId: 'dept-aro-eval', u: 0.418, v: 0.828, facing: 'NW', deskStyle: 'walnut' },
  { actorId: 'dept-aro-talent', u: 0.472, v: 0.788, facing: 'NW', deskStyle: 'walnut' },

  // CEO 4 Business & Finance Departments (upper-right hall west bay)
  { actorId: 'dept-ceo-finance', u: 0.602, v: 0.382, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'dept-ceo-treasury', u: 0.652, v: 0.352, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'dept-ceo-marketing', u: 0.642, v: 0.452, facing: 'NW', deskStyle: 'walnut' },
  { actorId: 'dept-ceo-sales', u: 0.692, v: 0.422, facing: 'NW', deskStyle: 'walnut' },

  // CTO 6 Engineering & 3D Fashion Atelier Departments (upper-right hall east bay)
  { actorId: 'dept-cto-3d-ai', u: 0.708, v: 0.325, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-stitch', u: 0.758, v: 0.355, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-client', u: 0.808, v: 0.385, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-backend', u: 0.742, v: 0.445, facing: 'NW', deskStyle: 'carbon' },
  { actorId: 'dept-cto-qc', u: 0.792, v: 0.472, facing: 'NW', deskStyle: 'carbon' },
  { actorId: 'dept-cto-security', u: 0.826, v: 0.446, facing: 'NW', deskStyle: 'carbon' },
];

/**
 * Nano Banana 3 3D Clay (`nb3_clay_hq_night` / `nb3_clay_hq_day`) calibrated empty room workstations:
 * - Lower-left herringbone glass wing (`u: 0.14..0.38, v: 0.51..0.72`): Executive 3 + ARO 3
 * - Upper-right expansive terrazzo runway hall (`u: 0.60..0.86, v: 0.28..0.52`): CEO 4 + CTO 6
 * - Grand Boardroom: Upper-left-center hall (`u: 0.24..0.48, v: 0.24..0.47`)
 * - Espresso Pantry & Kudos Lounge (탕비실): Bottom-right marble room (`u: 0.59..0.74, v: 0.56..0.75`)
 */
export const CLAY_MODULAR_WORKSTATIONS: readonly IsoModularWorkstation[] = [
  // Executive Triumvirate (lower-left herringbone suite, north row)
  { actorId: 'exec-ceo', u: 0.178, v: 0.565, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'exec-aro', u: 0.232, v: 0.535, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'exec-cto', u: 0.278, v: 0.568, facing: 'SE', deskStyle: 'walnut' },

  // ARO 3 Audit & Talent Departments (lower-left herringbone suite, south row)
  { actorId: 'dept-aro-audit', u: 0.212, v: 0.652, facing: 'NW', deskStyle: 'walnut' },
  { actorId: 'dept-aro-eval', u: 0.262, v: 0.680, facing: 'NW', deskStyle: 'walnut' },
  { actorId: 'dept-aro-talent', u: 0.302, v: 0.635, facing: 'NW', deskStyle: 'walnut' },

  // CEO 4 Business & Finance Departments (upper-right terrazzo hall west bay)
  { actorId: 'dept-ceo-finance', u: 0.602, v: 0.312, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'dept-ceo-treasury', u: 0.652, v: 0.285, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'dept-ceo-marketing', u: 0.652, v: 0.365, facing: 'NW', deskStyle: 'walnut' },
  { actorId: 'dept-ceo-sales', u: 0.696, v: 0.342, facing: 'NW', deskStyle: 'walnut' },

  // CTO 6 Engineering & 3D Fashion Atelier Departments (upper-right terrazzo hall east bay)
  { actorId: 'dept-cto-3d-ai', u: 0.728, v: 0.388, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-stitch', u: 0.778, v: 0.415, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-client', u: 0.828, v: 0.442, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-backend', u: 0.768, v: 0.468, facing: 'NW', deskStyle: 'carbon' },
  { actorId: 'dept-cto-qc', u: 0.816, v: 0.495, facing: 'NW', deskStyle: 'carbon' },
  { actorId: 'dept-cto-security', u: 0.858, v: 0.468, facing: 'NW', deskStyle: 'carbon' },
];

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
      startU: 0.312,
      startV: 0.422,
      endU: 0.438,
      endV: 0.292,
      centerU: 0.375,
      centerV: 0.357,
    };
  }
  return {
    startU: 0.155,
    startV: 0.482,
    endU: 0.325,
    endV: 0.308,
    centerU: 0.240,
    centerV: 0.395,
  };
}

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

  const perpU = skin === 'clay-diorama' ? 0.022 : 0.024;
  const perpV = skin === 'clay-diorama' ? 0.023 : 0.025;

  for (let i = 0; i < perSide; i += 1) {
    const t = perSide === 1 ? 0.5 : i / (perSide - 1);
    const baseU = geom.startU + (geom.endU - geom.startU) * t;
    const baseV = geom.startV + (geom.endV - geom.startV) * t;
    seats.push({ u: baseU - perpU, v: baseV - perpV, facing: 'SE', ring: 'primary' });
  }
  for (let i = 0; i < primaryCount - perSide; i += 1) {
    const t = perSide === 1 ? 0.5 : i / (perSide - 1);
    const baseU = geom.startU + (geom.endU - geom.startU) * t;
    const baseV = geom.startV + (geom.endV - geom.startV) * t;
    seats.push({ u: baseU + perpU, v: baseV + perpV, facing: 'NW', ring: 'primary' });
  }
  for (let i = 0; i < outerCount; i += 1) {
    const t = outerCount === 1 ? 0.5 : i / (outerCount - 1);
    const baseU = geom.startU + (geom.endU - geom.startU) * t;
    const baseV = geom.startV + (geom.endV - geom.startV) * t;
    seats.push({ u: baseU + perpU * 2.1, v: baseV + perpV * 2.1, facing: 'NW', ring: 'outer' });
  }
  return seats;
}

function getEspressoUV(skin: DevHqSkinMode): { u: number; v: number } {
  return skin === 'clay-diorama' ? { u: 0.665, v: 0.618 } : { u: 0.798, v: 0.692 };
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

  const fromRoom = getRoomForActorWorkstation(actor.id);

  if (actor.state === 'WALKING_TO_BOARDROOM') {
    const route = buildDoorwayWaypoints(
      { u: ws.u, v: ws.v },
      fromRoom,
      { u: bSeat.u, v: bSeat.v },
      'BOARDROOM',
      skin
    );
    const sampled = sampleDoorwayPolyline(route, pathRatio);
    return {
      u: sampled.u,
      v: sampled.v,
      facing: sampled.facing,
      facingLeft: sampled.facingLeft,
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
    const route = buildDoorwayWaypoints(
      { u: ws.u, v: ws.v },
      fromRoom,
      { u: targetU, v: targetV },
      'PANTRY',
      skin
    );
    const sampled = sampleDoorwayPolyline(route, p);
    return {
      u: sampled.u,
      v: sampled.v,
      facing: actor.subPhase === 'ACTIVE' ? 'NW' : sampled.facing,
      facingLeft: actor.subPhase === 'RETURNING' ? !sampled.facingLeft : sampled.facingLeft,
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
    const peerId = actor.targetPeerId || 'exec-ceo';
    const peerIdx = Math.max(0, allActors.findIndex((a) => a.id === peerId));
    const peerWs = getWorkstationForActor(peerId, peerIdx, skin);
    const peerRoom = getRoomForActorWorkstation(peerId);
    const targetU = peerWs.u + (peerWs.u > ws.u ? -0.024 : 0.024);
    const targetV = peerWs.v + 0.015;
    const p = actor.subPhase === 'ACTIVE' ? 1 : actor.subPhase === 'RETURNING' ? 1 - pathRatio : pathRatio;
    const route = buildDoorwayWaypoints(
      { u: ws.u, v: ws.v },
      fromRoom,
      { u: targetU, v: targetV },
      peerRoom,
      skin
    );
    const sampled = sampleDoorwayPolyline(route, p);
    return {
      u: sampled.u,
      v: sampled.v,
      facing: sampled.facing,
      facingLeft: actor.subPhase === 'RETURNING' ? !sampled.facingLeft : sampled.facingLeft,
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
  _facing: 'SE' | 'NW',
  skin: DevHqSkinMode
): void {
  const folder = skinFolder(skin);
  const styleSlug = deskStyle === 'carbon' ? 'carbon' : 'walnut';
  // Both SE-facing (behind desk) and NW-facing (in front of desk) face the NE-SW long edge (`-se.webp`).
  // Using `-sw.webp` rotates the desk 90deg so staff sit at the side end instead of the front!
  const deskImg = getCachedImg(`/assets/dev-hq/furniture/${folder}/desk-${styleSlug}-se.webp?v=7`);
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

/**
 * Renders a single, seamless, perspective-locked 30-degree isometric Honed Travertine + Brushed
 * Champagne-Brass Grand Boardroom table along the exact hall axis (`startU..endU`).
 * Eliminates horizontal staircase artifacts and segment seams while scaling dynamically from 16 -> 32+ seats.
 */
function drawExpandableBoardroomTable(
  ctx: CanvasRenderingContext2D,
  _state: OfficeSimState,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  scale: number,
  skin: DevHqSkinMode
): void {
  const geom = getBoardroomGeometry(skin);
  const s = Math.max(0.35, scale * 1.04);

  const p0 = stageUVToScreen({ u: geom.startU, v: geom.startV }, camera, vpW, vpH);
  const p1 = stageUVToScreen({ u: geom.endU, v: geom.endV }, camera, vpW, vpH);

  // Unit vector along table length & perpendicular isometric width vector
  const vx = p1.sx - p0.sx;
  const vy = p1.sy - p0.sy;
  const len = Math.max(1, Math.hypot(vx, vy));
  const ux = vx / len;
  const uy = vy / len;

  // Extend slightly past outermost chairs for executive overhang
  const pad = 16 * s;
  const ax = p0.sx - ux * pad;
  const ay = p0.sy - uy * pad;
  const bx = p1.sx + ux * pad;
  const by = p1.sy + uy * pad;

  // Isometric half-width perpendicular to NE-SW axis (tilted SE-NW)
  const halfW = (skin === 'clay-diorama' ? 14.5 : 17.5) * s;
  const wx = 0.866 * halfW;
  const wy = 0.5 * halfW;
  const thickness = 8.5 * s;
  const legDrop = 13 * s;

  // 4 corners of the monolithic travertine slab top
  const c0x = ax - wx;
  const c0y = ay - wy;
  const c1x = bx - wx;
  const c1y = by - wy;
  const c2x = bx + wx;
  const c2y = by + wy;
  const c3x = ax + wx;
  const c3y = ay + wy;

  ctx.save();
  // Soft grounded architectural contact shadow
  ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
  ctx.beginPath();
  ctx.moveTo(c0x + 2 * s, c0y + legDrop + 3 * s);
  ctx.lineTo(c1x + 2 * s, c1y + legDrop + 3 * s);
  ctx.lineTo(c2x + 3 * s, c2y + legDrop + 4 * s);
  ctx.lineTo(c3x + 3 * s, c3y + legDrop + 4 * s);
  ctx.closePath();
  ctx.fill();

  // Architectural twin fluted travertine pedestals underneath
  for (const t of [0.22, 0.5, 0.78]) {
    const px = ax + (bx - ax) * t;
    const py = ay + (by - ay) * t;
    ctx.fillStyle = '#9E8D78';
    ctx.beginPath();
    ctx.ellipse(px, py + legDrop + 1 * s, 9.5 * s, 5.2 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#B8A690';
    ctx.fillRect(px - 8.5 * s, py + thickness * 0.4, 17 * s, legDrop - thickness * 0.2);
  }

  // Front-South-East vertical brushed brass/travertine apron
  ctx.fillStyle = '#B69D78';
  ctx.beginPath();
  ctx.moveTo(c3x, c3y);
  ctx.lineTo(c2x, c2y);
  ctx.lineTo(c2x, c2y + thickness);
  ctx.lineTo(c3x, c3y + thickness);
  ctx.closePath();
  ctx.fill();

  // Left-South-West vertical end bevel
  ctx.fillStyle = '#9A8363';
  ctx.beginPath();
  ctx.moveTo(c0x, c0y);
  ctx.lineTo(c3x, c3y);
  ctx.lineTo(c3x, c3y + thickness);
  ctx.lineTo(c0x, c0y + thickness);
  ctx.closePath();
  ctx.fill();

  // Honed Travertine Monolithic Top Surface
  const topGrad = ctx.createLinearGradient(c0x, c0y, c2x, c2y);
  topGrad.addColorStop(0, '#EFE9DF');
  topGrad.addColorStop(0.5, '#E4DACB');
  topGrad.addColorStop(1, '#D7CAB6');
  ctx.fillStyle = topGrad;
  ctx.strokeStyle = skin === 'pixel-tycoon' ? '#27272A' : 'rgba(122, 95, 62, 0.55)';
  ctx.lineWidth = skin === 'pixel-tycoon' ? Math.max(1.2, 1.4 * s) : Math.max(0.9, 1.0 * s);
  ctx.beginPath();
  ctx.moveTo(c0x, c0y);
  ctx.lineTo(c1x, c1y);
  ctx.lineTo(c2x, c2y);
  ctx.lineTo(c3x, c3y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Center recessed brushed champagne-gold power/data inlay strip
  ctx.strokeStyle = '#C9A978';
  ctx.lineWidth = Math.max(2.0, 3.2 * s);
  ctx.beginPath();
  ctx.moveTo(ax + ux * 10 * s, ay + uy * 10 * s);
  ctx.lineTo(bx - ux * 10 * s, by - uy * 10 * s);
  ctx.stroke();
  ctx.restore();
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
  if (layer === 'backrest-only') return;

  const folder = skinFolder(skin);
  const s = Math.max(0.35, scale * 1.04);
  // Use directional chair sprites so BOTH back row (SE) and front row (NW) face cleanly inward toward the table
  const chairUrl =
    isBoardroom && facing === 'SE'
      ? `/assets/dev-hq/furniture/${folder}/boardroom-chair.webp?v=7`
      : `/assets/dev-hq/furniture/${folder}/chair-${facing === 'SE' ? 'se' : 'nw'}.webp?v=7`;
  const chairImg = getCachedImg(chairUrl) || getCachedOfficeChairImage(skin);
  if (!chairImg || chairImg.naturalHeight <= 0) return;

  const chairH = (isBoardroom ? 27 : 30) * s;
  const chairW = chairH * (chairImg.naturalWidth / chairImg.naturalHeight);
  ctx.save();
  ctx.translate(sx, sy + 9 * s);
  if (isBoardroom && facing === 'SE' && skin === 'pixel-tycoon') {
    // Pixel boardroom-chair natively faces SW; flip horizontally to face SE cleanly toward table
    ctx.scale(-1, 1);
  }
  ctx.imageSmoothingEnabled = skin === 'clay-diorama';
  ctx.drawImage(chairImg, -chairW * 0.5, -chairH, chairW, chairH);
  ctx.restore();
}

let shellLayer: CanvasRenderingContext2D | null = null;

function draw16TileLayer(
  ctx: CanvasRenderingContext2D,
  shellKey: string,
  tf: StageDrawTransform,
  vpW: number,
  vpH: number,
  alpha: number
): void {
  if (alpha <= 0.005) return;
  // Only translucent shells need isolation from their own preview and tile overlaps.
  if (alpha < 1 && !shellLayer) {
    shellLayer = ctx.canvas.ownerDocument?.createElement('canvas').getContext('2d') ?? null;
  }
  if (alpha >= 1 || !shellLayer || shellLayer.isContextLost?.()) {
    ctx.save();
    ctx.globalAlpha *= Math.min(1, alpha);
    paintShellTiles(ctx, shellKey, tf, vpW, vpH);
    ctx.restore();
    return;
  }
  const layer = shellLayer.canvas;
  if (layer.width !== ctx.canvas.width) layer.width = ctx.canvas.width;
  if (layer.height !== ctx.canvas.height) layer.height = ctx.canvas.height;
  shellLayer.resetTransform();
  shellLayer.clearRect(0, 0, layer.width, layer.height);
  // Rasterize with the caller’s DPR, then copy backing pixels 1:1 under its clip.
  shellLayer.setTransform(ctx.getTransform());
  paintShellTiles(shellLayer, shellKey, tf, vpW, vpH);

  ctx.save();
  ctx.resetTransform();
  ctx.globalAlpha *= alpha;
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
}

function paintShellTiles(
  ctx: CanvasRenderingContext2D,
  shellKey: string,
  tf: StageDrawTransform,
  vpW: number,
  vpH: number
): void {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const preview = getCachedImg(`/assets/dev-hq/shell-16/${shellKey}/preview.webp?v=3`);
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
      const tileImg = getCachedImg(`/assets/dev-hq/shell-16/${shellKey}/tile_r${r}_c${c}.webp?v=3`);
      if (!tileImg) continue;
      ctx.drawImage(tileImg, tx, ty, tileW + 0.6, tileH + 0.6);
    }
  }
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
  // Pure OLED black outer studio backdrop matching both Nano Banana 3 Day-White & OLED Noir floating dioramas
  ctx.fillStyle = '#000000';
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

  // Pre-resolve actor poses so animated doors react in real time to approaching staff
  const resolvedPoses = new Map<string, ResolvedIsoActorPose>();
  const movingUVs: UVPoint[] = [];
  for (const actor of state.actors) {
    const pose = resolveIsoModularActorPose(actor, state.actors, boardSeats, skin);
    resolvedPoses.set(actor.id, pose);
    if (pose.isMoving) {
      movingUVs.push({ u: pose.u, v: pose.v });
    }
  }

  // 2d. Animated Automatic Sliding Doors & Manual Hinged Swing Doors
  const doors = getOfficeDoorsForSkin(skin);
  const doorRatios = computeDoorOpenRatios(doors, movingUVs);
  for (const door of doors) {
    const openRatio = doorRatios.get(door.id) ?? 0;
    queue.push({
      sortV: door.v,
      tie: 2,
      draw: () => drawAnimatedOfficeDoor(ctx, door, openRatio, camera, vpW, vpH, tf.scale, noirAlpha),
    });
  }

  // 2a. Expandable Grand Boardroom Table + Dynamic Independent Chairs (16 -> 24 -> 32+ seats)
  queue.push({
    sortV: boardGeom.centerV,
    tie: 2,
    draw: () => drawExpandableBoardroomTable(ctx, state, camera, vpW, vpH, tf.scale, skin),
  });
  for (const bs of boardSeats) {
    const pos = stageUVToScreen({ u: bs.u, v: bs.v }, camera, vpW, vpH);
    const seatSortV =
      bs.facing === 'SE'
        ? Math.min(bs.v, boardGeom.centerV - 0.03)
        : Math.max(bs.v, boardGeom.centerV + 0.03);
    queue.push({
      sortV: seatSortV,
      tie: bs.facing === 'SE' ? 0 : 3,
      draw: () => drawIndependentIsoChair(ctx, pos.sx, pos.sy, bs.facing, tf.scale, 'full', skin, true),
    });
  }

  // 2b. All Independent Workstations (Desks + Chairs + Laptops + Personal Stitch Props)
  const totalWorkstations = Math.max(workstations.length, state.actors.length);
  for (let i = 0; i < totalWorkstations; i += 1) {
    const ws =
      i < workstations.length
        ? workstations[i]
        : getWorkstationForActor(state.actors[i]?.id || `hire-${i}`, i, skin);
    const actor = actorById.get(ws.actorId);
    const pose = actor ? resolvedPoses.get(actor.id) ?? null : null;
    const seatPos = stageUVToScreen({ u: ws.u, v: ws.v }, camera, vpW, vpH);
    const sDesk = Math.max(0.35, tf.scale * 1.04);
    const dirSign = ws.facing === 'SE' ? 1 : -1;
    const deskPos = {
      sx: seatPos.sx + dirSign * 14.5 * sDesk,
      sy: seatPos.sy + dirSign * 8.5 * sDesk,
    };
    const deskV = ws.v + dirSign * 0.014;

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

        if (actor) {
          const placedIds = state.deskDecorByActor?.[actor.id] || [];
          const profile = getAssignedDeskProfile(actor.id);
          placedIds.forEach((itemId, pIdx) => {
            const item = profile.items.find((it) => it.id === itemId);
            if (!item) return;
            const propImg = getCachedImg(`/assets/dev-hq/props/${folder}/${item.propKind}.webp?v=7`);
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
  }

  // 2c. All 16+ Live Characters (NB3 Bespoke Sprites + Dual Walk + Pantry Coffee Carry)
  const charScale = Math.max(0.35, tf.scale * 1.04);
  for (const actor of state.actors) {
    const pose = resolvedPoses.get(actor.id) ?? resolveIsoModularActorPose(actor, state.actors, boardSeats, skin);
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

          // Hold a warm espresso cup when returning from the Pantry Lounge!
          if (actor.state === 'ESPRESSO_BREAK' && actor.subPhase === 'RETURNING') {
            const mugImg = getCachedImg(`/assets/dev-hq/props/${folder}/mug.webp?v=7`);
            if (mugImg) {
              const mw = 9.5 * charScale;
              const mh = mw / (mugImg.naturalWidth / mugImg.naturalHeight);
              ctx.save();
              ctx.imageSmoothingEnabled = skin === 'clay-diorama';
              ctx.drawImage(
                mugImg,
                cx + (pose.facingLeft ? -8 : 3) * charScale,
                cy + sinkY - spriteH * 0.48,
                mw,
                mh
              );
              ctx.restore();
            }
          }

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
  drawOfficeWeatherAndLightingOverlay(ctx, activeWeather, tf, vpW, vpH, state.elapsedSec, noirAlpha > 0.005);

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

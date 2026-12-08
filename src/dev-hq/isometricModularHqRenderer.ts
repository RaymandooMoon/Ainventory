/**
 * Option A — iNVTRY Isometric Empty-Shell (16-Tile 2K / 8K UHD) + Independent Stitch Furniture Entity Engine.
 *
 * - Renders the 100% empty iNVTRY monochrome luxury architectural shell via a 4x4 (16-tile) 2K
 *   viewport-culled tile grid (7680x4320 effective 8K UHD) so 4K displays at 300% zoom never pixelate.
 * - Spawns ALL desks, swivel chairs, personal Stitch laptops, personal Stitch desk props, and an
 *   auto-expanding Grand Boardroom table + dynamic chairs as independent Y-sorted entities.
 * - When new AI employees are hired (16 -> 24 -> 32+), chairs and boardroom seats expand automatically
 *   with zero background edits, zero double chairs, and natural desk occlusion.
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
  computeSunShadowVector,
  createDefaultWeatherState,
  drawDirectionalEntityShadow,
  drawOfficeWeatherAndLightingOverlay,
  type DevHqWeatherState,
} from './officeWeatherShadowOverlay.ts';

export const SHELL_16_COLS = 4;
export const SHELL_16_ROWS = 4;

// Cached image loaders for 16-tile 2K (8K) empty shell + personal Stitch pixel props
const shellImageCache = new Map<string, HTMLImageElement>();
const propSpriteCache = new Map<string, HTMLImageElement | 'loading' | 'error'>();

function getCachedShellImage(url: string): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  let img = shellImageCache.get(url);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.src = url;
    shellImageCache.set(url, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

function getCachedPixelDeskProp(propKind: string): HTMLImageElement | null {
  if (typeof window === 'undefined') return null;
  const existing = propSpriteCache.get(propKind);
  if (existing && existing !== 'loading' && existing !== 'error') return existing;
  if (existing === 'loading' || existing === 'error') return null;
  propSpriteCache.set(propKind, 'loading');
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    propSpriteCache.set(propKind, img);
  };
  img.onerror = () => {
    propSpriteCache.set(propKind, 'error');
  };
  img.src = `/assets/dev-hq/props/pixel/${propKind}.webp`;
  return null;
}

export interface IsoModularWorkstation {
  readonly actorId: string;
  /** Seat UV on the 16-tile empty architectural shell */
  readonly u: number;
  readonly v: number;
  /** 'SE' = front-facing behind desk (camera sees front of person & back of desk); 'NW' = rear-facing toward desk */
  readonly facing: 'SE' | 'NW';
  readonly deskStyle: 'walnut' | 'oak' | 'alabaster' | 'carbon';
}

/**
 * Calibrated to the 100% empty rooms of `invtry_iso_pixel_empty_shell`:
 * - Executive Suite (upper-left sunlit wood room)
 * - CEO Business & ARO Audit Wing (lower-left sunlit wood hall)
 * - CTO 6 Product & Engineering Wing (right matte-carbon 3D Fashion Atelier)
 */
export const ISO_MODULAR_WORKSTATIONS: readonly IsoModularWorkstation[] = [
  // Executive Triumvirate (upper-left executive suite, facing SE behind executive desks)
  { actorId: 'exec-ceo', u: 0.130, v: 0.430, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'exec-aro', u: 0.184, v: 0.388, facing: 'SE', deskStyle: 'walnut' },
  { actorId: 'exec-cto', u: 0.236, v: 0.346, facing: 'SE', deskStyle: 'walnut' },

  // CEO 4 Business & Finance Departments (lower-left wood hall — north row facing SE, south row facing NW)
  { actorId: 'dept-ceo-finance', u: 0.205, v: 0.548, facing: 'SE', deskStyle: 'oak' },
  { actorId: 'dept-ceo-treasury', u: 0.262, v: 0.506, facing: 'SE', deskStyle: 'oak' },
  { actorId: 'dept-ceo-marketing', u: 0.262, v: 0.630, facing: 'NW', deskStyle: 'oak' },
  { actorId: 'dept-ceo-sales', u: 0.318, v: 0.588, facing: 'NW', deskStyle: 'oak' },

  // ARO 3 Audit & Talent Departments (inside lower-left wood hall east bay, cleanly inside glass wall)
  { actorId: 'dept-aro-audit', u: 0.314, v: 0.472, facing: 'SE', deskStyle: 'alabaster' },
  { actorId: 'dept-aro-eval', u: 0.362, v: 0.556, facing: 'NW', deskStyle: 'alabaster' },
  { actorId: 'dept-aro-talent', u: 0.402, v: 0.526, facing: 'NW', deskStyle: 'alabaster' },

  // CTO 6 Engineering & Design Departments (right matte-carbon 3D Fashion Atelier)
  { actorId: 'dept-cto-3d-ai', u: 0.722, v: 0.435, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-stitch', u: 0.784, v: 0.388, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-client', u: 0.844, v: 0.440, facing: 'SE', deskStyle: 'carbon' },
  { actorId: 'dept-cto-backend', u: 0.768, v: 0.525, facing: 'NW', deskStyle: 'carbon' },
  { actorId: 'dept-cto-qc', u: 0.828, v: 0.562, facing: 'NW', deskStyle: 'carbon' },
  { actorId: 'dept-cto-security', u: 0.888, v: 0.515, facing: 'NW', deskStyle: 'carbon' },
];

const WORKSTATION_BY_ID = new Map<string, IsoModularWorkstation>(
  ISO_MODULAR_WORKSTATIONS.map((ws) => [ws.actorId, ws])
);

export interface DynamicBoardroomSeat {
  readonly u: number;
  readonly v: number;
  readonly facing: 'SE' | 'NW';
}

/**
 * Dynamically generates boardroom chairs along the massive upper-center Grand Boardroom Hall
 * (`u: 0.38..0.67, v: 0.16..0.41`). Automatically expands from 16 -> 24 -> 32+ seats as
 * iNVTRY hires new AI employees!
 */
export function computeExpandableBoardroomSeats(totalCount: number): DynamicBoardroomSeat[] {
  const seatCount = Math.max(16, totalCount);
  const perSide = Math.ceil(seatCount / 2);
  const seats: DynamicBoardroomSeat[] = [];

  // Isometric axis of the Grand Boardroom Hall (runs NW-to-SE along upper-center floor)
  const startU = 0.445;
  const startV = 0.225;
  const endU = 0.625;
  const endV = 0.345;

  for (let i = 0; i < perSide; i += 1) {
    const t = perSide === 1 ? 0.5 : i / (perSide - 1);
    const baseU = startU + (endU - startU) * t;
    const baseV = startV + (endV - startV) * t;
    // North-East side (behind conference table, facing SW/SE toward table)
    seats.push({ u: baseU + 0.032, v: baseV - 0.038, facing: 'SE' });
  }
  for (let i = 0; i < seatCount - perSide; i += 1) {
    const t = perSide === 1 ? 0.5 : i / (perSide - 1);
    const baseU = startU + (endU - startU) * t;
    const baseV = startV + (endV - startV) * t;
    // South-West side (in front of conference table, facing NW toward table)
    seats.push({ u: baseU - 0.032, v: baseV + 0.042, facing: 'NW' });
  }
  return seats;
}

const ESPRESSO_SHELL_UV = { u: 0.535, v: 0.725 };

export function getIsoModularCameraPreset(
  zone: DevHqCameraZone,
  isMobile: boolean
): { targetX: number; targetY: number; targetZoom: number } {
  if (zone === 'ALL') {
    return { targetX: 0, targetY: 0, targetZoom: isMobile ? 1.05 : 1.02 };
  }
  const focusZoom = isMobile ? 1.65 : 1.6;
  const focusUV: Record<Exclude<DevHqCameraZone, 'ALL'>, { u: number; v: number }> = {
    BOARDROOM: { u: 0.53, v: 0.28 },
    CTO: { u: 0.79, v: 0.48 },
    CEO: { u: 0.24, v: 0.50 },
    ARO: { u: 0.37, v: 0.51 },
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

function getWorkstationForActor(actorId: string, index: number): IsoModularWorkstation {
  const existing = WORKSTATION_BY_ID.get(actorId);
  if (existing) return existing;
  // Auto-assign expansion seat for newly hired employees beyond initial 16
  const extraIdx = Math.max(0, index - ISO_MODULAR_WORKSTATIONS.length);
  return {
    actorId,
    u: 0.44 + (extraIdx % 4) * 0.055,
    v: 0.56 + Math.floor(extraIdx / 4) * 0.065,
    facing: extraIdx % 2 === 0 ? 'SE' : 'NW',
    deskStyle: 'alabaster',
  };
}

function resolveIsoModularActorPose(
  actor: SimActor,
  allActors: readonly SimActor[],
  boardSeats: readonly DynamicBoardroomSeat[]
): ResolvedIsoActorPose {
  const idx = Math.max(0, allActors.findIndex((a) => a.id === actor.id));
  const ws = getWorkstationForActor(actor.id, idx);
  const bSeat = boardSeats[idx % boardSeats.length];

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
    const targetU = ESPRESSO_SHELL_UV.u + ((idx % 3) - 1) * 0.025;
    const targetV = ESPRESSO_SHELL_UV.v + 0.02;
    const p = actor.subPhase === 'ACTIVE' ? 1 : actor.subPhase === 'RETURNING' ? 1 - pathRatio : pathRatio;
    return {
      u: ws.u + (targetU - ws.u) * p,
      v: ws.v + (targetV - ws.v) * p,
      facing: 'NW',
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
    const peerIdx = actor.targetPeerId ? Math.max(0, allActors.findIndex((a) => a.id === actor.targetPeerId)) : 0;
    const peerWs = getWorkstationForActor(actor.targetPeerId || 'exec-ceo', peerIdx);
    const meetU = peerWs.u + (peerWs.u > 0.5 ? -0.032 : 0.032);
    const meetV = peerWs.v + 0.025;
    const p = actor.subPhase === 'ACTIVE' ? 1 : actor.subPhase === 'RETURNING' ? 1 - pathRatio : pathRatio;
    return {
      u: ws.u + (meetU - ws.u) * p,
      v: ws.v + (meetV - ws.v) * p,
      facing: 'SE',
      facingLeft: meetU < ws.u,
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
    facingLeft: ws.facing === 'NW',
    isSeated,
    isMoving,
    isWorking,
    isVoting: false,
    isIdle,
  };
}

export function pickIsoModularActorAtScreen(
  clickX: number,
  clickY: number,
  actors: readonly SimActor[],
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number
): string | null {
  const boardSeats = computeExpandableBoardroomSeats(actors.length);
  const hitRadius = 38 * Math.max(0.8, camera.zoom);
  let bestId: string | null = null;
  let bestDist = hitRadius;
  for (const actor of actors) {
    const pose = resolveIsoModularActorPose(actor, actors, boardSeats);
    const p = stageUVToScreen({ u: pose.u, v: pose.v }, camera, vpW, vpH);
    const d = Math.hypot(clickX - p.sx, clickY - (p.sy - 16 * camera.zoom));
    if (d < bestDist) {
      bestDist = d;
      bestId = actor.id;
    }
  }
  return bestId;
}

// ---------------------------------------------------------------------------
// Independent Isometric Modular Furniture Renderers (Apple HIG Monochrome)
// ---------------------------------------------------------------------------

function drawIsoDeskEntity(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  scale: number,
  style: 'walnut' | 'oak' | 'alabaster' | 'carbon'
): void {
  const s = Math.max(0.35, scale * 1.05);
  // Isometric diamond desk top: 2:1 ratio matching shell perspective
  const hw = 24 * s;
  const hh = 12 * s;
  const thick = 4 * s;
  const legH = 14 * s;

  const palette = {
    walnut: { top: '#785035', left: '#5A3A24', right: '#482E1C', leg: '#27272A', outline: '#18181B' },
    oak: { top: '#D8B88C', left: '#BC9B6E', right: '#A6855A', leg: '#3F3F46', outline: '#27272A' },
    alabaster: { top: '#F4F4F5', left: '#E4E4E7', right: '#D4D4D8', leg: '#52525B', outline: '#27272A' },
    carbon: { top: '#27272A', left: '#18181B', right: '#111113', leg: '#52525B', outline: '#09090B' },
  }[style];

  ctx.save();
  // Ground shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
  ctx.beginPath();
  ctx.moveTo(sx, sy + hh + legH + 2 * s);
  ctx.lineTo(sx + hw, sy + legH + 2 * s);
  ctx.lineTo(sx, sy - hh + legH + 2 * s);
  ctx.lineTo(sx - hw, sy + legH + 2 * s);
  ctx.closePath();
  ctx.fill();

  // 4 sleek brushed-steel / carbon legs
  ctx.strokeStyle = palette.leg;
  ctx.lineWidth = Math.max(1.5, 2.2 * s);
  const legPts: Array<[number, number]> = [
    [sx - hw * 0.85, sy + thick],
    [sx + hw * 0.85, sy + thick],
    [sx, sy + hh * 0.88 + thick],
  ];
  for (const [lx, ly] of legPts) {
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(lx, ly + legH);
    ctx.stroke();
  }

  // Left thickness edge
  ctx.fillStyle = palette.left;
  ctx.beginPath();
  ctx.moveTo(sx - hw, sy);
  ctx.lineTo(sx, sy + hh);
  ctx.lineTo(sx, sy + hh + thick);
  ctx.lineTo(sx - hw, sy + thick);
  ctx.closePath();
  ctx.fill();

  // Right thickness edge
  ctx.fillStyle = palette.right;
  ctx.beginPath();
  ctx.moveTo(sx + hw, sy);
  ctx.lineTo(sx, sy + hh);
  ctx.lineTo(sx, sy + hh + thick);
  ctx.lineTo(sx + hw, sy + thick);
  ctx.closePath();
  ctx.fill();

  // Tabletop diamond
  ctx.fillStyle = palette.top;
  ctx.beginPath();
  ctx.moveTo(sx, sy - hh);
  ctx.lineTo(sx + hw, sy);
  ctx.lineTo(sx, sy + hh);
  ctx.lineTo(sx - hw, sy);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = palette.outline;
  ctx.lineWidth = Math.max(1, 1.15 * s);
  ctx.stroke();
  ctx.restore();
}

function drawExpandableIsoBoardroomTable(
  ctx: CanvasRenderingContext2D,
  state: OfficeSimState,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  scale: number
): void {
  const s = Math.max(0.35, scale * 1.05);
  const start = stageUVToScreen({ u: 0.43, v: 0.215 }, camera, vpW, vpH);
  const end = stageUVToScreen({ u: 0.64, v: 0.355 }, camera, vpW, vpH);

  // Perpendicular isometric thickness vector for the grand conference tabletop
  const perpX = 28 * s;
  const perpY = -16 * s;
  const thick = 6 * s;
  const legH = 14 * s;

  const p0 = { x: start.sx + perpX, y: start.sy + perpY };
  const p1 = { x: end.sx + perpX, y: end.sy + perpY };
  const p2 = { x: end.sx - perpX, y: end.sy - perpY };
  const p3 = { x: start.sx - perpX, y: start.sy - perpY };

  ctx.save();
  // Floor shadow
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y + legH + 4 * s);
  ctx.lineTo(p1.x, p1.y + legH + 4 * s);
  ctx.lineTo(p2.x, p2.y + legH + 4 * s);
  ctx.lineTo(p3.x, p3.y + legH + 4 * s);
  ctx.closePath();
  ctx.fill();

  // Pedestal legs
  ctx.fillStyle = '#3F3F46';
  const mid1X = start.sx * 0.72 + end.sx * 0.28;
  const mid1Y = start.sy * 0.72 + end.sy * 0.28;
  const mid2X = start.sx * 0.28 + end.sx * 0.72;
  const mid2Y = start.sy * 0.28 + end.sy * 0.72;
  ctx.fillRect(mid1X - 5 * s, mid1Y, 10 * s, legH + 4 * s);
  ctx.fillRect(mid2X - 5 * s, mid2Y, 10 * s, legH + 4 * s);

  // Front-SW rim
  ctx.fillStyle = '#B8A082';
  ctx.beginPath();
  ctx.moveTo(p3.x, p3.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.lineTo(p2.x, p2.y + thick);
  ctx.lineTo(p3.x, p3.y + thick);
  ctx.closePath();
  ctx.fill();

  // Front-SE rim
  ctx.fillStyle = '#9F876A';
  ctx.beginPath();
  ctx.moveTo(p2.x, p2.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.lineTo(p1.x, p1.y + thick);
  ctx.lineTo(p2.x, p2.y + thick);
  ctx.closePath();
  ctx.fill();

  // Main pale Nordic oak tabletop
  ctx.fillStyle = '#E5D5BE';
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.lineTo(p3.x, p3.y);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#3F3F46';
  ctx.lineWidth = Math.max(1.2, 1.4 * s);
  ctx.stroke();

  // Brushed-aluminum center cable/power inlay
  ctx.strokeStyle = '#F4F4F5';
  ctx.lineWidth = Math.max(3, 5 * s);
  ctx.beginPath();
  ctx.moveTo(start.sx * 0.85 + end.sx * 0.15, start.sy * 0.85 + end.sy * 0.15);
  ctx.lineTo(start.sx * 0.15 + end.sx * 0.85, start.sy * 0.15 + end.sy * 0.85);
  ctx.stroke();

  // Live meeting holographic ring
  if (state.boardVote.active) {
    const cx = (start.sx + end.sx) * 0.5;
    const cy = (start.sy + end.sy) * 0.5;
    const pulseR = (24 + Math.sin(state.elapsedSec * 5) * 3.5) * s;
    ctx.strokeStyle = '#16A34A';
    ctx.lineWidth = Math.max(1.5, 2 * s);
    ctx.beginPath();
    ctx.ellipse(cx, cy, pulseR * 1.7, pulseR * 0.85, 0.52, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawIndependentIsoChair(
  ctx: CanvasRenderingContext2D,
  chairImg: HTMLImageElement | null,
  sx: number,
  sy: number,
  facing: 'SE' | 'NW',
  scale: number,
  layer: 'full' | 'backrest-only'
): void {
  if (!chairImg || chairImg.naturalHeight <= 0) return;
  const s = Math.max(0.35, scale * 1.04);
  const chairH = 31 * s;
  const chairW = chairH * (chairImg.naturalWidth / chairImg.naturalHeight);
  // Chair sprite natively faces NW (backrest on right). Flip for SE-facing seats!
  const flipX = facing === 'NW' ? 1 : -1;

  ctx.save();
  ctx.translate(sx, sy + 10 * s);
  ctx.scale(flipX, 1);
  if (layer === 'backrest-only') {
    ctx.beginPath();
    ctx.rect(chairW * 0.02, -chairH * 0.96, chairW * 0.48, chairH * 0.48);
    ctx.clip();
  }
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(chairImg, -chairW * 0.5, -chairH, chairW, chairH);
  ctx.restore();
}

function draw16TileEmptyShell(
  ctx: CanvasRenderingContext2D,
  tf: StageDrawTransform,
  vpW: number,
  vpH: number
): void {
  const base4k = getCachedShellImage('/assets/dev-hq/shell-16/pixel/base-4k.webp?v=1');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (base4k) {
    ctx.drawImage(base4k, tf.drawX, tf.drawY, tf.drawW, tf.drawH);
  }

  // Viewport-culled 16-tile (4x4) 2K (7680x4320 8K UHD) overlay
  const tileW = tf.drawW / SHELL_16_COLS;
  const tileH = tf.drawH / SHELL_16_ROWS;
  for (let r = 0; r < SHELL_16_ROWS; r += 1) {
    const ty = tf.drawY + r * tileH;
    if (ty + tileH < -32 || ty > vpH + 32) continue;
    for (let c = 0; c < SHELL_16_COLS; c += 1) {
      const tx = tf.drawX + c * tileW;
      if (tx + tileW < -32 || tx > vpW + 32) continue;
      const tileImg = getCachedShellImage(`/assets/dev-hq/shell-16/pixel/tile_r${r}_c${c}.webp?v=1`);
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
  ctx.save();
  // Clean pure Apple HIG alabaster studio backdrop matching empty shell
  const isNight = activeWeather.surface === 'clear_night' || activeWeather.timePhase === 'night';
  ctx.fillStyle = isNight ? '#18181B' : '#F7F6F3';
  ctx.fillRect(0, 0, vpW, vpH);

  const tf = computeStageTransform(camera, vpW, vpH);
  // 1. 16-Tile 2K (8K UHD) Empty Architectural Shell (ZERO baked chairs/desks/monitors)
  draw16TileEmptyShell(ctx, tf, vpW, vpH);

  // 2. Unified Isometric Y-Sorted Entity Render Queue
  type EntityItem = { sortV: number; tie: number; draw: () => void };
  const queue: EntityItem[] = [];
  const chairImg = getCachedOfficeChairImage(skin);
  const boardSeats = computeExpandableBoardroomSeats(state.actors.length);
  const actorById = new Map<string, SimActor>(state.actors.map((a) => [a.id, a]));
  const actorTopMap = new Map<string, { sx: number; sy: number; pose: ResolvedIsoActorPose }>();

  // 2a. Expandable Grand Boardroom Table + Dynamic Independent Chairs
  queue.push({
    sortV: 0.285,
    tie: 2,
    draw: () => drawExpandableIsoBoardroomTable(ctx, state, camera, vpW, vpH, tf.scale),
  });
  for (const bs of boardSeats) {
    const pos = stageUVToScreen({ u: bs.u, v: bs.v }, camera, vpW, vpH);
    queue.push({
      sortV: bs.v - 0.008,
      tie: 0,
      draw: () => drawIndependentIsoChair(ctx, chairImg, pos.sx, pos.sy, bs.facing, tf.scale, 'full'),
    });
    if (bs.facing === 'NW') {
      queue.push({
        sortV: bs.v + 0.008,
        tie: 4,
        draw: () => drawIndependentIsoChair(ctx, chairImg, pos.sx, pos.sy, bs.facing, tf.scale, 'backrest-only'),
      });
    }
  }

  // 2b. All Independent Workstations (Desks + Chairs + Laptops + Personal Stitch Props)
  const totalWorkstations = Math.max(ISO_MODULAR_WORKSTATIONS.length, state.actors.length);
  for (let i = 0; i < totalWorkstations; i += 1) {
    const ws =
      i < ISO_MODULAR_WORKSTATIONS.length
        ? ISO_MODULAR_WORKSTATIONS[i]
        : getWorkstationForActor(state.actors[i]?.id || `hire-${i}`, i);
    const actor = actorById.get(ws.actorId);
    const pose = actor ? resolveIsoModularActorPose(actor, state.actors, boardSeats) : null;
    const seatPos = stageUVToScreen({ u: ws.u, v: ws.v }, camera, vpW, vpH);

    // Desk sits slightly SE of SE-facing seat (in front of knees) or slightly NW of NW-facing seat (behind)
    const deskU = ws.facing === 'SE' ? ws.u + 0.018 : ws.u - 0.018;
    const deskV = ws.facing === 'SE' ? ws.v + 0.022 : ws.v - 0.022;
    const deskPos = stageUVToScreen({ u: deskU, v: deskV }, camera, vpW, vpH);

    // Independent Chair Entity
    queue.push({
      sortV: ws.v - 0.008,
      tie: 0,
      draw: () => drawIndependentIsoChair(ctx, chairImg, seatPos.sx, seatPos.sy, ws.facing, tf.scale, 'full'),
    });

    // Independent Desk Entity + Personal Stitch Laptop + Personal Stitch Desk Props
    queue.push({
      sortV: deskV,
      tie: 2,
      draw: () => {
        drawIsoDeskEntity(ctx, deskPos.sx, deskPos.sy, tf.scale, ws.deskStyle);
        const s = Math.max(0.35, tf.scale * 1.05);

        // Personal Stitch Laptop on desk only while employee is seated at desk
        if (actor && pose && pose.isSeated && !pose.isVoting) {
          const laptopImg = getCachedLaptopImage(skin, ws.facing === 'SE' ? 'open-back' : 'open-screen');
          if (laptopImg && laptopImg.naturalHeight > 0) {
            const lw = 19 * s;
            const lh = lw / (laptopImg.naturalWidth / laptopImg.naturalHeight);
            ctx.save();
            ctx.translate(deskPos.sx, deskPos.sy - 2 * s);
            ctx.imageSmoothingEnabled = false;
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
            const propImg = getCachedPixelDeskProp(item.propKind);
            if (!propImg || propImg.naturalHeight <= 0) return;
            const size = 15 * s;
            const aspect = propImg.naturalWidth / propImg.naturalHeight;
            const dw = aspect >= 1 ? size : size * aspect;
            const dh = aspect >= 1 ? size / aspect : size;
            const ox = pIdx === 0 ? -13 * s : pIdx === 1 ? 13 * s : -6 * s;
            const oy = pIdx === 2 ? -6 * s : 2 * s;
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(propImg, deskPos.sx + ox - dw * 0.5, deskPos.sy + oy - dh * 0.85, dw, dh);
            ctx.restore();
          });
        }
      },
    });

    // Chair backrest overlay for NW-facing seated staff (wraps cleanly behind their lower back)
    if (ws.facing === 'NW') {
      queue.push({
        sortV: ws.v + 0.008,
        tie: 4,
        draw: () => drawIndependentIsoChair(ctx, chairImg, seatPos.sx, seatPos.sy, ws.facing, tf.scale, 'backrest-only'),
      });
    }
  }

  // 2c. All 16+ Live Characters (Stitch Pixel Sprites + Carry Laptop when walking)
  const charScale = Math.max(0.35, tf.scale * 1.04);
  for (const actor of state.actors) {
    const pose = resolveIsoModularActorPose(actor, state.actors, boardSeats);
    const pos = stageUVToScreen({ u: pose.u, v: pose.v }, camera, vpW, vpH);
    const isSelected = actor.id === selectedActorId;

    queue.push({
      sortV: pose.v,
      tie: 1,
      draw: () => {
        const bounce = pose.isMoving
          ? Math.abs(Math.sin(state.elapsedSec * 11 + actor.leader.draftOrder)) * 3.8 * charScale
          : pose.isWorking && !pose.isVoting
            ? Math.sin(state.elapsedSec * 13 + actor.leader.draftOrder) * 0.7 * charScale
            : 0;
        const cx = pos.sx;
        const cy = pos.sy - bounce;

        // Dynamic directional sun shadow beneath employee
        drawDirectionalEntityShadow(
          ctx,
          pos.sx,
          pos.sy + 3 * charScale,
          10.5 * charScale,
          4.8 * charScale,
          charScale,
          sun
        );

        // Selection / Live-work floor halo
        if (isSelected || pose.isMoving || pose.isWorking) {
          ctx.save();
          ctx.strokeStyle = isSelected ? '#18181B' : pose.isMoving ? '#16A34A' : 'rgba(22,163,74,0.55)';
          ctx.fillStyle = isSelected ? 'rgba(255,255,255,0.42)' : 'rgba(22,163,74,0.12)';
          ctx.lineWidth = isSelected ? 1.8 : 1.3;
          ctx.beginPath();
          ctx.ellipse(pos.sx, pos.sy + 3 * charScale, 13 * charScale, 6 * charScale, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }

        const desiredPose = pose.isSeated ? (pose.facing === 'NW' ? 'seated-back' : 'seated') : 'walk';
        const sprite = getCachedSpriteImage(actor.leader.nickname, skin, desiredPose);
        if (sprite && sprite.naturalHeight > 0) {
          const spriteH = (pose.isSeated ? 40 : 45) * charScale * (isSelected ? 1.06 : 1.0);
          const aspect = Math.min(1.15, Math.max(0.32, sprite.naturalWidth / sprite.naturalHeight));
          const spriteW = spriteH * aspect;
          const sinkY = pose.isSeated ? 8.0 * charScale : 3.0 * charScale;

          ctx.save();
          ctx.translate(cx, cy + sinkY);
          ctx.scale(pose.facingLeft ? -1 : 1, 1);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(sprite, -spriteW * 0.5, -spriteH, spriteW, spriteH);
          ctx.restore();

          // Carry personal Stitch laptop when walking to boardroom/peer (hands-free during Espresso/Kudos)
          const carriesLaptop =
            pose.isMoving &&
            actor.state !== 'ESPRESSO_BREAK' &&
            actor.state !== 'ARO_KUDOS_VISIT';
          if (carriesLaptop) {
            const carryImg = getCachedLaptopImage(skin, 'carry');
            if (carryImg && carryImg.naturalHeight > 0) {
              const lw = 13 * charScale;
              const lh = lw / (carryImg.naturalWidth / carryImg.naturalHeight);
              ctx.save();
              ctx.translate(cx + (pose.facingLeft ? -6.5 : 6.5) * charScale, cy + sinkY - spriteH * 0.36);
              ctx.rotate(pose.facingLeft ? -0.35 : 0.35);
              ctx.imageSmoothingEnabled = false;
              ctx.drawImage(carryImg, -lw * 0.5, -lh * 0.5, lw, lh);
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

  // 3. Espresso Machine Animated Steam & Live Weather / Sunlight Shafts Overlay
  const espPos = stageUVToScreen(ESPRESSO_SHELL_UV, camera, vpW, vpH);
  for (let i = 0; i < 3; i += 1) {
    const phase = (state.elapsedSec * 0.75 + i * 0.33) % 1;
    const sx = espPos.sx + 6 * tf.scale + Math.sin(state.elapsedSec * 2.4 + i * 2) * 3 * tf.scale;
    const sy = espPos.sy - 14 * tf.scale - phase * 18 * tf.scale;
    ctx.fillStyle = `rgba(255,255,255,${((1 - phase) * 0.65).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(sx, sy, (2.2 + phase * 2.4) * tf.scale, 0, Math.PI * 2);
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
    const isDark = actor.id === 'exec-ceo' || isSelected;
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
    ctx.fillStyle = isDark ? 'rgba(24,24,27,0.94)' : 'rgba(255,255,255,0.94)';
    ctx.strokeStyle = isDark ? '#18181B' : isActive ? 'rgba(22,163,74,0.55)' : 'rgba(24,24,27,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 8.5 * z);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isActive ? '#16A34A' : '#9CA3AF';
    ctx.beginPath();
    ctx.arc(rect.x + 8 * z, rect.y + rect.h * 0.5, 2.7 * z, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = isDark ? '#FFFFFF' : '#18181B';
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
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = 'rgba(24,24,27,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 10 * z);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#18181B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
    ctx.restore();
  }

  ctx.restore();
}

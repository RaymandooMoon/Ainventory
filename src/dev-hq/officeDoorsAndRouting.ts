/**
 * Animated Automatic Sliding Doors, Manual Hinged Swing Doors, and Strict Doorway-Only
 * Room-to-Room Waypoint Routing for iNVTRY AI Headquarters (Nano Banana 3 Dual-Shell).
 *
 * - Eliminates wall-clipping: every employee traveling between rooms walks strictly through
 *   calibrated doorway portals and the central corridor hub.
 * - Triggers real-time proximity sensors on Automatic Sliding Glass Doors (with amber->emerald
 *   overhead LED) and smooth pivot animations on Manual Hinged Swing Doors.
 */

import type { DevHqSkinMode, OfficeSimCamera } from './devHqTypes.ts';
import { stageUVToScreen } from './officeStageAssets.ts';

export type OfficeRoomId = 'BOARDROOM' | 'EXEC_ARO' | 'CTO_HALL' | 'PANTRY' | 'CORRIDOR';
export type OfficeDoorKind = 'auto-sliding' | 'manual-swing';

export interface UVPoint {
  readonly u: number;
  readonly v: number;
}

export interface OfficeDoorDef {
  readonly id: string;
  readonly kind: OfficeDoorKind;
  readonly roomA: OfficeRoomId;
  readonly roomB: OfficeRoomId;
  /** Center UV of the doorway threshold */
  readonly u: number;
  readonly v: number;
  /** Isometric wall orientation: 'NE' runs up-right, 'NW' runs up-left */
  readonly orientation: 'NE' | 'NW';
  /** Inside-room approach point just past the threshold */
  readonly insideA: UVPoint;
  /** Corridor-side approach point just outside the threshold */
  readonly outsideB: UVPoint;
  readonly widthScale: number;
}

const PIXEL_DOORS: readonly OfficeDoorDef[] = [
  {
    id: 'px-boardroom-auto',
    kind: 'auto-sliding',
    roomA: 'BOARDROOM',
    roomB: 'CORRIDOR',
    u: 0.464,
    v: 0.492,
    orientation: 'NE',
    insideA: { u: 0.418, v: 0.455 },
    outsideB: { u: 0.502, v: 0.522 },
    widthScale: 1.05,
  },
  {
    id: 'px-exec-manual',
    kind: 'manual-swing',
    roomA: 'EXEC_ARO',
    roomB: 'CORRIDOR',
    u: 0.486,
    v: 0.648,
    orientation: 'NW',
    insideA: { u: 0.458, v: 0.678 },
    outsideB: { u: 0.522, v: 0.612 },
    widthScale: 0.98,
  },
  {
    id: 'px-cto-auto',
    kind: 'auto-sliding',
    roomA: 'CTO_HALL',
    roomB: 'CORRIDOR',
    u: 0.606,
    v: 0.556,
    orientation: 'NW',
    insideA: { u: 0.642, v: 0.520 },
    outsideB: { u: 0.574, v: 0.588 },
    widthScale: 1.04,
  },
  {
    id: 'px-pantry-auto',
    kind: 'auto-sliding',
    roomA: 'PANTRY',
    roomB: 'CORRIDOR',
    u: 0.692,
    v: 0.698,
    orientation: 'NE',
    insideA: { u: 0.735, v: 0.725 },
    outsideB: { u: 0.652, v: 0.658 },
    widthScale: 1.02,
  },
];

const CLAY_DOORS: readonly OfficeDoorDef[] = [
  {
    id: 'cl-boardroom-auto',
    kind: 'auto-sliding',
    roomA: 'BOARDROOM',
    roomB: 'CORRIDOR',
    u: 0.492,
    v: 0.562,
    orientation: 'NE',
    insideA: { u: 0.455, v: 0.520 },
    outsideB: { u: 0.528, v: 0.592 },
    widthScale: 1.12,
  },
  {
    id: 'cl-exec-manual',
    kind: 'manual-swing',
    roomA: 'EXEC_ARO',
    roomB: 'CORRIDOR',
    u: 0.342,
    v: 0.688,
    orientation: 'NE',
    insideA: { u: 0.305, v: 0.655 },
    outsideB: { u: 0.382, v: 0.715 },
    widthScale: 0.98,
  },
  {
    id: 'cl-cto-auto',
    kind: 'auto-sliding',
    roomA: 'CTO_HALL',
    roomB: 'CORRIDOR',
    u: 0.616,
    v: 0.472,
    orientation: 'NW',
    insideA: { u: 0.650, v: 0.440 },
    outsideB: { u: 0.578, v: 0.505 },
    widthScale: 1.05,
  },
  {
    id: 'cl-pantry-auto',
    kind: 'auto-sliding',
    roomA: 'PANTRY',
    roomB: 'CORRIDOR',
    u: 0.582,
    v: 0.650,
    orientation: 'NE',
    insideA: { u: 0.625, v: 0.682 },
    outsideB: { u: 0.542, v: 0.615 },
    widthScale: 1.08,
  },
];

export function getOfficeDoorsForSkin(skin: DevHqSkinMode): readonly OfficeDoorDef[] {
  return skin === 'clay-diorama' ? CLAY_DOORS : PIXEL_DOORS;
}

export function getCorridorHubForSkin(skin: DevHqSkinMode): UVPoint {
  return skin === 'clay-diorama' ? { u: 0.525, v: 0.552 } : { u: 0.562, v: 0.568 };
}

export function getRoomForActorWorkstation(actorId: string): OfficeRoomId {
  if (
    actorId === 'exec-ceo' ||
    actorId === 'exec-aro' ||
    actorId === 'exec-cto' ||
    actorId === 'dept-aro-audit' ||
    actorId === 'dept-aro-eval' ||
    actorId === 'dept-aro-talent'
  ) {
    return 'EXEC_ARO';
  }
  return 'CTO_HALL';
}

/**
 * Builds a strict wall-free doorway polyline from `fromUV` (in `fromRoom`) to `toUV` (in `toRoom`).
 */
export function buildDoorwayWaypoints(
  fromUV: UVPoint,
  fromRoom: OfficeRoomId,
  toUV: UVPoint,
  toRoom: OfficeRoomId,
  skin: DevHqSkinMode
): UVPoint[] {
  if (fromRoom === toRoom) {
    return [fromUV, toUV];
  }
  const doors = getOfficeDoorsForSkin(skin);
  const hub = getCorridorHubForSkin(skin);
  const exitDoor = doors.find((d) => d.roomA === fromRoom);
  const entryDoor = doors.find((d) => d.roomA === toRoom);

  const pts: UVPoint[] = [fromUV];
  if (exitDoor) {
    pts.push(exitDoor.insideA, { u: exitDoor.u, v: exitDoor.v }, exitDoor.outsideB);
  }
  pts.push(hub);
  if (entryDoor) {
    pts.push(entryDoor.outsideB, { u: entryDoor.u, v: entryDoor.v }, entryDoor.insideA);
  }
  pts.push(toUV);
  return pts;
}

/**
 * Samples `(u, v, facingLeft, facing)` along a multi-segment doorway polyline at progress `t ∈ [0, 1]`.
 */
export function sampleDoorwayPolyline(
  points: readonly UVPoint[],
  tRaw: number
): { u: number; v: number; facingLeft: boolean; facing: 'SE' | 'NW' } {
  if (points.length === 0) return { u: 0.5, v: 0.5, facingLeft: false, facing: 'SE' };
  if (points.length === 1) return { u: points[0].u, v: points[0].v, facingLeft: false, facing: 'SE' };

  const t = Math.max(0, Math.min(1, tRaw));
  const segLens: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const d = Math.hypot(points[i + 1].u - points[i].u, points[i + 1].v - points[i].v);
    segLens.push(d);
    totalLen += d;
  }
  if (totalLen <= 1e-6) {
    return { u: points[0].u, v: points[0].v, facingLeft: false, facing: 'SE' };
  }

  let target = t * totalLen;
  for (let i = 0; i < segLens.length; i += 1) {
    const segLen = segLens[i];
    if (target <= segLen || i === segLens.length - 1) {
      const localT = segLen > 1e-6 ? Math.max(0, Math.min(1, target / segLen)) : 0;
      const a = points[i];
      const b = points[i + 1];
      const du = b.u - a.u;
      const dv = b.v - a.v;
      return {
        u: a.u + du * localT,
        v: a.v + dv * localT,
        facingLeft: du < -0.001,
        facing: dv < -0.001 ? 'NW' : 'SE',
      };
    }
    target -= segLen;
  }
  const last = points[points.length - 1];
  return { u: last.u, v: last.v, facingLeft: false, facing: 'SE' };
}

/**
 * Computes smooth `[0..1]` open ratios for every door based on nearby walking employees.
 */
export function computeDoorOpenRatios(
  doors: readonly OfficeDoorDef[],
  movingActorUVs: readonly UVPoint[]
): Map<string, number> {
  const map = new Map<string, number>();
  const triggerRadius = 0.072;
  for (const door of doors) {
    let closest = Infinity;
    for (const actor of movingActorUVs) {
      const d = Math.hypot(actor.u - door.u, actor.v - door.v);
      if (d < closest) closest = d;
    }
    const openRatio = closest < triggerRadius ? Math.min(1, (triggerRadius - closest) / (triggerRadius * 0.58)) : 0;
    map.set(door.id, openRatio);
  }
  return map;
}

/**
 * Renders an animated Automatic Sliding Glass Door (with overhead sensor LED) or
 * Manual Hinged Swing Door directly inside its architectural doorway portal.
 */
export function drawAnimatedOfficeDoor(
  ctx: CanvasRenderingContext2D,
  door: OfficeDoorDef,
  openRatio: number,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  scale: number,
  noirAlpha: number
): void {
  const pos = stageUVToScreen({ u: door.u, v: door.v }, camera, vpW, vpH);
  const s = Math.max(0.35, scale * 1.04) * door.widthScale;
  const doorH = 54 * s;
  const halfSpan = 18 * s;
  // Wall tangent vector in 30-deg isometric screen space
  const tx = door.orientation === 'NE' ? 0.866 : -0.866;
  const ty = -0.5;
  const glassFill = noirAlpha > 0.5 ? 'rgba(186, 214, 236, 0.22)' : 'rgba(148, 197, 228, 0.28)';
  const frameStroke = noirAlpha > 0.5 ? '#D6B889' : '#3F3F46';

  ctx.save();
  // Overhead architectural transom & sensor bar
  const topLeftX = pos.sx - tx * halfSpan;
  const topLeftY = pos.sy - ty * halfSpan - doorH;
  const topRightX = pos.sx + tx * halfSpan;
  const topRightY = pos.sy + ty * halfSpan - doorH;

  if (door.kind === 'auto-sliding') {
    // Brushed aluminum/gold automatic door sensor header
    ctx.strokeStyle = frameStroke;
    ctx.lineWidth = Math.max(2.0, 2.8 * s);
    ctx.beginPath();
    ctx.moveTo(topLeftX, topLeftY);
    ctx.lineTo(topRightX, topRightY);
    ctx.stroke();

    // Motion sensor LED (amber standby -> emerald green active when opening)
    const sensorX = (topLeftX + topRightX) * 0.5;
    const sensorY = (topLeftY + topRightY) * 0.5;
    ctx.fillStyle = openRatio > 0.08 ? '#4ADE80' : '#D6B889';
    ctx.beginPath();
    ctx.arc(sensorX, sensorY, Math.max(1.8, 2.2 * s), 0, Math.PI * 2);
    ctx.fill();

    // Two sliding glass leaves parting cleanly outward as openRatio -> 1
    const slideDist = openRatio * halfSpan * 0.86;
    const leafW = halfSpan * 0.96;
    for (const side of [-1, 1] as const) {
      const innerT = side * slideDist;
      const outerT = side * (slideDist + leafW);
      const b1x = pos.sx + tx * innerT;
      const b1y = pos.sy + ty * innerT;
      const b2x = pos.sx + tx * outerT;
      const b2y = pos.sy + ty * outerT;
      ctx.fillStyle = glassFill;
      ctx.strokeStyle = frameStroke;
      ctx.lineWidth = Math.max(0.9, 1.15 * s);
      ctx.beginPath();
      ctx.moveTo(b1x, b1y);
      ctx.lineTo(b2x, b2y);
      ctx.lineTo(b2x, b2y - doorH);
      ctx.lineTo(b1x, b1y - doorH);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  } else {
    // Manual Hinged Swing Door pivoting cleanly on its left brass hinge
    const hingeX = pos.sx - tx * halfSpan;
    const hingeY = pos.sy - ty * halfSpan;
    const closedAngle = Math.atan2(ty, tx);
    const swingAngle = closedAngle + openRatio * 1.18; // Swings open ~68 deg
    const leafLen = halfSpan * 1.9;
    const tipX = hingeX + Math.cos(swingAngle) * leafLen;
    const tipY = hingeY + Math.sin(swingAngle) * leafLen * 0.62;

    // Subtle floor swing arc indicator when opening
    if (openRatio > 0.05) {
      ctx.strokeStyle = 'rgba(214, 184, 137, 0.32)';
      ctx.lineWidth = Math.max(0.8, 1.0 * s);
      ctx.setLineDash([2 * s, 2 * s]);
      ctx.beginPath();
      ctx.moveTo(pos.sx + tx * halfSpan, pos.sy + ty * halfSpan);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.fillStyle = glassFill;
    ctx.strokeStyle = frameStroke;
    ctx.lineWidth = Math.max(1.1, 1.4 * s);
    ctx.beginPath();
    ctx.moveTo(hingeX, hingeY);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(tipX, tipY - doorH);
    ctx.lineTo(hingeX, hingeY - doorH);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Champagne-brass vertical pull handle near the swinging edge
    const hx = hingeX + (tipX - hingeX) * 0.82;
    const hy = hingeY + (tipY - hingeY) * 0.82;
    ctx.strokeStyle = '#D6B889';
    ctx.lineWidth = Math.max(1.4, 2.0 * s);
    ctx.beginPath();
    ctx.moveTo(hx, hy - doorH * 0.34);
    ctx.lineTo(hx, hy - doorH * 0.56);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Adjacent Grand Boardroom (`boardroom-suite`) — Pre-Rendered 2D Scene Geometry,
 * Pixel-Locked Door / Curtain / Logo / Active OLED Wall / Bespoke Table Laptops,
 * Walkmask Navigation Grid & Foreground Occlusion Specification.
 *
 * Shares the exact 1344x756 camera shell, backdrop palette (#0E0F12 / #F1F2ED),
 * and automatic sliding door footprint as `exec-suite` for seamless multi-room switching.
 */

import {
  EXEC_SUITE_H,
  EXEC_SUITE_W,
  buildNavigationGrid,
  SUITE_DOORWAY_CORRIDOR_POLY,
  pointInPolygon,
  type CoreExecId,
  type FixedDeskId,
  type UVPoint,
  type UVRect,
  type WalkmaskNavGrid,
} from './execSuiteSceneData.ts';

export type RoomId = 'exec-suite' | 'boardroom-suite';

export const BOARDROOM_W = EXEC_SUITE_W;
export const BOARDROOM_H = EXEC_SUITE_H;

/** Pixel-locked patch rectangles verified against generated Boardroom NB3 twins */
export const BOARDROOM_DOOR_PATCH_UV: UVRect = { u1: 0.308, v1: 0.570, u2: 0.386, v2: 0.822 };
export const BOARDROOM_CURTAIN_PATCH_UV: UVRect = { u1: 0.214, v1: 0.095, u2: 0.506, v2: 0.580 };
export const BOARDROOM_LOGO_LIGHT_UV: UVRect = { u1: 0.576, v1: 0.180, u2: 0.716, v2: 0.352 };
export const BOARDROOM_OLED_PATCH_UV: UVRect = { u1: 0.588, v1: 0.272, u2: 0.706, v2: 0.492 };

/** Exact 4-corner parallelogram of the wall-mounted ultra-wide OLED display for subtle live pulse */
export const BOARDROOM_OLED_SCREEN_QUAD: readonly [UVPoint, UVPoint, UVPoint, UVPoint] = [
  { u: 0.595, v: 0.279 },
  { u: 0.696, v: 0.366 },
  { u: 0.696, v: 0.480 },
  { u: 0.595, v: 0.391 },
];

/** Exact difference-matted bespoke laptop drop patches on the cream travertine conference table (calibrated 13-14" scale, 100% on tabletop, hand-locked) */
export const BOARDROOM_TABLE_LAPTOP_UVS: Record<FixedDeskId, UVRect> = {
  ceo: { u1: 0.5313, v1: 0.5146, u2: 0.5632, v2: 0.5542 },
  aro: { u1: 0.4732, v1: 0.569, u2: 0.5019, v2: 0.6116 },
  cto: { u1: 0.5714, v1: 0.5992, u2: 0.6004, v2: 0.6415 },
};

/** Upright silver screen lid polygon of CEO's boardroom laptop so Anchor's right hand tucks cleanly behind the lid while his left hand types visibly on the keyboard */
export const BOARDROOM_CEO_LAPTOP_LID_POLY: readonly UVPoint[] = [
  { u: 0.5356, v: 0.5198 },
  { u: 0.5474, v: 0.5304 },
  { u: 0.5494, v: 0.5495 },
  { u: 0.5376, v: 0.5385 },
];

/** Photorealistic real-leather foreground chair backrest patches extracted directly from boardroom scenes for near-side seats */
export const BOARDROOM_CHAIR_BACKREST_UVS: Record<'aro' | 'cto', UVRect> = {
  aro: { u1: 578 / 1344, v1: 424 / 756, u2: 642 / 1344, v2: 502 / 756 },
  cto: { u1: 782 / 1344, v1: 462 / 756, u2: 850 / 1344, v2: 544 / 756 },
};

/** Exact 4-pane panoramic window glass polygon matching `exec-suite` architectural shell */
export const BOARDROOM_WINDOW_GLASS_POLY: readonly UVPoint[] = [
  { u: 0.242, v: 0.366 },
  { u: 0.464, v: 0.132 },
  { u: 0.464, v: 0.366 },
  { u: 0.242, v: 0.562 },
];

export const BOARDROOM_DOOR_THRESHOLD_UV: UVPoint = { u: 0.352, v: 0.742 };
export const BOARDROOM_OUTSIDE_LANDING_UV: UVPoint = { u: 0.304, v: 0.782 };
export const BOARDROOM_INSIDE_FOYER_UV: UVPoint = { u: 0.402, v: 0.681 };
export const BOARDROOM_WINDOW_CURTAIN_SPOT_UV: UVPoint = { u: 0.391, v: 0.501 };

/**
 * Visually calibrated Boardroom seat & stand-up approach points (verified at 320% zoom):
 * - Anchor (CEO): far-NE center chair facing SW (centered in leather chair, behind travertine tabletop occlusion!)
 * - Mirror (ARO): near-SW center chair facing NE (in front of tabletop!)
 * - Forge (CTO): SE short-end chair facing NW (tucked inside leather chair, laptop 100% on travertine surface!)
 * - Extra Seats 4-6: Spare baked chairs along the travertine conference table for dynamic B2B agents!
 */
export interface BoardroomSeatSpec {
  readonly seatUV: UVPoint;
  readonly standUV: UVPoint;
  readonly laptop: FixedDeskId;
  readonly laptopUV: UVRect;
  readonly backrest?: { asset: 'aro' | 'cto'; uv: UVRect };
  readonly mirrorPose?: boolean;
}

export const BOARDROOM_SEATS: Record<CoreExecId, BoardroomSeatSpec> = {
  'exec-ceo': {
    laptop: 'ceo', laptopUV: BOARDROOM_TABLE_LAPTOP_UVS.ceo,
    seatUV: { u: 0.555, v: 0.606 },
    standUV: { u: 0.619, v: 0.484 },
  },
  'exec-aro': {
    laptop: 'aro', laptopUV: BOARDROOM_TABLE_LAPTOP_UVS.aro,
    backrest: { asset: 'aro', uv: BOARDROOM_CHAIR_BACKREST_UVS.aro },
    seatUV: { u: 0.474, v: 0.665 },
    standUV: { u: 0.422, v: 0.702 },
  },
  'exec-cto': {
    laptop: 'cto', laptopUV: BOARDROOM_TABLE_LAPTOP_UVS.cto,
    backrest: { asset: 'cto', uv: BOARDROOM_CHAIR_BACKREST_UVS.cto },
    seatUV: { u: 0.601, v: 0.696 },
    standUV: { u: 0.668, v: 0.712 },
  },
};

// Pixel anchors on the 1344x756 room plate. Keep the prop, chair and actor in the same seat.
function shifted(uv: UVRect, dx: number, dy: number): UVRect {
  return { u1: uv.u1 + dx / BOARDROOM_W, u2: uv.u2 + dx / BOARDROOM_W,
    v1: uv.v1 + dy / BOARDROOM_H, v2: uv.v2 + dy / BOARDROOM_H };
}

export const BOARDROOM_EXTRA_SEATS: readonly BoardroomSeatSpec[] = [
  {
    seatUV: { u: 682 / BOARDROOM_W, v: 416 / BOARDROOM_H }, standUV: { u: 0.545, v: 0.415 },
    laptop: 'ceo', laptopUV: shifted(BOARDROOM_TABLE_LAPTOP_UVS.ceo, -64, -35),
  },
  {
    seatUV: { u: 696 / BOARDROOM_W, v: 537 / BOARDROOM_H }, standUV: { u: 0.53, v: 0.77 },
    laptop: 'aro', laptopUV: shifted(BOARDROOM_TABLE_LAPTOP_UVS.aro, 63, 34),
    backrest: { asset: 'aro', uv: shifted(BOARDROOM_CHAIR_BACKREST_UVS.aro, 71, 36) },
    mirrorPose: true,
  },
  {
    seatUV: { u: 812 / BOARDROOM_W, v: 486 / BOARDROOM_H }, standUV: { u: 0.68, v: 0.57 },
    laptop: 'ceo', laptopUV: shifted(BOARDROOM_TABLE_LAPTOP_UVS.ceo, 66, 35),
  },
];

export function boardroomActorDepth(seat: BoardroomSeatSpec): number {
  // At the right edge of the sloping tabletop the far sitter’s feet project below the table midpoint.
  return seat.backrest ? seat.seatUV.v : Math.min(seat.seatUV.v, BOARDROOM_TABLE_OCCLUSION_DEPTH_V - 0.001);
}

export function resolveBoardroomSeat(agentId: string, fallbackIndex = 0): BoardroomSeatSpec {
  if (agentId in BOARDROOM_SEATS) {
    return BOARDROOM_SEATS[agentId as CoreExecId];
  }
  const idx = Math.max(0, fallbackIndex) % BOARDROOM_EXTRA_SEATS.length;
  return BOARDROOM_EXTRA_SEATS[idx];
}

export const BOARDROOM_HUDDLE_SPOTS: readonly UVPoint[] =
  [...Object.values(BOARDROOM_SEATS), ...BOARDROOM_EXTRA_SEATS].map(seat => seat.standUV);

export const BOARDROOM_TABLE_OCCLUSION_DEPTH_V = 0.618;
export const BOARDROOM_DOOR_OCCLUSION_DEPTH_V = 0.758;

/** Walkable herringbone floor perimeter inside the Grand Boardroom */
export const BOARDROOM_INTERIOR_FLOOR_POLY: readonly UVPoint[] = [
  { u: 0.504, v: 0.356 },
  { u: 0.778, v: 0.622 },
  { u: 0.520, v: 0.848 },
  { u: 0.400, v: 0.705 },
  { u: 0.296, v: 0.580 },
];

/** Automatic sliding doorway corridor linking exterior hallway landing -> interior foyer */
export const BOARDROOM_DOORWAY_CORRIDOR_POLY = SUITE_DOORWAY_CORRIDOR_POLY;

/** Non-walkable monolithic travertine conference table + surrounding chair footprint */
export const BOARDROOM_OBSTACLE_POLYS: readonly (readonly UVPoint[])[] = [
  [
    { u: 0.397, v: 0.541 },
    { u: 0.465, v: 0.471 },
    { u: 0.517, v: 0.450 },
    { u: 0.633, v: 0.579 },
    { u: 0.624, v: 0.735 },
    { u: 0.514, v: 0.737 },
    { u: 0.381, v: 0.602 },
  ],
];

export function isBoardroomPointWalkable(u: number, v: number): boolean {
  const inFloor =
    pointInPolygon(u, v, BOARDROOM_INTERIOR_FLOOR_POLY) ||
    pointInPolygon(u, v, BOARDROOM_DOORWAY_CORRIDOR_POLY);
  if (!inFloor) return false;
  for (const obs of BOARDROOM_OBSTACLE_POLYS) {
    if (pointInPolygon(u, v, obs)) return false;
  }
  return true;
}

export function buildBoardroomWalkmaskGrid(): WalkmaskNavGrid {
  return buildNavigationGrid(
    [BOARDROOM_INTERIOR_FLOOR_POLY, BOARDROOM_DOORWAY_CORRIDOR_POLY], BOARDROOM_OBSTACLE_POLYS
  );
}

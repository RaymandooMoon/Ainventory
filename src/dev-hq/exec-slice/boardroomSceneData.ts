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
  NAV_GRID_COLS,
  NAV_GRID_ROWS,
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
export const BOARDROOM_OUTSIDE_LANDING_UV: UVPoint = { u: 0.302, v: 0.785 };
export const BOARDROOM_INSIDE_FOYER_UV: UVPoint = { u: 0.402, v: 0.712 };
export const BOARDROOM_WINDOW_CURTAIN_SPOT_UV: UVPoint = { u: 0.376, v: 0.488 };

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
}

export const BOARDROOM_SEATS: Record<CoreExecId, BoardroomSeatSpec> = {
  'exec-ceo': {
    seatUV: { u: 0.555, v: 0.606 },
    standUV: { u: 0.628, v: 0.486 },
  },
  'exec-aro': {
    seatUV: { u: 0.474, v: 0.665 },
    standUV: { u: 0.422, v: 0.702 },
  },
  'exec-cto': {
    seatUV: { u: 0.601, v: 0.696 },
    standUV: { u: 0.668, v: 0.712 },
  },
};

export const BOARDROOM_EXTRA_SEATS: readonly BoardroomSeatSpec[] = [
  { seatUV: { u: 0.485, v: 0.538 }, standUV: { u: 0.545, v: 0.415 } },
  { seatUV: { u: 0.530, v: 0.712 }, standUV: { u: 0.488, v: 0.768 } },
  { seatUV: { u: 0.422, v: 0.502 }, standUV: { u: 0.362, v: 0.510 } },
];

export function resolveBoardroomSeat(agentId: string, fallbackIndex = 0): BoardroomSeatSpec {
  if (agentId in BOARDROOM_SEATS) {
    return BOARDROOM_SEATS[agentId as CoreExecId];
  }
  const idx = Math.max(0, fallbackIndex) % BOARDROOM_EXTRA_SEATS.length;
  return BOARDROOM_EXTRA_SEATS[idx];
}

export const BOARDROOM_HUDDLE_SPOTS: readonly UVPoint[] = [
  { u: 0.628, v: 0.486 },
  { u: 0.422, v: 0.702 },
  { u: 0.668, v: 0.712 },
  { u: 0.545, v: 0.415 },
  { u: 0.488, v: 0.768 },
  { u: 0.362, v: 0.510 },
];

export const BOARDROOM_TABLE_OCCLUSION_DEPTH_V = 0.618;
export const BOARDROOM_DOOR_OCCLUSION_DEPTH_V = 0.758;

/** Walkable herringbone floor perimeter inside the Grand Boardroom */
export const BOARDROOM_INTERIOR_FLOOR_POLY: readonly UVPoint[] = [
  { u: 0.504, v: 0.365 },
  { u: 0.778, v: 0.622 },
  { u: 0.520, v: 0.848 },
  { u: 0.402, v: 0.735 },
  { u: 0.296, v: 0.555 },
];

/** Automatic sliding doorway corridor linking exterior hallway landing -> interior foyer */
export const BOARDROOM_DOORWAY_CORRIDOR_POLY: readonly UVPoint[] = [
  { u: 0.338, v: 0.708 },
  { u: 0.415, v: 0.692 },
  { u: 0.404, v: 0.752 },
  { u: 0.318, v: 0.812 },
  { u: 0.278, v: 0.776 },
];

/** Non-walkable monolithic travertine conference table + surrounding chair footprint */
export const BOARDROOM_OBSTACLE_POLYS: readonly (readonly UVPoint[])[] = [
  [
    { u: 0.374, v: 0.515 },
    { u: 0.478, v: 0.404 },
    { u: 0.648, v: 0.562 },
    { u: 0.628, v: 0.732 },
    { u: 0.548, v: 0.724 },
    { u: 0.372, v: 0.586 },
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
  const cells = new Uint8Array(NAV_GRID_COLS * NAV_GRID_ROWS);
  for (let r = 0; r < NAV_GRID_ROWS; r += 1) {
    const v = (r + 0.5) / NAV_GRID_ROWS;
    for (let c = 0; c < NAV_GRID_COLS; c += 1) {
      const u = (c + 0.5) / NAV_GRID_COLS;
      cells[r * NAV_GRID_COLS + c] = isBoardroomPointWalkable(u, v) ? 1 : 0;
    }
  }
  return { cols: NAV_GRID_COLS, rows: NAV_GRID_ROWS, cells };
}

/**
 * Executive Triumvirate 1-Room Vertical Slice (Phase 2) — Pre-Rendered 2D Scene Geometry,
 * Window Weather Clipping Polygon, Pixel-Locked Curtain / Logo Light / Per-Desk State Patches,
 * Walkmask Navigation Grid, Depth Occlusion Layers & Bespoke Laptop Profiles.
 */

import type { ActorSpriteKey } from './execCrewSprites.ts';

export const EXEC_SUITE_W = 1344;
export const EXEC_SUITE_H = 756;

export interface UVPoint {
  readonly u: number;
  readonly v: number;
}

export interface UVRect {
  readonly u1: number;
  readonly v1: number;
  readonly u2: number;
  readonly v2: number;
}

export type CoreExecId = 'exec-ceo' | 'exec-aro' | 'exec-cto';
export type ExecId = string;
export type FixedDeskId = 'ceo' | 'aro' | 'cto';
export type DeskId = FixedDeskId | 'none';
export type AgentSlotType = 'exec-desk' | 'boardroom-seat' | 'lounge-roam';
export type DeskVisualState = 'clean' | 'busy' | 'nolaptop';
export type DeskPropId = 'coffee' | 'notebook' | 'tablet' | 'documents' | 'headphones';
export type DeskPropState = Record<DeskPropId, boolean>;

export function isFixedDeskId(id: string): id is FixedDeskId {
  return id === 'ceo' || id === 'aro' || id === 'cto';
}

export const DESK_PROP_IDS: readonly DeskPropId[] = ['coffee', 'notebook', 'tablet', 'documents', 'headphones'];

export const DESK_PROP_LABELS_KO: Record<DeskPropId, string> = {
  coffee: '커피',
  notebook: '노트',
  tablet: '태블릿',
  documents: '결재서류',
  headphones: '헤드폰',
};

/** Exact pixel-locked patch rectangles (verified against generated NB3 twins) */
export const EXEC_DOOR_PATCH_UV: UVRect = { u1: 0.312, v1: 0.572, u2: 0.386, v2: 0.838 };
export const EXEC_CURTAIN_PATCH_UV: UVRect = { u1: 0.218, v1: 0.100, u2: 0.506, v2: 0.575 };
export const EXEC_LOGO_LIGHT_UV: UVRect = { u1: 0.525, v1: 0.165, u2: 0.695, v2: 0.415 };

export const EXEC_DESK_PATCH_UVS: Record<FixedDeskId, UVRect> = {
  ceo: { u1: 0.468, v1: 0.365, u2: 0.618, v2: 0.562 },
  aro: { u1: 0.348, v1: 0.452, u2: 0.492, v2: 0.648 },
  cto: { u1: 0.506, v1: 0.556, u2: 0.656, v2: 0.762 },
};

/**
 * 15 independent difference-matted modular desk prop placement rectangles (5 items x 3 desks).
 * Verified at 300% zoom with zero overlap against laptops, monitors, and desk edges.
 */
export const EXEC_DESK_PROP_RECTS: Record<FixedDeskId, Record<DeskPropId, UVRect>> = {
  ceo: {
    coffee: { u1: 0.511, v1: 0.386, u2: 0.531, v2: 0.412 },
    notebook: { u1: 0.496, v1: 0.404, u2: 0.528, v2: 0.436 },
    tablet: { u1: 0.559, v1: 0.418, u2: 0.587, v2: 0.453 },
    documents: { u1: 0.561, v1: 0.434, u2: 0.594, v2: 0.474 },
    headphones: { u1: 0.517, v1: 0.425, u2: 0.542, v2: 0.454 },
  },
  aro: {
    coffee: { u1: 0.395, v1: 0.479, u2: 0.414, v2: 0.506 },
    notebook: { u1: 0.378, v1: 0.500, u2: 0.411, v2: 0.534 },
    tablet: { u1: 0.427, v1: 0.518, u2: 0.455, v2: 0.567 },
    documents: { u1: 0.447, v1: 0.515, u2: 0.478, v2: 0.556 },
    headphones: { u1: 0.366, v1: 0.475, u2: 0.392, v2: 0.504 },
  },
  cto: {
    coffee: { u1: 0.538, v1: 0.632, u2: 0.559, v2: 0.660 },
    notebook: { u1: 0.536, v1: 0.650, u2: 0.569, v2: 0.686 },
    tablet: { u1: 0.603, v1: 0.603, u2: 0.635, v2: 0.637 },
    documents: { u1: 0.587, v1: 0.612, u2: 0.621, v2: 0.647 },
    headphones: { u1: 0.554, v1: 0.657, u2: 0.580, v2: 0.686 },
  },
};

/** 0px-drift pixel-locked lit screen WebP patches extracted strictly from `exec_suite_screens_lit` */
export const EXEC_LIT_SCREEN_PATCHES = {
  ceoLaptop: { file: 'screen-ceo-laptop-on.webp', uv: { u1: 0.518, v1: 0.398, u2: 0.564, v2: 0.452 } as UVRect },
  aroLaptop: { file: 'screen-aro-laptop-on.webp', uv: { u1: 0.402, v1: 0.476, u2: 0.440, v2: 0.538 } as UVRect },
  ctoLaptop: { file: 'screen-cto-laptop-on.webp', uv: { u1: 0.558, v1: 0.600, u2: 0.598, v2: 0.664 } as UVRect },
  ctoMonitor: { file: 'screen-cto-monitor-on.webp', uv: { u1: 0.584, v1: 0.564, u2: 0.624, v2: 0.614 } as UVRect },
} as const;

/** Exact 4-pane panoramic window glass polygon for strictly outside-only weather rendering */
export const SUITE_WINDOW_GLASS_POLY: readonly UVPoint[] = [
  { u: 0.242, v: 0.366 },
  { u: 0.466, v: 0.132 },
  { u: 0.466, v: 0.365 },
  { u: 0.242, v: 0.562 },
];

/** Exact 0px-drift 4-corner inner-bezel quads for 1:1 synchronized laptop & dual-monitor live shimmer */
export interface ScreenQuadSpec {
  readonly deskId: FixedDeskId;
  readonly kind: 'laptop' | 'external-monitor';
  readonly quad: readonly [UVPoint, UVPoint, UVPoint, UVPoint];
  readonly accentRgb: string;
}

export const EXEC_SCREEN_QUADS: readonly ScreenQuadSpec[] = [
  // Mirror's Starlight Ivory laptop inner screen glass (verified 300% zoom)
  {
    deskId: 'aro',
    kind: 'laptop',
    quad: [
      { u: 0.415, v: 0.483 },
      { u: 0.436, v: 0.498 },
      { u: 0.431, v: 0.520 },
      { u: 0.411, v: 0.504 },
    ],
    accentRgb: '226, 238, 255',
  },
  // Forge's Space-Black 16" Pro laptop inner screen glass (verified 300% zoom)
  {
    deskId: 'cto',
    kind: 'laptop',
    quad: [
      { u: 0.563, v: 0.620 },
      { u: 0.581, v: 0.606 },
      { u: 0.585, v: 0.629 },
      { u: 0.567, v: 0.642 },
    ],
    accentRgb: '125, 211, 252',
  },
  // Forge's 27" Standing External Dual Monitor inner screen glass (verified 300% zoom)
  {
    deskId: 'cto',
    kind: 'external-monitor',
    quad: [
      { u: 0.588, v: 0.575 },
      { u: 0.619, v: 0.569 },
      { u: 0.619, v: 0.598 },
      { u: 0.588, v: 0.603 },
    ],
    accentRgb: '96, 165, 250',
  },
];

/** Exact porcelain espresso cup rim anchors for rising coffee steam when `deskProps.coffee` is active */
export const EXEC_DESK_COFFEE_STEAM_UV: Record<FixedDeskId, UVPoint> = {
  ceo: { u: 0.521, v: 0.391 },
  aro: { u: 0.404, v: 0.484 },
  cto: { u: 0.548, v: 0.637 },
};

export const EXEC_DOOR_THRESHOLD_UV: UVPoint = { u: 0.352, v: 0.738 };
export const EXEC_OUTSIDE_LANDING_UV: UVPoint = { u: 0.304, v: 0.782 };
export const EXEC_INSIDE_FOYER_UV: UVPoint = { u: 0.402, v: 0.708 };
export const EXEC_ESPRESSO_SPOT_UV: UVPoint = { u: 0.678, v: 0.592 };
export const EXEC_WINDOW_CURTAIN_SPOT_UV: UVPoint = { u: 0.398, v: 0.486 };

export const EXEC_HUDDLE_SPOTS: readonly UVPoint[] = [
  { u: 0.500, v: 0.562 },
  { u: 0.545, v: 0.592 },
  { u: 0.486, v: 0.618 },
  { u: 0.635, v: 0.558 },
  { u: 0.436, v: 0.682 },
  { u: 0.528, v: 0.768 },
];

export type FreeRoamZoneId =
  | 'window'
  | 'espresso'
  | 'plant_corner'
  | 'logo_wall'
  | 'center_lounge'
  | 'foyer'
  | 'random';

export const EXEC_FREE_ROAM_ZONES: Record<Exclude<FreeRoamZoneId, 'random'>, UVPoint> = {
  window: EXEC_WINDOW_CURTAIN_SPOT_UV,
  espresso: EXEC_ESPRESSO_SPOT_UV,
  plant_corner: { u: 0.466, v: 0.436 },
  logo_wall: { u: 0.626, v: 0.524 },
  center_lounge: { u: 0.514, v: 0.588 },
  foyer: { u: 0.432, v: 0.706 },
};

export interface ExecActorBlueprint {
  readonly id: ExecId;
  readonly deskId: DeskId;
  readonly spriteKey: ActorSpriteKey;
  readonly name: string;
  readonly nickname: string;
  readonly roleBadge?: string;
  readonly slotType?: AgentSlotType;
  readonly roleKo: string;
  readonly roleEn: string;
  readonly laptopModelKo: string;
  readonly hasDualMonitor: boolean;
  readonly portraitSrc: string;
  /** Visually calibrated floor-anchor UV while seated in the baked chair */
  readonly seatUV: UVPoint;
  /** Walkable point right next to the chair for smooth stand-up / sit-down */
  readonly standUV: UVPoint;
  /** Walkable visitor spot when a colleague stops by for a 1:1 chat */
  readonly visitUV: UVPoint;
  /** Height as a fraction of EXEC_SUITE_H (calibrated to baked desk/door scale) */
  readonly heightRatio: number;
  readonly defaultStatusKo: string;
}

export const EXEC_TRIUMVIRATE_BLUEPRINTS: readonly ExecActorBlueprint[] = [
  {
    id: 'exec-ceo',
    deskId: 'ceo',
    spriteKey: 'anchor',
    name: 'Julian Vance',
    nickname: 'Anchor',
    roleBadge: 'CEO',
    slotType: 'exec-desk',
    roleKo: '최고경영자 (CEO)',
    roleEn: 'Chief Executive Officer',
    laptopModelKo: '샴페인 실버 13" 울트라북',
    hasDualMonitor: false,
    portraitSrc: '/assets/dev-hq/portraits/clay/anchor.webp?v=7',
    seatUV: { u: 0.558, v: 0.487 },
    standUV: { u: 0.612, v: 0.528 },
    visitUV: { u: 0.556, v: 0.576 },
    heightRatio: 0.136,
    defaultStatusKo: '전사 전략 및 의장님 앱 연동 현황 검토 중',
  },
  {
    id: 'exec-aro',
    deskId: 'aro',
    spriteKey: 'mirror',
    name: 'Claire Seo',
    nickname: 'Mirror',
    roleBadge: 'ARO',
    slotType: 'exec-desk',
    roleKo: '최고감사·인사책임자 (ARO)',
    roleEn: 'Chief Audit & Resource Officer',
    laptopModelKo: '스타라이트 화이트 14" 슬림북',
    hasDualMonitor: false,
    portraitSrc: '/assets/dev-hq/portraits/clay/mirror.webp?v=7',
    seatUV: { u: 0.402, v: 0.592 },
    standUV: { u: 0.434, v: 0.658 },
    visitUV: { u: 0.478, v: 0.612 },
    heightRatio: 0.130,
    defaultStatusKo: '실시간 품질 게이트 및 독립 감사 모니터링 중',
  },
  {
    id: 'exec-cto',
    deskId: 'cto',
    spriteKey: 'forge',
    name: 'Marcus Han',
    nickname: 'Forge',
    roleBadge: 'CTO',
    slotType: 'exec-desk',
    roleKo: '최고기술·제품책임자 (CTO)',
    roleEn: 'Chief Technology Officer',
    laptopModelKo: '스페이스 블랙 16" 프로 + 27" 듀얼모니터',
    hasDualMonitor: true,
    portraitSrc: '/assets/dev-hq/portraits/clay/forge.webp?v=7',
    seatUV: { u: 0.594, v: 0.713 },
    standUV: { u: 0.638, v: 0.692 },
    visitUV: { u: 0.532, v: 0.618 },
    heightRatio: 0.138,
    defaultStatusKo: 'GitHub PR · 빌드 파이프라인 실시간 추적 중',
  },
];

export interface OcclusionLayerSpec {
  readonly id: 'ceo-desk' | 'aro-desk' | 'cto-desk' | 'door-wall';
  /** Characters with foot `v < depthV` are naturally occluded behind this layer */
  readonly depthV: number;
}

export const EXEC_OCCLUSION_LAYERS: readonly OcclusionLayerSpec[] = [
  { id: 'ceo-desk', depthV: 0.495 },
  { id: 'aro-desk', depthV: 0.580 },
  { id: 'cto-desk', depthV: 0.668 },
  { id: 'door-wall', depthV: 0.752 },
];

/**
 * Interior herringbone walkable floor polygon + exterior entry landing through open doorway.
 * Verified pixel-by-pixel against `exec_suite_measure_grid.png`.
 */
export const SUITE_INTERIOR_FLOOR_POLY: readonly UVPoint[] = [
  { u: 0.498, v: 0.372 },
  { u: 0.675, v: 0.505 },
  { u: 0.752, v: 0.648 },
  { u: 0.502, v: 0.838 },
  { u: 0.285, v: 0.562 },
];

/** Narrow corridor strip connecting interior foyer -> open automatic sliding door -> exterior landing */
export const SUITE_DOORWAY_CORRIDOR_POLY: readonly UVPoint[] = [
  { u: 0.338, v: 0.708 },
  { u: 0.415, v: 0.692 },
  { u: 0.402, v: 0.745 },
  { u: 0.318, v: 0.808 },
  { u: 0.278, v: 0.774 },
];

/** Non-walkable baked furniture obstacle polygons (desks + espresso bar) */
export const SUITE_OBSTACLE_POLYS: readonly (readonly UVPoint[])[] = [
  // CEO Desk footprint (top-center)
  [
    { u: 0.474, v: 0.450 },
    { u: 0.520, v: 0.414 },
    { u: 0.604, v: 0.498 },
    { u: 0.562, v: 0.556 },
  ],
  // ARO Desk footprint (mid-left)
  [
    { u: 0.352, v: 0.542 },
    { u: 0.398, v: 0.502 },
    { u: 0.484, v: 0.586 },
    { u: 0.436, v: 0.636 },
  ],
  // CTO Desk footprint (bottom-right)
  [
    { u: 0.510, v: 0.672 },
    { u: 0.598, v: 0.592 },
    { u: 0.644, v: 0.638 },
    { u: 0.556, v: 0.754 },
  ],
  // Espresso Bar counter (right wall)
  [
    { u: 0.668, v: 0.482 },
    { u: 0.720, v: 0.452 },
    { u: 0.802, v: 0.545 },
    { u: 0.770, v: 0.662 },
    { u: 0.676, v: 0.568 },
  ],
];

export const NAV_GRID_COLS = 112;
export const NAV_GRID_ROWS = 63;

export function pointInPolygon(u: number, v: number, poly: readonly UVPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].u;
    const yi = poly[i].v;
    const xj = poly[j].u;
    const yj = poly[j].v;
    const intersect = yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isPointWalkable(u: number, v: number): boolean {
  const inFloor =
    pointInPolygon(u, v, SUITE_INTERIOR_FLOOR_POLY) ||
    pointInPolygon(u, v, SUITE_DOORWAY_CORRIDOR_POLY);
  if (!inFloor) return false;
  for (const obs of SUITE_OBSTACLE_POLYS) {
    if (pointInPolygon(u, v, obs)) return false;
  }
  return true;
}

export interface WalkmaskNavGrid {
  readonly cols: number;
  readonly rows: number;
  readonly cells: Uint8Array;
}

export function buildSuiteWalkmaskGrid(): WalkmaskNavGrid {
  const cells = new Uint8Array(NAV_GRID_COLS * NAV_GRID_ROWS);
  for (let r = 0; r < NAV_GRID_ROWS; r += 1) {
    const v = (r + 0.5) / NAV_GRID_ROWS;
    for (let c = 0; c < NAV_GRID_COLS; c += 1) {
      const u = (c + 0.5) / NAV_GRID_COLS;
      cells[r * NAV_GRID_COLS + c] = isPointWalkable(u, v) ? 1 : 0;
    }
  }
  return { cols: NAV_GRID_COLS, rows: NAV_GRID_ROWS, cells };
}

function nearestWalkableCell(grid: WalkmaskNavGrid, u: number, v: number): [number, number] {
  const c0 = Math.max(0, Math.min(grid.cols - 1, Math.floor(u * grid.cols)));
  const r0 = Math.max(0, Math.min(grid.rows - 1, Math.floor(v * grid.rows)));
  if (grid.cells[r0 * grid.cols + c0] === 1) return [c0, r0];
  for (let rad = 1; rad <= 12; rad += 1) {
    for (let dr = -rad; dr <= rad; dr += 1) {
      for (let dc = -rad; dc <= rad; dc += 1) {
        const nc = c0 + dc;
        const nr = r0 + dr;
        if (nc < 0 || nc >= grid.cols || nr < 0 || nr >= grid.rows) continue;
        if (grid.cells[nr * grid.cols + nc] === 1) return [nc, nr];
      }
    }
  }
  return [c0, r0];
}

function hasLineOfSight(grid: WalkmaskNavGrid, a: UVPoint, b: UVPoint): boolean {
  const steps = Math.max(4, Math.ceil(Math.hypot((b.u - a.u) * grid.cols, (b.v - a.v) * grid.rows) * 2));
  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    const u = a.u + (b.u - a.u) * t;
    const v = a.v + (b.v - a.v) * t;
    const c = Math.max(0, Math.min(grid.cols - 1, Math.floor(u * grid.cols)));
    const r = Math.max(0, Math.min(grid.rows - 1, Math.floor(v * grid.rows)));
    if (grid.cells[r * grid.cols + c] === 0) return false;
  }
  return true;
}

/**
 * A* pathfinder with string-pulling line-of-sight smoothing strictly inside the baked Walkmask.
 */
export function findWalkmaskPath(grid: WalkmaskNavGrid, from: UVPoint, to: UVPoint): UVPoint[] {
  const [sc, sr] = nearestWalkableCell(grid, from.u, from.v);
  const [gc, gr] = nearestWalkableCell(grid, to.u, to.v);
  const total = grid.cols * grid.rows;
  const startIdx = sr * grid.cols + sc;
  const goalIdx = gr * grid.cols + gc;
  if (startIdx === goalIdx) return [from, to];

  const gScore = new Float32Array(total).fill(Infinity);
  const fScore = new Float32Array(total).fill(Infinity);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const open: number[] = [startIdx];

  gScore[startIdx] = 0;
  fScore[startIdx] = Math.hypot(gc - sc, gr - sr);

  const dirs: readonly [number, number, number][] = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, 1.414],
    [-1, 1, 1.414],
    [1, -1, 1.414],
    [-1, -1, 1.414],
  ];

  while (open.length > 0) {
    let bestPos = 0;
    let bestF = fScore[open[0]];
    for (let i = 1; i < open.length; i += 1) {
      if (fScore[open[i]] < bestF) {
        bestF = fScore[open[i]];
        bestPos = i;
      }
    }
    const cur = open.splice(bestPos, 1)[0];
    if (cur === goalIdx) break;
    if (closed[cur]) continue;
    closed[cur] = 1;

    const cc = cur % grid.cols;
    const cr = Math.floor(cur / grid.cols);

    for (const [dc, dr, cost] of dirs) {
      const nc = cc + dc;
      const nr = cr + dr;
      if (nc < 0 || nc >= grid.cols || nr < 0 || nr >= grid.rows) continue;
      const nIdx = nr * grid.cols + nc;
      if (closed[nIdx] || grid.cells[nIdx] === 0) continue;
      if (dc !== 0 && dr !== 0) {
        if (grid.cells[cr * grid.cols + nc] === 0 || grid.cells[nr * grid.cols + cc] === 0) continue;
      }
      const tentative = gScore[cur] + cost;
      if (tentative < gScore[nIdx]) {
        cameFrom[nIdx] = cur;
        gScore[nIdx] = tentative;
        fScore[nIdx] = tentative + Math.hypot(gc - nc, gr - nr);
        if (!open.includes(nIdx)) open.push(nIdx);
      }
    }
  }

  if (cameFrom[goalIdx] === -1) return [from, to];

  const raw: UVPoint[] = [];
  let trace = goalIdx;
  while (trace !== -1) {
    const c = trace % grid.cols;
    const r = Math.floor(trace / grid.cols);
    raw.push({ u: (c + 0.5) / grid.cols, v: (r + 0.5) / grid.rows });
    trace = cameFrom[trace];
  }
  raw.reverse();
  raw[0] = from;
  raw[raw.length - 1] = to;

  const smoothed: UVPoint[] = [raw[0]];
  let anchor = 0;
  while (anchor < raw.length - 1) {
    let farthest = anchor + 1;
    for (let next = raw.length - 1; next > anchor + 1; next -= 1) {
      if (hasLineOfSight(grid, raw[anchor], raw[next])) {
        farthest = next;
        break;
      }
    }
    smoothed.push(raw[farthest]);
    anchor = farthest;
  }
  return smoothed;
}

export function isGridCellWalkable(grid: WalkmaskNavGrid, u: number, v: number): boolean {
  if (u <= 0 || u >= 1 || v <= 0 || v >= 1) return false;
  const c = Math.max(0, Math.min(grid.cols - 1, Math.floor(u * grid.cols)));
  const r = Math.max(0, Math.min(grid.rows - 1, Math.floor(v * grid.rows)));
  return grid.cells[r * grid.cols + c] === 1;
}

export interface SampleWalkableOptions {
  readonly nearUV?: UVPoint;
  readonly maxRadius?: number;
  readonly minDistFrom?: UVPoint;
  readonly minDist?: number;
  readonly avoidExterior?: boolean;
}

/**
 * Samples a genuine free-roam coordinate anywhere across the walkable floor grid
 * so agents are never locked to a small list of canned waypoints.
 */
export function sampleRandomWalkablePoint(
  grid: WalkmaskNavGrid,
  rng: () => number = Math.random,
  options: SampleWalkableOptions = {}
): UVPoint {
  const avoidExterior = options.avoidExterior ?? true;
  const candidates: UVPoint[] = [];

  for (let r = 1; r < grid.rows - 1; r += 1) {
    const v = (r + 0.5) / grid.rows;
    if (avoidExterior && (v < 0.39 || v > 0.805)) continue;
    for (let c = 1; c < grid.cols - 1; c += 1) {
      if (grid.cells[r * grid.cols + c] !== 1) continue;
      // Avoid 1-cell border huggers so characters don't brush desks/walls
      if (
        grid.cells[r * grid.cols + (c - 1)] === 0 ||
        grid.cells[r * grid.cols + (c + 1)] === 0 ||
        grid.cells[(r - 1) * grid.cols + c] === 0 ||
        grid.cells[(r + 1) * grid.cols + c] === 0
      ) {
        continue;
      }
      const u = (c + 0.5) / grid.cols;
      if (avoidExterior && u < 0.345 && v > 0.72) continue;
      if (options.nearUV && typeof options.maxRadius === 'number') {
        if (Math.hypot(u - options.nearUV.u, v - options.nearUV.v) > options.maxRadius) continue;
      }
      if (options.minDistFrom && typeof options.minDist === 'number') {
        if (Math.hypot(u - options.minDistFrom.u, v - options.minDistFrom.v) < options.minDist) continue;
      }
      candidates.push({ u, v });
    }
  }

  if (candidates.length > 0) {
    return candidates[Math.floor(rng() * candidates.length)];
  }

  // Fallback: relax radius/minDist constraints but stay strictly walkable
  if (options.nearUV) {
    const [nc, nr] = nearestWalkableCell(grid, options.nearUV.u, options.nearUV.v);
    return { u: (nc + 0.5) / grid.cols, v: (nr + 0.5) / grid.rows };
  }
  return EXEC_HUDDLE_SPOTS[Math.floor(rng() * EXEC_HUDDLE_SPOTS.length)] ?? { u: 0.514, v: 0.588 };
}

/**
 * Finds a natural conversational standing point near any moving or stationary peer.
 */
export function findNearestWalkableNear(
  grid: WalkmaskNavGrid,
  targetUV: UVPoint,
  preferredRadius = 0.052,
  rng: () => number = Math.random
): UVPoint {
  const radii = [preferredRadius, preferredRadius * 1.35, preferredRadius * 0.75, preferredRadius * 1.75];
  const baseAngle = rng() * Math.PI * 2;
  for (const rad of radii) {
    for (let i = 0; i < 12; i += 1) {
      const ang = baseAngle + (i / 12) * Math.PI * 2;
      const u = targetUV.u + Math.cos(ang) * rad;
      const v = targetUV.v + Math.sin(ang) * rad * 0.85;
      if (u < 0.345 && v > 0.72) continue;
      if (isGridCellWalkable(grid, u, v)) {
        return { u, v };
      }
    }
  }
  const [nc, nr] = nearestWalkableCell(grid, targetUV.u, targetUV.v);
  return { u: (nc + 0.5) / grid.cols, v: (nr + 0.5) / grid.rows };
}


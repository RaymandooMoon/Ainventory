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

export const STAGE_TILE_COLS = 4;
export const STAGE_TILE_ROWS = 2;

export const STAGE_IMAGE_URLS: Record<DevHqSkinMode, string> = {
  'pixel-tycoon': '/assets/dev-hq/stage-pixel-empty-v2.webp?v=5',
  'clay-diorama': '/assets/dev-hq/stage-clay-empty-v2.webp?v=5',
};

export const KNOWN_PORTRAIT_SLUGS: ReadonlySet<string> = new Set([
  'aegis',
  'anchor',
  'bridge',
  'canvas',
  'conduit',
  'forge',
  'gavel',
  'ledger',
  'mirror',
  'prism',
  'pulse',
  'runway',
  'spark',
  'vault',
  'voxel',
  'weaver',
]);

function normalizePortraitSlug(nickname: string): string {
  return String(nickname || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function hasPortraitAsset(nickname: string): boolean {
  const slug = normalizePortraitSlug(nickname);
  return slug.length > 0 && KNOWN_PORTRAIT_SLUGS.has(slug);
}

export function getPortraitUrl(nickname: string, skin: DevHqSkinMode): string {
  const slug = normalizePortraitSlug(nickname);
  const folder = skin === 'pixel-tycoon' ? 'pixel' : 'clay';
  return `/assets/dev-hq/portraits/${folder}/${slug || 'anchor'}.webp?v=7`;
}

export type SpritePoseKind = 'seated' | 'seated-back' | 'stand' | 'walk' | 'walk-handsfree';

export type MonitorScreenTheme =
  | 'EXEC_DASHBOARD'
  | 'AUDIT_MATRIX'
  | 'CODE'
  | '3D_MESH'
  | 'DESIGN_UI'
  | 'SECURITY_RADAR'
  | 'FINANCE_CHART'
  | 'GROWTH_FUNNEL';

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
  if (pose === 'seated-back') return `/assets/dev-hq/sprites/${folder}/${base}-seated-back.webp?v=7`;
  if (pose === 'seated') return `/assets/dev-hq/sprites/${folder}/${base}-seated.webp?v=7`;
  if (pose === 'walk-handsfree') return `/assets/dev-hq/sprites/${folder}/${base}-walk-handsfree.webp?v=7`;
  if (pose === 'walk') return `/assets/dev-hq/sprites/${folder}/${base}-walk.webp?v=7`;
  return `/assets/dev-hq/sprites/${folder}/${base}.webp?v=7`;
}

export interface DeskSeatAnchor {
  u: number;
  v: number;
  /** For backView=true: true faces NW (up-left), false faces NE (up-right). For backView=false: true faces SW, false faces SE. */
  facingLeft: boolean;
  /** True when the character sits facing away from the camera toward a NW/NE monitor */
  backView?: boolean;
  /** True when the desk surface sits in front of the character's knees from camera perspective */
  deskInFront?: boolean;
  /** Calibrated normalized screen coordinates of this workstation's monitor glass */
  monitorU: number;
  monitorV: number;
  /** Direction the monitor glass faces in isometric space */
  monitorFacing: 'NW' | 'NE' | 'SW' | 'SE';
  /** Role-specific software UI rendered live on this workstation's monitor */
  screenTheme: MonitorScreenTheme;
  /** Optional interactive 3D/props workstation drawn on canvas (e.g., Atelier 3D Holo Terminal) */
  customWorkstation?: 'ATELIER_HOLO';
}

// Calibrated to exact empty chairs & real computer monitors in `stage-pixel-empty-v2.webp`
const PIXEL_DESK_ANCHORS: Record<string, DeskSeatAnchor> = {
  // Executive Triumvirate (upper-left warm wood executive suite)
  'exec-ceo': {
    u: 0.136,
    v: 0.215,
    facingLeft: false,
    backView: false,
    deskInFront: true,
    monitorU: 0.163,
    monitorV: 0.234,
    monitorFacing: 'NW',
    screenTheme: 'EXEC_DASHBOARD',
  },
  'exec-aro': {
    u: 0.236,
    v: 0.145,
    facingLeft: false,
    backView: false,
    deskInFront: true,
    monitorU: 0.259,
    monitorV: 0.160,
    monitorFacing: 'NW',
    screenTheme: 'AUDIT_MATRIX',
  },
  'exec-cto': {
    u: 0.318,
    v: 0.206,
    facingLeft: true,
    backView: true,
    deskInFront: false,
    monitorU: 0.296,
    monitorV: 0.166,
    monitorFacing: 'SE',
    screenTheme: 'CODE',
  },
  // CTO 6 Departments (right dark charcoal engineering desks — all 6 on real chairs facing real dual monitors)
  'dept-cto-3d-ai': {
    u: 0.766,
    v: 0.654,
    facingLeft: true,
    backView: true,
    deskInFront: false,
    monitorU: 0.750,
    monitorV: 0.594,
    monitorFacing: 'SE',
    screenTheme: '3D_MESH',
  },
  'dept-cto-stitch': {
    u: 0.819,
    v: 0.616,
    facingLeft: true,
    backView: true,
    deskInFront: false,
    monitorU: 0.799,
    monitorV: 0.556,
    monitorFacing: 'SE',
    screenTheme: 'DESIGN_UI',
  },
  'dept-cto-client': {
    u: 0.862,
    v: 0.526,
    facingLeft: false,
    backView: true,
    deskInFront: false,
    monitorU: 0.883,
    monitorV: 0.478,
    monitorFacing: 'SW',
    screenTheme: 'CODE',
  },
  'dept-cto-backend': {
    u: 0.916,
    v: 0.580,
    facingLeft: false,
    backView: true,
    deskInFront: false,
    monitorU: 0.938,
    monitorV: 0.526,
    monitorFacing: 'SW',
    screenTheme: 'CODE',
  },
  'dept-cto-qc': {
    u: 0.962,
    v: 0.612,
    facingLeft: false,
    backView: true,
    deskInFront: false,
    monitorU: 0.980,
    monitorV: 0.558,
    monitorFacing: 'SW',
    screenTheme: 'AUDIT_MATRIX',
  },
  'dept-cto-security': {
    u: 0.858,
    v: 0.720,
    facingLeft: false,
    backView: true,
    deskInFront: false,
    monitorU: 0.878,
    monitorV: 0.664,
    monitorFacing: 'SW',
    screenTheme: 'SECURITY_RADAR',
  },
  // CEO 4 Direct Departments (lower-left warm wood finance & growth dual-monitor desks)
  'dept-ceo-finance': {
    u: 0.198,
    v: 0.658,
    facingLeft: true,
    backView: true,
    deskInFront: false,
    monitorU: 0.178,
    monitorV: 0.602,
    monitorFacing: 'SE',
    screenTheme: 'FINANCE_CHART',
  },
  'dept-ceo-treasury': {
    u: 0.244,
    v: 0.618,
    facingLeft: true,
    backView: true,
    deskInFront: false,
    monitorU: 0.224,
    monitorV: 0.566,
    monitorFacing: 'SE',
    screenTheme: 'FINANCE_CHART',
  },
  'dept-ceo-marketing': {
    u: 0.142,
    v: 0.842,
    facingLeft: false,
    backView: true,
    deskInFront: false,
    monitorU: 0.166,
    monitorV: 0.792,
    monitorFacing: 'SW',
    screenTheme: 'GROWTH_FUNNEL',
  },
  'dept-ceo-sales': {
    u: 0.192,
    v: 0.888,
    facingLeft: false,
    backView: true,
    deskInFront: false,
    monitorU: 0.216,
    monitorV: 0.836,
    monitorFacing: 'SW',
    screenTheme: 'GROWTH_FUNNEL',
  },
  // ARO 3 Departments (center-left white audit island)
  'dept-aro-eval': {
    u: 0.336,
    v: 0.754,
    facingLeft: true,
    backView: true,
    deskInFront: false,
    monitorU: 0.314,
    monitorV: 0.698,
    monitorFacing: 'SE',
    screenTheme: 'AUDIT_MATRIX',
  },
  'dept-aro-talent': {
    u: 0.382,
    v: 0.714,
    facingLeft: true,
    backView: true,
    deskInFront: false,
    monitorU: 0.358,
    monitorV: 0.660,
    monitorFacing: 'SE',
    screenTheme: 'AUDIT_MATRIX',
  },
  'dept-aro-audit': {
    u: 0.304,
    v: 0.628,
    facingLeft: false,
    backView: false,
    deskInFront: true,
    monitorU: 0.324,
    monitorV: 0.646,
    monitorFacing: 'NW',
    screenTheme: 'AUDIT_MATRIX',
  },
};

// Calibrated to exact empty matte-white chairs & monitors in `stage-clay-empty-v2.webp` (Variant D)
const CLAY_DESK_ANCHORS: Record<string, DeskSeatAnchor> = {
  // Executive Triumvirate (upper executive workstations)
  'exec-ceo': {
    u: 0.382,
    v: 0.258,
    facingLeft: false,
    backView: true,
    deskInFront: false,
    monitorU: 0.408,
    monitorV: 0.200,
    monitorFacing: 'SW',
    screenTheme: 'EXEC_DASHBOARD',
  },
  'exec-aro': {
    u: 0.458,
    v: 0.190,
    facingLeft: true,
    backView: false,
    deskInFront: true,
    monitorU: 0.436,
    monitorV: 0.202,
    monitorFacing: 'NE',
    screenTheme: 'AUDIT_MATRIX',
  },
  'exec-cto': {
    u: 0.522,
    v: 0.118,
    facingLeft: true,
    backView: false,
    deskInFront: true,
    monitorU: 0.502,
    monitorV: 0.130,
    monitorFacing: 'NE',
    screenTheme: 'CODE',
  },
  // CTO 6 Departments (all 6 on real dual-monitor desks & chairs in the right engineering wing)
  'dept-cto-3d-ai': {
    u: 0.688,
    v: 0.362,
    facingLeft: false,
    backView: false,
    deskInFront: true,
    monitorU: 0.715,
    monitorV: 0.375,
    monitorFacing: 'NW',
    screenTheme: '3D_MESH',
  },
  'dept-cto-stitch': {
    u: 0.736,
    v: 0.320,
    facingLeft: false,
    backView: false,
    deskInFront: true,
    monitorU: 0.764,
    monitorV: 0.335,
    monitorFacing: 'NW',
    screenTheme: 'DESIGN_UI',
  },
  'dept-cto-client': {
    u: 0.746,
    v: 0.422,
    facingLeft: true,
    backView: true,
    deskInFront: false,
    monitorU: 0.722,
    monitorV: 0.382,
    monitorFacing: 'SE',
    screenTheme: 'CODE',
  },
  'dept-cto-backend': {
    u: 0.798,
    v: 0.380,
    facingLeft: true,
    backView: true,
    deskInFront: false,
    monitorU: 0.774,
    monitorV: 0.340,
    monitorFacing: 'SE',
    screenTheme: 'CODE',
  },
  'dept-cto-qc': {
    u: 0.822,
    v: 0.515,
    facingLeft: true,
    backView: true,
    deskInFront: false,
    monitorU: 0.800,
    monitorV: 0.465,
    monitorFacing: 'SE',
    screenTheme: 'AUDIT_MATRIX',
  },
  'dept-cto-security': {
    u: 0.876,
    v: 0.470,
    facingLeft: true,
    backView: true,
    deskInFront: false,
    monitorU: 0.854,
    monitorV: 0.424,
    monitorFacing: 'SE',
    screenTheme: 'SECURITY_RADAR',
  },
  // CEO 4 Direct Departments (lower-right office desks + sunlit lounge armchairs)
  'dept-ceo-finance': {
    u: 0.828,
    v: 0.668,
    facingLeft: false,
    backView: true,
    deskInFront: false,
    monitorU: 0.852,
    monitorV: 0.616,
    monitorFacing: 'SW',
    screenTheme: 'FINANCE_CHART',
  },
  'dept-ceo-treasury': {
    u: 0.878,
    v: 0.612,
    facingLeft: true,
    backView: false,
    deskInFront: true,
    monitorU: 0.856,
    monitorV: 0.620,
    monitorFacing: 'NE',
    screenTheme: 'FINANCE_CHART',
  },
  'dept-ceo-marketing': {
    u: 0.340,
    v: 0.805,
    facingLeft: false,
    backView: false,
    deskInFront: false,
    monitorU: 0.365,
    monitorV: 0.818,
    monitorFacing: 'NW',
    screenTheme: 'GROWTH_FUNNEL',
  },
  'dept-ceo-sales': {
    u: 0.488,
    v: 0.892,
    facingLeft: true,
    backView: true,
    deskInFront: false,
    monitorU: 0.468,
    monitorV: 0.862,
    monitorFacing: 'SE',
    screenTheme: 'GROWTH_FUNNEL',
  },
  // ARO 3 Departments (real dual-monitor desks in right wing Row 2 + upper executive pod)
  'dept-aro-eval': {
    u: 0.775,
    v: 0.448,
    facingLeft: false,
    backView: false,
    deskInFront: true,
    monitorU: 0.798,
    monitorV: 0.462,
    monitorFacing: 'NW',
    screenTheme: 'AUDIT_MATRIX',
  },
  'dept-aro-talent': {
    u: 0.828,
    v: 0.405,
    facingLeft: false,
    backView: false,
    deskInFront: true,
    monitorU: 0.850,
    monitorV: 0.418,
    monitorFacing: 'NW',
    screenTheme: 'AUDIT_MATRIX',
  },
  'dept-aro-audit': {
    u: 0.556,
    v: 0.140,
    facingLeft: true,
    backView: false,
    deskInFront: true,
    monitorU: 0.534,
    monitorV: 0.152,
    monitorFacing: 'NE',
    screenTheme: 'AUDIT_MATRIX',
  },
};

export const BOARDROOM_CENTER_UV: Record<DevHqSkinMode, StagePointUV> = {
  'pixel-tycoon': { u: 0.525, v: 0.205 },
  'clay-diorama': { u: 0.515, v: 0.490 },
};

export const ESPRESSO_CENTER_UV: Record<DevHqSkinMode, StagePointUV> = {
  'pixel-tycoon': { u: 0.565, v: 0.855 },
  'clay-diorama': { u: 0.610, v: 0.785 },
};

export const ESPRESSO_MACHINE_UV: Record<DevHqSkinMode, StagePointUV> = {
  'pixel-tycoon': { u: 0.526, v: 0.792 },
  'clay-diorama': { u: 0.606, v: 0.768 },
};

export function getActorDeskAnchor(actorId: string, skin: DevHqSkinMode): DeskSeatAnchor {
  const table = skin === 'pixel-tycoon' ? PIXEL_DESK_ANCHORS : CLAY_DESK_ANCHORS;
  return (
    table[actorId] ?? {
      u: 0.5,
      v: 0.5,
      facingLeft: false,
      backView: false,
      deskInFront: false,
      monitorU: 0.5,
      monitorV: 0.48,
      monitorFacing: 'SE',
      screenTheme: 'CODE',
    }
  );
}

export function getActorDeskUV(actorId: string, skin: DevHqSkinMode): StagePointUV {
  const anchor = getActorDeskAnchor(actorId, skin);
  return { u: anchor.u, v: anchor.v };
}

export interface BoardroomSeatPose {
  u: number;
  v: number;
  facingLeft: boolean;
  backView: boolean;
  deskInFront: boolean;
}

// Calibrated to the 16 real beige chairs around the diagonal oval Grand Boardroom table in `stage-pixel-empty-v2.webp`
const PIXEL_BOARDROOM_SEATS: readonly BoardroomSeatPose[] = [
  { u: 0.580, v: 0.115, facingLeft: true, backView: false, deskInFront: true },
  { u: 0.616, v: 0.130, facingLeft: true, backView: false, deskInFront: true },
  { u: 0.533, v: 0.133, facingLeft: false, backView: false, deskInFront: true },
  { u: 0.511, v: 0.152, facingLeft: false, backView: false, deskInFront: true },
  { u: 0.489, v: 0.172, facingLeft: false, backView: false, deskInFront: true },
  { u: 0.468, v: 0.193, facingLeft: false, backView: false, deskInFront: true },
  { u: 0.446, v: 0.214, facingLeft: false, backView: false, deskInFront: true },
  { u: 0.446, v: 0.292, facingLeft: false, backView: true, deskInFront: false },
  { u: 0.480, v: 0.312, facingLeft: false, backView: true, deskInFront: false },
  { u: 0.525, v: 0.300, facingLeft: true, backView: true, deskInFront: false },
  { u: 0.550, v: 0.278, facingLeft: true, backView: true, deskInFront: false },
  { u: 0.573, v: 0.256, facingLeft: true, backView: true, deskInFront: false },
  { u: 0.597, v: 0.233, facingLeft: true, backView: true, deskInFront: false },
  { u: 0.620, v: 0.208, facingLeft: true, backView: true, deskInFront: false },
  { u: 0.503, v: 0.306, facingLeft: true, backView: true, deskInFront: false },
  { u: 0.556, v: 0.123, facingLeft: false, backView: false, deskInFront: true },
];

export function getBoardroomSeatPose(draftOrder: number, skin: DevHqSkinMode): BoardroomSeatPose {
  const idx = ((Math.max(1, draftOrder) - 1) % 16 + 16) % 16;
  if (skin === 'pixel-tycoon') {
    return PIXEL_BOARDROOM_SEATS[idx];
  }
  const center = BOARDROOM_CENTER_UV[skin];
  const angle = (idx / 16) * Math.PI * 2 - Math.PI * 0.5;
  const u = center.u + Math.cos(angle) * 0.068;
  const v = center.v + Math.sin(angle) * 0.056;
  return {
    u,
    v,
    facingLeft: u > center.u,
    backView: v > center.v,
    deskInFront: v < center.v,
  };
}

export function getBoardroomSeatUV(draftOrder: number, skin: DevHqSkinMode): StagePointUV {
  const seat = getBoardroomSeatPose(draftOrder, skin);
  return { u: seat.u, v: seat.v };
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
  backView?: boolean;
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
    const seat = getBoardroomSeatPose(actor.leader.draftOrder, skin);
    return {
      u: seat.u,
      v: seat.v,
      facingLeft: seat.facingLeft,
      backView: seat.backView,
      deskInFront: seat.deskInFront,
    };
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
  return {
    u: home.u,
    v: home.v,
    facingLeft: anchor.facingLeft,
    backView: anchor.backView,
    deskInFront: anchor.deskInFront,
  };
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

export function usesLegacyStage(skin: DevHqSkinMode): boolean {
  return skin !== 'pixel-tycoon' && skin !== 'clay-diorama';
}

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

export function getCachedOfficeChairImage(skin: DevHqSkinMode): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const folder = skin === 'pixel-tycoon' ? 'pixel' : 'clay';
  const url = `/assets/dev-hq/props/${folder}/office-chair-back.webp?v=1`;
  let img = imageCache.get(url);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.src = url;
    imageCache.set(url, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

export function getCachedStageTileImage(
  skin: DevHqSkinMode,
  row: number,
  col: number
): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const folder = skin === 'pixel-tycoon' ? 'pixel' : 'clay';
  const url = `/assets/dev-hq/tiles/${folder}/tile_r${row}_c${col}.webp?v=2`;
  let img = imageCache.get(url);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.src = url;
    imageCache.set(url, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

export type LaptopSpriteVariant = 'open-screen' | 'open-back' | 'carry';

export function getCachedLaptopImage(
  skin: DevHqSkinMode,
  variant: LaptopSpriteVariant
): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const folder = skin === 'pixel-tycoon' ? 'pixel' : 'clay';
  const url = `/assets/dev-hq/props/${folder}/laptop-${variant}.webp?v=1`;
  let img = imageCache.get(url);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.src = url;
    imageCache.set(url, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

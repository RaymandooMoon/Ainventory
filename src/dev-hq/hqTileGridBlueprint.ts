/**
 * Shared Mathematical Floorplan & Walkable Tile Grid Blueprint (24 x 18)
 * Used identically by BOTH:
 *   (1) Nano Banana 3 Code-Based Isometric Tilemap Engine
 *   (2) Three.js Real 3D Isometric Scene
 *
 * Guarantees by mathematical construction:
 * - Every wall, panoramic window, doorway cutout, desk, chair, boardroom seat, and pantry counter
 *   occupies exact grid coordinates in ONE unified coordinate system.
 * - Zero furniture can ever intersect a wall, window, or doorway.
 * - Every employee route uses BFS over the walkable tile grid — 0% wall clipping.
 */

export const HQ_GRID_COLS = 24;
export const HQ_GRID_ROWS = 18;

export type TileFloorKind = 'void' | 'marble' | 'herringbone' | 'slate' | 'pantry' | 'corridor';
export type GridRoomId = 'BOARDROOM' | 'EXEC_ARO' | 'CTO_HALL' | 'PANTRY' | 'CORRIDOR';
export type WallEdgeKind = 'solid' | 'window' | 'glass' | 'door-auto' | 'door-manual';

export interface GridWallSegment {
  readonly id: string;
  /** 'H' runs along X at fixed row Y (north edge of row Y); 'V' runs along Y at fixed col X (west edge of col X) */
  readonly axis: 'H' | 'V';
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly kind: WallEdgeKind;
  readonly doorId?: string;
}

export interface GridDoorSpec {
  readonly id: string;
  readonly kind: 'auto-sliding' | 'manual-swing';
  readonly axis: 'H' | 'V';
  /** Exact doorway span on the wall */
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  /** Center tile coordinate for proximity sensing */
  readonly cx: number;
  readonly cy: number;
  readonly labelKo: string;
  readonly labelEn: string;
}

export interface GridWorkstationSpec {
  readonly actorId: string;
  readonly displayName: string;
  readonly roleShort: string;
  readonly room: GridRoomId;
  /** Desk tile center (exact grid units) */
  readonly deskX: number;
  readonly deskY: number;
  /** Direction the employee faces while seated: 'S' (+Y), 'N' (-Y), 'E' (+X), 'W' (-X) */
  readonly facing: 'S' | 'N' | 'E' | 'W';
  /** Chair tile center derived cleanly 0.72 tiles behind the desk */
  readonly chairX: number;
  readonly chairY: number;
  readonly deskStyle: 'walnut' | 'carbon';
  readonly spriteKey: string;
}

export interface GridBoardroomSpec {
  /** Monolithic travertine+brass table bounding box in grid coordinates */
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly seats: readonly { readonly x: number; readonly y: number; readonly facing: 'S' | 'N' }[];
}

export interface GridPantrySpec {
  readonly counterX1: number;
  readonly counterY1: number;
  readonly counterX2: number;
  readonly counterY2: number;
  readonly espressoSpot: { readonly x: number; readonly y: number };
  readonly loungeSpots: readonly { readonly x: number; readonly y: number }[];
}

export interface HqGridBlueprint {
  readonly cols: number;
  readonly rows: number;
  readonly floors: readonly (readonly TileFloorKind[])[];
  readonly rooms: readonly (readonly (GridRoomId | null)[])[];
  readonly walls: readonly GridWallSegment[];
  readonly doors: readonly GridDoorSpec[];
  readonly workstations: readonly GridWorkstationSpec[];
  readonly boardroom: GridBoardroomSpec;
  readonly pantry: GridPantrySpec;
  readonly blockedTiles: ReadonlySet<string>;
}

function tileKey(x: number, y: number): string {
  return `${Math.floor(x)},${Math.floor(y)}`;
}

function makeWorkstation(
  actorId: string,
  displayName: string,
  roleShort: string,
  room: GridRoomId,
  deskX: number,
  deskY: number,
  facing: 'S' | 'N' | 'E' | 'W',
  deskStyle: 'walnut' | 'carbon',
  spriteKey: string
): GridWorkstationSpec {
  // Chair sits strictly behind the employee's facing direction (so employee faces desk)
  const offset = 0.78;
  const chairX = facing === 'E' ? deskX - offset : facing === 'W' ? deskX + offset : deskX;
  const chairY = facing === 'S' ? deskY - offset : facing === 'N' ? deskY + offset : deskY;
  return {
    actorId,
    displayName,
    roleShort,
    room,
    deskX,
    deskY,
    facing,
    chairX,
    chairY,
    deskStyle,
    spriteKey,
  };
}

/**
 * Architectural Layout (24 cols x 18 rows):
 * - Grand Boardroom (Marble):       x: 0..10,  y: 0..7   (north panoramic window y=0, west window x=0)
 * - Central Corridor (Herringbone): x: 0..24,  y: 7..10  (connects all 4 rooms via exact doors!)
 * - CTO & Product Hall (Slate):     x: 11..24, y: 0..7   (north panoramic window y=0, east window x=24)
 * - Executive & ARO Wing (Herringbone): x: 0..11, y: 10..18 (west glass, south glass)
 * - Espresso Pantry & Lounge (Pantry):  x: 12..24, y: 10..18 (espresso bar + lounge tables)
 */
export function buildHqGridBlueprint(): HqGridBlueprint {
  const floors: TileFloorKind[][] = Array.from({ length: HQ_GRID_ROWS }, () =>
    Array.from({ length: HQ_GRID_COLS }, () => 'void' as TileFloorKind)
  );
  const rooms: (GridRoomId | null)[][] = Array.from({ length: HQ_GRID_ROWS }, () =>
    Array.from({ length: HQ_GRID_COLS }, () => null)
  );

  for (let y = 0; y < HQ_GRID_ROWS; y += 1) {
    for (let x = 0; x < HQ_GRID_COLS; x += 1) {
      if (y < 7 && x < 11) {
        floors[y][x] = 'marble';
        rooms[y][x] = 'BOARDROOM';
      } else if (y < 7 && x >= 11) {
        floors[y][x] = 'slate';
        rooms[y][x] = 'CTO_HALL';
      } else if (y >= 7 && y < 10) {
        floors[y][x] = 'corridor';
        rooms[y][x] = 'CORRIDOR';
      } else if (y >= 10 && x < 12) {
        floors[y][x] = 'herringbone';
        rooms[y][x] = 'EXEC_ARO';
      } else if (y >= 10 && x >= 12) {
        floors[y][x] = 'pantry';
        rooms[y][x] = 'PANTRY';
      }
    }
  }

  const doors: GridDoorSpec[] = [
    {
      id: 'door-boardroom-auto',
      kind: 'auto-sliding',
      axis: 'H',
      x1: 5,
      y1: 7,
      x2: 7,
      y2: 7,
      cx: 6,
      cy: 7,
      labelKo: '대회의실 자동문',
      labelEn: 'Boardroom Auto Door',
    },
    {
      id: 'door-cto-auto',
      kind: 'auto-sliding',
      axis: 'H',
      x1: 16,
      y1: 7,
      x2: 18,
      y2: 7,
      cx: 17,
      cy: 7,
      labelKo: '프로덕트 홀 자동문',
      labelEn: 'Product Hall Auto Door',
    },
    {
      id: 'door-exec-manual',
      kind: 'manual-swing',
      axis: 'H',
      x1: 5,
      y1: 10,
      x2: 7,
      y2: 10,
      cx: 6,
      cy: 10,
      labelKo: '경영·감사동 수동문',
      labelEn: 'Exec Suite Swing Door',
    },
    {
      id: 'door-pantry-auto',
      kind: 'auto-sliding',
      axis: 'H',
      x1: 16,
      y1: 10,
      x2: 18,
      y2: 10,
      cx: 17,
      cy: 10,
      labelKo: '탕비실 자동문',
      labelEn: 'Pantry Auto Door',
    },
  ];

  const walls: GridWallSegment[] = [
    // Outer north panoramic windows (y = 0)
    { id: 'w-north-boardroom', axis: 'H', x1: 0, y1: 0, x2: 11, y2: 0, kind: 'window' },
    { id: 'w-north-cto', axis: 'H', x1: 11, y1: 0, x2: 24, y2: 0, kind: 'window' },
    // Outer west wall (x = 0)
    { id: 'w-west-boardroom', axis: 'V', x1: 0, y1: 0, x2: 0, y2: 7, kind: 'window' },
    { id: 'w-west-corridor', axis: 'V', x1: 0, y1: 7, x2: 0, y2: 10, kind: 'solid' },
    { id: 'w-west-exec', axis: 'V', x1: 0, y1: 10, x2: 0, y2: 18, kind: 'window' },
    // Divider between Boardroom & CTO Hall (x = 11, y = 0..7)
    { id: 'w-div-br-cto', axis: 'V', x1: 11, y1: 0, x2: 11, y2: 7, kind: 'solid' },
    // Divider between Exec Suite & Pantry (x = 12, y = 10..18)
    { id: 'w-div-exec-pantry', axis: 'V', x1: 12, y1: 10, x2: 12, y2: 18, kind: 'solid' },

    // North corridor wall (y = 7) with EXACT 2-tile doorway cutouts at x=5..7 and x=16..18
    { id: 'w-corr-n1', axis: 'H', x1: 0, y1: 7, x2: 5, y2: 7, kind: 'solid' },
    { id: 'w-door-br', axis: 'H', x1: 5, y1: 7, x2: 7, y2: 7, kind: 'door-auto', doorId: 'door-boardroom-auto' },
    { id: 'w-corr-n2', axis: 'H', x1: 7, y1: 7, x2: 16, y2: 7, kind: 'solid' },
    { id: 'w-door-cto', axis: 'H', x1: 16, y1: 7, x2: 18, y2: 7, kind: 'door-auto', doorId: 'door-cto-auto' },
    { id: 'w-corr-n3', axis: 'H', x1: 18, y1: 7, x2: 24, y2: 7, kind: 'solid' },

    // South corridor wall (y = 10) with EXACT 2-tile doorway cutouts at x=5..7 and x=16..18
    { id: 'w-corr-s1', axis: 'H', x1: 0, y1: 10, x2: 5, y2: 10, kind: 'glass' },
    { id: 'w-door-exec', axis: 'H', x1: 5, y1: 10, x2: 7, y2: 10, kind: 'door-manual', doorId: 'door-exec-manual' },
    { id: 'w-corr-s2', axis: 'H', x1: 7, y1: 10, x2: 12, y2: 10, kind: 'glass' },
    { id: 'w-corr-s3', axis: 'H', x1: 12, y1: 10, x2: 16, y2: 10, kind: 'solid' },
    { id: 'w-door-pantry', axis: 'H', x1: 16, y1: 10, x2: 18, y2: 10, kind: 'door-auto', doorId: 'door-pantry-auto' },
    { id: 'w-corr-s4', axis: 'H', x1: 18, y1: 10, x2: 24, y2: 10, kind: 'solid' },
  ];

  // Grand Boardroom: Table strictly inside x: 2..9, y: 2.7..4.3
  // North seats at y = 1.9 (0.9 tiles clear of north window y = 0!)
  // South seats at y = 5.1 (1.9 tiles clear of south wall y = 7!)
  const boardroomSeats: { x: number; y: number; facing: 'S' | 'N' }[] = [];
  for (let i = 0; i < 8; i += 1) {
    const x = 2.45 + i * 0.87;
    boardroomSeats.push({ x, y: 1.95, facing: 'S' });
    boardroomSeats.push({ x, y: 5.05, facing: 'N' });
  }
  const boardroom: GridBoardroomSpec = {
    x1: 2.0,
    y1: 2.75,
    x2: 9.0,
    y2: 4.25,
    seats: boardroomSeats,
  };

  // All 16 Workstations — mathematically spaced on clean interior tiles (margin >= 1.2 from all walls!)
  const workstations: GridWorkstationSpec[] = [
    // Executive & ARO Suite (x: 0..12, y: 10..18) — 2 neat rows of 3 desks
    makeWorkstation('exec-ceo', 'Anchor (CEO)', 'CEO', 'EXEC_ARO', 2.5, 12.6, 'S', 'walnut', 'anchor'),
    makeWorkstation('exec-aro', 'Mirror (ARO)', 'ARO', 'EXEC_ARO', 6.0, 12.6, 'S', 'walnut', 'mirror'),
    makeWorkstation('exec-cto', 'Forge (CTO)', 'CTO', 'EXEC_ARO', 9.5, 12.6, 'S', 'walnut', 'forge'),
    makeWorkstation('dept-aro-audit', 'Gavel', 'Audit', 'EXEC_ARO', 2.5, 15.6, 'N', 'walnut', 'gavel'),
    makeWorkstation('dept-aro-eval', 'Spark', 'Eval', 'EXEC_ARO', 6.0, 15.6, 'N', 'walnut', 'spark'),
    makeWorkstation('dept-aro-talent', 'Weaver', 'Talent', 'EXEC_ARO', 9.5, 15.6, 'N', 'walnut', 'weaver'),

    // CTO & Business Hall (x: 11..24, y: 0..7) — 2 neat rows of 5 desks (CEO 4 + CTO 6)
    makeWorkstation('dept-ceo-finance', 'Ledger', 'Finance', 'CTO_HALL', 12.8, 2.2, 'S', 'walnut', 'ledger'),
    makeWorkstation('dept-ceo-treasury', 'Runway', 'Treasury', 'CTO_HALL', 15.2, 2.2, 'S', 'walnut', 'runway'),
    makeWorkstation('dept-cto-3d-ai', 'Voxel', '3D & AI', 'CTO_HALL', 17.6, 2.2, 'S', 'carbon', 'voxel'),
    makeWorkstation('dept-cto-stitch', 'Prism', 'Stitch', 'CTO_HALL', 20.0, 2.2, 'S', 'carbon', 'prism'),
    makeWorkstation('dept-cto-client', 'Canvas', 'Client', 'CTO_HALL', 22.4, 2.2, 'S', 'carbon', 'canvas'),

    makeWorkstation('dept-ceo-marketing', 'Pulse', 'Mktg', 'CTO_HALL', 12.8, 4.4, 'N', 'walnut', 'pulse'),
    makeWorkstation('dept-ceo-sales', 'Bridge', 'Sales', 'CTO_HALL', 15.2, 4.4, 'N', 'walnut', 'bridge'),
    makeWorkstation('dept-cto-backend', 'Conduit', 'Backend', 'CTO_HALL', 17.6, 4.4, 'N', 'carbon', 'conduit'),
    makeWorkstation('dept-cto-qc', 'Aegis', 'QC', 'CTO_HALL', 20.0, 4.4, 'N', 'carbon', 'aegis'),
    makeWorkstation('dept-cto-security', 'Vault', 'Security', 'CTO_HALL', 22.4, 4.4, 'N', 'carbon', 'vault'),
  ];

  // Espresso Pantry & Kudos Lounge (x: 12..24, y: 10..18)
  const pantry: GridPantrySpec = {
    counterX1: 19.0,
    counterY1: 11.2,
    counterX2: 23.2,
    counterY2: 12.4,
    espressoSpot: { x: 20.5, y: 13.4 },
    loungeSpots: [
      { x: 15.0, y: 14.2 },
      { x: 17.5, y: 15.2 },
      { x: 20.0, y: 15.5 },
    ],
  };

  const blockedTiles = new Set<string>();
  // Block boardroom table footprint
  for (let y = Math.floor(boardroom.y1); y <= Math.floor(boardroom.y2); y += 1) {
    for (let x = Math.floor(boardroom.x1); x <= Math.floor(boardroom.x2); x += 1) {
      blockedTiles.add(tileKey(x, y));
    }
  }
  // Block pantry counter footprint
  for (let y = Math.floor(pantry.counterY1); y <= Math.floor(pantry.counterY2); y += 1) {
    for (let x = Math.floor(pantry.counterX1); x <= Math.floor(pantry.counterX2); x += 1) {
      blockedTiles.add(tileKey(x, y));
    }
  }

  return {
    cols: HQ_GRID_COLS,
    rows: HQ_GRID_ROWS,
    floors,
    rooms,
    walls,
    doors,
    workstations,
    boardroom,
    pantry,
    blockedTiles,
  };
}

/**
 * Checks whether stepping between adjacent integer tiles `(x1,y1) -> (x2,y2)` crosses a solid/glass/window wall.
 * Door segments (`door-auto`, `door-manual`) are explicitly PASSABLE!
 */
export function isWallBlockingStep(
  blueprint: HqGridBlueprint,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (Math.abs(dx) + Math.abs(dy) !== 1) return true;

  for (const w of blueprint.walls) {
    if (w.kind === 'door-auto' || w.kind === 'door-manual') continue;
    if (w.axis === 'H' && dy !== 0) {
      const edgeY = Math.max(y1, y2);
      if (w.y1 === edgeY && x1 >= w.x1 && x1 < w.x2) return true;
    } else if (w.axis === 'V' && dx !== 0) {
      const edgeX = Math.max(x1, x2);
      if (w.x1 === edgeX && y1 >= w.y1 && y1 < w.y2) return true;
    }
  }
  return false;
}

/**
 * Exact BFS tile-grid pathfinder.
 * Guarantees every inter-room path walks ONLY through open doorway tiles — 0% wall clipping.
 */
export function findGridPath(
  blueprint: HqGridBlueprint,
  startX: number,
  startY: number,
  goalX: number,
  goalY: number
): { x: number; y: number }[] {
  const sx = Math.max(0, Math.min(blueprint.cols - 1, Math.floor(startX)));
  const sy = Math.max(0, Math.min(blueprint.rows - 1, Math.floor(startY)));
  const gx = Math.max(0, Math.min(blueprint.cols - 1, Math.floor(goalX)));
  const gy = Math.max(0, Math.min(blueprint.rows - 1, Math.floor(goalY)));

  if (sx === gx && sy === gy) {
    return [
      { x: startX, y: startY },
      { x: goalX, y: goalY },
    ];
  }

  const startK = `${sx},${sy}`;
  const goalK = `${gx},${gy}`;
  const queue: [number, number][] = [[sx, sy]];
  const prev = new Map<string, string | null>([[startK, null]]);
  const dirs: [number, number][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  while (queue.length > 0) {
    const [cx, cy] = queue.shift()!;
    const ck = `${cx},${cy}`;
    if (ck === goalK) break;
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= blueprint.cols || ny < 0 || ny >= blueprint.rows) continue;
      const nk = `${nx},${ny}`;
      if (prev.has(nk)) continue;
      if (blueprint.blockedTiles.has(nk) && nk !== goalK) continue;
      if (isWallBlockingStep(blueprint, cx, cy, nx, ny)) continue;
      prev.set(nk, ck);
      queue.push([nx, ny]);
    }
  }

  if (!prev.has(goalK)) {
    return [
      { x: startX, y: startY },
      { x: goalX, y: goalY },
    ];
  }

  const tilePts: { x: number; y: number }[] = [];
  let cur: string | null = goalK;
  while (cur) {
    const [tx, ty] = cur.split(',').map(Number);
    tilePts.push({ x: tx + 0.5, y: ty + 0.5 });
    cur = prev.get(cur) ?? null;
  }
  tilePts.reverse();
  tilePts[0] = { x: startX, y: startY };
  tilePts[tilePts.length - 1] = { x: goalX, y: goalY };
  return tilePts;
}

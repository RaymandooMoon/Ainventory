/**
 * Pixel Agents 45° Top-Down Modular Tilemap Office Engine for `ainvtry.com/dev`.
 *
 * Inspired by `pixel-agents-hq/pixel-agents` (MIT) and `paulrobello/claude-office`:
 * - Pure modular tilemap (36 x 21 tiles, TILE = 32px) with crisp integer-aligned pixel art
 *   (`imageSmoothingEnabled = false`) so 100%–350% zoom never blurs or breaks pixels.
 * - Background renders ONLY floors, walls, windows, and rugs — zero baked chairs/monitors.
 * - Every desk, chair, laptop, personal Stitch prop, plant, garment rack, and character is an
 *   independent Y-sorted entity (`sortY`), guaranteeing zero double-chairs, zero invisible chairs,
 *   and natural tabletop occlusion for both UP-facing and DOWN-facing seats.
 */

import type {
  DevHqCameraZone,
  DevHqLocale,
  OfficeSimCamera,
  OfficeSimState,
  SimActor,
} from './devHqTypes.ts';
import { getAssignedDeskProfile } from './deskDecorCatalog.ts';
import { getCachedLaptopImage, getCachedSpriteImage } from './officeStageAssets.ts';

export const PA_COLS = 36;
export const PA_ROWS = 21;
export const PA_TILE = 32;
export const PA_WORLD_W = PA_COLS * PA_TILE; // 1152
export const PA_WORLD_H = PA_ROWS * PA_TILE; // 672

export type FacingDir = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';

export interface PixelSeatDef {
  readonly actorId: string;
  /** Chair/seat tile center (col, row) */
  readonly seatX: number;
  readonly seatY: number;
  /** Facing direction while seated at desk */
  readonly facing: 'UP' | 'DOWN';
  /** Desk top-left tile coordinates (2 tiles wide x 1 tile deep) */
  readonly deskX: number;
  readonly deskY: number;
  readonly deskTheme: 'walnut' | 'oak' | 'white' | 'slate';
}

export const PIXEL_AGENTS_SEATS: readonly PixelSeatDef[] = [
  // Executive Suite (Top-Left: cols 1..11, rows 1..7) — all 3 facing DOWN behind executive desks
  { actorId: 'exec-ceo', seatX: 3.55, seatY: 3.68, facing: 'DOWN', deskX: 2.5, deskY: 3.85, deskTheme: 'walnut' },
  { actorId: 'exec-aro', seatX: 7.05, seatY: 3.68, facing: 'DOWN', deskX: 6.0, deskY: 3.85, deskTheme: 'walnut' },
  { actorId: 'exec-cto', seatX: 10.05, seatY: 3.68, facing: 'DOWN', deskX: 9.0, deskY: 3.85, deskTheme: 'walnut' },

  // CEO 4 Direct Business Departments (Bottom-Left: cols 1..11, rows 10..19)
  { actorId: 'dept-ceo-finance', seatX: 3.55, seatY: 11.88, facing: 'DOWN', deskX: 2.5, deskY: 12.05, deskTheme: 'oak' },
  { actorId: 'dept-ceo-treasury', seatX: 7.55, seatY: 11.88, facing: 'DOWN', deskX: 6.5, deskY: 12.05, deskTheme: 'oak' },
  { actorId: 'dept-ceo-marketing', seatX: 3.55, seatY: 16.65, facing: 'UP', deskX: 2.5, deskY: 15.65, deskTheme: 'oak' },
  { actorId: 'dept-ceo-sales', seatX: 7.55, seatY: 16.65, facing: 'UP', deskX: 6.5, deskY: 15.65, deskTheme: 'oak' },

  // ARO 3 Audit & Talent Departments (Mid-Center: cols 13..24, rows 10..14)
  { actorId: 'dept-aro-audit', seatX: 15.55, seatY: 11.88, facing: 'DOWN', deskX: 14.5, deskY: 12.05, deskTheme: 'white' },
  { actorId: 'dept-aro-eval', seatX: 19.05, seatY: 11.88, facing: 'DOWN', deskX: 18.0, deskY: 12.05, deskTheme: 'white' },
  { actorId: 'dept-aro-talent', seatX: 22.55, seatY: 11.88, facing: 'DOWN', deskX: 21.5, deskY: 12.05, deskTheme: 'white' },

  // CTO 6 Engineering & Design Departments (Right Wing: cols 26..34, rows 8..19)
  { actorId: 'dept-cto-3d-ai', seatX: 28.05, seatY: 10.28, facing: 'DOWN', deskX: 27.0, deskY: 10.45, deskTheme: 'slate' },
  { actorId: 'dept-cto-stitch', seatX: 32.05, seatY: 10.28, facing: 'DOWN', deskX: 31.0, deskY: 10.45, deskTheme: 'slate' },
  { actorId: 'dept-cto-client', seatX: 28.05, seatY: 13.65, facing: 'UP', deskX: 27.0, deskY: 12.65, deskTheme: 'slate' },
  { actorId: 'dept-cto-backend', seatX: 32.05, seatY: 13.65, facing: 'UP', deskX: 31.0, deskY: 12.65, deskTheme: 'slate' },
  { actorId: 'dept-cto-qc', seatX: 28.05, seatY: 17.35, facing: 'UP', deskX: 27.0, deskY: 16.35, deskTheme: 'slate' },
  { actorId: 'dept-cto-security', seatX: 32.05, seatY: 17.35, facing: 'UP', deskX: 31.0, deskY: 16.35, deskTheme: 'slate' },
];

const SEAT_BY_ACTOR = new Map<string, PixelSeatDef>(
  PIXEL_AGENTS_SEATS.map((s) => [s.actorId, s])
);

// 16 Boardroom Seats around Grand Conference Table (cols 15..22, rows 4..5)
const BOARDROOM_SEATS: ReadonlyArray<{ x: number; y: number; facing: 'UP' | 'DOWN' }> = [
  // Top row (8 chairs facing DOWN behind the conference table)
  { x: 15.2, y: 3.3, facing: 'DOWN' },
  { x: 16.2, y: 3.3, facing: 'DOWN' },
  { x: 17.2, y: 3.3, facing: 'DOWN' },
  { x: 18.2, y: 3.3, facing: 'DOWN' },
  { x: 19.2, y: 3.3, facing: 'DOWN' },
  { x: 20.2, y: 3.3, facing: 'DOWN' },
  { x: 21.2, y: 3.3, facing: 'DOWN' },
  { x: 22.2, y: 3.3, facing: 'DOWN' },
  // Bottom row (8 chairs facing UP in front of the conference table)
  { x: 15.2, y: 6.35, facing: 'UP' },
  { x: 16.2, y: 6.35, facing: 'UP' },
  { x: 17.2, y: 6.35, facing: 'UP' },
  { x: 18.2, y: 6.35, facing: 'UP' },
  { x: 19.2, y: 6.35, facing: 'UP' },
  { x: 20.2, y: 6.35, facing: 'UP' },
  { x: 21.2, y: 6.35, facing: 'UP' },
  { x: 22.2, y: 6.35, facing: 'UP' },
];

const ESPRESSO_SPOT = { x: 18.0, y: 18.3 };

const HAIR_HEX: Record<string, string> = {
  'obsidian-silver-streak': '#252830',
  'obsidian-black': '#18181B',
  'silver-ash': '#A1A1AA',
  'deep-chestnut': '#5B3A29',
  'warm-espresso': '#442C20',
  'graphite-grey': '#52525B',
  'honey-blonde': '#D4A857',
  'cobalt-black': '#1E293B',
  'warm-auburn': '#8C4327',
  'platinum-ash': '#CBD5E1',
  'charcoal-black': '#27272A',
  'midnight-indigo': '#1E1B4B',
  'dark-walnut': '#4A3327',
  'copper-brown': '#9A5432',
  'slate-silver': '#94A3B8',
  'jet-black': '#111113',
};

const OUTFIT_HEX: Record<string, string> = {
  'charcoal-tailored-suit': '#27272A',
  'slate-blazer-turtleneck': '#334155',
  'graphite-minimal-hoodie': '#3F3F46',
  'matte-black-architect-coat': '#18181B',
  'bone-white-atelier-jacket': '#E4E4E7',
  'monochrome-knit-cardigan': '#52525B',
  'obsidian-zip-overshirt': '#262626',
  'dark-indigo-tech-jacket': '#1E3A5F',
  'ash-grey-studio-blazer': '#64748B',
  'navy-structured-suit': '#1E293B',
  'stone-double-breasted-coat': '#78716C',
  'espresso-structured-knit': '#44403C',
  'ivory-minimal-shirt': '#D4D4D8',
  'steel-grey-zip-vest': '#475569',
  'charcoal-mockneck-sweater': '#2E3440',
  'silver-line-audit-jacket': '#6B7280',
};

// Cached Stitch personal desk prop loader (reuses the 12 crisp pixel WebPs)
const paPropCache = new Map<string, HTMLImageElement | 'loading' | 'error'>();

function getCachedPixelProp(propKind: string): HTMLImageElement | null {
  if (typeof window === 'undefined') return null;
  const existing = paPropCache.get(propKind);
  if (existing && existing !== 'loading' && existing !== 'error') return existing;
  if (existing === 'loading' || existing === 'error') return null;
  paPropCache.set(propKind, 'loading');
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    paPropCache.set(propKind, img);
  };
  img.onerror = () => {
    paPropCache.set(propKind, 'error');
  };
  img.src = `/assets/dev-hq/props/pixel/${propKind}.webp`;
  return null;
}

export interface PixelAgentsTransform {
  readonly drawX: number;
  readonly drawY: number;
  readonly scale: number;
}

export function computePixelAgentsTransform(
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number
): PixelAgentsTransform {
  const isPortraitMobile = vpW < 768 && vpH > vpW;
  const fitScale = isPortraitMobile
    ? Math.max((vpW / PA_WORLD_W) * 1.45, (vpH / PA_WORLD_H) * 0.85)
    : Math.min(vpW / PA_WORLD_W, vpH / PA_WORLD_H) * 0.96;
  const scale = fitScale * camera.zoom;
  const drawW = PA_WORLD_W * scale;
  const drawH = PA_WORLD_H * scale;
  const drawX = (vpW - drawW) * 0.5 - camera.x * camera.zoom;
  const drawY = (vpH - drawH) * 0.5 - camera.y * camera.zoom;
  return { drawX, drawY, scale };
}

export function tileToScreen(
  tx: number,
  ty: number,
  tf: PixelAgentsTransform
): { sx: number; sy: number } {
  return {
    sx: tf.drawX + tx * PA_TILE * tf.scale,
    sy: tf.drawY + ty * PA_TILE * tf.scale,
  };
}

export function getPixelAgentsCameraPreset(
  zone: DevHqCameraZone,
  isMobile: boolean
): { targetX: number; targetY: number; targetZoom: number } {
  if (zone === 'ALL') {
    return { targetX: 0, targetY: 0, targetZoom: isMobile ? 1.08 : 1.02 };
  }
  const focusZoom = isMobile ? 1.7 : 1.65;
  const centers: Record<Exclude<DevHqCameraZone, 'ALL'>, { tx: number; ty: number }> = {
    BOARDROOM: { tx: 18.5, ty: 4.8 },
    CTO: { tx: 30.0, ty: 13.0 },
    CEO: { tx: 6.0, ty: 13.5 },
    ARO: { tx: 18.5, ty: 12.2 },
  };
  const target = centers[zone];
  const offsetX = (target.tx / PA_COLS - 0.5) * PA_WORLD_W * 0.85;
  const offsetY = (target.ty / PA_ROWS - 0.5) * PA_WORLD_H * 0.85;
  return { targetX: offsetX, targetY: offsetY, targetZoom: focusZoom };
}

interface ResolvedActorTilePose {
  readonly tx: number;
  readonly ty: number;
  readonly facing: FacingDir;
  readonly isSeated: boolean;
  readonly isMoving: boolean;
  readonly isWorking: boolean;
  readonly isVoting: boolean;
  readonly isIdle: boolean;
}

function getSeatForActor(actorId: string): PixelSeatDef {
  return SEAT_BY_ACTOR.get(actorId) || PIXEL_AGENTS_SEATS[0];
}

export function resolvePixelAgentsActorPose(
  actor: SimActor,
  allActors: readonly SimActor[]
): ResolvedActorTilePose {
  const seat = getSeatForActor(actor.id);
  const idx = Math.max(0, allActors.findIndex((a) => a.id === actor.id));
  const boardSeat = BOARDROOM_SEATS[idx % BOARDROOM_SEATS.length];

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

  if (isVoting) {
    return {
      tx: boardSeat.x,
      ty: boardSeat.y,
      facing: boardSeat.facing,
      isSeated: true,
      isMoving: false,
      isWorking: true,
      isVoting: true,
      isIdle: false,
    };
  }

  const pathRatio =
    actor.path.length > 0
      ? Math.max(0, Math.min(1, (actor.pathIndex + actor.stepProgress) / actor.path.length))
      : 0.5;

  if (actor.state === 'WALKING_TO_BOARDROOM') {
    const p = pathRatio;
    const tx = seat.seatX + (boardSeat.x - seat.seatX) * p;
    const ty = seat.seatY + (boardSeat.y - seat.seatY) * p;
    const dx = boardSeat.x - seat.seatX;
    const dy = boardSeat.y - seat.seatY;
    const facing: FacingDir =
      Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'LEFT' : 'RIGHT') : dy < 0 ? 'UP' : 'DOWN';
    return { tx, ty, facing, isSeated: false, isMoving: true, isWorking: false, isVoting: false, isIdle: false };
  }

  if (actor.state === 'ESPRESSO_BREAK') {
    const targetX = ESPRESSO_SPOT.x + ((idx % 3) - 1) * 1.1;
    const targetY = ESPRESSO_SPOT.y;
    const p =
      actor.subPhase === 'ACTIVE'
        ? 1
        : actor.subPhase === 'RETURNING'
          ? 1 - pathRatio
          : pathRatio;
    const tx = seat.seatX + (targetX - seat.seatX) * p;
    const ty = seat.seatY + (targetY - seat.seatY) * p;
    const facing: FacingDir = actor.subPhase === 'ACTIVE' ? 'UP' : targetX < seat.seatX ? 'LEFT' : 'RIGHT';
    return {
      tx,
      ty,
      facing,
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
    const peerSeat = actor.targetPeerId ? getSeatForActor(actor.targetPeerId) : getSeatForActor('exec-ceo');
    const meetX = peerSeat.seatX + (peerSeat.seatX > 18 ? -1.4 : 1.4);
    const meetY = peerSeat.seatY + 0.35;
    const p =
      actor.subPhase === 'ACTIVE'
        ? 1
        : actor.subPhase === 'RETURNING'
          ? 1 - pathRatio
          : pathRatio;
    const tx = seat.seatX + (meetX - seat.seatX) * p;
    const ty = seat.seatY + (meetY - seat.seatY) * p;
    const dx = meetX - seat.seatX;
    const facing: FacingDir =
      actor.subPhase === 'ACTIVE'
        ? peerSeat.seatX >= meetX
          ? 'RIGHT'
          : 'LEFT'
        : dx < 0
          ? 'LEFT'
          : 'RIGHT';
    return {
      tx,
      ty,
      facing,
      isSeated: false,
      isMoving: actor.subPhase !== 'ACTIVE',
      isWorking: actor.subPhase === 'ACTIVE',
      isVoting: false,
      isIdle: false,
    };
  }

  return {
    tx: seat.seatX,
    ty: seat.seatY,
    facing: seat.facing,
    isSeated,
    isMoving,
    isWorking,
    isVoting: false,
    isIdle,
  };
}

export function pickPixelAgentsActorAtScreen(
  clickX: number,
  clickY: number,
  actors: readonly SimActor[],
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number
): string | null {
  const tf = computePixelAgentsTransform(camera, vpW, vpH);
  const hitRadius = Math.max(22, 24 * tf.scale);
  let bestId: string | null = null;
  let bestDist = hitRadius;
  for (const actor of actors) {
    const pose = resolvePixelAgentsActorPose(actor, actors);
    const p = tileToScreen(pose.tx, pose.ty - 0.35, tf);
    const d = Math.hypot(clickX - p.sx, clickY - p.sy);
    if (d < bestDist) {
      bestDist = d;
      bestId = actor.id;
    }
  }
  return bestId;
}

// ---------------------------------------------------------------------------
// Crisp Pixel-Art Drawing Primitives (45° Top-Down Metro City / Pixel Agents)
// ---------------------------------------------------------------------------

function fillPixelRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string
): void {
  ctx.fillStyle = fill;
  ctx.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
}

function drawFloorAndWalls(
  ctx: CanvasRenderingContext2D,
  tf: PixelAgentsTransform,
  locale: DevHqLocale
): void {
  const s = tf.scale;
  const T = PA_TILE * s;
  const ox = tf.drawX;
  const oy = tf.drawY;

  // Outer warm studio mat
  fillPixelRect(ctx, ox - 8 * s, oy - 8 * s, PA_WORLD_W * s + 16 * s, PA_WORLD_H * s + 16 * s, '#27272A');
  fillPixelRect(ctx, ox - 4 * s, oy - 4 * s, PA_WORLD_W * s + 8 * s, PA_WORLD_H * s + 8 * s, '#F5F2EB');

  // Tile-by-tile crisp pixel floors by zone
  for (let r = 0; r < PA_ROWS; r += 1) {
    for (let c = 0; c < PA_COLS; c += 1) {
      const x = ox + c * T;
      const y = oy + r * T;
      const isDarkAtelier = c >= 26 && c <= 34 && r >= 1 && r <= 19;
      const isBoardroom = c >= 13 && c <= 24 && r >= 1 && r <= 8;
      const isAro = c >= 13 && c <= 24 && r >= 10 && r <= 14;
      const isEspresso = c >= 13 && c <= 24 && r >= 15 && r <= 19;
      const isExec = c >= 1 && c <= 11 && r >= 1 && r <= 7;
      const isBiz = c >= 1 && c <= 11 && r >= 10 && r <= 19;
      const isCorridor = r === 8 || r === 9 || c === 12 || c === 25;

      let base = '#E8DFD1';
      let alt = '#E2D8C8';
      let line = 'rgba(0,0,0,0.06)';

      if (isDarkAtelier) {
        base = r <= 7 ? '#2A2D34' : '#31353E';
        alt = r <= 7 ? '#262930' : '#2D313A';
        line = 'rgba(255,255,255,0.05)';
      } else if (isExec) {
        base = '#D6AE7B';
        alt = '#CFA572';
        line = 'rgba(92,58,33,0.14)';
      } else if (isBoardroom) {
        base = '#E6C99E';
        alt = '#DFC195';
        line = 'rgba(110,76,42,0.12)';
      } else if (isBiz) {
        base = '#DDA96F';
        alt = '#D5A066';
        line = 'rgba(104,67,33,0.13)';
      } else if (isAro) {
        base = '#EFECE6';
        alt = '#E7E3DC';
        line = 'rgba(24,24,27,0.07)';
      } else if (isEspresso) {
        base = '#F0E4D2';
        alt = '#E8D9C3';
        line = 'rgba(110,76,42,0.10)';
      } else if (isCorridor) {
        base = '#F4EFE6';
        alt = '#EDE7DC';
        line = 'rgba(24,24,27,0.06)';
      }

      const checker = (r + c) % 2 === 0;
      fillPixelRect(ctx, x, y, T + 0.5, T + 0.5, checker ? base : alt);

      // Subtle wood plank / tile seam
      ctx.fillStyle = line;
      if (isExec || isBoardroom || isBiz) {
        ctx.fillRect(Math.round(x), Math.round(y + T * 0.5), Math.round(T), Math.max(1, Math.round(s)));
      } else {
        ctx.fillRect(Math.round(x), Math.round(y), Math.round(T), Math.max(1, Math.round(s)));
        ctx.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(s)), Math.round(T));
      }
    }
  }

  // Executive Suite Cream Rug
  fillPixelRect(ctx, ox + 1.8 * T, oy + 2.4 * T, 9.6 * T, 3.3 * T, '#F6EFE3');
  ctx.strokeStyle = '#C9B79C';
  ctx.lineWidth = Math.max(1.5, 2 * s);
  ctx.strokeRect(Math.round(ox + 1.8 * T), Math.round(oy + 2.4 * T), Math.round(9.6 * T), Math.round(3.3 * T));

  // Top Back Wall + Panoramic Sunlit Windows (row 0..1.4)
  fillPixelRect(ctx, ox, oy, PA_WORLD_W * s, 1.35 * T, '#EAE4D9');
  fillPixelRect(ctx, ox + 25.5 * T, oy, 10.5 * T, 1.35 * T, '#1F2229');
  // Baseboard trim
  fillPixelRect(ctx, ox, oy + 1.25 * T, 25.5 * T, 0.16 * T, '#B5A895');
  fillPixelRect(ctx, ox + 25.5 * T, oy + 1.25 * T, 10.5 * T, 0.16 * T, '#3F4451');

  // Panoramic sunlit glass windows along top wall
  const windowSpans: Array<[number, number, string]> = [
    [1.6, 5.2, '#D7EEFA'],
    [7.2, 10.8, '#D7EEFA'],
    [14.2, 18.2, '#D7EEFA'],
    [19.2, 23.2, '#D7EEFA'],
    [27.2, 33.4, '#38485C'],
  ];
  for (const [c1, c2, glass] of windowSpans) {
    const wx = ox + c1 * T;
    const wy = oy + 0.18 * T;
    const ww = (c2 - c1) * T;
    const wh = 0.88 * T;
    fillPixelRect(ctx, wx, wy, ww, wh, glass);
    // Diagonal sunlit reflection stripe
    fillPixelRect(ctx, wx + ww * 0.12, wy + wh * 0.12, ww * 0.18, wh * 0.72, 'rgba(255,255,255,0.42)');
    ctx.strokeStyle = c1 > 25 ? '#4B5563' : '#8C7D6B';
    ctx.lineWidth = Math.max(1.2, 1.6 * s);
    ctx.strokeRect(Math.round(wx), Math.round(wy), Math.round(ww), Math.round(wh));
  }

  // Interior Glass Partition Walls with Doorways (45° top-down crisp architectural lines)
  const drawGlassWall = (c1: number, r1: number, c2: number, r2: number) => {
    const x1 = ox + c1 * T;
    const y1 = oy + r1 * T;
    const w = Math.max(4 * s, (c2 - c1) * T);
    const h = Math.max(4 * s, (r2 - r1) * T);
    fillPixelRect(ctx, x1, y1, w, h, 'rgba(148, 186, 206, 0.45)');
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = Math.max(1, 1.4 * s);
    ctx.strokeRect(Math.round(x1), Math.round(y1), Math.round(w), Math.round(h));
  };

  // Executive suite south glass wall (doorway at col 5..7)
  drawGlassWall(1, 7.8, 5, 8.05);
  drawGlassWall(7.5, 7.8, 12, 8.05);
  // Boardroom south glass wall (doorway at col 17.5..19.5)
  drawGlassWall(12.8, 8.2, 17.5, 8.45);
  drawGlassWall(19.8, 8.2, 24.8, 8.45);
  // Vertical glass divider separating right CTO studio wing (doorways at row 8..10 and row 15..16.5)
  drawGlassWall(25.3, 1.35, 25.55, 7.8);
  drawGlassWall(25.3, 10.2, 25.55, 14.8);
  drawGlassWall(25.3, 16.8, 25.55, 19.8);
  // Vertical divider between Executive/Biz and Center
  drawGlassWall(12.1, 1.35, 12.35, 7.8);

  // Subtle floor zone labels
  ctx.save();
  ctx.font = `700 ${Math.max(9, Math.round(10 * s))}px -apple-system, BlinkMacSystemFont, 'Pretendard', sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const labels: Array<[number, number, string, string]> = [
    [1.4, 1.55, locale === 'ko' ? '임원실' : 'EXECUTIVE SUITE', 'rgba(68,44,32,0.55)'],
    [13.4, 1.55, locale === 'ko' ? '대회의실' : 'GRAND BOARDROOM', 'rgba(68,44,32,0.55)'],
    [26.4, 1.55, locale === 'ko' ? '3D 아틀리에 · 프로덕트 6부서' : '3D ATELIER & PRODUCT', 'rgba(226,232,240,0.58)'],
    [1.4, 10.2, locale === 'ko' ? '경영 · 재무 4부서' : 'FINANCE & GROWTH', 'rgba(68,44,32,0.55)'],
    [13.4, 10.2, locale === 'ko' ? '인사 · 감사 3부서' : 'ARO AUDIT & TALENT', 'rgba(39,39,42,0.52)'],
    [13.4, 15.2, locale === 'ko' ? '에스프레소 라운지' : 'ESPRESSO LOUNGE', 'rgba(68,44,32,0.55)'],
  ];
  for (const [cx, cy, text, color] of labels) {
    ctx.fillStyle = color;
    ctx.fillText(text, ox + cx * T, oy + cy * T);
  }
  ctx.restore();
}

function drawPixelDesk(
  ctx: CanvasRenderingContext2D,
  deskX: number,
  deskY: number,
  theme: 'walnut' | 'oak' | 'white' | 'slate',
  tf: PixelAgentsTransform
): void {
  const s = tf.scale;
  const T = PA_TILE * s;
  const x = tf.drawX + deskX * T;
  const y = tf.drawY + deskY * T;
  const w = 2.15 * T;
  const topH = 0.82 * T;
  const frontH = 0.42 * T;

  const palette = {
    walnut: { top: '#7C4D2B', edge: '#5A361C', front: '#4A2C17', outline: '#27170C' },
    oak: { top: '#D2A268', edge: '#B7844B', front: '#9E6E3B', outline: '#3B2816' },
    white: { top: '#F4F4F5', edge: '#D4D4D8', front: '#A1A1AA', outline: '#27272A' },
    slate: { top: '#475569', edge: '#334155', front: '#1E293B', outline: '#0F172A' },
  }[theme];

  // Ground shadow
  fillPixelRect(ctx, x + 2 * s, y + topH + frontH - 2 * s, w, 5 * s, 'rgba(0,0,0,0.22)');
  // Front skirt & legs
  fillPixelRect(ctx, x, y + topH, w, frontH, palette.front);
  fillPixelRect(ctx, x + 3 * s, y + topH + 3 * s, w - 6 * s, frontH - 5 * s, palette.edge);
  // Tabletop
  fillPixelRect(ctx, x, y, w, topH, palette.top);
  // Crisp top specular edge
  fillPixelRect(ctx, x + 2 * s, y + 2 * s, w - 4 * s, 2 * s, 'rgba(255,255,255,0.22)');
  // Pixel outline
  ctx.strokeStyle = palette.outline;
  ctx.lineWidth = Math.max(1.2, 1.5 * s);
  ctx.strokeRect(Math.round(x), Math.round(y), Math.round(w), Math.round(topH + frontH));
  ctx.beginPath();
  ctx.moveTo(Math.round(x), Math.round(y + topH));
  ctx.lineTo(Math.round(x + w), Math.round(y + topH));
  ctx.stroke();
}

function drawPixelChairSeat(
  ctx: CanvasRenderingContext2D,
  seatX: number,
  seatY: number,
  facing: 'UP' | 'DOWN',
  dark: boolean,
  tf: PixelAgentsTransform
): void {
  const s = tf.scale;
  const p = tileToScreen(seatX, seatY, tf);
  const cw = 20 * s;
  const ch = 12 * s;
  const main = dark ? '#3F3F46' : '#52525B';
  const hi = dark ? '#52525B' : '#71717A';
  const outline = '#18181B';

  // Caster wheel base
  fillPixelRect(ctx, p.sx - 7 * s, p.sy + 5 * s, 14 * s, 3 * s, '#27272A');
  fillPixelRect(ctx, p.sx - 2 * s, p.sy + 1 * s, 4 * s, 6 * s, '#18181B');
  // Seat cushion
  fillPixelRect(ctx, p.sx - cw * 0.5, p.sy - 4 * s, cw, ch, main);
  fillPixelRect(ctx, p.sx - cw * 0.4, p.sy - 3 * s, cw * 0.8, 3 * s, hi);
  ctx.strokeStyle = outline;
  ctx.lineWidth = Math.max(1, 1.3 * s);
  ctx.strokeRect(Math.round(p.sx - cw * 0.5), Math.round(p.sy - 4 * s), Math.round(cw), Math.round(ch));

  // If facing DOWN, backrest sits BEHIND the character (rendered now before character)
  if (facing === 'DOWN') {
    fillPixelRect(ctx, p.sx - cw * 0.48, p.sy - 17 * s, cw * 0.96, 14 * s, main);
    fillPixelRect(ctx, p.sx - cw * 0.36, p.sy - 15 * s, cw * 0.72, 10 * s, hi);
    ctx.strokeRect(Math.round(p.sx - cw * 0.48), Math.round(p.sy - 17 * s), Math.round(cw * 0.96), Math.round(14 * s));
  }
}

function drawPixelChairBackrestFront(
  ctx: CanvasRenderingContext2D,
  seatX: number,
  seatY: number,
  dark: boolean,
  tf: PixelAgentsTransform
): void {
  const s = tf.scale;
  const p = tileToScreen(seatX, seatY, tf);
  const cw = 19 * s;
  const main = dark ? '#3F3F46' : '#52525B';
  const hi = dark ? '#52525B' : '#71717A';

  // Crisp ergonomic backrest hugging lower back of UP-facing seated employee
  fillPixelRect(ctx, p.sx - cw * 0.5, p.sy - 13 * s, cw, 13 * s, main);
  fillPixelRect(ctx, p.sx - cw * 0.36, p.sy - 11 * s, cw * 0.72, 8 * s, hi);
  fillPixelRect(ctx, p.sx - 2 * s, p.sy, 4 * s, 5 * s, '#18181B');
  ctx.strokeStyle = '#18181B';
  ctx.lineWidth = Math.max(1, 1.3 * s);
  ctx.strokeRect(Math.round(p.sx - cw * 0.5), Math.round(p.sy - 13 * s), Math.round(cw), Math.round(13 * s));
}

function drawBoardroomTable(
  ctx: CanvasRenderingContext2D,
  state: OfficeSimState,
  tf: PixelAgentsTransform
): void {
  const s = tf.scale;
  const T = PA_TILE * s;
  const x = tf.drawX + 14.5 * T;
  const y = tf.drawY + 3.95 * T;
  const w = 8.4 * T;
  const h = 1.95 * T;

  // Shadow
  fillPixelRect(ctx, x + 3 * s, y + h + 2 * s, w, 7 * s, 'rgba(0,0,0,0.2)');
  // Base skirt
  fillPixelRect(ctx, x + 4 * s, y + h - 4 * s, w - 8 * s, 10 * s, '#8D5E32');
  // Main oak tabletop
  fillPixelRect(ctx, x, y, w, h, '#D7A870');
  // Center brushed-aluminum inlay strip
  fillPixelRect(ctx, x + 0.9 * T, y + h * 0.36, w - 1.8 * T, h * 0.28, '#EFEAE1');
  ctx.strokeStyle = '#4A2F18';
  ctx.lineWidth = Math.max(1.4, 1.8 * s);
  ctx.strokeRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));

  // Animated quorum ring when board meeting is live
  if (state.boardVote.active) {
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const pulse = (18 + Math.sin(state.elapsedSec * 5) * 3) * s;
    ctx.save();
    ctx.strokeStyle = '#16A34A';
    ctx.lineWidth = Math.max(1.5, 2 * s);
    ctx.beginPath();
    ctx.ellipse(cx, cy, pulse * 1.9, pulse * 0.85, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

function drawStaticRoomProps(
  ctx: CanvasRenderingContext2D,
  state: OfficeSimState,
  tf: PixelAgentsTransform
): void {
  const s = tf.scale;
  const T = PA_TILE * s;
  const ox = tf.drawX;
  const oy = tf.drawY;

  // 1) 3D Fashion Atelier: 3 Garment Racks + 3 Mannequins (cols 27..33, rows 2.5..6.5)
  for (let i = 0; i < 3; i += 1) {
    const rx = ox + (27.0 + i * 2.3) * T;
    const ry = oy + 2.6 * T;
    fillPixelRect(ctx, rx, ry, 1.7 * T, 3 * s, '#94A3B8');
    fillPixelRect(ctx, rx, ry, 3 * s, 1.15 * T, '#64748B');
    fillPixelRect(ctx, rx + 1.7 * T - 3 * s, ry, 3 * s, 1.15 * T, '#64748B');
    const coatColors = ['#E2E8F0', '#94A3B8', '#CBD5E1', '#64748B'];
    for (let g = 0; g < 4; g += 1) {
      fillPixelRect(ctx, rx + (4 + g * 10) * s, ry + 3 * s, 8 * s, 22 * s, coatColors[(g + i) % 4]);
    }
  }
  for (let i = 0; i < 3; i += 1) {
    const mx = ox + (27.8 + i * 2.1) * T;
    const my = oy + 5.6 * T;
    fillPixelRect(ctx, mx - 5 * s, my + 8 * s, 10 * s, 3 * s, '#94A3B8');
    fillPixelRect(ctx, mx - 1.5 * s, my - 2 * s, 3 * s, 11 * s, '#64748B');
    fillPixelRect(ctx, mx - 6 * s, my - 18 * s, 12 * s, 16 * s, '#E7DEC8');
    ctx.strokeStyle = '#18181B';
    ctx.lineWidth = Math.max(1, 1.2 * s);
    ctx.strokeRect(Math.round(mx - 6 * s), Math.round(my - 18 * s), Math.round(12 * s), Math.round(16 * s));
  }

  // 2) Espresso Bar Counter + Steaming Machine + Trophy Cabinet (cols 14.5..23.5, rows 16.2..18.8)
  const ex = ox + 14.8 * T;
  const ey = oy + 16.4 * T;
  fillPixelRect(ctx, ex, ey, 5.2 * T, 1.1 * T, '#B7844B');
  fillPixelRect(ctx, ex, ey + 1.1 * T, 5.2 * T, 0.45 * T, '#8B5E34');
  ctx.strokeStyle = '#3B2816';
  ctx.lineWidth = Math.max(1.2, 1.5 * s);
  ctx.strokeRect(Math.round(ex), Math.round(ey), Math.round(5.2 * T), Math.round(1.55 * T));

  // Espresso machine
  fillPixelRect(ctx, ex + 0.5 * T, ey - 0.35 * T, 1.2 * T, 0.9 * T, '#E4E4E7');
  fillPixelRect(ctx, ex + 0.65 * T, ey + 0.1 * T, 0.9 * T, 0.35 * T, '#27272A');
  ctx.strokeRect(Math.round(ex + 0.5 * T), Math.round(ey - 0.35 * T), Math.round(1.2 * T), Math.round(0.9 * T));
  // Animated steam
  for (let i = 0; i < 3; i += 1) {
    const phase = (state.elapsedSec * 0.8 + i * 0.33) % 1;
    const sx = ex + 1.1 * T + Math.sin(state.elapsedSec * 2.5 + i * 2) * 3 * s;
    const sy = ey - 0.45 * T - phase * 14 * s;
    ctx.fillStyle = `rgba(255,255,255,${((1 - phase) * 0.7).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(sx, sy, (2.2 + phase * 2) * s, 0, Math.PI * 2);
    ctx.fill();
  }

  // Trophy Display Cabinet (cols 21.2..23.8, rows 15.8..18.4)
  const tx = ox + 21.2 * T;
  const ty = oy + 15.8 * T;
  fillPixelRect(ctx, tx, ty, 2.6 * T, 2.3 * T, '#6E4427');
  fillPixelRect(ctx, tx + 3 * s, ty + 3 * s, 2.6 * T - 6 * s, 2.3 * T - 6 * s, '#4A2C17');
  for (let row = 0; row < 3; row += 1) {
    const sy = ty + (0.65 + row * 0.68) * T;
    fillPixelRect(ctx, tx + 3 * s, sy, 2.6 * T - 6 * s, 3 * s, '#8B5E34');
    for (let col = 0; col < 4; col += 1) {
      fillPixelRect(ctx, tx + (0.28 + col * 0.58) * T, sy - 10 * s, 8 * s, 10 * s, '#FACC15');
    }
  }
  ctx.strokeStyle = '#27170C';
  ctx.strokeRect(Math.round(tx), Math.round(ty), Math.round(2.6 * T), Math.round(2.3 * T));

  // Potted plants at corridor corners
  const plants: Array<[number, number]> = [
    [11.3, 1.8],
    [13.4, 7.2],
    [24.2, 7.2],
    [11.3, 18.4],
    [24.6, 18.4],
  ];
  for (const [pc, pr] of plants) {
    const px = ox + pc * T;
    const py = oy + pr * T;
    fillPixelRect(ctx, px - 7 * s, py - 2 * s, 14 * s, 10 * s, '#F5F5F4');
    fillPixelRect(ctx, px - 9 * s, py - 14 * s, 18 * s, 13 * s, '#22C55E');
    fillPixelRect(ctx, px - 6 * s, py - 18 * s, 12 * s, 8 * s, '#16A34A');
    ctx.strokeStyle = '#14532D';
    ctx.lineWidth = Math.max(1, 1.2 * s);
    ctx.strokeRect(Math.round(px - 7 * s), Math.round(py - 2 * s), Math.round(14 * s), Math.round(10 * s));
  }
}

function drawPixelAgentsCharacter(
  ctx: CanvasRenderingContext2D,
  actor: SimActor,
  pose: ResolvedActorTilePose,
  isSelected: boolean,
  elapsedSec: number,
  tf: PixelAgentsTransform
): { topSx: number; topSy: number } {
  const s = tf.scale;
  const p = tileToScreen(pose.tx, pose.ty, tf);
  const isWalk = pose.isMoving;
  const step = isWalk ? Math.sin(elapsedSec * 12 + actor.leader.draftOrder) : 0;
  const bob = isWalk ? Math.abs(step) * 3.2 * s : pose.isWorking ? Math.sin(elapsedSec * 14 + actor.leader.draftOrder) * 0.7 * s : 0;

  const cx = p.sx;
  const cy = p.sy - bob;
  const hairColor = HAIR_HEX[actor.leader.character.avatarStyle.hairTone] || '#18181B';
  const outfitColor = OUTFIT_HEX[actor.leader.character.avatarStyle.outfit] || '#27272A';
  const accessory = actor.leader.character.avatarStyle.accessory;
  const hairStyle = actor.leader.character.avatarStyle.hairStyle;
  const hasLongHair = hairStyle.includes('bob') || hairStyle.includes('lob') || hairStyle.includes('ponytail');

  // Selection / Live-work floor ring
  if (isSelected || pose.isMoving || pose.isWorking) {
    ctx.save();
    ctx.strokeStyle = isSelected ? '#18181B' : pose.isMoving ? '#16A34A' : 'rgba(22, 163, 74, 0.55)';
    ctx.fillStyle = isSelected ? 'rgba(255,255,255,0.45)' : 'rgba(22, 163, 74, 0.14)';
    ctx.lineWidth = Math.max(1.2, 1.6 * s);
    ctx.beginPath();
    ctx.ellipse(p.sx, p.sy + 6 * s, 12 * s, 5.5 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Ground shadow
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath();
  ctx.ellipse(p.sx, p.sy + 6 * s, 9 * s, 4 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  // Prefer high-craft Stitch 16-bit pixel character sprite (crisp nearest-neighbor)
  const desiredPose = pose.isSeated ? (pose.facing === 'UP' ? 'seated-back' : 'seated') : 'walk';
  const stitchSprite = getCachedSpriteImage(actor.leader.nickname, 'pixel-tycoon', desiredPose);
  if (stitchSprite && stitchSprite.naturalHeight > 0) {
    const spriteH = (pose.isSeated ? 40 : 44) * s * (isSelected ? 1.05 : 1.0);
    const aspect = Math.min(1.15, Math.max(0.35, stitchSprite.naturalWidth / stitchSprite.naturalHeight));
    const spriteW = spriteH * aspect;
    const flipX = pose.facing === 'LEFT' ? -1 : 1;
    const sinkY = pose.isSeated ? 10 * s : 7 * s;
    ctx.save();
    ctx.translate(Math.round(cx), Math.round(cy + sinkY));
    ctx.scale(flipX, 1);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(stitchSprite, Math.round(-spriteW * 0.5), Math.round(-spriteH), Math.round(spriteW), Math.round(spriteH));
    ctx.restore();

    // Carried Personal Stitch Laptop when walking around HQ
    if (pose.isMoving || !pose.isSeated) {
      const carryImg = getCachedLaptopImage('pixel-tycoon', 'carry');
      if (carryImg && carryImg.naturalHeight > 0) {
        const lw = 14 * s;
        const lh = lw / (carryImg.naturalWidth / carryImg.naturalHeight);
        ctx.save();
        ctx.translate(Math.round(cx + (pose.facing === 'LEFT' ? -9 : 9) * s), Math.round(cy + sinkY - spriteH * 0.36));
        ctx.rotate(pose.facing === 'LEFT' ? -0.35 : 0.35);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(carryImg, Math.round(-lw * 0.5), Math.round(-lh * 0.5), Math.round(lw), Math.round(lh));
        ctx.restore();
      }
    }
    return { topSx: Math.round(cx), topSy: Math.round(cy + sinkY - spriteH - 2 * s) };
  }

  const u = Math.max(1, 2 * s); // Crisp pixel block unit fallback
  const rx = Math.round(cx);
  const ry = Math.round(cy);

  // Legs (animated when walking, tucked when seated)
  if (!pose.isSeated) {
    const legL = Math.round(step * 2.5 * s);
    const legR = -legL;
    fillPixelRect(ctx, rx - 3 * u, ry - 1 * u + legL, 2.2 * u, 3.6 * u, '#1E293B');
    fillPixelRect(ctx, rx + 0.8 * u, ry - 1 * u + legR, 2.2 * u, 3.6 * u, '#1E293B');
  } else {
    fillPixelRect(ctx, rx - 3.2 * u, ry - 0.5 * u, 6.4 * u, 2.6 * u, '#1E293B');
  }

  // Torso / Jacket
  fillPixelRect(ctx, rx - 4.2 * u, ry - 7.5 * u, 8.4 * u, 7.2 * u, outfitColor);
  // Crisp collar / shirt V
  if (pose.facing !== 'UP') {
    fillPixelRect(ctx, rx - 1.4 * u, ry - 7.4 * u, 2.8 * u, 2.4 * u, '#F8FAFC');
  }
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = Math.max(1, 1.2 * s);
  ctx.strokeRect(Math.round(rx - 4.2 * u), Math.round(ry - 7.5 * u), Math.round(8.4 * u), Math.round(7.2 * u));

  // Arms (typing motion when working at desk, swing when walking)
  const typeOffset = pose.isWorking && pose.isSeated ? Math.round(Math.sin(elapsedSec * 16 + actor.leader.draftOrder) * 1.2 * s) : 0;
  fillPixelRect(ctx, rx - 5.6 * u, ry - 6.6 * u + typeOffset, 1.6 * u, 4.6 * u, outfitColor);
  fillPixelRect(ctx, rx + 4.0 * u, ry - 6.6 * u - typeOffset, 1.6 * u, 4.6 * u, outfitColor);
  // Hands
  fillPixelRect(ctx, rx - 5.4 * u, ry - 2.2 * u + typeOffset, 1.4 * u, 1.4 * u, '#F5CBA7');
  fillPixelRect(ctx, rx + 4.0 * u, ry - 2.2 * u - typeOffset, 1.4 * u, 1.4 * u, '#F5CBA7');

  // Head
  fillPixelRect(ctx, rx - 4.4 * u, ry - 15.2 * u, 8.8 * u, 7.8 * u, '#F7D3B5');
  ctx.strokeRect(Math.round(rx - 4.4 * u), Math.round(ry - 15.2 * u), Math.round(8.8 * u), Math.round(7.8 * u));

  // Hair cap & back hair
  if (pose.facing === 'UP') {
    // Full back of head hair
    fillPixelRect(ctx, rx - 4.8 * u, ry - 16.0 * u, 9.6 * u, hasLongHair ? 9.8 * u : 7.2 * u, hairColor);
  } else {
    fillPixelRect(ctx, rx - 4.8 * u, ry - 16.0 * u, 9.6 * u, 3.2 * u, hairColor);
    if (hasLongHair) {
      fillPixelRect(ctx, rx - 4.8 * u, ry - 13.0 * u, 1.6 * u, 6.2 * u, hairColor);
      fillPixelRect(ctx, rx + 3.2 * u, ry - 13.0 * u, 1.6 * u, 6.2 * u, hairColor);
    }
    // Eyes
    const eyeShift = pose.facing === 'LEFT' ? -1.0 * u : pose.facing === 'RIGHT' ? 1.0 * u : 0;
    fillPixelRect(ctx, rx - 2.4 * u + eyeShift, ry - 11.4 * u, 1.2 * u, 1.5 * u, '#111827');
    fillPixelRect(ctx, rx + 1.2 * u + eyeShift, ry - 11.4 * u, 1.2 * u, 1.5 * u, '#111827');
    // Glasses if applicable
    if (accessory.includes('glasses') || accessory.includes('frames')) {
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = Math.max(1, 1.1 * s);
      ctx.strokeRect(Math.round(rx - 3.1 * u + eyeShift), Math.round(ry - 12.0 * u), Math.round(2.6 * u), Math.round(2.4 * u));
      ctx.strokeRect(Math.round(rx + 0.5 * u + eyeShift), Math.round(ry - 12.0 * u), Math.round(2.6 * u), Math.round(2.4 * u));
    }
  }

  // Carried Personal Stitch Laptop when walking around the office!
  if (pose.isMoving || !pose.isSeated) {
    const carryImg = getCachedLaptopImage('pixel-tycoon', 'carry');
    if (carryImg && carryImg.naturalHeight > 0) {
      const lw = 15 * s;
      const lh = lw / (carryImg.naturalWidth / carryImg.naturalHeight);
      ctx.save();
      ctx.translate(rx + (pose.facing === 'LEFT' ? -5.5 : 5.5) * u, ry - 4.0 * u);
      ctx.rotate(pose.facing === 'LEFT' ? -0.35 : 0.35);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(carryImg, -lw * 0.5, -lh * 0.5, lw, lh);
      ctx.restore();
    }
  }

  return { topSx: rx, topSy: ry - 16.5 * u };
}

function drawDeskLaptopAndProps(
  ctx: CanvasRenderingContext2D,
  actor: SimActor,
  seat: PixelSeatDef,
  pose: ResolvedActorTilePose,
  state: OfficeSimState,
  tf: PixelAgentsTransform
): void {
  const s = tf.scale;
  const T = PA_TILE * s;
  const deskCenterX = tf.drawX + (seat.deskX + 1.08) * T;
  const deskTopY = tf.drawY + (seat.deskY + 0.42) * T;

  // 1) Personal Stitch Laptop (only on desk while employee is seated at desk)
  if (pose.isSeated && !pose.isVoting) {
    const isRearLid = seat.facing === 'DOWN';
    const laptopImg = getCachedLaptopImage('pixel-tycoon', isRearLid ? 'open-back' : 'open-screen');
    if (laptopImg && laptopImg.naturalHeight > 0) {
      const lw = 22 * s;
      const lh = lw / (laptopImg.naturalWidth / laptopImg.naturalHeight);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(laptopImg, Math.round(deskCenterX - lw * 0.5), Math.round(deskTopY - lh * 0.62), Math.round(lw), Math.round(lh));
      ctx.restore();
    }
  }

  // 2) Personal Stitch Desk Props placed by employee
  const placedIds = state.deskDecorByActor?.[actor.id] || [];
  if (placedIds.length > 0) {
    const profile = getAssignedDeskProfile(actor.id);
    placedIds.forEach((itemId, idx) => {
      const item = profile.items.find((i) => i.id === itemId);
      if (!item) return;
      const sprite = getCachedPixelProp(item.propKind);
      const offsetX = idx === 0 ? -22 * s : idx === 1 ? 22 * s : -12 * s;
      const offsetY = idx === 2 ? -6 * s : 2 * s;
      const px = deskCenterX + offsetX;
      const py = deskTopY + offsetY;
      if (sprite && sprite.naturalWidth > 0 && sprite.naturalHeight > 0) {
        const size = 16 * s;
        const aspect = sprite.naturalWidth / sprite.naturalHeight;
        const dw = aspect >= 1 ? size : size * aspect;
        const dh = aspect >= 1 ? size / aspect : size;
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(sprite, Math.round(px - dw * 0.5), Math.round(py - dh * 0.7), Math.round(dw), Math.round(dh));
        ctx.restore();
      }
    });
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

export function renderPixelAgentsOfficeCanvas(
  ctx: CanvasRenderingContext2D,
  state: OfficeSimState,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  locale: DevHqLocale,
  selectedActorId: string
): void {
  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Clean architectural slate-cream backdrop
  ctx.fillStyle = '#D8D1C4';
  ctx.fillRect(0, 0, vpW, vpH);

  const tf = computePixelAgentsTransform(camera, vpW, vpH);

  // Layer 0 & 1: Modular Pixel Floors, Walls, Windows & Glass Dividers
  drawFloorAndWalls(ctx, tf, locale);
  drawStaticRoomProps(ctx, state, tf);

  // Layer 2: Unified Y-Sorted Entity Render Queue (Chairs, Desks, Laptops, Props, Boardroom Table, 16 Characters)
  type QueueItem = { sortY: number; tie: number; draw: () => void };
  const queue: QueueItem[] = [];

  // Boardroom chairs + conference table
  BOARDROOM_SEATS.forEach((bs, idx) => {
    queue.push({
      sortY: bs.y - (bs.facing === 'DOWN' ? 0.2 : 0.1),
      tie: 0,
      draw: () => drawPixelChairSeat(ctx, bs.x, bs.y, bs.facing, false, tf),
    });
    if (bs.facing === 'UP') {
      queue.push({
        sortY: bs.y + 0.22,
        tie: 4,
        draw: () => drawPixelChairBackrestFront(ctx, bs.x, bs.y, false, tf),
      });
    }
    void idx;
  });
  queue.push({
    sortY: 5.2,
    tie: 2,
    draw: () => drawBoardroomTable(ctx, state, tf),
  });

  const actorById = new Map<string, SimActor>(state.actors.map((a) => [a.id, a]));
  const actorTopMap = new Map<string, { sx: number; sy: number; pose: ResolvedActorTilePose }>();

  // Always render all 16 modular desks & chairs so every department room is 100% populated
  for (const seat of PIXEL_AGENTS_SEATS) {
    const isDarkChair = seat.deskTheme === 'slate' || seat.deskTheme === 'walnut';
    const actor = actorById.get(seat.actorId);
    const pose = actor ? resolvePixelAgentsActorPose(actor, state.actors) : null;

    // Chair seat (and backrest if DOWN-facing)
    queue.push({
      sortY: seat.seatY - 0.25,
      tie: 0,
      draw: () => drawPixelChairSeat(ctx, seat.seatX, seat.seatY, seat.facing, isDarkChair, tf),
    });

    // Modular desk + Personal Stitch Laptop + Personal Stitch Props
    const deskSortY = seat.facing === 'DOWN' ? seat.seatY + 0.55 : seat.seatY - 0.65;
    queue.push({
      sortY: deskSortY,
      tie: 2,
      draw: () => {
        drawPixelDesk(ctx, seat.deskX, seat.deskY, seat.deskTheme, tf);
        if (actor && pose) {
          drawDeskLaptopAndProps(ctx, actor, seat, pose, state, tf);
        }
      },
    });

    // Chair backrest in front of UP-facing seated character
    if (seat.facing === 'UP') {
      queue.push({
        sortY: seat.seatY + 0.22,
        tie: 4,
        draw: () => drawPixelChairBackrestFront(ctx, seat.seatX, seat.seatY, isDarkChair, tf),
      });
    }
  }

  for (const actor of state.actors) {
    const pose = resolvePixelAgentsActorPose(actor, state.actors);

    // Character entity
    queue.push({
      sortY: pose.ty,
      tie: 1,
      draw: () => {
        const top = drawPixelAgentsCharacter(
          ctx,
          actor,
          pose,
          actor.id === selectedActorId,
          state.elapsedSec,
          tf
        );
        actorTopMap.set(actor.id, { sx: top.topSx, sy: top.topSy, pose });

        // Open laptop on boardroom table when voting
        if (pose.isVoting) {
          const bLaptop = getCachedLaptopImage('pixel-tycoon', pose.facing === 'DOWN' ? 'open-back' : 'open-screen');
          if (bLaptop && bLaptop.naturalHeight > 0) {
            const lw = 16 * tf.scale;
            const lh = lw / (bLaptop.naturalWidth / bLaptop.naturalHeight);
            const lp = tileToScreen(pose.tx, pose.ty + (pose.facing === 'DOWN' ? 0.55 : -0.55), tf);
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(bLaptop, Math.round(lp.sx - lw * 0.5), Math.round(lp.sy - lh * 0.5), Math.round(lw), Math.round(lh));
            ctx.restore();
          }
        }
      },
    });
  }

  queue.sort((a, b) => (Math.abs(a.sortY - b.sortY) > 0.001 ? a.sortY - b.sortY : a.tie - b.tie));
  for (const item of queue) {
    item.draw();
  }

  // Layer 3: Collision-Free Nameplates, Speech Bubbles & Floating Popups
  const z = Math.max(0.8, Math.min(1.5, camera.zoom));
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
    const th = 17 * z;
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

  // Speech bubbles (up to 2)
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
      { x: Math.max(10, Math.min(vpW - bw - 10, info.sx - bw * 0.5)), y: Math.max(54, info.sy - 44 * z), w: bw, h: bh },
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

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

export const STAGE_IMAGE_URLS: Record<DevHqSkinMode, string> = {
  'pixel-tycoon': '/assets/dev-hq/stage-pixel-tycoon.webp',
  'clay-diorama': '/assets/dev-hq/stage-clay-diorama.webp',
};

export function getPortraitUrl(nickname: string, skin: DevHqSkinMode): string {
  const slug = String(nickname || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const folder = skin === 'pixel-tycoon' ? 'pixel' : 'clay';
  return `/assets/dev-hq/portraits/${folder}/${slug || 'anchor'}.webp`;
}

// Calibrated to the exact rooms & illustrated workstations in `stage-pixel-tycoon.webp` (Variant C)
const PIXEL_DESK_ANCHORS: Record<string, StagePointUV> = {
  // Executive Triumvirate (upper-left executive bay & boardroom rim)
  'exec-ceo': { u: 0.28, v: 0.34 },
  'exec-aro': { u: 0.37, v: 0.39 },
  'exec-cto': { u: 0.43, v: 0.43 },
  // CTO 6 Departments (right dark 3D Atelier & engineering wing)
  'dept-cto-stitch': { u: 0.72, v: 0.34 },
  'dept-cto-qc': { u: 0.80, v: 0.44 },
  'dept-cto-client': { u: 0.87, v: 0.51 },
  'dept-cto-security': { u: 0.76, v: 0.50 },
  'dept-cto-3d': { u: 0.82, v: 0.56 },
  'dept-cto-backend': { u: 0.61, v: 0.65 },
  // CEO 4 Direct Departments (left finance/sales wing)
  'dept-ceo-finance': { u: 0.17, v: 0.50 },
  'dept-ceo-treasury': { u: 0.23, v: 0.57 },
  'dept-ceo-marketing': { u: 0.27, v: 0.48 },
  'dept-ceo-sales': { u: 0.37, v: 0.54 },
  // ARO 3 Departments (center audit & talent island)
  'dept-aro-eval': { u: 0.52, v: 0.55 },
  'dept-aro-talent': { u: 0.56, v: 0.61 },
  'dept-aro-audit': { u: 0.48, v: 0.62 },
};

// Calibrated to the exact rooms & illustrated workstations in `stage-clay-diorama.webp` (Variant D)
const CLAY_DESK_ANCHORS: Record<string, StagePointUV> = {
  // Executive Triumvirate (upper boardroom rim & executive lounge)
  'exec-ceo': { u: 0.52, v: 0.27 },
  'exec-aro': { u: 0.43, v: 0.35 },
  'exec-cto': { u: 0.61, v: 0.30 },
  // CTO 6 Departments (right dual-monitor rows & left fashion atelier)
  'dept-cto-stitch': { u: 0.66, v: 0.40 },
  'dept-cto-qc': { u: 0.73, v: 0.44 },
  'dept-cto-client': { u: 0.79, v: 0.49 },
  'dept-cto-security': { u: 0.70, v: 0.55 },
  'dept-cto-3d': { u: 0.31, v: 0.38 },
  'dept-cto-backend': { u: 0.63, v: 0.62 },
  // CEO 4 Direct Departments (left atelier & front-left business bay)
  'dept-ceo-finance': { u: 0.24, v: 0.44 },
  'dept-ceo-treasury': { u: 0.34, v: 0.49 },
  'dept-ceo-marketing': { u: 0.29, v: 0.60 },
  'dept-ceo-sales': { u: 0.41, v: 0.65 },
  // ARO 3 Departments (lower-center audit & lounge bay)
  'dept-aro-eval': { u: 0.48, v: 0.68 },
  'dept-aro-talent': { u: 0.55, v: 0.66 },
  'dept-aro-audit': { u: 0.58, v: 0.73 },
};

export const BOARDROOM_CENTER_UV: Record<DevHqSkinMode, StagePointUV> = {
  'pixel-tycoon': { u: 0.495, v: 0.245 },
  'clay-diorama': { u: 0.50, v: 0.425 },
};

export const ESPRESSO_CENTER_UV: Record<DevHqSkinMode, StagePointUV> = {
  'pixel-tycoon': { u: 0.39, v: 0.76 },
  'clay-diorama': { u: 0.47, v: 0.63 },
};

export function getActorDeskUV(actorId: string, skin: DevHqSkinMode): StagePointUV {
  const table = skin === 'pixel-tycoon' ? PIXEL_DESK_ANCHORS : CLAY_DESK_ANCHORS;
  return table[actorId] ?? { u: 0.5, v: 0.5 };
}

export function getBoardroomSeatUV(draftOrder: number, skin: DevHqSkinMode): StagePointUV {
  const center = BOARDROOM_CENTER_UV[skin];
  const angle = ((draftOrder - 1) / 16) * Math.PI * 2 - Math.PI * 0.5;
  const rx = skin === 'pixel-tycoon' ? 0.072 : 0.082;
  const ry = skin === 'pixel-tycoon' ? 0.068 : 0.078;
  return {
    u: center.u + Math.cos(angle) * rx,
    v: center.v + Math.sin(angle) * ry,
  };
}

/**
 * Computes an actor's live `(u, v)` coordinate on the Stitch stage artwork,
 * smoothly interpolating along their simulation state (desk -> peer / espresso / boardroom).
 */
export function resolveActorStageUV(
  actor: SimActor,
  allActors: readonly SimActor[],
  skin: DevHqSkinMode
): StagePointUV {
  const home = getActorDeskUV(actor.id, skin);

  // Progress ratio [0..1] along current path
  const pathLen = actor.path.length;
  const moveFrac =
    pathLen > 0 ? Math.min(1, (actor.pathIndex + actor.stepProgress) / pathLen) : 1;

  if (actor.state === 'COUNCIL_VOTE') {
    return getBoardroomSeatUV(actor.leader.draftOrder, skin);
  }
  if (actor.state === 'WALKING_TO_BOARDROOM') {
    const seat = getBoardroomSeatUV(actor.leader.draftOrder, skin);
    return {
      u: home.u + (seat.u - home.u) * moveFrac,
      v: home.v + (seat.v - home.v) * moveFrac,
    };
  }
  if (actor.state === 'ESPRESSO_BREAK') {
    const cafe = ESPRESSO_CENTER_UV[skin];
    const slotOff = (actor.espressoSlotIndex - 1.5) * 0.018;
    const target = { u: cafe.u + slotOff, v: cafe.v + (actor.espressoSlotIndex % 2) * 0.015 };
    if (actor.subPhase === 'APPROACHING') {
      return {
        u: home.u + (target.u - home.u) * moveFrac,
        v: home.v + (target.v - home.v) * moveFrac,
      };
    }
    if (actor.subPhase === 'RETURNING') {
      return {
        u: target.u + (home.u - target.u) * moveFrac,
        v: target.v + (home.v - target.v) * moveFrac,
      };
    }
    return target;
  }
  if (
    actor.state === 'WALKING_TO_PEER' ||
    actor.state === 'PEER_DIALOGUE' ||
    actor.state === 'ARO_KUDOS_VISIT'
  ) {
    const peer = actor.targetPeerId ? allActors.find((a) => a.id === actor.targetPeerId) : null;
    if (peer) {
      const peerHome = getActorDeskUV(peer.id, skin);
      const target = { u: peerHome.u + 0.025, v: peerHome.v + 0.02 };
      if (actor.state === 'WALKING_TO_PEER' || actor.subPhase === 'APPROACHING') {
        return {
          u: home.u + (target.u - home.u) * moveFrac,
          v: home.v + (target.v - home.v) * moveFrac,
        };
      }
      if (actor.subPhase === 'RETURNING') {
        return {
          u: target.u + (home.u - target.u) * moveFrac,
          v: target.v + (home.v - target.v) * moveFrac,
        };
      }
      return target;
    }
  }
  return home;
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
          BOARDROOM: { u: 0.49, v: 0.27 },
          CTO: { u: 0.77, v: 0.46 },
          CEO: { u: 0.25, v: 0.48 },
          ARO: { u: 0.52, v: 0.58 },
        }
      : {
          BOARDROOM: { u: 0.50, v: 0.42 },
          CTO: { u: 0.71, v: 0.48 },
          CEO: { u: 0.32, v: 0.49 },
          ARO: { u: 0.52, v: 0.65 },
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

import { STEP_LENGTH } from './execWalk.ts';
import type { ActorSpriteKey } from './execCrewSprites.ts';
import { withExecAssetVer } from './execSuiteHelpers.ts';

const cellKey = (key: string, cell: number) => `staff:${key}:${cell}`;

export function staffFrame(key: string, distance: number, carrying: boolean): string {
  const phase = Math.round((distance / (2 * STEP_LENGTH)) * 8) % 8;
  return cellKey(key, phase + (carrying ? 8 : 0));
}

/** Only fetch selected actors. All sixteen keys share one decoded texture. */
export function ensureStaffGait(sprites: Map<string, HTMLImageElement>, key: ActorSpriteKey, root: string) {
  if (key === 'anchor' || sprites.has(cellKey(key, 0))) return;
  const atlas = new Image();
  atlas.crossOrigin = 'anonymous';
  atlas.decoding = 'async';
  atlas.fetchPriority = 'low';
  atlas.src = withExecAssetVer(`${root}/gait-v1/${key}.webp`);
  for (let i = 0; i < 16; i++) sprites.set(cellKey(key, i), atlas);
}

/** The 4x4 sheet and each cell have identical aspect ratios. */
export function drawSpriteFrame(
  ctx: CanvasRenderingContext2D, img: HTMLImageElement, key: string | undefined,
  x: number, y: number, w: number, h: number,
) {
  if (!key?.startsWith('staff:')) {
    ctx.drawImage(img, x, y, w, h);
    return;
  }
  const cell = Number(key.slice(key.lastIndexOf(':') + 1));
  const sw = img.naturalWidth / 4;
  const sh = img.naturalHeight / 4;
  ctx.drawImage(img, (cell % 4) * sw, Math.floor(cell / 4) * sh, sw, sh, x, y, w, h);
}

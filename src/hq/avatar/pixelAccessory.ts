/**
 * Layer 4 (accessory) for Mooncrew pixel avatars: none, glasses, headphones,
 * beanie, scarf and badge. Glasses are drawn as their own thin ink frames, so
 * the composer skips the extra outline for them (it would cover the eyes).
 */
import { paintLayer, PIXEL_INK } from './pixelCanvas.ts';
import type { Painter, PixelLayer } from './pixelCanvas.ts';
import type { PixelRig } from './pixelRig.ts';

const GOLD = ['#F2B53C', '#D69A22'] as const;
const MINT = ['#3BB39A', '#2B8E79'] as const;
const CORAL = ['#F0604D', '#C9473A'] as const;
const CARD = '#FFFDF8';
const LENS = '#FFFFFF59';

function frame(p: Painter, x: number, y: number, w: number, h: number) {
  p.rect(x, y, w, h, LENS);
  p.rect(x, y, w, 1, PIXEL_INK);
  p.rect(x, y + h - 1, w, 1, PIXEL_INK);
  p.rect(x, y, 1, h, PIXEL_INK);
  p.rect(x + w - 1, y, 1, h, PIXEL_INK);
}

type AccessoryDraw = (p: Painter, rig: PixelRig) => void;

const ACCESSORIES: Readonly<Record<string, AccessoryDraw>> = Object.freeze({
  none: () => undefined,
  glasses: (p, { head: { cy } }) => {
    frame(p, 9, cy - 1, 5, 5);
    frame(p, 18, cy - 1, 5, 5);
    p.rect(14, cy, 4, 1, PIXEL_INK);
  },
  headphones: (p, { head: { cx, cy } }) => {
    p.ellipse(cx, cy - 1, 9, 9, '#34376B', (x, y) => y <= cy - 6 && (y <= cy - 9 || x <= 9 || x >= 22));
    p.rect(5, cy - 1, 3, 6, GOLD[0]);
    p.rect(24, cy - 1, 3, 6, GOLD[1]);
  },
  beanie: (p, { head: { cx, cy } }) => {
    p.ellipse(cx, cy - 2, 9, 8, MINT[0], (_x, y) => y <= cy - 4);
    p.ellipse(cx, cy - 2, 9, 8, MINT[1], (x, y) => y <= cy - 4 && x > cx + 5);
    p.rect(6, cy - 5, 20, 2, MINT[1]);
    p.rect(15, cy - 12, 2, 2, CARD);
  },
  scarf: (p, { torso }) => {
    p.rect(torso.x, torso.y - 1, torso.w, 3, CORAL[0]);
    p.rect(torso.x, torso.y + 1, torso.w, 1, CORAL[1]);
    p.rect(17, torso.y + 2, 3, 6, CORAL[0]);
    p.rect(19, torso.y + 2, 1, 6, CORAL[1]);
  },
  badge: (p, { torso }) => {
    [0, 1, 2, 3].forEach((i) => {
      p.px(12 + i, torso.y + i, MINT[0]);
      p.px(19 - i, torso.y + i, MINT[0]);
    });
    p.rect(13, torso.y + 4, 6, 5, CARD);
    p.rect(13, torso.y + 4, 6, 1, MINT[1]);
    p.rect(14, torso.y + 6, 4, 1, '#9A9BAE');
  },
});

export const PIXEL_ACCESSORY_IDS = Object.freeze(Object.keys(ACCESSORIES));
/** Accessories that carry their own ink and must not get the 1px outline. */
export const PIXEL_ACCESSORY_NO_OUTLINE: ReadonlySet<string> = new Set(['glasses', 'none']);

export function accessoryLayer(accessoryId: string, rig: PixelRig): PixelLayer {
  const draw = ACCESSORIES[accessoryId] ?? ACCESSORIES.none;
  return paintLayer((p) => draw(p, rig));
}

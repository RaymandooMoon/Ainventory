/**
 * Layer 3 (hair) for Mooncrew pixel avatars: the 8 hairstyles of the shared
 * catalog, drawn around the rig's head so they follow every pose. Hair keeps
 * clear of the eyes; fringes stop at the brow line (cy - 3).
 */
import { paintLayer } from './pixelCanvas.ts';
import type { Painter, PixelLayer } from './pixelCanvas.ts';
import type { PixelRig } from './pixelRig.ts';

type Tone = readonly [string, string];
type HairDraw = (p: Painter, cx: number, cy: number, tone: Tone) => void;

/** The skull cap every style starts from: the head's top, down to the brows. */
function cap(p: Painter, cx: number, cy: number, [main, shade]: Tone, brow = cy - 4) {
  p.ellipse(cx, cy, 8, 8, main, (_x, y) => y <= brow);
  p.ellipse(cx, cy - 1, 8, 8, main, (_x, y) => y <= brow);
  p.ellipse(cx, cy, 8, 8, shade, (x, y) => y <= brow && x > cx + 4);
}

/** Hair down both sides of the face, from the brow to `bottom`. */
function sides(p: Painter, cy: number, bottom: number, [main, shade]: Tone) {
  p.rect(7, cy - 4, 3, bottom - (cy - 4), main);
  p.rect(22, cy - 4, 3, bottom - (cy - 4), shade);
}

const HAIR: Readonly<Record<string, { tone: Tone; draw: HairDraw }>> = Object.freeze({
  buzz: {
    tone: ['#3A2A22', '#2A1D17'],
    draw: (p, cx, cy, tone) => cap(p, cx, cy, tone, cy - 5),
  },
  bob: {
    tone: ['#8A5A33', '#6E4626'],
    draw: (p, cx, cy, tone) => {
      cap(p, cx, cy, tone, cy - 3);
      sides(p, cy, cy + 6, tone);
      p.rect(10, cy - 3, 5, 1, tone[0]);
    },
  },
  curly: {
    tone: ['#5A3A26', '#432A1A'],
    draw: (p, cx, cy, tone) => {
      cap(p, cx, cy, tone, cy - 4);
      [[8, cy - 7], [12, cy - 10], [17, cy - 10], [21, cy - 7], [7, cy - 3], [24, cy - 3]].forEach(([x, y], i) =>
        p.ellipse(x, y, 2, 2, tone[i > 2 ? 1 : 0])
      );
    },
  },
  ponytail: {
    tone: ['#E0604A', '#B8473A'],
    draw: (p, cx, cy, tone) => {
      cap(p, cx, cy, tone, cy - 3);
      p.rect(24, cy - 5, 3, 3, tone[1]);
      p.rect(25, cy - 2, 3, 9, tone[0]);
      p.rect(27, cy - 2, 1, 9, tone[1]);
    },
  },
  undercut: {
    tone: ['#2B2D5C', '#1E2048'],
    draw: (p, cx, cy, tone) => {
      cap(p, cx, cy, tone, cy - 5);
      p.ellipse(cx - 1, cy - 7, 8, 3, tone[0]);
      p.rect(9, cy - 5, 6, 2, tone[0]);
      p.rect(8, cy - 4, 1, 3, tone[1]);
      p.rect(23, cy - 4, 1, 3, tone[1]);
    },
  },
  'long-straight': {
    tone: ['#1F2140', '#15162E'],
    draw: (p, cx, cy, tone) => {
      cap(p, cx, cy, tone, cy - 3);
      sides(p, cy, cy + 13, tone);
      p.rect(17, cy - 3, 5, 1, tone[0]);
    },
  },
  afro: {
    tone: ['#3B2618', '#2A1A10'],
    draw: (p, cx, cy, [main, shade]) => {
      const keep = (x: number, y: number) => y <= cy - 4 || ((x <= 8 || x >= 23) && y <= cy + 3);
      p.ellipse(cx, cy - 3, 12, 10, main, keep);
      p.ellipse(cx, cy - 3, 12, 10, shade, (x, y) => keep(x, y) && x > cx + 7);
    },
  },
  bun: {
    tone: ['#E3A93A', '#C08A24'],
    draw: (p, cx, cy, tone) => {
      cap(p, cx, cy, tone, cy - 4);
      p.ellipse(cx, cy - 10, 3, 2, tone[0]);
      p.rect(17, cy - 11, 2, 2, tone[1]);
    },
  },
});

export const PIXEL_HAIR_IDS = Object.freeze(Object.keys(HAIR));

export function hairLayer(hairId: string, rig: PixelRig): PixelLayer {
  const style = HAIR[hairId] ?? HAIR.buzz;
  const { cx, cy } = rig.head;
  return paintLayer((p) => style.draw(p, cx, cy, style.tone));
}

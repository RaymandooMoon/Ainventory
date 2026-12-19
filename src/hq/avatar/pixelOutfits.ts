/**
 * Layer 2 (outfit) for Mooncrew pixel avatars: the 8 outfits of the shared
 * catalog, drawn in the Stitch D8 sheet style (two-tone cel, palette of moon
 * gold, mint, coral, indigo and cream). Sleeves cover arms but leave hands bare.
 */
import { paintLayer } from './pixelCanvas.ts';
import type { Painter, PixelLayer } from './pixelCanvas.ts';
import { sleeveRect } from './pixelRig.ts';
import type { PixelRig } from './pixelRig.ts';

const CREAM = '#FFFDF8';
const CORAL = ['#F0604D', '#C9473A'] as const;
const GOLD = '#F2B53C';

type Tone = readonly [string, string];

/** Torso and sleeves in one tone, with the right edge and hem shaded. */
function base(p: Painter, rig: PixelRig, [main, shade]: Tone) {
  const t = rig.torso;
  p.rect(t.x, t.y, t.w, t.h, main);
  p.rect(t.x + t.w - 2, t.y, 2, t.h, shade);
  p.rect(t.x, t.y + t.h - 1, t.w, 1, shade);
  rig.arms.forEach((a) => {
    const s = sleeveRect(a);
    p.rect(s.x, s.y, s.w, s.h, main);
  });
}

type OutfitDraw = (p: Painter, rig: PixelRig) => void;

const OUTFITS: Readonly<Record<string, OutfitDraw>> = Object.freeze({
  hoodie: (p, rig) => {
    const { y } = rig.torso;
    base(p, rig, ['#F2B53C', '#D69A22']);
    p.rect(11, y - 1, 10, 2, '#D69A22');
    p.rect(13, y + 6, 6, 3, '#D69A22');
    [14, 17].forEach((x) => p.rect(x, y + 1, 1, 2, CREAM));
  },
  blazer: (p, rig) => {
    const { y } = rig.torso;
    base(p, rig, ['#34376B', '#262852']);
    p.rect(14, y, 4, 4, CREAM);
    [13, 18].forEach((x) => p.rect(x, y, 1, 3, '#262852'));
    [y + 5, y + 7].forEach((by) => p.px(15, by, GOLD));
  },
  cardigan: (p, rig) => {
    const { y, h } = rig.torso;
    base(p, rig, ['#C8A27A', '#A9845E']);
    p.rect(14, y, 4, h - 1, CREAM);
    [y + 2, y + 5, y + 8].forEach((by) => p.px(13, by, GOLD));
    rig.arms.forEach((a) => {
      const s = sleeveRect(a);
      if (s.h >= s.w) p.rect(s.x, a.hand === 'top' ? s.y : s.y + s.h - 1, s.w, 1, '#A9845E');
    });
  },
  apron: (p, rig) => {
    const { y, h } = rig.torso;
    base(p, rig, ['#F7F5F0', '#DAD6CC']);
    p.rect(11, y + 2, 10, h + 1, CORAL[0]);
    p.rect(19, y + 2, 2, h + 1, CORAL[1]);
    [12, 19].forEach((x) => p.rect(x, y, 1, 2, CORAL[1]));
    p.rect(13, y + 6, 6, 2, CORAL[1]);
  },
  'lab-coat': (p, rig) => {
    const { y, h } = rig.torso;
    base(p, rig, ['#F5F3EE', '#D8D4CB']);
    p.rect(10, y + h, 12, 4, '#F5F3EE');
    p.rect(20, y + h, 2, 4, '#D8D4CB');
    p.rect(15, y + 2, 1, h + 2, '#D8D4CB');
    p.rect(17, y + 5, 3, 2, '#D8D4CB');
    p.rect(13, y, 2, 2, '#3BB39A');
  },
  turtleneck: (p, rig) => {
    const { y } = rig.torso;
    base(p, rig, ['#45475F', '#33354A']);
    p.rect(12, y - 1, 8, 2, '#33354A');
  },
  varsity: (p, rig) => {
    const { y, h } = rig.torso;
    base(p, rig, ['#34376B', '#262852']);
    rig.arms.forEach((a) => {
      const s = sleeveRect(a);
      p.rect(s.x, s.y, s.w, s.h, CREAM);
    });
    p.rect(12, y, 8, 1, GOLD);
    p.rect(10, y + h - 1, 12, 1, GOLD);
    p.rect(12, y + 3, 3, 3, GOLD);
    [y + 3, y + 6].forEach((by) => p.px(17, by, CREAM));
  },
  flannel: (p, rig) => {
    const { y, h } = rig.torso;
    base(p, rig, ['#D9534A', '#B5403A']);
    const plaid = (r: { x: number; y: number; w: number; h: number }) => {
      for (let j = 0; j < r.h; j += 1) for (let i = 0; i < r.w; i += 1) {
        if ((r.x + i) % 3 === 0 || (r.y + j) % 3 === 0) p.px(r.x + i, r.y + j, '#8E2F2A');
      }
    };
    plaid(rig.torso);
    rig.arms.forEach((a) => plaid(sleeveRect(a)));
    p.rect(15, y, 2, h, '#B5403A');
    [13, 18].forEach((x) => p.px(x, y, CREAM));
  },
});

export const PIXEL_OUTFIT_IDS = Object.freeze(Object.keys(OUTFITS));

export function outfitLayer(outfitId: string, rig: PixelRig): PixelLayer {
  const draw = OUTFITS[outfitId] ?? OUTFITS.hoodie;
  return paintLayer((p) => draw(p, rig));
}

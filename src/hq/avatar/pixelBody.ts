/**
 * Layer 0 (shadow), layer 1 (body with face) and the laptop prop for Mooncrew
 * pixel avatars. Two-tone cel shading: base and shade per skin tone.
 */
import { paintLayer, PIXEL_ANCHOR } from './pixelCanvas.ts';
import type { Painter, PixelLayer } from './pixelCanvas.ts';
import type { PixelRig } from './pixelRig.ts';

export const PIXEL_SKINS: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
  'skin-1': ['#F6D7BE', '#E4B898'],
  'skin-2': ['#E9B98F', '#D39C70'],
  'skin-3': ['#C98B5E', '#AE7148'],
  'skin-4': ['#8D5A3B', '#74472D'],
});

const PANTS = ['#3A3C6E', '#2E3060'] as const;
const SHOE = '#23244A';
const EYE = '#1E1F3F';
const BLUSH = '#F2A7A0';
const MOUTH = '#B44A4A';
const WHITE = '#FFFDF8';

export const shadowLayer = (): PixelLayer =>
  paintLayer((p) => p.ellipse(PIXEL_ANCHOR.x - 0.5, PIXEL_ANCHOR.y - 0.5, 9, 1, '#2B2D5C40'));

const mirror = (x: number) => 31 - x;

function drawEyes(p: Painter, cy: number, face: PixelRig['face']) {
  const both = (x: number, y: number, c: string) => {
    p.px(x, y, c);
    p.px(mirror(x), y, c);
  };
  if (face === 'happy') {
    both(11, cy + 2, EYE);
    both(12, cy + 1, EYE);
    both(13, cy + 2, EYE);
    return;
  }
  [11, 12].forEach((x) => [0, 1, 2].forEach((dy) => both(x, cy + dy, EYE)));
  both(11, cy, WHITE);
  if (face === 'worried') {
    both(10, cy - 2, EYE);
    both(11, cy - 3, EYE);
  }
}

function drawFace(p: Painter, rig: PixelRig) {
  const cy = rig.head.cy;
  drawEyes(p, cy, rig.face);
  if (rig.face === 'happy') p.rect(14, cy + 5, 4, 2, MOUTH);
  else if (rig.face === 'worried') {
    p.px(14, cy + 6, MOUTH);
    p.rect(15, cy + 5, 2, 1, MOUTH);
    p.px(17, cy + 6, MOUTH);
  } else p.rect(15, cy + 5, 2, 1, MOUTH);
  p.rect(8, cy + 4, 2, 1, BLUSH);
  p.rect(22, cy + 4, 2, 1, BLUSH);
}

export function bodyLayer(skinId: string, rig: PixelRig): PixelLayer {
  const [skin, shade] = PIXEL_SKINS[skinId] ?? PIXEL_SKINS['skin-2'];
  return paintLayer((p) => {
    rig.legs.forEach((leg) => {
      p.rect(leg.x, leg.y, leg.w, leg.h, PANTS[0]);
      p.rect(leg.x + leg.w - 1, leg.y, 1, leg.h, PANTS[1]);
    });
    rig.shoes.forEach((s) => p.rect(s.x, s.y, s.w, s.h, SHOE));
    const t = rig.torso;
    p.rect(t.x, t.y, t.w, t.h, skin);
    rig.arms.forEach((a) => p.rect(a.x, a.y, a.w, a.h, skin));
    const { cx, cy } = rig.head;
    p.rect(14, cy + 8, 4, t.y - (cy + 8), shade);
    p.ellipse(cx, cy, 8, 8, skin);
    p.ellipse(cx, cy, 8, 8, shade, (x, y) => x > cx + 5 || y > cy + 6);
    drawFace(p, rig);
  });
}

export function propLayer(rig: PixelRig): PixelLayer {
  return paintLayer((p) => {
    if (rig.prop !== 'laptop') return;
    p.rect(9, 30, 14, 2, '#9A9BAE');
    p.rect(10, 26, 12, 4, '#4A4C78');
    p.rect(11, 27, 10, 2, '#3BB39A');
  });
}

/** Layer 5: the "!" bubble shown when an AI is blocked or waiting on you. */
export function bubbleLayer(kind: 'alert' | null): PixelLayer {
  return paintLayer((p) => {
    if (kind !== 'alert') return;
    p.rect(24, 0, 7, 8, '#F0604D');
    p.rect(27, 1, 1, 4, WHITE);
    p.px(27, 6, WHITE);
    p.px(25, 8, '#F0604D');
  });
}

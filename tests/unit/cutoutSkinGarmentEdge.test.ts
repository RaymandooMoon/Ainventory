import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cutoutStudioBackdropToRgba } from '../../src/services/cutoutService.ts';

/**
 * Issue #30 regression: skin that touches a garment (forearm next to a sleeve, neck above a collar)
 * was partially erased during alpha matting. The edge matting averaged the 5x5 interior foreground,
 * so skin+garment colors mixed into one reference and opaque skin pixels were treated as
 * half-transparent blends with the studio backdrop.
 */

type Rgb = readonly [number, number, number];

const W = 64;
const H = 96;

interface Scene {
  data: Uint8ClampedArray;
  skinMask: Uint8Array;
}

function buildForearmAndNeckScene(key: Rgb, skin: Rgb, garment: Rgb, stripWidth: number): Scene {
  const data = new Uint8ClampedArray(W * H * 4);
  const skinMask = new Uint8Array(W * H);
  const paint = (x: number, y: number, c: Rgb) => {
    const i = (y * W + x) * 4;
    data[i] = c[0];
    data[i + 1] = c[1];
    data[i + 2] = c[2];
    data[i + 3] = 255;
  };
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) paint(x, y, key);
  }
  // Torso garment
  for (let y = 20; y <= 80; y += 1) {
    for (let x = 20; x <= 43; x += 1) paint(x, y, garment);
  }
  // Forearm skin strip touching the sleeve on its left side and the backdrop on its right side
  for (let y = 30; y <= 70; y += 1) {
    for (let x = 44; x < 44 + stripWidth; x += 1) {
      paint(x, y, skin);
      skinMask[y * W + x] = 1;
    }
  }
  // Neck skin directly above the collar
  for (let y = 12; y <= 19; y += 1) {
    for (let x = 28; x <= 35; x += 1) {
      paint(x, y, skin);
      skinMask[y * W + x] = 1;
    }
  }
  return { data, skinMask };
}

function measureSkinLoss(scene: Scene, skin: Rgb) {
  let erodedPixels = 0;
  let minAlpha = 255;
  let maxColorShift = 0;
  for (let p = 0; p < W * H; p += 1) {
    if (!scene.skinMask[p]) continue;
    const i = p * 4;
    const a = scene.data[i + 3];
    minAlpha = Math.min(minAlpha, a);
    if (a < 240) erodedPixels += 1;
    if (a > 0) {
      maxColorShift = Math.max(
        maxColorShift,
        Math.abs(scene.data[i] - skin[0]),
        Math.abs(scene.data[i + 1] - skin[1]),
        Math.abs(scene.data[i + 2] - skin[2])
      );
    }
  }
  return { erodedPixels, minAlpha, maxColorShift };
}

const SLATE: Rgb = [148, 163, 184];
const SAGE: Rgb = [94, 156, 126];
const COBALT: Rgb = [77, 121, 184];
const TERRACOTTA: Rgb = [179, 131, 104];

describe('Issue #30 — skin touching garments survives alpha matting', () => {
  const cases: Array<{ label: string; key: Rgb; skin: Rgb; garment: Rgb; strip: number }> = [
    { label: 'slate key · tan skin · red knit', key: SLATE, skin: [160, 126, 86], garment: [150, 40, 40], strip: 3 },
    { label: 'slate key · light skin · white tee', key: SLATE, skin: [234, 218, 186], garment: [240, 240, 236], strip: 3 },
    { label: 'slate key · deep skin · navy shirt', key: SLATE, skin: [96, 65, 52], garment: [30, 34, 48], strip: 3 },
    { label: 'sage key · brown skin · red knit', key: SAGE, skin: [130, 92, 67], garment: [150, 40, 40], strip: 2 },
    { label: 'cobalt key · brown skin · red knit', key: COBALT, skin: [130, 92, 67], garment: [150, 40, 40], strip: 3 },
  ];

  for (const c of cases) {
    it(`keeps every skin pixel opaque and color-true (${c.label})`, () => {
      const scene = buildForearmAndNeckScene(c.key, c.skin, c.garment, c.strip);
      const res = cutoutStudioBackdropToRgba(scene.data, W, H, {});
      assert.equal(res.modified, true);
      const loss = measureSkinLoss(scene, c.skin);
      assert.equal(loss.erodedPixels, 0, `eroded skin pixels: ${JSON.stringify(loss)}`);
      assert.ok(loss.maxColorShift <= 6, `skin color drifted: ${JSON.stringify(loss)}`);
    });
  }

  it('keeps garment-adjacent skin on the legacy warm terracotta key (cached renders)', () => {
    const skin: Rgb = [160, 126, 86];
    for (const garment of [
      [30, 34, 48],
      [120, 120, 124],
      [150, 40, 40],
    ] as const) {
      const scene = buildForearmAndNeckScene(TERRACOTTA, skin, garment, 3);
      cutoutStudioBackdropToRgba(scene.data, W, H, {});
      const loss = measureSkinLoss(scene, skin);
      assert.ok(loss.minAlpha >= 200, `terracotta skin eroded (${garment.join(',')}): ${JSON.stringify(loss)}`);
    }
  });

  it('still removes the backdrop around the subject and keeps true blend pixels semi-transparent', () => {
    const skin: Rgb = [160, 126, 86];
    const scene = buildForearmAndNeckScene(SLATE, skin, [150, 40, 40], 4);
    // 50/50 anti-aliased blend column on the outer forearm edge (x = 48)
    for (let y = 30; y <= 70; y += 1) {
      const i = (y * W + 48) * 4;
      scene.data[i] = Math.round((skin[0] + SLATE[0]) / 2);
      scene.data[i + 1] = Math.round((skin[1] + SLATE[1]) / 2);
      scene.data[i + 2] = Math.round((skin[2] + SLATE[2]) / 2);
    }
    cutoutStudioBackdropToRgba(scene.data, W, H, {});
    assert.equal(scene.data[(5 * W + 5) * 4 + 3], 0, 'corner backdrop must be transparent');
    assert.equal(scene.data[(50 * W + 60) * 4 + 3], 0, 'side backdrop must be transparent');
    const blendAlpha = scene.data[(50 * W + 48) * 4 + 3];
    assert.ok(blendAlpha < 220, `blend pixel should stay soft, got alpha ${blendAlpha}`);
  });

  it('never mistakes #D8CFC4 warm plaster under-umbrella Sobel ring pixels for a skin plateau', () => {
    const cw = 140;
    const ch = 144;
    const data = new Uint8ClampedArray(cw * ch * 4);
    const paintRect = (x0: number, x1: number, y0: number, y1: number, r: number, g: number, b: number) => {
      for (let y = Math.round(y0); y <= Math.round(y1); y += 1) {
        for (let x = Math.round(x0); x <= Math.round(x1); x += 1) {
          const i = (y * cw + x) * 4;
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = b;
          data[i + 3] = 255;
        }
      }
    };
    paintRect(0, cw - 1, 0, ch - 1, 216, 207, 196);
    const cx = cw / 2;
    paintRect(cx - 46, cx + 46, 10, 26, 32, 36, 44);
    paintRect(cx - 46, cx - 40, 26, 44, 32, 36, 44);
    paintRect(cx + 40, cx + 46, 26, 44, 32, 36, 44);
    paintRect(cx + 15, cx + 39, 27, 43, 192, 184, 174);
    paintRect(cx - 9, cx + 9, 27, 43, 223, 186, 155);
    paintRect(cx - 46, cx + 46, 44, 49, 176, 128, 72);
    paintRect(cx - 19, cx + 19, 44, 92, 176, 128, 72);

    cutoutStudioBackdropToRgba(data, cw, ch, { studioKeyHex: '#94A3B8' });
    for (let y = 27; y <= 42; y += 1) {
      for (let x = 36; x <= 50; x += 1) {
        assert.equal(data[(y * cw + x) * 4 + 3], 0, `left under-canopy pixel (${x},${y}) must be 0 alpha`);
      }
      for (let x = 90; x <= 104; x += 1) {
        assert.equal(data[(y * cw + x) * 4 + 3], 0, `right under-canopy pixel (${x},${y}) must be 0 alpha`);
      }
    }
  });
});

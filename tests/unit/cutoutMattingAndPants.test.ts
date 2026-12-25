import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as cutout from '../../src/services/cutoutService.ts';
import * as weather from '../../src/services/weatherPromptBuilder.ts';
import * as fx from '../helpers/cutoutAndVtonFixtures.ts';

describe('Issue #30 — skin touching garments survives alpha matting', () => {
  const cases: ReadonlyArray<[string, fx.Rgb, fx.Rgb, fx.Rgb, number, number]> = [
    ['slate · tan · red knit', fx.SLATE, [160, 126, 86], [150, 40, 40], 3, 240],
    ['slate · light · white tee', fx.SLATE, [234, 218, 186], [240, 240, 236], 3, 240],
    ['slate · deep · navy shirt', fx.SLATE, [96, 65, 52], [30, 34, 48], 3, 240],
    ['sage · brown · red knit', fx.SAGE, [130, 92, 67], [150, 40, 40], 2, 240],
    ['cobalt · brown · red knit', fx.COBALT, [130, 92, 67], [150, 40, 40], 3, 240],
    ['terracotta · tan · navy', fx.TERRACOTTA, [160, 126, 86], [30, 34, 48], 3, 200],
    ['terracotta · tan · grey', fx.TERRACOTTA, [160, 126, 86], [120, 120, 124], 3, 200],
    ['terracotta · tan · red knit', fx.TERRACOTTA, [160, 126, 86], [150, 40, 40], 3, 200],
  ];
  for (const [label, key, skin, garment, strip, minA] of cases) {
    it(`keeps skin opaque (${label})`, () => {
      const s = fx.buildForearmAndNeckScene(key, skin, garment, strip);
      const res = cutout.cutoutStudioBackdropToRgba(s.data, s.w, s.h, {});
      const loss = fx.measureSkinLoss(s, skin);
      assert.equal(res.modified, true);
      assert.ok(loss.minAlpha >= minA);
      if (minA === 240) {
        assert.equal(loss.erodedPixels, 0);
        assert.ok(loss.maxColorShift <= 6);
      }
    });
  }

  it('keeps outer backdrop transparent and anti-aliased skin blend soft (Issue #30)', () => {
    const skin: fx.Rgb = [160, 126, 86];
    const s = fx.buildForearmAndNeckScene(fx.SLATE, skin, [150, 40, 40], 4);
    for (let y = 30; y <= 70; y += 1) {
      const i = (y * s.w + 48) * 4;
      s.data[i] = Math.round((skin[0] + fx.SLATE[0]) / 2);
      s.data[i + 1] = Math.round((skin[1] + fx.SLATE[1]) / 2);
      s.data[i + 2] = Math.round((skin[2] + fx.SLATE[2]) / 2);
    }
    cutout.cutoutStudioBackdropToRgba(s.data, s.w, s.h, {});
    assert.deepEqual(fx.alphas(s.data, s.w, [[5, 5], [60, 50]]), [0, 0]);
    assert.ok(fx.alphaAt(s.data, s.w, 48, 50) < 220);
  });

  it('never mistakes #D8CFC4 warm plaster under-umbrella Sobel ring pixels for a skin plateau', () => {
    const s = fx.buildUnderUmbrellaPlasterScene();
    cutout.cutoutStudioBackdropToRgba(s.data, s.w, s.h, { studioKeyHex: '#94A3B8' });
    const left = fx.countRegion(s.data, s.w, 36, 50, 27, 42, (_r, _g, _b, a) => a !== 0);
    const right = fx.countRegion(s.data, s.w, 90, 104, 27, 42, (_r, _g, _b, a) => a !== 0);
    assert.deepEqual([left, right], [0, 0]);
  });
});

describe('V5 matting, pants protection & studio key', () => {
  it('purges cobalt puddles and finger slits in fresh and cached cutouts', () => {
    const { orig, aiOut, cachedOnly, w, h } = fx.buildCobaltPuddleAndSlitScene();
    const rec = cutout.reconcileAiCutoutWithStudioBackdrop(orig, aiOut, w, h, { studioKeyHex: '#4D79B8' });
    const post = cutout.cutoutStudioBackdropToRgba(aiOut, w, h, { studioKeyHex: '#4D79B8' });
    assert.ok(rec.purgedAiFpPixels > 0 && post.purgedHolePixels > 0);
    const holes: fx.Pt[] = [[90, 217], [59, 147], [120, 147]];
    const solid: fx.Pt[] = [
      [90, 40], [70, 88], [90, 82], [75, 170], [55, 147], [124, 147], [74, 215], [105, 215],
    ];
    assert.deepEqual(fx.alphas(aiOut, w, holes), [0, 0, 0]);
    assert.deepEqual(fx.alphas(aiOut, w, solid), [255, 255, 255, 255, 255, 255, 255, 255]);
    const sole = fx.rgbAt(aiOut, w, 105, 222);
    if (sole[3] > 0) assert.ok(sole[2] - sole[0] <= 10);
    assert.equal(cutout.cutoutStudioBackdropToRgba(cachedOnly, w, h).modified, true);
    assert.deepEqual(fx.alphas(cachedOnly, w, [...holes, [74, 215]]), [0, 0, 0, 255]);
  });

  it('protects mid-blue denim jeans on alreadyTransparent cutouts without falsely triggering cobalt studio key purge', () => {
    const { buf, w, h } = fx.buildMidBlueDenimCutout();
    assert.equal(cutout.cutoutStudioBackdropToRgba(buf, w, h).modified, false);
    assert.deepEqual(fx.alphas(buf, w, [[68, 155], [92, 155]]), [255, 255]);
  });

  it('separates neutral grey pants and orthogonal denim across chromatic keys', () => {
    const keys: ReadonlyArray<[fx.Rgb, number]> = [
      [fx.MUTED_SAGE, 0.041], [fx.SAGE, 0.032], [fx.SLATE, 0.023], [fx.MAUVE, -0.027], [fx.TERRACOTTA, -0.017],
    ];
    for (const [k, exp] of keys) {
      const pure = cutout.computeChromaticProjection(k[0], k[1], k[2], k[0], k[1], k[2]);
      assert.ok(pure.isChromaticKey && Math.abs(pure.projRatio - 1) < 1e-6);
      assert.ok(pure.perpChroma < 1e-6);
      const mid = Math.round((k[0] + k[1] + k[2]) / 3);
      const g = cutout.computeChromaticProjection(mid - 1, mid + 1, mid, k[0], k[1], k[2]);
      assert.ok(Math.abs(g.projRatio - exp) < 0.002);
    }
    const neutral = cutout.computeChromaticProjection(150, 150, 150, 150, 150, 150);
    assert.equal(neutral.isChromaticKey, false);
    const blue = cutout.computeChromaticProjection(120, 145, 175, 98, 147, 126);
    assert.ok(blue.perpChroma > blue.maxPerpAllowed * 2);
    const sw = fx.buildSoftGreySweatpantsScene();
    cutout.cutoutStudioBackdropToRgba(sw.buf, sw.w, sw.h);
    assert.deepEqual(fx.alphas(sw.buf, sw.w, [[4, 4], [172, 250], [90, 180], [90, 215]]), [0, 0, 0, 0]);
    for (const [x0, x1] of [[63, 83], [97, 117]] as const) {
      const bad = fx.countRegion(sw.buf, sw.w, x0, x1, 156, 225, (r, g, _b, a) => a < 235 || r - g > 10);
      assert.equal(bad, 0);
    }
    const pants: ReadonlyArray<[fx.Rgb, fx.Rgb]> = [
      [fx.MAUVE, [135, 136, 135]],
      [fx.SLATE, [158, 160, 159]],
      [fx.TERRACOTTA, [156, 140, 128]],
    ];
    for (const [bg, pant] of pants) {
      const buf = fx.buildPantScene(bg, pant);
      cutout.cutoutStudioBackdropToRgba(buf, 140, 200);
      assert.deepEqual(fx.alphas(buf, 140, [[3, 3], [70, 145], [57, 145], [83, 145]]), [0, 0, 255, 255]);
    }
  });

  it('reconciles @imgly false-negative pant erosion on a chromatic studio backdrop without restoring disconnected margin junk', () => {
    const { orig, w, h } = fx.buildPantReconcileScene();
    const aiOut = new Uint8ClampedArray(orig);
    cutout.cutoutStudioBackdropToRgba(aiOut, w, h);
    fx.fillRect(aiOut, w, 12, 18, 20, 26, [0, 0, 0], 0);
    fx.fillRect(aiOut, w, 88, 104, 155, 182, [0, 0, 0], 0);
    const rec = cutout.reconcileAiCutoutWithStudioBackdrop(orig, aiOut, w, h);
    assert.ok(rec.restoredPixels >= 400);
    assert.deepEqual(fx.rgbAt(aiOut, w, 96, 168), [122, 125, 123, 255]);
    assert.deepEqual(fx.alphas(aiOut, w, [[80, 168], [4, 4], [15, 23]]), [0, 0, 0]);
  });

  it('eliminates directionally lit cobalt studio rectangles across pure-JS, Pass 2 reconcile, and cached self-heal', () => {
    const w = 220;
    const h = 320;
    const orig = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      const ny = y / h;
      const lR = Math.round(114 - 56 * ny);
      const lG = Math.round(174 - 55 * ny);
      const lB = Math.round(244 - 44 * ny);
      const rBoost = ny < 0.72 ? Math.sin(Math.min(1, ny / 0.72) * Math.PI) : 0;
      const rR = Math.min(255, Math.round(lR + 68 * rBoost));
      const rG = Math.min(255, Math.round(lG + 68 * rBoost));
      const rB = Math.min(255, Math.round(lB + 50 * rBoost));
      for (let x = 0; x < w; x += 1) {
        const t = x / (w - 1);
        const i = (y * w + x) * 4;
        orig[i] = Math.round(lR + (rR - lR) * t);
        orig[i + 1] = Math.round(lG + (rG - lG) * t);
        orig[i + 2] = Math.round(lB + (rB - lB) * t);
        orig[i + 3] = 255;
      }
    }
    fx.fillRect(orig, w, 92, 128, 22, 62, [224, 184, 158]);
    fx.fillRect(orig, w, 66, 154, 63, 166, [236, 184, 34]);
    fx.fillRect(orig, w, 96, 124, 63, 162, [248, 247, 244]);
    fx.fillRect(orig, w, 76, 106, 167, 276, [226, 216, 196]);
    fx.fillRect(orig, w, 114, 144, 167, 276, [226, 216, 196]);
    fx.fillRect(orig, w, 78, 104, 277, 298, [248, 248, 248]);
    fx.fillRect(orig, w, 116, 142, 277, 298, [248, 248, 248]);
    fx.fillRect(orig, w, 54, 78, 186, 260, [246, 246, 246]);

    const v4Buf = new Uint8ClampedArray(orig);
    assert.equal(cutout.cutoutStudioBackdropToRgba(v4Buf, w, h, { studioKeyHex: '#4D79B8' }).modified, true);
    const leftResidual = fx.countRegion(v4Buf, w, 0, 49, 0, h - 1, (_r, _g, _b, a) => a > 15);
    const rightResidual = fx.countRegion(v4Buf, w, 160, w - 1, 0, h - 1, (_r, _g, _b, a) => a > 15);
    assert.deepEqual([leftResidual, rightResidual], [0, 0]);
    assert.deepEqual(fx.alphas(v4Buf, w, [[80, 110], [64, 220], [90, 220], [90, 288]]), [255, 255, 255, 255]);

    const copySlab = (dst: Uint8ClampedArray, x0: number, x1: number, y0: number, y1: number) => {
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const i = (y * w + x) * 4;
          dst.set(orig.subarray(i, i + 4), i);
        }
      }
    };
    const aiSlab = new Uint8ClampedArray(v4Buf);
    copySlab(aiSlab, 0, 53, 10, 300);
    copySlab(aiSlab, 155, w - 1, 130, 150);
    const cachedCorrupted = new Uint8ClampedArray(aiSlab);

    const rec = cutout.reconcileAiCutoutWithStudioBackdrop(orig, aiSlab, w, h, { studioKeyHex: '#4D79B8' });
    assert.equal(rec.restoredPixels, 0);
    assert.ok(rec.purgedAiFpPixels > 14000);
    assert.deepEqual(fx.alphas(aiSlab, w, [[25, 200], [190, 140], [64, 220], [80, 110]]), [0, 0, 255, 255]);

    assert.equal(cutout.cutoutStudioBackdropToRgba(cachedCorrupted, w, h, { studioKeyHex: '#4D79B8' }).modified, true);
    assert.deepEqual(fx.alphas(cachedCorrupted, w, [[25, 200], [190, 140], [64, 220], [90, 220]]), [0, 0, 255, 255]);
  });

  it('avoids #94A3B8 cool-slate studio key backdrop when denim/indigo/blue pants are worn', () => {
    const key = weather.selectOptimalStudioKeyHex([
      { name: '다크 브라운 스웨이드 자켓', color: '브라운', color_hex: '#3E2E24' },
      { name: '카멜 캐시미어 가디건', color: '카멜', color_hex: '#C19A6B' },
      { name: '라이트 인디고 스트레이트 데님 팬츠', color: '라이트 블루', color_hex: '#6C8CB5' },
    ]);
    assert.equal(key, '#8E6F9E');
    const defKey = weather.CUTOUT_STAGE_BACKDROP_HEX;
    assert.equal(weather.selectOptimalStudioKeyHex([]), defKey);
    assert.equal(weather.selectOptimalStudioKeyHex(['#1D1D1F', '#FFFFFF']), defKey);
  });
});

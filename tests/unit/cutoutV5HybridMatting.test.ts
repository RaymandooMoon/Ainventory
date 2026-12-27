import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cutoutStudioBackdropToRgba,
  isDesktopForWebGpu,
  parseStudioKeyHexToRgb,
  probeImglyWebGpuAdapter,
  reconcileAiCutoutWithStudioBackdrop,
  resolvePreferredImglyDevice,
  runImglyInferenceWithPreload,
} from '../../src/services/cutoutService.ts';
import { buildCutoutBackdropDirective } from '../../src/services/weatherPromptBuilder.ts';

function fillRectRgba(
  buf: Uint8ClampedArray,
  w: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  r: number,
  g: number,
  b: number,
  a = 255
) {
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const i = (y * w + x) * 4;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
      buf[i + 3] = a;
    }
  }
}

describe('V5 Bidirectional AI×Chroma Hybrid Matting, Universal Despill & WebGPU Fallback', () => {
  it('purges cobalt under-shoe floor puddle and skin-enclosed finger micro-slits in BOTH bidirectional AI reconciliation and alreadyTransparent cached cutouts while protecting garments & skin', () => {
    const w = 180;
    const h = 240;

    // 1) Construct full original studio frame on #4D79B8 cobalt backdrop (RGB 77, 121, 184)
    const orig = new Uint8ClampedArray(w * h * 4);
    fillRectRgba(orig, w, 0, w - 1, 0, h - 1, 77, 121, 184, 255);

    // Subject anatomy: head/face, grey blazer, white shirt, charcoal trousers, hands with finger slits, white sneakers
    fillRectRgba(orig, w, 78, 102, 24, 54, 232, 192, 170, 255); // face
    fillRectRgba(orig, w, 58, 122, 56, 134, 144, 148, 152, 255); // grey blazer
    fillRectRgba(orig, w, 82, 98, 56, 110, 248, 248, 246, 255); // white shirt
    fillRectRgba(orig, w, 66, 86, 135, 206, 62, 66, 74, 255); // left charcoal trouser leg
    fillRectRgba(orig, w, 94, 114, 135, 206, 62, 66, 74, 255); // right charcoal trouser leg

    // Left & right warm-skin hands at y=136..158 (off-center |x - 90| > 0.22 * torsoWidth)
    fillRectRgba(orig, w, 54, 65, 136, 158, 236, 194, 172, 255); // left hand
    fillRectRgba(orig, w, 115, 126, 136, 158, 236, 194, 172, 255); // right hand
    // Real measured bright cobalt micro-slits trapped between thumb & index finger: RGB(150, 169, 217)
    fillRectRgba(orig, w, 58, 60, 142, 152, 150, 169, 217, 255); // 3x11 = 33px left finger slit
    fillRectRgba(orig, w, 119, 121, 142, 152, 150, 169, 217, 255); // 3x11 = 33px right finger slit

    // White sneakers at y=207..222
    fillRectRgba(orig, w, 64, 85, 207, 222, 248, 249, 250, 255); // left white sneaker
    fillRectRgba(orig, w, 95, 116, 207, 222, 248, 249, 250, 255); // right white sneaker
    // Real measured bright cobalt floor puddle beneath/between shoes: RGB(99, 149, 211)
    fillRectRgba(orig, w, 82, 99, 212, 222, 99, 149, 211, 255);
    // 1px cobalt color-spill fringe along bottom sole of right sneaker: RGB(128, 156, 210)
    fillRectRgba(orig, w, 96, 114, 222, 222, 128, 156, 210, 255);

    // 2) Simulate @imgly output: outer cobalt background transparent, EXCEPT @imgly wrongly left
    //    both the shoe floor puddle AND both finger slits opaque (alpha=255), plus sneaker sole cobalt fringe!
    const aiOut = new Uint8ClampedArray(orig);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        if (orig[i] === 77 && orig[i + 1] === 121 && orig[i + 2] === 184) {
          aiOut[i] = 0;
          aiOut[i + 1] = 0;
          aiOut[i + 2] = 0;
          aiOut[i + 3] = 0;
        }
      }
    }

    // Clone aiOut BEFORE bidirectional reconcile to also test alreadyTransparent cached-PNG self-healing!
    const cachedOnly = new Uint8ClampedArray(aiOut);

    // Path A: Fresh generation — V5 Bidirectional AI×Chroma Reconciliation + V5 Hole-Aware Sweep
    const rec = reconcileAiCutoutWithStudioBackdrop(orig, aiOut, w, h, {
      studioKeyHex: '#4D79B8',
    });
    assert.ok(rec.purgedAiFpPixels > 0, 'V5 bidirectional reconciler must erode FP cobalt floor puddle & despill edges');

    const postSweep = cutoutStudioBackdropToRgba(aiOut, w, h, {
      studioKeyHex: '#4D79B8',
    });
    assert.ok(postSweep.purgedHolePixels > 0, 'V5 hole sweep must purge enclosed cobalt finger slits');

    // Verify shoe puddle is 100% transparent
    assert.equal(aiOut[(217 * w + 90) * 4 + 3], 0, 'Cobalt puddle between shoes must be purged to alpha 0');
    // Verify BOTH finger slits are 100% transparent
    assert.equal(aiOut[(147 * w + 59) * 4 + 3], 0, 'Left hand cobalt finger slit must be purged to alpha 0');
    assert.equal(aiOut[(147 * w + 120) * 4 + 3], 0, 'Right hand cobalt finger slit must be purged to alpha 0');
    // Verify sneaker bottom cobalt fringe is despilled (B - R <= 10)
    const soleIdx = (222 * w + 105) * 4;
    if (aiOut[soleIdx + 3] > 0) {
      assert.ok(
        aiOut[soleIdx + 2] - aiOut[soleIdx] <= 10,
        `Sneaker sole cobalt fringe should be neutralized, got RGB(${aiOut[soleIdx]},${aiOut[soleIdx + 1]},${aiOut[soleIdx + 2]})`
      );
    }
    // Verify ALL genuine foreground regions remain 100% solid opaque
    assert.equal(aiOut[(40 * w + 90) * 4 + 3], 255, 'Face must remain 100% opaque');
    assert.equal(aiOut[(88 * w + 70) * 4 + 3], 255, 'Grey blazer must remain 100% opaque');
    assert.equal(aiOut[(82 * w + 90) * 4 + 3], 255, 'White shirt must remain 100% opaque');
    assert.equal(aiOut[(170 * w + 75) * 4 + 3], 255, 'Charcoal trouser leg must remain 100% opaque');
    assert.equal(aiOut[(147 * w + 55) * 4 + 3], 255, 'Left hand skin must remain 100% opaque');
    assert.equal(aiOut[(147 * w + 124) * 4 + 3], 255, 'Right hand skin must remain 100% opaque');
    assert.equal(aiOut[(215 * w + 74) * 4 + 3], 255, 'Left white sneaker must remain 100% opaque');
    assert.equal(aiOut[(215 * w + 105) * 4 + 3], 255, 'Right white sneaker must remain 100% opaque');

    // Path B: Legacy cached alreadyTransparent PNG (NO origPixels, NO studioKeyHex option!)
    const cachedRes = cutoutStudioBackdropToRgba(cachedOnly, w, h);
    assert.equal(cachedRes.modified, true, 'Legacy cached cutout must auto-detect cobalt pockets and self-heal');
    assert.equal(cachedOnly[(217 * w + 90) * 4 + 3], 0, 'Cached cobalt shoe puddle must be purged');
    assert.equal(cachedOnly[(147 * w + 59) * 4 + 3], 0, 'Cached left finger cobalt slit must be purged');
    assert.equal(cachedOnly[(147 * w + 120) * 4 + 3], 0, 'Cached right finger cobalt slit must be purged');
    assert.equal(cachedOnly[(215 * w + 74) * 4 + 3], 255, 'Cached white sneaker must remain intact');
    assert.equal(cachedOnly[(147 * w + 55) * 4 + 3], 255, 'Cached hand skin must remain intact');
  });

  it('protects mid-blue denim jeans on alreadyTransparent cutouts without falsely triggering cobalt studio key purge', () => {
    const w = 160;
    const h = 220;
    const buf = new Uint8ClampedArray(w * h * 4);
    fillRectRgba(buf, w, 68, 92, 18, 44, 224, 184, 162, 255); // face
    fillRectRgba(buf, w, 54, 106, 46, 114, 246, 246, 244, 255); // white shirt
    // Mid-blue washed denim jeans RGB(88, 112, 138): B-R=50 (<52), B-G=26
    fillRectRgba(buf, w, 58, 78, 115, 198, 88, 112, 138, 255);
    fillRectRgba(buf, w, 82, 102, 115, 198, 88, 112, 138, 255);

    const res = cutoutStudioBackdropToRgba(buf, w, h);
    assert.equal(res.modified, false, 'Mid-blue denim jeans must NOT trigger cobalt pocket removal');
    assert.equal(buf[(155 * w + 68) * 4 + 3], 255, 'Left denim leg stays 100% opaque');
    assert.equal(buf[(155 * w + 92) * 4 + 3], 255, 'Right denim leg stays 100% opaque');
  });

  it('parses studioKeyHex, selects WebGPU when available with safe CPU fallback, and enforces prompt floor/finger prevention', () => {
    assert.deepEqual(parseStudioKeyHexToRgb('#4D79B8'), [77, 121, 184]);
    assert.deepEqual(parseStudioKeyHexToRgb('#8E6F9E'), [142, 111, 158]);
    assert.equal(parseStudioKeyHexToRgb('invalid'), null);

    assert.equal(resolvePreferredImglyDevice({ hasWebGpu: true, webGpuBroken: false }), 'gpu');
    assert.equal(resolvePreferredImglyDevice({ hasWebGpu: false, webGpuBroken: false }), 'cpu');
    assert.equal(resolvePreferredImglyDevice({ hasWebGpu: true, webGpuBroken: true }), 'cpu');

    const prompt = buildCutoutBackdropDirective('#4D79B8');
    assert.match(prompt, /NO colored shadow pool/i);
    assert.match(prompt, /fingers softly closed together/i);
  });

  it('eliminates directionally lit cobalt studio rectangles (sunlit right #8AC7FF vs shaded left #3C79CA) across V4 pure-JS, V5 AI reconcile, and alreadyTransparent self-heal while protecting yellow jacket, white tote bag, beige pants, and sneakers', () => {
    const w = 220;
    const h = 320;
    const orig = new Uint8ClampedArray(w * h * 4);

    // Directionally lit #4D79B8 cobalt studio backdrop whose left/right RGB distance exceeds 46..120
    // across mid-body rows (previously caused buildScanlineBackdropModel to flip left/right overwrites,
    // leaving a razor-sharp bright blue bar on the right and a giant cobalt rectangle on the left).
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

    // Subject: face, yellow padded jacket, white tee, beige cargo pants, white sneakers, white tote bag on left
    fillRectRgba(orig, w, 92, 128, 22, 62, 224, 184, 158, 255); // face
    fillRectRgba(orig, w, 66, 154, 63, 166, 236, 184, 34, 255); // yellow jacket
    fillRectRgba(orig, w, 96, 124, 63, 162, 248, 247, 244, 255); // white inner shirt
    fillRectRgba(orig, w, 76, 106, 167, 276, 226, 216, 196, 255); // left beige cargo leg
    fillRectRgba(orig, w, 114, 144, 167, 276, 226, 216, 196, 255); // right beige cargo leg
    fillRectRgba(orig, w, 78, 104, 277, 298, 248, 248, 248, 255); // left white sneaker
    fillRectRgba(orig, w, 116, 142, 277, 298, 248, 248, 248, 255); // right white sneaker
    fillRectRgba(orig, w, 54, 78, 186, 260, 246, 246, 246, 255); // white tote bag on left

    // 1) Pure-JS V5 path (used by 4x2 sheetSlicer and @imgly fallback)
    const v4Buf = new Uint8ClampedArray(orig);
    const v4Res = cutoutStudioBackdropToRgba(v4Buf, w, h, { studioKeyHex: '#4D79B8' });
    assert.equal(v4Res.modified, true);

    let leftResidualBlue = 0;
    let rightResidualBlue = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < 50; x += 1) {
        if (v4Buf[(y * w + x) * 4 + 3] > 15) leftResidualBlue += 1;
      }
      for (let x = 160; x < w; x += 1) {
        if (v4Buf[(y * w + x) * 4 + 3] > 15) rightResidualBlue += 1;
      }
    }
    assert.equal(leftResidualBlue, 0, `Expected 0 left cobalt backdrop pixels, got ${leftResidualBlue}`);
    assert.equal(rightResidualBlue, 0, `Expected 0 right sky-blue backdrop pixels, got ${rightResidualBlue}`);
    assert.equal(v4Buf[(110 * w + 80) * 4 + 3], 255, 'Yellow jacket remains opaque');
    assert.equal(v4Buf[(220 * w + 64) * 4 + 3], 255, 'White tote bag remains opaque');
    assert.equal(v4Buf[(220 * w + 90) * 4 + 3], 255, 'Beige cargo pants remain opaque');
    assert.equal(v4Buf[(288 * w + 90) * 4 + 3], 255, 'White sneakers remain opaque');

    // 2) V5 Bidirectional Reconciler with a >18% residual cobalt slab left opaque by @imgly
    const aiWithGiantCobaltSlab = new Uint8ClampedArray(v4Buf);
    // Simulate @imgly leaving a massive 20%+ opaque cobalt block behind the left side (x=0..53, y=10..300)
    // AND a bright sky-blue bar on the right (x=155..219, y=130..150)
    for (let y = 10; y <= 300; y += 1) {
      for (let x = 0; x <= 53; x += 1) {
        const i = (y * w + x) * 4;
        aiWithGiantCobaltSlab[i] = orig[i];
        aiWithGiantCobaltSlab[i + 1] = orig[i + 1];
        aiWithGiantCobaltSlab[i + 2] = orig[i + 2];
        aiWithGiantCobaltSlab[i + 3] = 255;
      }
    }
    for (let y = 130; y <= 150; y += 1) {
      for (let x = 155; x < w; x += 1) {
        const i = (y * w + x) * 4;
        aiWithGiantCobaltSlab[i] = orig[i];
        aiWithGiantCobaltSlab[i + 1] = orig[i + 1];
        aiWithGiantCobaltSlab[i + 2] = orig[i + 2];
        aiWithGiantCobaltSlab[i + 3] = 255;
      }
    }

    const cachedCorrupted = new Uint8ClampedArray(aiWithGiantCobaltSlab);

    const rec = reconcileAiCutoutWithStudioBackdrop(orig, aiWithGiantCobaltSlab, w, h, {
      studioKeyHex: '#4D79B8',
    });
    assert.equal(rec.restoredPixels, 0, 'Pass 1 must never restore cobalt studio backdrop pixels');
    assert.ok(rec.purgedAiFpPixels > 14000, `Pass 2 must erode >18% residual cobalt slabs, got ${rec.purgedAiFpPixels}`);
    assert.equal(aiWithGiantCobaltSlab[(200 * w + 25) * 4 + 3], 0, 'Left giant cobalt slab must be purged');
    assert.equal(aiWithGiantCobaltSlab[(140 * w + 190) * 4 + 3], 0, 'Right bright blue bar must be purged');
    assert.equal(aiWithGiantCobaltSlab[(220 * w + 64) * 4 + 3], 255, 'White tote bag stays 100% opaque');
    assert.equal(aiWithGiantCobaltSlab[(110 * w + 80) * 4 + 3], 255, 'Yellow jacket stays 100% opaque');

    // 3) Already-transparent cached cutout self-heal (corners transparent, giant cobalt box + bright right bar stuck)
    const healRes = cutoutStudioBackdropToRgba(cachedCorrupted, w, h, { studioKeyHex: '#4D79B8' });
    assert.equal(healRes.modified, true, 'Already-transparent self-heal must detect & purge cobalt slabs');
    assert.equal(cachedCorrupted[(200 * w + 25) * 4 + 3], 0, 'Cached left cobalt box must be self-healed');
    assert.equal(cachedCorrupted[(140 * w + 190) * 4 + 3], 0, 'Cached right bright blue bar must be self-healed');
    assert.equal(cachedCorrupted[(220 * w + 64) * 4 + 3], 255, 'Cached white tote bag stays intact');
    assert.equal(cachedCorrupted[(220 * w + 90) * 4 + 3], 255, 'Cached beige pants stay intact');
  });

  it('protects royal-blue garments on non-cobalt backdrops, mid-blue washed denim and green dresses in Pass 2, and single-edge taupe umbrellas on #D8CFC4', () => {
    // 1) Royal-blue textured skirt on mauve #8E6F9E alreadyTransparent cutout with explicit metadata
    const w1 = 200;
    const h1 = 300;
    const mauveCut = new Uint8ClampedArray(w1 * h1 * 4);
    fillRectRgba(mauveCut, w1, 86, 114, 24, 60, 224, 184, 160, 255); // face
    fillRectRgba(mauveCut, w1, 66, 134, 61, 140, 244, 244, 242, 255); // white top
    for (let y = 141; y <= 236; y += 1) {
      for (let x = 72; x <= 128; x += 1) {
        const i = (y * w1 + x) * 4;
        const tex = ((x * 7 + y * 13) % 9) - 4;
        mauveCut[i] = 62 + tex;
        mauveCut[i + 1] = 114 + tex;
        mauveCut[i + 2] = 192 + tex;
        mauveCut[i + 3] = 255;
      }
    }
    fillRectRgba(mauveCut, w1, 78, 96, 237, 276, 36, 36, 40, 255); // left boot
    fillRectRgba(mauveCut, w1, 104, 122, 237, 276, 36, 36, 40, 255); // right boot
    cutoutStudioBackdropToRgba(mauveCut, w1, h1, {
      studioKeyHex: '#8E6F9E',
      inferredBackdropRgb: [142, 111, 158],
    });
    assert.equal(mauveCut[(188 * w1 + 100) * 4 + 3], 255, 'Royal-blue skirt on mauve backdrop must stay 100% opaque');

    // 2) Mid-blue washed denim jumpsuit (RGB 88,112,138) on #4D79B8 and forest-green dress (72,128,100) on #5E9C7E in Pass 2
    const w2 = 220;
    const h2 = 320;
    const denimOrig = new Uint8ClampedArray(w2 * h2 * 4);
    fillRectRgba(denimOrig, w2, 0, w2 - 1, 0, h2 - 1, 77, 121, 184, 255);
    fillRectRgba(denimOrig, w2, 92, 128, 20, 56, 224, 184, 160, 255); // head
    fillRectRgba(denimOrig, w2, 54, 166, 57, 260, 88, 112, 138, 255); // mid-blue washed denim (32.5% canvas)
    fillRectRgba(denimOrig, w2, 66, 154, 261, 300, 34, 34, 38, 255); // boots
    const denimAi = new Uint8ClampedArray(denimOrig);
    for (let p = 0; p < w2 * h2; p += 1) {
      const i = p * 4;
      if (denimOrig[i] === 77 && denimOrig[i + 1] === 121 && denimOrig[i + 2] === 184) {
        denimAi[i] = 0;
        denimAi[i + 1] = 0;
        denimAi[i + 2] = 0;
        denimAi[i + 3] = 0;
      }
    }
    reconcileAiCutoutWithStudioBackdrop(denimOrig, denimAi, w2, h2, { studioKeyHex: '#4D79B8' });
    assert.equal(denimAi[(160 * w2 + 110) * 4 + 3], 255, 'Mid-blue washed denim interior must stay 100% opaque');
    assert.equal(denimAi[(160 * w2 + 56) * 4 + 3], 255, 'Mid-blue washed denim edge must stay 100% opaque');

    const greenOrig = new Uint8ClampedArray(w1 * h1 * 4);
    fillRectRgba(greenOrig, w1, 0, w1 - 1, 0, h1 - 1, 94, 156, 126, 255);
    fillRectRgba(greenOrig, w1, 86, 114, 18, 52, 224, 184, 160, 255);
    fillRectRgba(greenOrig, w1, 56, 144, 53, 232, 72, 128, 100, 255); // forest-green dress (bgDist = 44.4, 26.4% canvas)
    fillRectRgba(greenOrig, w1, 68, 132, 233, 272, 34, 34, 38, 255);
    const greenAi = new Uint8ClampedArray(greenOrig);
    for (let p = 0; p < w1 * h1; p += 1) {
      const i = p * 4;
      if (greenOrig[i] === 94 && greenOrig[i + 1] === 156 && greenOrig[i + 2] === 126) {
        greenAi[i] = 0;
        greenAi[i + 1] = 0;
        greenAi[i + 2] = 0;
        greenAi[i + 3] = 0;
      }
    }
    reconcileAiCutoutWithStudioBackdrop(greenOrig, greenAi, w1, h1, { studioKeyHex: '#5E9C7E' });
    assert.equal(greenAi[(140 * w1 + 100) * 4 + 3], 255, 'Forest-green dress interior must stay 100% opaque');
    assert.equal(greenAi[(140 * w1 + 58) * 4 + 3], 255, 'Forest-green dress edge must stay 100% opaque');

    // 3) Single-edge taupe umbrella canopy touching right border on warm-stone #D8CFC4 backdrop
    const w3 = 180;
    const h3 = 240;
    const umbBuf = new Uint8ClampedArray(w3 * h3 * 4);
    fillRectRgba(umbBuf, w3, 0, w3 - 1, 0, h3 - 1, 216, 207, 196, 255);
    fillRectRgba(umbBuf, w3, 118, w3 - 1, 15, 45, 172, 166, 158, 255); // taupe umbrella touching right border
    fillRectRgba(umbBuf, w3, 78, 102, 46, 76, 224, 184, 160, 255); // head
    fillRectRgba(umbBuf, w3, 62, 118, 77, 210, 42, 46, 54, 255); // dark outfit
    cutoutStudioBackdropToRgba(umbBuf, w3, h3);
    assert.equal(umbBuf[(4 * w3 + 4) * 4 + 3], 0, 'Outer warm-stone backdrop must be transparent');
    assert.equal(umbBuf[(30 * w3 + 150) * 4 + 3], 255, 'Single-edge taupe umbrella canopy must remain 100% opaque');
  });

  it('uses WebGPU only on desktop without requesting an adapter on phones, iPad-as-Macintosh, or Capacitor', async () => {
    const makeNav = (
      userAgent: string,
      extra?: {
        maxTouchPoints?: number;
        userAgentData?: { mobile?: boolean };
      }
    ) => {
      let adapterRequests = 0;
      const nav = {
        userAgent,
        maxTouchPoints: extra?.maxTouchPoints ?? 0,
        ...(extra?.userAgentData ? { userAgentData: extra.userAgentData } : {}),
        gpu: {
          requestAdapter: async () => {
            adapterRequests += 1;
            return { name: 'mock-adapter' };
          },
        },
      };
      return { nav, getAdapterRequests: () => adapterRequests };
    };

    const nonDesktopCases = [
      {
        label: 'iPhone',
        ...makeNav('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15'),
        win: {},
      },
      {
        label: 'Android phone',
        ...makeNav('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0.0.0'),
        win: {},
      },
      {
        label: 'userAgentData.mobile true',
        ...makeNav('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0', {
          userAgentData: { mobile: true },
        }),
        win: {},
      },
      {
        label: 'iPad calling itself Macintosh',
        ...makeNav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', {
          maxTouchPoints: 5,
        }),
        win: {},
      },
      {
        label: 'Macintosh with unknown maxTouchPoints',
        ...(() => {
          let adapterRequests = 0;
          return {
            nav: {
              userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
              gpu: {
                requestAdapter: async () => {
                  adapterRequests += 1;
                  return { name: 'mock-adapter' };
                },
              },
            },
            getAdapterRequests: () => adapterRequests,
          };
        })(),
        win: {},
      },
      {
        label: 'Android tablet requesting desktop site',
        ...makeNav('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36', {
          maxTouchPoints: 5,
          userAgentData: { mobile: false },
        }),
        win: {},
      },
      {
        label: 'Unknown platform with touch points',
        ...makeNav('Mozilla/5.0 (X11; CustomOS x86_64) AppleWebKit/537.36', {
          maxTouchPoints: 2,
          userAgentData: { mobile: false },
        }),
        win: {},
      },
      {
        label: 'Capacitor native app',
        ...makeNav('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0'),
        win: { Capacitor: { isNativePlatform: () => true } },
      },
      {
        label: 'Capacitor non-web platform',
        ...makeNav('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0'),
        win: { Capacitor: { getPlatform: () => 'ios' } },
      },
    ];

    for (const c of nonDesktopCases) {
      assert.equal(isDesktopForWebGpu(c.nav, c.win), false, `${c.label} must not be desktop`);
      const hasWebGpu = await probeImglyWebGpuAdapter(c.nav, c.win);
      assert.equal(hasWebGpu, false, `${c.label} must not get WebGPU`);
      assert.equal(c.getAdapterRequests(), 0, `${c.label} must not call requestAdapter`);
      assert.equal(
        resolvePreferredImglyDevice({ hasWebGpu, webGpuBroken: false }),
        'cpu',
        `${c.label} must resolve to cpu`
      );
    }

    assert.equal(isDesktopForWebGpu(undefined, undefined), false);
    assert.equal(isDesktopForWebGpu({ userAgent: '' }, {}), false);

    const macDesktop = makeNav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', {
      maxTouchPoints: 0,
    });
    assert.equal(isDesktopForWebGpu(macDesktop.nav, {}), true);
    assert.equal(isDesktopForWebGpu(macDesktop.nav, { Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' } }), true);
    const macHasWebGpu = await probeImglyWebGpuAdapter(macDesktop.nav, {});
    assert.equal(macHasWebGpu, true);
    assert.equal(macDesktop.getAdapterRequests(), 1);
    assert.equal(resolvePreferredImglyDevice({ hasWebGpu: macHasWebGpu, webGpuBroken: false }), 'gpu');

    const winDesktop = makeNav('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0', {
      maxTouchPoints: 10,
      userAgentData: { mobile: false },
    });
    assert.equal(isDesktopForWebGpu(winDesktop.nav, {}), true);
    assert.equal(await probeImglyWebGpuAdapter(winDesktop.nav, {}), true);
    assert.equal(winDesktop.getAdapterRequests(), 1);

    const linuxDesktop = makeNav('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36', {
      maxTouchPoints: 0,
      userAgentData: { mobile: false },
    });
    assert.equal(isDesktopForWebGpu(linuxDesktop.nav, {}), true);
    assert.equal(await probeImglyWebGpuAdapter(linuxDesktop.nav, {}), true);
    assert.equal(linuxDesktop.getAdapterRequests(), 1);

    const crosDesktop = makeNav('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36', {
      maxTouchPoints: 10,
      userAgentData: { mobile: false },
    });
    assert.equal(isDesktopForWebGpu(crosDesktop.nav, {}), true);
    assert.equal(await probeImglyWebGpuAdapter(crosDesktop.nav, {}), true);
    assert.equal(crosDesktop.getAdapterRequests(), 1);
  });

  it('keeps WebGPU healthy on slow or timed-out preload and falls back to CPU only when GPU errors without timing out', async () => {
    const inputBlob = new Blob(['input'], { type: 'image/png' });
    const gpuBlob = new Blob(['gpu'], { type: 'image/png' });
    const cpuBlob = new Blob(['cpu'], { type: 'image/png' });

    // 1) Preload takes longer than gpuTimeoutMs but completes inside total budget: GPU timer starts after preload,
    //    and both preload and removeBackground receive the exact same settings object (equal JSON.stringify).
    {
      const calls: string[] = [];
      const captured: {
        preloadCfg: Record<string, unknown> | null;
        removeCfg: Record<string, unknown> | null;
      } = { preloadCfg: null, removeCfg: null };
      const totalController = new AbortController();
      const totalTimer = setTimeout(() => totalController.abort('timeout'), 500);
      try {
        const res = await runImglyInferenceWithPreload({
          inputBlob,
          publicPath: 'https://example.com/models/',
          preferredDevice: 'gpu',
          totalSignal: totalController.signal,
          gpuTimeoutMs: 50,
          preloadFn: async (cfg) => {
            calls.push('preload');
            captured.preloadCfg = cfg;
            await new Promise((resolve) => setTimeout(resolve, 80));
          },
          removeFn: async (_blob, cfg) => {
            calls.push(`remove:${String(cfg.device)}`);
            captured.removeCfg = cfg;
            assert.equal(cfg.model, 'isnet_fp16');
            assert.equal(cfg.publicPath, 'https://example.com/models/');
            return gpuBlob;
          },
        });
        assert.equal(res.status, 'ok');
        assert.equal(res.blob, gpuBlob);
        assert.equal(res.gpuBroken, false);
        assert.deepEqual(calls, ['preload', 'remove:gpu']);
        assert.ok(captured.preloadCfg);
        assert.ok(captured.removeCfg);
        assert.equal(captured.preloadCfg, captured.removeCfg);
        assert.equal(JSON.stringify(captured.preloadCfg), JSON.stringify(captured.removeCfg));
        assert.equal(captured.preloadCfg.model, 'isnet_fp16');
        assert.equal(captured.preloadCfg.device, 'gpu');
        assert.equal(captured.preloadCfg.publicPath, 'https://example.com/models/');
        assert.deepEqual(captured.preloadCfg.fetchArgs, { signal: totalController.signal });
        assert.deepEqual(captured.preloadCfg.output, { format: 'image/png', quality: 0.92 });
      } finally {
        clearTimeout(totalTimer);
      }
    }

    // 2) Preload itself times out under totalSignal: WebGPU is NOT marked broken and removeFn is never called.
    {
      const calls: string[] = [];
      const totalController = new AbortController();
      const totalTimer = setTimeout(() => totalController.abort('timeout'), 40);
      try {
        const res = await runImglyInferenceWithPreload({
          inputBlob,
          preferredDevice: 'gpu',
          totalSignal: totalController.signal,
          gpuTimeoutMs: 200,
          preloadFn: async (cfg) => {
            calls.push('preload');
            const sig = (cfg.fetchArgs as { signal: AbortSignal }).signal;
            await new Promise<void>((_resolve, reject) => {
              sig.addEventListener('abort', () => reject(new Error('download timeout')), { once: true });
            });
          },
          removeFn: async (_blob, cfg) => {
            calls.push(`remove:${String(cfg.device)}`);
            return gpuBlob;
          },
        });
        assert.equal(res.status, 'aborted');
        assert.equal(res.gpuBroken, false);
        assert.deepEqual(calls, ['preload']);
      } finally {
        clearTimeout(totalTimer);
      }
    }

    // 3) Total deadline expires during GPU calculation before gpuTimeoutMs: skip CPU without blaming WebGPU.
    {
      const calls: string[] = [];
      const totalController = new AbortController();
      const totalTimer = setTimeout(() => totalController.abort('timeout'), 40);
      try {
        const res = await runImglyInferenceWithPreload({
          inputBlob,
          preferredDevice: 'gpu',
          totalSignal: totalController.signal,
          gpuTimeoutMs: 500,
          preloadFn: async () => {
            calls.push('preload');
          },
          removeFn: async (_blob, cfg) => {
            calls.push(`remove:${String(cfg.device)}`);
            const sig = (cfg.fetchArgs as { signal: AbortSignal }).signal;
            await new Promise<void>((_resolve, reject) => {
              sig.addEventListener('abort', () => reject(new Error('total timeout')), { once: true });
            });
            return gpuBlob;
          },
        });
        assert.equal(res.status, 'unavailable');
        assert.equal(res.gpuTimedOut, true);
        assert.equal(res.gpuBroken, false);
        assert.deepEqual(calls, ['preload', 'remove:gpu']);
      } finally {
        clearTimeout(totalTimer);
      }
    }

    // 4) GPU throws a runtime error: mark WebGPU broken and fall back to CPU in remaining time.
    {
      const calls: string[] = [];
      const totalController = new AbortController();
      const totalTimer = setTimeout(() => totalController.abort('timeout'), 500);
      try {
        const res = await runImglyInferenceWithPreload({
          inputBlob,
          preferredDevice: 'gpu',
          totalSignal: totalController.signal,
          gpuTimeoutMs: 200,
          preloadFn: async () => {
            calls.push('preload');
          },
          removeFn: async (_blob, cfg) => {
            calls.push(`remove:${String(cfg.device)}`);
            if (cfg.device === 'gpu') {
              throw new Error('gpu error');
            }
            assert.deepEqual(cfg.fetchArgs, { signal: totalController.signal });
            return cpuBlob;
          },
        });
        assert.equal(res.status, 'ok');
        assert.equal(res.blob, cpuBlob);
        assert.equal(res.gpuBroken, true);
        assert.equal(res.gpuTimedOut, false);
        assert.deepEqual(calls, ['preload', 'remove:gpu', 'remove:cpu']);
      } finally {
        clearTimeout(totalTimer);
      }
    }

    // 5) GPU calculation exceeds gpuTimeoutMs: mark WebGPU broken and do NOT start CPU.
    {
      const calls: string[] = [];
      const totalController = new AbortController();
      const totalTimer = setTimeout(() => totalController.abort('timeout'), 500);
      try {
        const res = await runImglyInferenceWithPreload({
          inputBlob,
          preferredDevice: 'gpu',
          totalSignal: totalController.signal,
          gpuTimeoutMs: 30,
          preloadFn: async () => {
            calls.push('preload');
          },
          removeFn: async (_blob, cfg) => {
            calls.push(`remove:${String(cfg.device)}`);
            const sig = (cfg.fetchArgs as { signal: AbortSignal }).signal;
            assert.equal(sig, totalController.signal);
            await new Promise<void>((_resolve, reject) => {
              sig.addEventListener('abort', () => reject(new Error('gpu timeout')), { once: true });
            });
            return gpuBlob;
          },
        });
        assert.equal(res.status, 'unavailable');
        assert.equal(res.gpuTimedOut, true);
        assert.equal(res.gpuBroken, true);
        assert.deepEqual(calls, ['preload', 'remove:gpu']);
      } finally {
        clearTimeout(totalTimer);
      }
    }

    // 6) Preload throws a network error: keep WebGPU enabled and fall back to CPU.
    {
      const calls: string[] = [];
      const totalController = new AbortController();
      const totalTimer = setTimeout(() => totalController.abort('timeout'), 500);
      try {
        const res = await runImglyInferenceWithPreload({
          inputBlob,
          preferredDevice: 'gpu',
          totalSignal: totalController.signal,
          gpuTimeoutMs: 200,
          preloadFn: async () => {
            calls.push('preload');
            throw new TypeError('Failed to fetch');
          },
          removeFn: async (_blob, cfg) => {
            calls.push(`remove:${String(cfg.device)}`);
            return cpuBlob;
          },
        });
        assert.equal(res.status, 'ok');
        assert.equal(res.blob, cpuBlob);
        assert.equal(res.gpuBroken, false);
        assert.deepEqual(calls, ['preload', 'remove:cpu']);
      } finally {
        clearTimeout(totalTimer);
      }
    }

    // 7) Preload throws a non-abort, non-network error: mark WebGPU broken and fall back to CPU in remaining time.
    {
      const calls: string[] = [];
      const totalController = new AbortController();
      const totalTimer = setTimeout(() => totalController.abort('timeout'), 500);
      try {
        const res = await runImglyInferenceWithPreload({
          inputBlob,
          preferredDevice: 'gpu',
          totalSignal: totalController.signal,
          gpuTimeoutMs: 200,
          preloadFn: async () => {
            calls.push('preload');
            throw new Error('Failed to create ONNX session');
          },
          removeFn: async (_blob, cfg) => {
            calls.push(`remove:${String(cfg.device)}`);
            assert.deepEqual(cfg.fetchArgs, { signal: totalController.signal });
            return cpuBlob;
          },
        });
        assert.equal(res.status, 'ok');
        assert.equal(res.blob, cpuBlob);
        assert.equal(res.gpuBroken, true);
        assert.deepEqual(calls, ['preload', 'remove:cpu']);
      } finally {
        clearTimeout(totalTimer);
      }
    }
  });
});

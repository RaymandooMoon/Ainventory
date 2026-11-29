import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cutoutStudioBackdropToRgba,
  parseStudioKeyHexToRgb,
  reconcileAiCutoutWithStudioBackdrop,
  resolvePreferredImglyDevice,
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
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { makeCutout, normalizedBox, pointInOutlines } from '../../server/garmentCutouts.js';

const box = [100, 100, 900, 900];
const diamond = [[100, 500], [500, 900], [900, 500], [500, 100]];
const rectangle = (left: number, right: number) => [[100, left], [100, right], [900, right], [900, left]];
const photo = sharp({ create: { width: 1000, height: 500, channels: 3, background: '#2070b0' } }).png().toBuffer();

async function pixels(cutout: Awaited<ReturnType<typeof makeCutout>>) {
  assert.ok(cutout);
  assert.match(cutout.image, /^data:image\/webp;base64,/);
  const decoded = sharp(Buffer.from(cutout.image.split(',')[1], 'base64'));
  assert.equal((await decoded.metadata()).format, 'webp');
  const { data, info: { width, height } } = await decoded.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixel = (x: number, y: number) => data.subarray((y * width + x) * 4, (y * width + x + 1) * 4);
  return { width, height, pixel };
}

describe('outfit cut-outs', () => {
  it('normalises y/x coordinates and refuses empty, reversed or off-photo boxes', async () => {
    assert.deepEqual(normalizedBox([50, 100, 750, 900]), { x: 0.1, y: 0.05, w: 0.8, h: 0.7 });
    for (const invalid of [[], [0, 0, 0, 200], [1, 2, 3, 1], [0, -1, 1000, 1000], [100, 0, 900, 1001], [0, 0, 800, NaN]]) {
      assert.equal(normalizedBox(invalid), null);
      assert.equal(await makeCutout(await photo, invalid, [diamond]), null);
    }
  });

  it('keeps original pixels, transparent margins and a feathered edge at 480 px', async () => {
    const cutout = await makeCutout(await photo, box, [[...diamond, diamond[0]]]);
    assert.equal(cutout?.kind, 'mask');
    const { width, height, pixel } = await pixels(cutout);
    assert.deepEqual([width, height], [480, 240]);
    assert.equal(pixel(0, 0)[3], 0);
    const center = pixel(240, 120);
    assert.equal(center[3], 255);
    assert.ok(Math.abs(center[2] - 176) < 5);
    assert.equal(pixel(12, 120)[3], 0);
    assert.ok(pixel(18, 120)[3] > 0 && pixel(18, 120)[3] < 255);
    assert.equal(pixel(25, 120)[3], 255);
  });

  it('preserves the gap between two pieces and tests taps against the visible pixels', async () => {
    const pieces = [rectangle(100, 300), rectangle(700, 900)];
    assert.equal(pointInOutlines({ x: 0.5, y: 0.5 }, pieces), false);
    assert.equal(pointInOutlines({ x: 0.8, y: 0.5 }, pieces), true);
    assert.equal(pointInOutlines({ x: 0.1, y: 0.5 }, pieces), true);
    const cutout = await makeCutout(await photo, box, pieces);
    assert.equal(cutout?.kind, 'mask');
    const { pixel } = await pixels(cutout);
    assert.equal(pixel(240, 120)[3], 0);
    assert.equal(pixel(70, 120)[3], 255);
    assert.equal(pixel(410, 120)[3], 255);
  });

  it('falls back to the whole rectangle for invalid contours, even if another piece is valid', async () => {
    const crossed = [[100, 100], [900, 900], [100, 900], [500, 100]];
    const outside = [[-1, 100], [900, 900], [100, 900]];
    for (const outlines of [[], [crossed], [outside], [diamond, outside], [diamond.slice(0, 2)], [[[0, 0], [1, 1], [2, 2]]]]) {
      assert.equal(pointInOutlines({ x: 0.5, y: 0.5 }, outlines), null);
      const cutout = await makeCutout(await photo, box, outlines);
      assert.equal(cutout?.kind, 'crop');
      const { pixel } = await pixels(cutout);
      assert.equal(pixel(0, 0)[3], 255);
    }
  });

  it('applies inclusive mask coverage limits and keeps tiny valid boxes', async () => {
    for (const [width, kind] of [[1, 'crop'], [199, 'crop'], [200, 'mask'], [784, 'mask'], [785, 'crop'], [800, 'crop']] as const) {
      const cutout = await makeCutout(await photo, box, [rectangle(100, 100 + width)]);
      assert.equal(cutout?.kind, kind);
    }
    assert.equal((await makeCutout(await photo, [0, 0, 1, 1], []))?.kind, 'crop');
  });

  it('counts only the mask area inside the box and rejects overlapping pieces', async () => {
    const narrowBox = [100, 100, 900, 500];
    assert.equal((await makeCutout(await photo, narrowBox, [rectangle(450, 700)]))?.kind, 'crop');
    assert.equal((await makeCutout(await photo, narrowBox, [rectangle(200, 540)]))?.kind, 'mask');
    assert.equal((await makeCutout(await photo, narrowBox, [rectangle(400, 700)]))?.kind, 'crop', 'mostly outside its box');
    assert.equal((await makeCutout(await photo, box, [rectangle(100, 350), rectangle(300, 500)]))?.kind, 'crop');
  });

  it('orients pixels before extracting the requested box', async () => {
    const left = await sharp({ create: { width: 100, height: 100, channels: 3, background: 'red' } }).png().toBuffer();
    const rotated = await sharp({ create: { width: 200, height: 100, channels: 3, background: 'blue' } })
      .composite([{ input: left, left: 0, top: 0 }]).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const { width, height, pixel } = await pixels(await makeCutout(rotated, [0, 0, 500, 1000], []));
    assert.deepEqual([width, height], [480, 480]);
    assert.ok(pixel(450, 240)[0] > 245);
    assert.ok(pixel(20, 240)[0] > 245);
  });
});

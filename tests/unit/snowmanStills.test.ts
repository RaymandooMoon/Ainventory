import assert from 'node:assert/strict';
import fs from 'node:fs';
import { it } from 'node:test';

const scene = fs.readFileSync('src/site/snow/snowScene.js', 'utf8');
const steps = [...scene.match(/const GROW_STEPS = \[([\s\S]*?)\n\];/)![1].matchAll(/\[([\d.]+), (\d+), (\d+)\]/g)]
  .map(m => m.slice(1).map(Number));

/** Width and height of a WebP with alpha (VP8X header). */
function size(file: string) {
  const b = fs.readFileSync(`src/site/snow/stills/${file}`);
  assert.equal(b.toString('latin1', 8, 16), 'WEBPVP8X');
  assert.ok(b[20] & 0x10, `${file} has no alpha`);
  return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
}

it('has one snowman cell for every growth step in both themes', () => {
  for (const theme of ['dark', 'light']) {
    assert.deepEqual(size(`snowman-${theme}.webp`), [269 * 3, 339]);
    assert.deepEqual(size(`snowman-${theme}-grow.webp`), [269 * (steps.length - 1), 339]);
  }
  assert.equal(steps.at(-1)![0], 3);
  for (let i = 1; i < steps.length; i++) {
    for (let k = 0; k < 3; k++) assert.ok(steps[i][k] > steps[i - 1][k], `step ${i}`);
  }
});

it('draws no snowman of its own beside the pictures', () => {
  assert.doesNotMatch(scene, /Snowman \(2D fallback, same character/);
  assert.match(scene, /drawSnowman\(g, manOpacity \* shown\)/);
});

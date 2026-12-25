import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spriteFramePaths } from '../../src/dev-hq/exec-slice/execCrewSprites.ts';
import { anchorGaitFrame } from '../../src/dev-hq/exec-slice/execWalk.ts';

const root = '/assets/dev-hq/exec-slice';
const paths = new Map(spriteFramePaths('anchor', root));

test('two complete eight-frame cycles share a canvas size and wrap at the same distance', () => {
  const images = new Set<string>();
  for (const carrying of [false, true]) {
    const frames = Array.from({ length: 8 }, (_, i) => anchorGaitFrame(i * 0.009, carrying, () => true));
    assert.equal(new Set(frames).size, 8);
    assert.equal(anchorGaitFrame(0.072, carrying, () => true), frames[0]);
    for (const key of frames) {
      assert.ok(key && key.includes(carrying ? 'carry' : 'walk'));
      const path = paths.get(key);
      assert.ok(path);
      const data = readFileSync('public' + path);
      assert.equal(data.toString('ascii', 8, 16), 'WEBPVP8X');
      assert.ok(data[20] & 0x10);
      assert.equal(data.readUIntLE(24, 3) + 1, 192);
      assert.equal(data.readUIntLE(27, 3) + 1, 322);
      images.add(data.toString('base64'));
    }
  }
  assert.equal(images.size, 16);
});

test('partial loads use the old pose set without mixing styles or dropping the laptop', () => {
  const ready = (key: string) => !key.endsWith('carry-5');
  assert.equal(anchorGaitFrame(0, true, ready), null);
  assert.ok(anchorGaitFrame(0, false, ready));
  assert.ok(paths.has('anchor-carry') && paths.has('anchor-walk-3'));
  for (const key of ['forge', 'mirror', 'pulse'] as const) {
    assert.ok(spriteFramePaths(key, root).every(([, url]) => !url.includes('sprites-v3')));
  }
});

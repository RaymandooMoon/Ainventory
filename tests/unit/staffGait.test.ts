import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CREW_SPRITE_KEYS } from '../../src/dev-hq/exec-slice/execCrewSprites.ts';
import { staffFrame, drawSpriteFrame } from '../../src/dev-hq/exec-slice/staffGait.ts';

test('every additional actor has a separate transparent four by four atlas', () => {
  const files = new Set<string>();
  for (const actor of ['mirror', 'forge', ...CREW_SPRITE_KEYS]) {
    const data = readFileSync('public/assets/dev-hq/exec-slice/gait-v1/' + actor + '.webp');
    assert.equal(data.toString('ascii', 8, 16), 'WEBPVP8X');
    assert.ok(data[20] & 0x10);
    assert.equal(data.readUIntLE(24, 3) + 1, 576);
    assert.equal(data.readUIntLE(27, 3) + 1, 960);
    files.add(data.toString('base64'));
  }
  assert.equal(files.size, 15);
});

test('body and shadow sample one cell at a time, preserving phase across laptop changes', () => {
  const image = { naturalWidth: 576, naturalHeight: 960 } as HTMLImageElement;
  const calls: unknown[][] = [];
  const ctx = { drawImage: (...args: unknown[]) => calls.push(args) } as unknown as CanvasRenderingContext2D;
  for (let i = 0; i < 16; i++) {
    const frame = staffFrame('mirror', (i % 8) * 0.009, i >= 8);
    drawSpriteFrame(ctx, image, frame, 1, 2, 3, 4);
    assert.deepEqual(calls[i], [image, (i % 4) * 144, Math.floor(i / 4) * 240, 144, 240, 1, 2, 3, 4]);
  }
  assert.equal(staffFrame('forge', 0.072, false), staffFrame('forge', 0, false));
  drawSpriteFrame(ctx, image, 'forge-type-1', 1, 2, 3, 4);
  assert.deepEqual(calls[16], [image, 1, 2, 3, 4]);
});

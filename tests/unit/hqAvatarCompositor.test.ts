// [UPM-HQ-02] Parts avatar PoC: every layer lands on the fixed rig, pixel-exact, for 20 random looks × 6 poses
import test from 'node:test';
import assert from 'node:assert/strict';
import { HQ_AVATAR_LAYERS, HQ_AVATAR_POSES, randomHqAppearance } from '../../src/hq/avatar/avatarCatalog.ts';
import {
  HQ_AVATAR_CELL,
  HQ_AVATAR_RIG,
  buildAvatarDrawPlan,
  avatarCacheKey,
  createAvatarCompositor,
} from '../../src/hq/avatar/avatarCompositor.ts';

function seededRandom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

test('[UPM-HQ-02] 20 random looks × 6 poses: zero misaligned layers, integer pixels, inside the cell', () => {
  const rand = seededRandom(20261210);
  let checked = 0;
  for (let i = 0; i < 20; i += 1) {
    const look = randomHqAppearance(rand);
    for (const pose of HQ_AVATAR_POSES) {
      const plan = buildAvatarDrawPlan(look, pose);
      assert.deepEqual(
        plan.map((step) => step.layer),
        HQ_AVATAR_LAYERS.filter((layer) => !(layer === 'accessory' && look.accessory === 'none')),
        'layers are drawn body → outfit → hair → accessory',
      );
      for (const step of plan) {
        const joint = HQ_AVATAR_RIG[pose][step.joint];
        assert.equal(step.x + step.anchor.x, joint.x, `${pose}/${step.layer} x`);
        assert.equal(step.y + step.anchor.y, joint.y, `${pose}/${step.layer} y`);
        assert.ok(Number.isInteger(step.x) && Number.isInteger(step.y), 'no sub-pixel blur');
        assert.ok(step.x >= 0 && step.y >= 0, 'inside the cell (top-left)');
        assert.ok(step.x + step.width <= HQ_AVATAR_CELL.width && step.y + step.height <= HQ_AVATAR_CELL.height, 'inside the cell (bottom-right)');
        checked += 1;
      }
    }
  }
  assert.ok(checked >= 20 * 6 * 3);
});

test('[UPM-HQ-02] unknown parts and poses are refused instead of drawn wrong', () => {
  const look = { body: 'skin-1', outfit: 'hoodie', hair: 'bob', accessory: 'none' };
  assert.throws(() => buildAvatarDrawPlan({ ...look, hair: 'mohawk' }, 'idle'), /APPEARANCE_UNKNOWN_HAIR/);
  assert.throws(() => buildAvatarDrawPlan(look, 'dance' as never), /AVATAR_UNKNOWN_POSE/);
});

test('[UPM-HQ-02] the compositor draws in plan order once per look and pose, then serves the cache', async () => {
  const drawn: string[] = [];
  let surfaces = 0;
  const compositor = createAvatarCompositor({
    loadPart: async (src) => ({ src }),
    createSurface: () => {
      surfaces += 1;
      return {
        drawImage: (img: { src: string }, x: number, y: number) => drawn.push(`${img.src}@${x},${y}`),
        toResult: () => `surface-${surfaces}`,
      };
    },
  });
  const look = { body: 'skin-3', outfit: 'blazer', hair: 'curly', accessory: 'glasses' };
  const first = await compositor.compose(look, 'typing');
  const again = await compositor.compose({ ...look }, 'typing');
  assert.equal(first, again);
  assert.equal(surfaces, 1);
  assert.equal(drawn.length, 4);
  assert.match(drawn[0], /body\/skin-3\/typing/);
  assert.match(drawn[3], /accessory\/glasses\/typing/);
  assert.equal(avatarCacheKey(look, 'typing'), 'skin-3|blazer|curly|glasses|typing');
  assert.notEqual(await compositor.compose(look, 'idle'), first);
});

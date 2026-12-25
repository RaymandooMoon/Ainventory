// [UPM-HQ-04] Mooncrew pixel avatars (D8): catalog parts drawn as 32×48 layers
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { composePixelAvatar, pixelAvatarLayers, toPixelLook, DEFAULT_PIXEL_LOOK } from '../../src/hq/avatar/pixelAvatar.ts';
import { layerToRows, layerToRgba, PIXEL_ANCHOR, PIXEL_H, PIXEL_INK, PIXEL_W } from '../../src/hq/avatar/pixelCanvas.ts';
import { HQ_AVATAR_POSES, listHqAvatarParts } from '../../src/hq/avatar/avatarCatalog.ts';
import type { HqAppearance } from '../../src/hq/avatar/avatarCatalog.ts';
import { PIXEL_OUTFIT_IDS } from '../../src/hq/avatar/pixelOutfits.ts';
import { PIXEL_HAIR_IDS } from '../../src/hq/avatar/pixelHair.ts';
import { PIXEL_ACCESSORY_IDS } from '../../src/hq/avatar/pixelAccessory.ts';
import { PIXEL_SKINS } from '../../src/hq/avatar/pixelBody.ts';

const LOOK: HqAppearance = { body: 'skin-1', outfit: 'blazer', hair: 'bun', accessory: 'glasses' };
const opaque = (rows: string[]) => rows.join('').replace(/\./g, '').length;

describe('pixel avatar parts', () => {
  it('draws every catalog part, and nothing outside the catalog', () => {
    assert.deepEqual([...Object.keys(PIXEL_SKINS)].sort(), [...listHqAvatarParts('body')].sort());
    assert.deepEqual([...PIXEL_OUTFIT_IDS].sort(), [...listHqAvatarParts('outfit')].sort());
    assert.deepEqual([...PIXEL_HAIR_IDS].sort(), [...listHqAvatarParts('hair')].sort());
    assert.deepEqual([...PIXEL_ACCESSORY_IDS].sort(), [...listHqAvatarParts('accessory')].sort());
  });

  it('renders each outfit, hair and accessory in every pose', () => {
    for (const pose of HQ_AVATAR_POSES) {
      for (const outfit of PIXEL_OUTFIT_IDS) {
        const layers = pixelAvatarLayers({ ...LOOK, outfit }, pose);
        assert.ok(opaque(layerToRows(layers[2].layer)) > 40, `${outfit} in ${pose}`);
      }
      for (const hair of PIXEL_HAIR_IDS) {
        assert.ok(opaque(layerToRows(pixelAvatarLayers({ ...LOOK, hair }, pose)[3].layer)) > 20, `${hair} in ${pose}`);
      }
    }
  });
});

describe('composePixelAvatar', () => {
  it('stacks shadow, body, outfit, hair, accessory, prop and bubble in that order', () => {
    assert.deepEqual(pixelAvatarLayers(LOOK, 'idle').map((l) => l.name), ['shadow', 'body', 'outfit', 'hair', 'accessory', 'prop', 'bubble']);
  });

  it('stands on the anchor: shadow on row 46, feet outlined just above, nothing below', () => {
    for (const pose of HQ_AVATAR_POSES) {
      const rows = layerToRows(composePixelAvatar(LOOK, pose));
      assert.equal(rows[PIXEL_ANCHOR.y + 1], '.'.repeat(PIXEL_W), pose);
      assert.ok(rows[PIXEL_ANCHOR.y].includes('o'), `${pose} shadow`);
      assert.ok(rows[PIXEL_ANCHOR.y - 1].includes('#') || rows[PIXEL_ANCHOR.y - 2].includes('#'), `${pose} feet`);
    }
  });

  it('outlines the figure in 1px ink: the top pixel of every column is ink', () => {
    const rows = layerToRows(composePixelAvatar(LOOK, 'idle')).slice(0, 44);
    for (let x = 0; x < PIXEL_W; x += 1) {
      const top = rows.map((r) => r[x]).find((c) => c !== '.');
      if (top) assert.equal(top, '#', `column ${x}`);
    }
  });

  it('is left-right symmetric in idle with a symmetric look', () => {
    const rows = layerToRows(pixelAvatarLayers({ body: 'skin-2', outfit: 'turtleneck', hair: 'buzz', accessory: 'none' }, 'idle')[1].layer);
    rows.slice(0, 34).forEach((row, y) => {
      const silhouette = row.replace(/o/g, 'x').replace(/#/g, 'x');
      assert.equal(silhouette, [...silhouette].reverse().join(''), `row ${y}`);
    });
  });

  it('shows the alert bubble only when asked, and changes the face on reaction', () => {
    const plain = composePixelAvatar(LOOK, 'idle');
    const alert = composePixelAvatar(LOOK, 'idle', { bubble: 'alert' });
    assert.notDeepEqual(plain.slice(0, PIXEL_W * 8), alert.slice(0, PIXEL_W * 8));
    assert.notDeepEqual(plain, composePixelAvatar(LOOK, 'idle', { face: 'happy' }));
  });

  it('is deterministic and produces 32×48 RGBA bytes', () => {
    assert.deepEqual(composePixelAvatar(LOOK, 'walk'), composePixelAvatar(LOOK, 'walk'));
    assert.equal(layerToRgba(composePixelAvatar(LOOK, 'walk')).length, PIXEL_W * PIXEL_H * 4);
    assert.equal(PIXEL_INK, '#2B2D5C');
  });

  it('fills a missing or partial look with the default', () => {
    assert.deepEqual(toPixelLook(null), DEFAULT_PIXEL_LOOK);
    assert.deepEqual(toPixelLook({ hair: 'afro' }), { ...DEFAULT_PIXEL_LOOK, hair: 'afro' });
    assert.equal(toPixelLook({ outfit: 'shirt-tie' }).outfit, 'flannel');
  });
});

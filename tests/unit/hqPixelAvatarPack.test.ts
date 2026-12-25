// [UPM-HQ-04] Deterministic v1 pixel avatar data pack (inspired by muse-gadget-sdk avatar_pixel)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { composePixelAvatar } from '../../src/hq/avatar/pixelAvatar.ts';
import { layerToRgba, PIXEL_H, PIXEL_W } from '../../src/hq/avatar/pixelCanvas.ts';
import {
  PIXEL_PACK_CHUNK_BYTES,
  PIXEL_PACK_MAX_BYTES,
  buildPixelAvatarPack,
  chunkPixelAvatarPack,
  decodePixelAvatarPackToRgba,
  validatePixelAvatarPack,
} from '../../src/hq/avatar/pixelAvatarPack.ts';
import type { HqAppearance } from '../../src/hq/avatar/avatarCatalog.ts';

const LOOK: HqAppearance = { body: 'skin-2', outfit: 'hoodie', hair: 'bob', accessory: 'glasses' };

describe('pixel avatar data pack v1', () => {
  it('round-trips a composed 32x48 avatar with exact RGBA and independent A8 alpha fidelity', () => {
    const layer = composePixelAvatar(LOOK, 'charm_happy');
    const pack = buildPixelAvatarPack(layer, 'ws-1:agent-1');
    const check = validatePixelAvatarPack(pack, {
      expectedOwnerId: 'ws-1:agent-1',
      expectedContentKey: pack.contentKey,
    });
    assert.equal(check.ok, true);
    if (check.ok) {
      assert.ok(check.byteLength > 0 && check.byteLength <= PIXEL_PACK_MAX_BYTES);
    }
    assert.deepEqual(decodePixelAvatarPackToRgba(pack), layerToRgba(layer));
  });

  it('produces deterministic content keys for identical art and changes key on expression change', () => {
    const p1 = buildPixelAvatarPack(composePixelAvatar(LOOK, 'idle'), 'owner-a');
    const p2 = buildPixelAvatarPack(composePixelAvatar(LOOK, 'idle'), 'owner-a');
    const p3 = buildPixelAvatarPack(composePixelAvatar(LOOK, 'idle', { face: 'happy' }), 'owner-a');
    assert.equal(p1.contentKey, p2.contentKey);
    assert.equal(p1.crc32, p2.crc32);
    assert.notEqual(p1.contentKey, p3.contentKey);
  });

  it('fails closed on CRC mismatch, owner mismatch, contentKey mismatch, and oversized or corrupt packs', () => {
    const pack = buildPixelAvatarPack(composePixelAvatar(LOOK, 'idle'), 'owner-a');
    assert.equal(validatePixelAvatarPack({ ...pack, crc32: pack.crc32 ^ 1 }).ok, false);
    assert.equal(validatePixelAvatarPack(pack, { expectedOwnerId: 'owner-b' }).ok, false);
    assert.equal(validatePixelAvatarPack(pack, { expectedContentKey: 'px1-0000000000000000' }).ok, false);
    assert.equal(validatePixelAvatarPack({ ...pack, version: 99 }).ok, false);
    assert.equal(validatePixelAvatarPack({ ...pack, width: 512 }).ok, false);
    assert.equal(validatePixelAvatarPack({ ...pack, alphaBase64: 'AA==' }).ok, false);
    assert.equal(validatePixelAvatarPack(null).ok, false);
    assert.equal(validatePixelAvatarPack({ ...pack, paletteRgb565: [0], paletteHex: ['#FFFFFF'], indicesBase64: Buffer.alloc(PIXEL_W * PIXEL_H, 2).toString('base64') }).ok, false);
  });

  it('chunks pack bytes cleanly within the 600-byte transport bound and reassembles identically', () => {
    const pack = buildPixelAvatarPack(composePixelAvatar(LOOK, 'laptop'), 'ws-1:agent-2');
    const chunks = chunkPixelAvatarPack(pack);
    assert.ok(chunks.length >= 1);
    for (let i = 0; i < chunks.length; i += 1) {
      assert.equal(chunks[i].index, i);
      assert.equal(chunks[i].total, chunks.length);
      assert.equal(chunks[i].contentKey, pack.contentKey);
      const rawChunk = Buffer.from(chunks[i].dataBase64, 'base64');
      assert.ok(rawChunk.length <= PIXEL_PACK_CHUNK_BYTES);
    }
    const rebuilt = JSON.parse(
      Buffer.concat(chunks.map((c) => Buffer.from(c.dataBase64, 'base64'))).toString('utf8')
    );
    assert.deepEqual(rebuilt, pack);
  });
});

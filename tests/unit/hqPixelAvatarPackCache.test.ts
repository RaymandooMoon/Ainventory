// [UPM-HQ-04] Bounded, fail-closed offline cache for PixelAvatarPackV1
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { composePixelAvatar, toPixelLook } from '../../src/hq/avatar/pixelAvatar.ts';
import { buildPixelAvatarPack } from '../../src/hq/avatar/pixelAvatarPack.ts';
import {
  clearPixelAvatarPackCache,
  readCachedPixelAvatarPack,
  writeCachedPixelAvatarPack,
} from '../../src/hq/avatar/pixelAvatarPackCache.ts';

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    key(i: number) {
      return [...map.keys()][i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
  };
}

describe('pixelAvatarPackCache', () => {
  beforeEach(() => {
    clearPixelAvatarPackCache();
  });

  it('stores and retrieves validated packs across memory and Storage', () => {
    const storage = makeMemoryStorage();
    const look = toPixelLook({ body: 'skin-2', outfit: 'blazer', hair: 'bob', accessory: 'glasses' });
    const pack = buildPixelAvatarPack(composePixelAvatar(look, 'idle'), 'ws1:claire');
    const saved = writeCachedPixelAvatarPack({ ownerId: 'ws1:claire', lookKey: 'blazer', pose: 'idle', pack, storage });
    assert.equal(saved.ok, true);
    assert.ok(saved.byteLength > 0);

    // Clear in-memory LRU only via fresh read from storage after removing memory entry indirectly:
    clearPixelAvatarPackCache(null);
    const hit = readCachedPixelAvatarPack({ ownerId: 'ws1:claire', lookKey: 'blazer', pose: 'idle', storage });
    assert.equal(hit?.pack.contentKey, pack.contentKey);
  });

  it('evicts corrupted entries and rejects owner mismatch', () => {
    const storage = makeMemoryStorage();
    const look = toPixelLook(null);
    const pack = buildPixelAvatarPack(composePixelAvatar(look, 'laptop'), 'ws1:scout');
    assert.equal(
      writeCachedPixelAvatarPack({ ownerId: 'ws2:intruder', lookKey: 'default', pose: 'laptop', pack, storage }).ok,
      false
    );

    storage.setItem('hq_pxpack_v1:ws1:scout|laptop|default', JSON.stringify({ ...pack, crc32: 123 }));
    const hit = readCachedPixelAvatarPack({ ownerId: 'ws1:scout', lookKey: 'default', pose: 'laptop', storage });
    assert.equal(hit, null);
    assert.equal(storage.getItem('hq_pxpack_v1:ws1:scout|laptop|default'), null);
  });
});

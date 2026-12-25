// [UPM-HQ-02] Parts-avatar catalog shape (4 skins, 8 outfits, 8 hair, 6 accessories) and appearance validation
import test from 'node:test';
import assert from 'node:assert/strict';
import { HQ_AVATAR_CATALOG, HQ_AVATAR_LAYERS, describeHqAvatarCatalogForAi, validateHqAppearance, normalizeHqPartId } from '../../src/shared/hqAvatarCatalog.js';

test('[UPM-HQ-02] catalog matches the masterplan part counts with unique ids and KR/EN labels', () => {
  const counts = Object.fromEntries(HQ_AVATAR_LAYERS.map((l) => [l, HQ_AVATAR_CATALOG[l].length]));
  assert.deepEqual(counts, { body: 4, outfit: 8, hair: 8, accessory: 6 });
  for (const layer of HQ_AVATAR_LAYERS) {
    const ids = HQ_AVATAR_CATALOG[layer].map((p: { id: string }) => p.id);
    assert.equal(new Set(ids).size, ids.length, layer);
    for (const p of HQ_AVATAR_CATALOG[layer]) {
      assert.ok(p.label.en && p.label.ko, `${layer}/${p.id} needs both labels`);
      assert.ok(p.tags.length > 0);
    }
  }
});

test('[UPM-HQ-02] validateHqAppearance accepts exactly one known id per layer and drops extra keys', () => {
  const ok = validateHqAppearance({ body: 'skin-1', outfit: 'blazer', hair: 'bob', accessory: 'none', hat: 'crown' });
  assert.deepEqual(ok, { ok: true, appearance: { body: 'skin-1', outfit: 'blazer', hair: 'bob', accessory: 'none' } });
  assert.deepEqual(validateHqAppearance(null), { ok: false, error: 'APPEARANCE_REQUIRED' });
  assert.deepEqual(validateHqAppearance([]), { ok: false, error: 'APPEARANCE_REQUIRED' });
  assert.deepEqual(validateHqAppearance({ body: 'skin-1', outfit: 'blazer', hair: 'bob' }), { ok: false, error: 'APPEARANCE_UNKNOWN_ACCESSORY' });
});

test('[UPM-HQ-02] the AI-facing catalog lists ids, English labels and tags only', () => {
  const ai = describeHqAvatarCatalogForAi();
  assert.deepEqual(Object.keys(ai), [...HQ_AVATAR_LAYERS]);
  assert.deepEqual(Object.keys(ai.outfit[0]).sort(), ['id', 'label', 'tags']);
});

test('[UPM-HQ-02] renamed outfits (D8, 12/17) still validate and come back with the new id', () => {
  const verdict = validateHqAppearance({ body: 'skin-1', outfit: 'knit', hair: 'bob', accessory: 'none' }) as { ok: boolean; appearance?: Record<string, string> };
  assert.equal(verdict.ok, true);
  assert.equal(verdict.appearance?.outfit, 'cardigan');
  assert.equal(normalizeHqPartId('outfit', 'overalls'), 'apron');
  assert.equal(normalizeHqPartId('outfit', 'track-jacket'), 'varsity');
  assert.equal(normalizeHqPartId('outfit', 'shirt-tie'), 'flannel');
  assert.equal(normalizeHqPartId('hair', 'bob'), 'bob');
});

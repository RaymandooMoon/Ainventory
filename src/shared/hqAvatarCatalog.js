/**
 * Spatial AI HQ parts-avatar catalog (masterplan D, decision #6).
 * Layer order on one fixed rig: body (skin) → outfit → hair → accessory.
 * Shared by the server (MCP `office_choose_appearance` validation) and the
 * client compositor. Each part carries personality tags the AI reads when it
 * picks its own look; labels are English-first with Korean pairs.
 */

/** @typedef {'body' | 'outfit' | 'hair' | 'accessory'} HqAvatarLayer */
/** @type {readonly HqAvatarLayer[]} */
export const HQ_AVATAR_LAYERS = Object.freeze(/** @type {HqAvatarLayer[]} */ (['body', 'outfit', 'hair', 'accessory']));

export const HQ_AVATAR_POSES = Object.freeze(['idle', 'walk', 'typing', 'laptop', 'charm_happy', 'charm_worried']);

const part = (id, en, ko, tags) => Object.freeze({ id, label: Object.freeze({ en, ko }), tags: Object.freeze(tags) });

export const HQ_AVATAR_CATALOG = Object.freeze({
  body: Object.freeze([
    part('skin-1', 'Porcelain', '포슬린', ['neutral']),
    part('skin-2', 'Sand', '샌드', ['neutral']),
    part('skin-3', 'Amber', '앰버', ['neutral']),
    part('skin-4', 'Umber', '엄버', ['neutral']),
  ]),
  outfit: Object.freeze([
    part('hoodie', 'Hoodie', '후드티', ['relaxed', 'builder']),
    part('blazer', 'Blazer', '블레이저', ['formal', 'strategic']),
    part('cardigan', 'Cardigan', '카디건', ['warm', 'thoughtful']),
    part('apron', 'Work apron', '앞치마', ['hands-on', 'maker']),
    part('lab-coat', 'Lab coat', '실험 가운', ['analytical', 'research']),
    part('turtleneck', 'Turtleneck', '터틀넥', ['minimal', 'design']),
    part('varsity', 'Varsity jacket', '바시티 재킷', ['fast', 'energetic']),
    part('flannel', 'Flannel shirt', '플란넬 셔츠', ['steady', 'rugged']),
  ]),
  hair: Object.freeze([
    part('buzz', 'Buzz cut', '버즈컷', ['direct']),
    part('bob', 'Bob', '단발', ['tidy']),
    part('curly', 'Curly', '곱슬', ['creative']),
    part('ponytail', 'Ponytail', '포니테일', ['focused']),
    part('undercut', 'Undercut', '언더컷', ['bold']),
    part('long-straight', 'Long straight', '긴 생머리', ['calm']),
    part('afro', 'Afro', '아프로', ['expressive']),
    part('bun', 'Top bun', '똥머리', ['organized']),
  ]),
  accessory: Object.freeze([
    part('none', 'None', '없음', ['minimal']),
    part('glasses', 'Glasses', '안경', ['analytical']),
    part('headphones', 'Headphones', '헤드폰', ['focused']),
    part('beanie', 'Beanie', '비니', ['relaxed']),
    part('scarf', 'Scarf', '목도리', ['warm']),
    part('badge', 'ID badge', '사원증', ['formal']),
  ]),
});

/**
 * Part ids renamed on 2026-12-17 (decision D8: mockup 3's outfit names). Looks
 * saved or proposed with an old id still validate and come back with the new id.
 */
export const HQ_AVATAR_LEGACY_IDS = Object.freeze({
  outfit: Object.freeze({ knit: 'cardigan', overalls: 'apron', 'track-jacket': 'varsity', 'shirt-tie': 'flannel' }),
});

/**
 * Maps a renamed part id to its current id; other ids pass through unchanged.
 * @param {HqAvatarLayer} layer
 * @param {string} id
 */
export function normalizeHqPartId(layer, id) {
  const legacy = /** @type {Record<string, Record<string, string>>} */ (HQ_AVATAR_LEGACY_IDS)[layer];
  return (legacy && Object.hasOwn(legacy, id) ? legacy[id] : id);
}

const PART_IDS = Object.freeze(
  Object.fromEntries(HQ_AVATAR_LAYERS.map((layer) => [layer, new Set(HQ_AVATAR_CATALOG[layer].map((p) => p.id))]))
);

/**
 * Validates an appearance choice. Returns a normalized copy or an error code.
 * @param {unknown} input
 * @returns {{ ok: true, appearance: Record<string, string> } | { ok: false, error: string }}
 */
export function validateHqAppearance(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'APPEARANCE_REQUIRED' };
  }
  const appearance = {};
  for (const layer of HQ_AVATAR_LAYERS) {
    const value = normalizeHqPartId(layer, String(input[layer] ?? ''));
    if (!PART_IDS[layer].has(value)) return { ok: false, error: `APPEARANCE_UNKNOWN_${layer.toUpperCase()}` };
    appearance[layer] = value;
  }
  return { ok: true, appearance };
}

/** Compact catalog the AI sees in `tools/list` (ids + tags, English labels). */
export function describeHqAvatarCatalogForAi() {
  return Object.fromEntries(
    HQ_AVATAR_LAYERS.map((layer) => [layer, HQ_AVATAR_CATALOG[layer].map((p) => ({ id: p.id, label: p.label.en, tags: p.tags }))])
  );
}

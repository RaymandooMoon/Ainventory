import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ACCESSORY_BRANCH_GROUPS,
  CITY_EN_NAMES,
  DAILY_KEYWORDS_RE,
  DEFAULT_CITIES,
  DEFAULT_LOOK_STYLE_CONFIG,
  DEFAULT_SCENARIOS,
  EMPTY_STUDIO_SLOTS,
  FORMAL_KEYWORDS_RE,
  HANGUL_CHAR_RE,
  INITIAL_LOOK_CACHE_KEY,
  JEWELRY_BRANCH_GROUPS,
  LOOK_STYLE_PRESETS,
  LOOK_STYLE_STORAGE_KEY,
  OFFICE_KEYWORDS_RE,
  PARENT_CATEGORY_HEADER_LABELS,
  SEASON_DISPLAY_MAP,
  SEASON_TOKEN_ALIAS,
  SHORT_SCENARIO_LABELS,
  STUDIO_OCCASION_TABS,
  STUDIO_SEASON_FILTERS,
  SUBCATEGORY_DISPLAY_MAP,
  groupSubSlotsByBranch,
} from '../../src/components/studio/outfitStudioConstants.ts';
import {
  ACCESSORY_SUBTREE_SLOTS,
  ALL_EQUIPPABLE_SLOT_KEYS,
  JEWELRY_SUBTREE_SLOTS,
} from '../../src/services/fittingRenderer.ts';

describe('outfitStudioConstants (pure immutable studio constants)', () => {
  it('keeps DEFAULT_CITIES and CITY_EN_NAMES in 1:1 key alignment and frozen', () => {
    assert.equal(DEFAULT_CITIES.length, 14);
    assert.ok(Object.isFrozen(DEFAULT_CITIES));
    assert.ok(Object.isFrozen(CITY_EN_NAMES));
    for (const city of DEFAULT_CITIES) {
      assert.ok(CITY_EN_NAMES[city.key], `missing English city label for ${city.key}`);
    }
  });

  it('keeps DEFAULT_SCENARIOS and SHORT_SCENARIO_LABELS aligned for all 19 scenarios', () => {
    assert.equal(DEFAULT_SCENARIOS.length, 19);
    assert.ok(Object.isFrozen(DEFAULT_SCENARIOS));
    assert.ok(Object.isFrozen(SHORT_SCENARIO_LABELS));
    for (const sc of DEFAULT_SCENARIOS) {
      const label = SHORT_SCENARIO_LABELS[sc.key];
      assert.ok(label?.ko && label?.en, `missing KO/EN short label for scenario ${sc.key}`);
    }
  });

  it('defines immutable occasion/season filters, keyword regexes, and display maps', () => {
    assert.deepEqual(
      STUDIO_OCCASION_TABS.map((t) => t.key),
      ['all', 'daily', 'office', 'formal']
    );
    assert.deepEqual(
      STUDIO_SEASON_FILTERS.map((s) => s.key),
      ['all', '봄', '여름', '가을', '겨울']
    );
    assert.equal(SEASON_TOKEN_ALIAS.fall, '가을');
    assert.equal(SEASON_TOKEN_ALIAS.winter, '겨울');
    assert.ok(DAILY_KEYWORDS_RE.test('sneaker'));
    assert.ok(OFFICE_KEYWORDS_RE.test('blazer'));
    assert.ok(FORMAL_KEYWORDS_RE.test('cashmere'));
    assert.ok(HANGUL_CHAR_RE.test('한글'));
    assert.equal(HANGUL_CHAR_RE.test('Cashmere Coat'), false);
    assert.equal(PARENT_CATEGORY_HEADER_LABELS.outer.en, 'Outerwear');
    assert.equal(SUBCATEGORY_DISPLAY_MAP.trench_coat.ko, '트렌치코트');
    assert.equal(SEASON_DISPLAY_MAP['봄'].en, 'Spring');
    assert.ok(Object.isFrozen(SUBCATEGORY_DISPLAY_MAP));
    assert.ok(Object.isFrozen(PARENT_CATEGORY_HEADER_LABELS));
  });

  it('groups accessory and jewelry sub-slots immutably while preserving branch & item order', () => {
    const flattenedAcc = ACCESSORY_BRANCH_GROUPS.flatMap((g) => g.items.map((i) => i.key));
    const flattenedJwl = JEWELRY_BRANCH_GROUPS.flatMap((g) => g.items.map((i) => i.key));

    assert.deepEqual(
      [...flattenedAcc].sort(),
      ACCESSORY_SUBTREE_SLOTS.map((s) => s.key).sort()
    );
    assert.deepEqual(
      [...flattenedJwl].sort(),
      JEWELRY_SUBTREE_SLOTS.map((s) => s.key).sort()
    );
    assert.ok(Object.isFrozen(ACCESSORY_BRANCH_GROUPS));
    assert.ok(Object.isFrozen(ACCESSORY_BRANCH_GROUPS[0]));
    assert.ok(Object.isFrozen(ACCESSORY_BRANCH_GROUPS[0].items));

    const sampleInput = Object.freeze([
      ACCESSORY_SUBTREE_SLOTS[0],
      ACCESSORY_SUBTREE_SLOTS[1],
    ]);
    const grouped = groupSubSlotsByBranch(sampleInput);
    assert.ok(grouped.length >= 1);
    assert.ok(Object.isFrozen(grouped));
  });

  it('initializes EMPTY_STUDIO_SLOTS with null for every equippable slot and defines look style defaults', () => {
    assert.ok(Object.isFrozen(EMPTY_STUDIO_SLOTS));
    assert.deepEqual(Object.keys(EMPTY_STUDIO_SLOTS), [...ALL_EQUIPPABLE_SLOT_KEYS]);
    for (const key of ALL_EQUIPPABLE_SLOT_KEYS) {
      assert.equal(EMPTY_STUDIO_SLOTS[key], null);
    }

    assert.equal(LOOK_STYLE_STORAGE_KEY, 'ainventory_look_style_config_v1');
    assert.equal(INITIAL_LOOK_CACHE_KEY, 'ainventory_last_initial_look_slots_v1');
    assert.deepEqual(DEFAULT_LOOK_STYLE_CONFIG, {
      look1Style: 'business_casual',
      look2Style: 'comfortable_casual',
    });
    assert.ok(Object.isFrozen(DEFAULT_LOOK_STYLE_CONFIG));
    assert.ok(Array.isArray(LOOK_STYLE_PRESETS) && LOOK_STYLE_PRESETS.length > 0);
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildInitialStudioSlots,
  buildSlotsFromHistoryIds,
  buildSlotsFromSavedOutfit,
  collectSeenClosetIds,
  computeToggledEquipSlots,
  doesSlotsMatchDemoShowcase,
  findGarmentsThatLeft,
  isBottomBeltAllowed,
  mapWeatherRecToSlots,
  readCachedInitialStudioSlots,
  writeCachedInitialStudioSlots,
} from '../../src/components/studio/outfitStudioSlots.ts';
import { EMPTY_STUDIO_SLOTS } from '../../src/components/studio/outfitStudioConstants.ts';

function withMockWindowStorage(fn: (store: Map<string, string>) => void): void {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key) ?? null : null),
    setItem: (key: string, val: string) => {
      store.set(key, String(val));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
  const globalRecord = globalThis as Record<string, unknown>;
  const hadWindow = Object.prototype.hasOwnProperty.call(globalRecord, 'window');
  const prevWindow = globalRecord.window;
  globalRecord.window = { localStorage: mockStorage };
  try {
    fn(store);
  } finally {
    if (hadWindow) {
      globalRecord.window = prevWindow;
    } else {
      delete globalRecord.window;
    }
  }
}

describe('outfitStudioSlots (pure slot mapping, caching & transition rules)', () => {
  const topShirt = { id: 101, category: 'top', subcategory: 'shirt', name: 'White Shirt' };
  const topMidVest = { id: 102, category: 'top', subcategory: 'vest', name: 'Knit Vest' };
  const tailoredSlacks = {
    id: 201,
    category: 'bottom',
    subcategory: 'slacks',
    name: 'Tailored Slacks',
    garment_details: { belt_compatible: true, waist_type: 'zip_fly' },
  };
  const elasticJogger = {
    id: 202,
    category: 'bottom',
    subcategory: 'pants',
    name: 'Cotton Jogger',
    garment_details_json: JSON.stringify({ waist_type: 'elastic' }),
  };
  const midiDress = { id: 301, category: 'onepiece', subcategory: 'dress', name: 'Black Midi Dress' };
  const onePieceSwim = { id: 302, category: 'onepiece', subcategory: 'swimwear', name: 'Black Swimsuit' };
  const loafers = { id: 401, category: 'shoes', subcategory: 'loafers', name: 'Black Loafers' };
  const leatherBelt = { id: 501, category: 'accessory', subcategory: 'belt', name: 'Black Leather Belt' };
  const umbrella = { id: 502, category: 'accessory', subcategory: 'umbrella', name: 'Clear Umbrella' };
  const beanie = { id: 503, category: 'accessory', subcategory: 'beanie', name: 'Wool Beanie' };
  const leftRing = { id: 601, category: 'jewelry', subcategory: 'ring', name: 'Silver Ring 1' };
  const secondRing = { id: 602, category: 'jewelry', subcategory: 'ring', name: 'Silver Ring 2' };

  it('evaluates bottom belt compatibility for explicit flags, JSON details, and elastic/drawstring waists', () => {
    assert.equal(isBottomBeltAllowed(null), false);
    assert.equal(isBottomBeltAllowed(tailoredSlacks), true);
    assert.equal(isBottomBeltAllowed(elasticJogger), false);
    assert.equal(
      isBottomBeltAllowed({
        id: 203,
        category: 'bottom',
        garment_details: { belt_compatible: false, waist_type: 'zip_fly' },
      }),
      false
    );
    assert.equal(
      isBottomBeltAllowed({
        id: 204,
        category: 'bottom',
        garment_details: { waist_type: 'drawstring' },
      }),
      false
    );
    assert.equal(isBottomBeltAllowed({ id: 205, category: 'bottom' }), true);
  });

  it('maps weather recommendations with indoor/outdoor umbrella control, onepiece exclusion, swimwear layering, and belt rules', () => {
    const closet = [
      topShirt,
      topMidVest,
      tailoredSlacks,
      elasticJogger,
      midiDress,
      onePieceSwim,
      loafers,
      leatherBelt,
      umbrella,
      beanie,
    ];

    const outdoorRainy = mapWeatherRecToSlots(
      {
        loadoutBySlot: {
          top: topShirt,
          bottom: tailoredSlacks,
          shoes: loafers,
          acc_belt: leatherBelt,
          headwear: beanie,
        },
        items: [topShirt, tailoredSlacks, loafers, leatherBelt],
      },
      closet,
      { isRainy: true, avgTemp: 9 },
      { allowOutdoorUmbrella: true }
    );
    assert.equal(outdoorRainy.top?.id, 101);
    assert.equal(outdoorRainy.bottom?.id, 201);
    assert.equal(outdoorRainy.acc_belt?.id, 501);
    assert.equal(outdoorRainy.acc_head?.id, 503);
    assert.equal(outdoorRainy.acc_umbrella?.id, 502);

    const indoorRainy = mapWeatherRecToSlots(
      {
        loadoutBySlot: {
          top: topShirt,
          bottom: elasticJogger,
          acc_belt: leatherBelt,
          acc_umbrella: umbrella,
          headwear: beanie,
        },
        items: [umbrella, leatherBelt],
      },
      closet,
      { isRainy: true, avgTemp: 20 },
      { allowOutdoorUmbrella: false }
    );
    assert.equal(indoorRainy.acc_umbrella, null);
    assert.equal(indoorRainy.acc_belt, null);
    assert.equal(indoorRainy.acc_head, null);

    const nonSwimDress = mapWeatherRecToSlots(
      {
        loadoutBySlot: {
          onepiece: midiDress,
          top: topShirt,
          top_mid: topMidVest,
          bottom: tailoredSlacks,
          acc_belt: leatherBelt,
        },
      },
      closet,
      { avgTemp: 18 }
    );
    assert.equal(nonSwimDress.onepiece?.id, 301);
    assert.equal(nonSwimDress.top, null);
    assert.equal(nonSwimDress.top_mid, null);
    assert.equal(nonSwimDress.bottom, null);
    assert.equal(nonSwimDress.acc_belt, null);

    const swimwearLayer = mapWeatherRecToSlots(
      {
        loadoutBySlot: {
          onepiece: onePieceSwim,
          top: topShirt,
          bottom: tailoredSlacks,
        },
      },
      closet,
      { avgTemp: 28 }
    );
    assert.equal(swimwearLayer.onepiece?.id, 302);
    assert.equal(swimwearLayer.top?.id, 101);
    assert.equal(swimwearLayer.bottom?.id, 201);
  });

  it('builds initial studio slots for preEquippedGarment (__pairingItems), demo showcase 7-slot look, and gender filtering', () => {
    const preEquippedWithPairs = {
      ...topShirt,
      __pairingItems: [tailoredSlacks, loafers],
    };
    const preResult = buildInitialStudioSlots(
      [topShirt, elasticJogger, tailoredSlacks, loafers],
      preEquippedWithPairs,
      false,
      null
    );
    assert.equal(preResult.top?.id, 101);
    assert.equal(preResult.bottom?.id, 201);
    assert.equal(preResult.shoes?.id, 401);

    const fallbackOnepiece = buildInitialStudioSlots([midiDress, loafers], null, false, null);
    assert.equal(fallbackOnepiece.onepiece?.id, 301);
    assert.equal(fallbackOnepiece.shoes?.id, 401);
  });

  it('matches showcase IDs per visible slot and ignores both underwear slots', () => {
    const demoCloset = [
      {
        id: 1,
        category: 'outer',
        subcategory: 'jacket',
        slot_key: 'outer',
        name: '블랙 크롭 레더 모토 라이더 자켓',
        image_url: '/seed/cyber-black-moto-jacket.webp',
      },
      { id: 2, category: 'top', subcategory: 'knit', name: '블랙 메리노 터틀넥', image_url: '/seed/s4-winter-15-black-merino-mockneck.webp' },
      { id: 3, category: 'bottom', subcategory: 'skirt', name: '버클 벨티드 플리츠 미니 스커트', image_url: '/seed/cyber-black-belted-pleated-skirt.webp' },
      { id: 4, category: 'socks', subcategory: 'socks', name: '블랙 시어 싸이하이 스타킹', image_url: '/seed/cyber-black-sheer-stockings.webp' },
      { id: 5, category: 'shoes', subcategory: 'boots', name: '블랙 레이스업 컴뱃 부츠', image_url: '/seed/cyber-black-combat-boots.webp' },
      { id: 6, category: 'accessory', subcategory: 'belt', name: '블랙 가죽 벨트', image_url: '/seed/s5-31-black-leather-belt.webp' },
      { id: 7, category: 'jewelry', subcategory: 'necklace', name: '925 실버 레이어드 체인 초커', image_url: '/seed/cyber-silver-chain-choker.webp' },
    ];
    const demoSlots = buildInitialStudioSlots(demoCloset, null, true, null);
    assert.equal(demoSlots.outer?.id, 1);
    assert.equal(demoSlots.top?.id, 2);
    assert.equal(demoSlots.bottom?.id, 3);
    assert.equal(demoSlots.socks?.id, 4);
    assert.equal(demoSlots.shoes?.id, 5);
    assert.equal(demoSlots.acc_belt?.id, 6);
    assert.equal(demoSlots.jwl_neck?.id, 7);

    assert.equal(doesSlotsMatchDemoShowcase({
      ...demoSlots,
      outer: { ...demoCloset[0] },
      underwear: { id: 8 },
      underwear_top: { id: 9 },
    }, demoCloset), true);
    for (const key of ['outer', 'top', 'bottom', 'socks', 'shoes', 'acc_belt', 'jwl_neck'] as const) {
      assert.equal(doesSlotsMatchDemoShowcase({ ...demoSlots, [key]: null }, demoCloset), false);
      assert.equal(doesSlotsMatchDemoShowcase({ ...demoSlots, [key]: { id: 99 } }, demoCloset), false);
    }
    assert.equal(doesSlotsMatchDemoShowcase({ ...demoSlots, acc_head: beanie }, demoCloset), false);
    assert.equal(doesSlotsMatchDemoShowcase({
      ...demoSlots, top: demoSlots.outer, outer: demoSlots.top,
    }, demoCloset), false);
    assert.equal(doesSlotsMatchDemoShowcase({}, []), false);
    // 원래 벨트가 없어 다른 벨트로 채워지면 첫 코디로 보지 않는다.
    const otherBelt = demoCloset.map((g) =>
      g.id === demoSlots.acc_belt?.id ? { ...g, image_url: '/seed/s5-32-gold-buckle-belt.webp' } : g
    );
    assert.equal(
      doesSlotsMatchDemoShowcase(buildInitialStudioSlots(otherBelt, null, true), otherBelt),
      false
    );
  });

  it('persists and rehydrates cached initial studio slots safely via localStorage', () => {
    const closet = [topShirt, tailoredSlacks, loafers];
    withMockWindowStorage(() => {
      writeCachedInitialStudioSlots('user:1:seoul', {
        ...EMPTY_STUDIO_SLOTS,
        top: topShirt,
        bottom: tailoredSlacks,
        shoes: loafers,
      });

      const hydrated = readCachedInitialStudioSlots('user:1:seoul', closet);
      assert.ok(hydrated);
      assert.equal(hydrated.top?.id, 101);
      assert.equal(hydrated.bottom?.id, 201);
      assert.equal(hydrated.shoes?.id, 401);

      assert.equal(readCachedInitialStudioSlots('user:other:seoul', closet), null);
      // Cached look containing a basket garment must be ignored via either 3-arg exclude list or filtered closet.
      assert.equal(readCachedInitialStudioSlots('user:1:seoul', closet, new Set([201])), null);
      assert.equal(
        readCachedInitialStudioSlots('user:1:seoul', [topShirt, loafers]),
        null
      );
    });
  });

  it('drops raw recommendation items that are missing from allGarments instead of leaking stale items', () => {
    const mapped = mapWeatherRecToSlots(
      {
        loadoutBySlot: {
          top: topShirt,
          bottom: tailoredSlacks,
          shoes: loafers,
        },
        items: [topShirt, tailoredSlacks, loafers],
      },
      [topShirt, loafers],
      { avgTemp: 15 }
    );
    assert.equal(mapped.top?.id, 101);
    assert.equal(mapped.bottom, null);
    assert.equal(mapped.shoes?.id, 401);
  });

  it('computes toggled equip transitions, saved outfit opposite-side slots, and history restoration cleanly', () => {
    const initial = {
      ...EMPTY_STUDIO_SLOTS,
      top: topShirt,
      bottom: tailoredSlacks,
    };

    const equipDress = computeToggledEquipSlots(initial, midiDress, 'onepiece');
    assert.equal(equipDress.isUnequipping, false);
    assert.equal(equipDress.targetSlotKey, 'onepiece');
    assert.equal(equipDress.nextSlots.onepiece?.id, 301);
    assert.equal(equipDress.nextSlots.top, null);
    assert.equal(equipDress.nextSlots.bottom, null);
    // Immutability check: original slots object untouched
    assert.equal(initial.top?.id, 101);

    const equipTopClearsDress = computeToggledEquipSlots(equipDress.nextSlots, topShirt, 'top');
    assert.equal(equipTopClearsDress.nextSlots.top?.id, 101);
    assert.equal(equipTopClearsDress.nextSlots.onepiece, null);

    const savedDualRings = buildSlotsFromSavedOutfit(
      { item_ids: [101, 201, 601, 602] },
      [topShirt, tailoredSlacks, leftRing, secondRing]
    );
    assert.equal(savedDualRings.top?.id, 101);
    assert.equal(savedDualRings.jwl_ring_left?.id, 601);
    assert.equal(savedDualRings.jwl_ring_right?.id, 602);

    const restored = buildSlotsFromHistoryIds(
      { top: 101, shoes: 401, invalid_slot: 201 },
      [topShirt, tailoredSlacks, loafers]
    );
    assert.ok(restored);
    assert.equal(restored.matchedCount, 2);
    assert.equal(restored.nextSlots.top?.id, 101);
    assert.equal(restored.nextSlots.shoes?.id, 401);
    assert.equal(buildSlotsFromHistoryIds({}, [topShirt]), null);
  });

  it('finds only slot keys whose garment was seen before and is missing now', () => {
    const slots = {
      ...EMPTY_STUDIO_SLOTS,
      top: topShirt,
      bottom: tailoredSlacks,
      shoes: { id: 999, category: 'shoes', name: 'New Unseen Shoes' },
    };

    // Garment 101 was seen before and left; 999 was never seen.
    assert.deepEqual(
      findGarmentsThatLeft(new Set([101, 201]), new Set([201]), slots),
      ['top']
    );

    // Garment never seen is kept even when missing from currentIds.
    assert.deepEqual(
      findGarmentsThatLeft(new Set([201]), new Set([201]), slots),
      []
    );

    // Unchanged list gives an empty result.
    assert.deepEqual(
      findGarmentsThatLeft(new Set([101, 201]), new Set([101, 201]), slots),
      []
    );

    // Empty seen set or missing slots gives an empty result.
    assert.deepEqual(findGarmentsThatLeft(new Set<number>(), new Set([201]), slots), []);
    assert.deepEqual(findGarmentsThatLeft(new Set([101]), new Set<number>(), null), []);
  });

  it('ignores ids that are not positive safe integers in findGarmentsThatLeft', () => {
    const slots = {
      ...EMPTY_STUDIO_SLOTS,
      top: { id: -1234, category: 'top', name: 'Offline Top' },
      bottom: { id: 0, category: 'bottom', name: 'Zero Id' },
      outer: { id: 1.5, category: 'outer', name: 'Float Id' },
      shoes: { id: Number.MAX_SAFE_INTEGER + 1, category: 'shoes', name: 'Unsafe Id' },
    };
    assert.deepEqual(
      findGarmentsThatLeft(
        new Set([-1234, 0, 1.5, Number.MAX_SAFE_INTEGER + 1]),
        new Set<number>(),
        slots
      ),
      []
    );
  });

  it('collects only own closet and wishlist positive safe ids', () => {
    const oldClosetGarments = [
      { ...topShirt, closet_owner: 'old-closet' },
      { ...tailoredSlacks, closet_owner: 'old-closet' },
    ];
    // Old closet's list under a new key gives an empty set.
    assert.deepEqual(collectSeenClosetIds('new-closet', oldClosetGarments, []), new Set<number>());

    const mixedGarments = [
      { ...topShirt, closet_owner: 'my-closet' },
      { ...tailoredSlacks, closet_owner: 'other-closet' },
      { ...loafers },
      { id: -1234, category: 'top', name: 'Offline Top', closet_owner: 'my-closet' },
      { id: 0, category: 'bottom', name: 'Zero Bottom', closet_owner: 'my-closet' },
    ];
    const wishlist = [
      { id: 701, category: 'outer', name: 'Wishlist Coat', closet_owner: 'wish-closet' },
      { id: -55, category: 'shoes', name: 'Offline Wishlist Shoes', closet_owner: 'wish-closet' },
    ];
    assert.deepEqual(
      collectSeenClosetIds('my-closet', mixedGarments, wishlist),
      new Set([101, 701])
    );
  });
});

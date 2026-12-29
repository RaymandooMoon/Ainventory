// UPM-STUDIO-03 — Weather-first non-consecutive AI outfit styling engine, Street vs Hip-Hop separation & 3-variant Paywall
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildWeatherRecommendations } from '../../server/engine.js';
import { handleStandaloneApiFallback } from '../../src/utils/standaloneFallback.ts';
import { LUXURY_STREET_CATALOG } from '../../src/shared/luxuryStreetCatalog.js';
import {
  MISSING_OUTER_RATIONALE_EN,
  MISSING_OUTER_RATIONALE_KO,
  applyPaywallToRecommendations,
  buildLookRecommendationPayload,
  computePaletteBalanceScore,
  extractCooldownContext,
  generateStyledLookCandidates,
  selectDistinctVariantsFromCandidates,
  shiftIsoDate,
} from '../../src/shared/outfitStylingEngine.js';

function makeGarment(overrides: Record<string, any>) {
  return {
    id: 1,
    name: '테스트 아이템',
    name_en: 'Test Item',
    category: 'top',
    subcategory: 'sweater',
    slot_key: 'top',
    fabric: 'cotton',
    color_name: '네이비',
    color_hex: '#1E3A5F',
    min_temp: 0,
    max_temp: 20,
    water_resistant: 0,
    formality: 'casual',
    style_mood: 'casual',
    fit: 'regular',
    thickness: 'medium',
    brand: 'Ainventory',
    wear_count: 1,
    status: 'active',
    ...overrides,
  };
}

function buildColdwaveCloset() {
  return [
    // ONLY 1 heavy -20°C coldwave padding
    makeGarment({
      id: 101,
      name: '구스다운 헤비 롱 패딩',
      name_en: 'Heavy Goose Down Long Padding',
      category: 'outer',
      subcategory: 'long_padding',
      slot_key: 'outer',
      fabric: 'down',
      color_name: '블랙',
      color_hex: '#16171A',
      min_temp: -25,
      max_temp: 4,
      thickness: 'thick',
      style_mood: 'casual',
    }),
    // 4 lighter autumn/mild jackets that must NEVER replace the sole -20°C padding
    makeGarment({
      id: 102,
      name: '카멜 트렌치 코트',
      category: 'outer',
      subcategory: 'trench_coat',
      slot_key: 'outer',
      fabric: 'cotton',
      color_name: '카멜',
      color_hex: '#C19A6B',
      min_temp: 6,
      max_temp: 18,
      thickness: 'thin',
    }),
    makeGarment({
      id: 103,
      name: '라이트 윈드브레이커',
      category: 'outer',
      subcategory: 'windbreaker',
      slot_key: 'outer',
      fabric: 'nylon',
      color_name: '그레이',
      color_hex: '#7A7E85',
      min_temp: 8,
      max_temp: 20,
      thickness: 'thin',
    }),
    makeGarment({
      id: 104,
      name: '린넨 블레이저',
      category: 'outer',
      subcategory: 'blazer',
      slot_key: 'outer_mid',
      fabric: 'linen',
      color_name: '베이지',
      color_hex: '#D4C3A3',
      min_temp: 12,
      max_temp: 24,
      thickness: 'thin',
    }),
    // 4 winter-capable tops
    makeGarment({ id: 201, name: '아이보리 캐시미어 터틀넥', category: 'top', subcategory: 'turtleneck', color_name: '아이보리', color_hex: '#F3EEE5', fabric: 'cashmere', min_temp: -22, max_temp: 10, thickness: 'thick' }),
    makeGarment({ id: 202, name: '헤더 그레이 헤비 니트', category: 'top', subcategory: 'sweater', color_name: '그레이', color_hex: '#92969E', fabric: 'wool', min_temp: -22, max_temp: 12, thickness: 'thick' }),
    makeGarment({ id: 203, name: '버건디 헤비웨이트 후드', category: 'top', subcategory: 'hoodie', color_name: '버건디', color_hex: '#5E202B', fabric: 'fleece', min_temp: -22, max_temp: 14, thickness: 'thick' }),
    makeGarment({ id: 204, name: '오트밀 울 브이넥 스웨터', category: 'top', subcategory: 'sweater', color_name: '오트밀', color_hex: '#DDD2C0', fabric: 'wool', min_temp: -22, max_temp: 12, thickness: 'thick' }),
    // 4 winter-capable bottoms
    makeGarment({ id: 301, name: '다크 인디고 셀비지 데님', category: 'bottom', subcategory: 'jeans', color_name: '인디고', color_hex: '#22314A', fabric: 'denim', min_temp: -22, max_temp: 18, thickness: 'thick' }),
    makeGarment({ id: 302, name: '차콜 울 플란넬 슬랙스', category: 'bottom', subcategory: 'slacks', color_name: '차콜', color_hex: '#36393F', fabric: 'wool', min_temp: -22, max_temp: 15, thickness: 'thick' }),
    makeGarment({ id: 303, name: '올리브 헤비 카고 팬츠', category: 'bottom', subcategory: 'cargo', color_name: '올리브', color_hex: '#4F5741', fabric: 'cotton', min_temp: -22, max_temp: 16, thickness: 'thick' }),
    makeGarment({ id: 304, name: '에크루 코듀로이 와이드 팬츠', category: 'bottom', subcategory: 'chino', color_name: '아이보리', color_hex: '#E6DEC8', fabric: 'corduroy', min_temp: -22, max_temp: 15, thickness: 'thick' }),
    // 3 winter-capable shoes
    makeGarment({ id: 401, name: '블랙 첼시 워커 부츠', category: 'shoes', subcategory: 'chelsea_boots', color_name: '블랙', color_hex: '#191A1D', fabric: 'leather', min_temp: -25, max_temp: 16, thickness: 'thick' }),
    makeGarment({ id: 402, name: '탄 누벅 워크 부츠', category: 'shoes', subcategory: 'combat_boots', color_name: '브라운', color_hex: '#8C6239', fabric: 'leather', min_temp: -25, max_temp: 16, thickness: 'thick' }),
    makeGarment({ id: 403, name: '그레이 스웨이드 러너 스니커즈', category: 'shoes', subcategory: 'sneakers', color_name: '그레이', color_hex: '#7C8088', fabric: 'suede', min_temp: -20, max_temp: 22, thickness: 'medium' }),
    // 2 bags, 2 headwear, 2 neckwear, 2 gloves, 2 socks, 2 underwear
    makeGarment({ id: 501, name: '블랙 나일론 슬링백', category: 'accessory', subcategory: 'crossbody', color_name: '블랙', color_hex: '#1B1C20', min_temp: -30, max_temp: 35 }),
    makeGarment({ id: 502, name: '올리브 캔버스 토트백', category: 'accessory', subcategory: 'tote', color_name: '올리브', color_hex: '#555E47', min_temp: -30, max_temp: 35 }),
    makeGarment({ id: 601, name: '차콜 울 리브드 비니', category: 'headwear', subcategory: 'beanie', color_name: '차콜', color_hex: '#313338', min_temp: -25, max_temp: 10, thickness: 'thick' }),
    makeGarment({ id: 602, name: '네이비 캐시미어 비니', category: 'headwear', subcategory: 'beanie', color_name: '네이비', color_hex: '#1F2C44', min_temp: -25, max_temp: 10, thickness: 'thick' }),
    makeGarment({ id: 701, name: '그레이 울 머플러', category: 'neckwear', subcategory: 'scarf', color_name: '그레이', color_hex: '#8C9096', min_temp: -25, max_temp: 10, thickness: 'thick' }),
    makeGarment({ id: 702, name: '버건디 니트 넥워머', category: 'neckwear', subcategory: 'scarf', color_name: '버건디', color_hex: '#64242F', min_temp: -25, max_temp: 10, thickness: 'thick' }),
    makeGarment({ id: 801, name: '블랙 레더 장갑', category: 'gloves', subcategory: 'leather_gloves', color_name: '블랙', color_hex: '#191A1D', min_temp: -25, max_temp: 6, thickness: 'thick' }),
    makeGarment({ id: 802, name: '차콜 울 장갑', category: 'gloves', subcategory: 'gloves', color_name: '차콜', color_hex: '#34363C', min_temp: -25, max_temp: 6, thickness: 'thick' }),
    makeGarment({ id: 901, name: '화이트 두꺼운 울 양말', category: 'socks', subcategory: 'socks', color_name: '화이트', color_hex: '#F2F2F2', min_temp: -25, max_temp: 15, thickness: 'thick' }),
    makeGarment({ id: 902, name: '차콜 립 울 양말', category: 'socks', subcategory: 'socks', color_name: '차콜', color_hex: '#3A3C42', min_temp: -25, max_temp: 15, thickness: 'thick' }),
    makeGarment({ id: 951, name: '블랙 히트텍 이너', category: 'underwear', subcategory: 'thermal', color_name: '블랙', color_hex: '#1A1B1E', min_temp: -25, max_temp: 10, thickness: 'medium' }),
    makeGarment({ id: 952, name: '그레이 히트텍 이너', category: 'underwear', subcategory: 'thermal', color_name: '그레이', color_hex: '#777B82', min_temp: -25, max_temp: 10, thickness: 'medium' }),
  ];
}

describe('Outfit Styling Engine — Laws #1 & #2, Street vs Hip-Hop & 3-Variant Paywall', () => {
  it('Law #1 (Weather Survival First): keeps the sole -20°C heavy padding across 7 consecutive coldwave days while rotating all other multi-option slots with 0 consecutive repeats', () => {
    const closet = buildColdwaveCloset();
    const wearLogs: Array<{ worn_date: string; item_ids: string; status: string }> = [];
    const baseDate = '2026-01-10';
    let prevDaySlots: Record<string, number> = {};

    for (let dayOffset = 0; dayOffset < 7; dayOffset += 1) {
      const targetDate = shiftIsoDate(baseDate, dayOffset)!;
      const weather = {
        date: targetDate,
        cityKey: 'seoul',
        cityName: '서울',
        condition: '한파 특보 · 맑음',
        tempMin: -22,
        tempMax: -16,
        precipProb: 10,
        windSpeed: 24,
        hasColdWindAlert: true,
      };

      const res = buildWeatherRecommendations(weather, closet, wearLogs, null, {
        look1Style: 'comfortable_casual',
        look2Style: 'minimal_daily',
        closetOwner: 'coldwave_user',
        isPremium: true,
      });

      const look1 = res.recommendations[0];
      assert.ok(look1, `Day ${dayOffset + 1}: Look 1 should exist`);

      // Law #1: sole -20°C padding (#101) MUST be kept on all 7 days & across all 3 variants
      assert.equal(
        look1.loadoutBySlot.outer?.id,
        101,
        `Day ${dayOffset + 1}: sole -20°C padding (#101) must never be replaced by mild autumn coats`
      );
      // Optional layering slot `outer_mid` must NEVER equip Tier-3 linen blazer (#104, 12-24°C) at -20°C
      assert.equal(
        look1.loadoutBySlot.outer_mid ?? null,
        null,
        `Day ${dayOffset + 1}: thermally unsafe linen blazer (#104) must not be equipped in outer_mid at -20°C`
      );
      for (const variant of look1.variants) {
        if (variant.available && !variant.locked) {
          assert.equal(
            variant.loadoutBySlot.outer?.id,
            101,
            `Day ${dayOffset + 1} Option ${variant.slotNumber}: must preserve sole -20°C padding`
          );
          assert.equal(variant.loadoutBySlot.outer_mid ?? null, null);
        }
      }

      // Law #2: ALL non-singleton slots must be populated AND have 0 consecutive repeats vs D-1
      const nonSingletonSlots = ['top', 'bottom', 'shoes', 'accessory', 'headwear', 'neckwear', 'gloves', 'socks', 'underwear'];
      const currentDaySlots: Record<string, number> = {};
      for (const slot of nonSingletonSlots) {
        const pickedId = look1.loadoutBySlot[slot]?.id;
        assert.ok(pickedId, `Day ${dayOffset + 1}: slot "${slot}" should be populated`);
        currentDaySlots[slot] = Number(pickedId);
        if (dayOffset > 0 && prevDaySlots[slot]) {
          assert.notEqual(
            currentDaySlots[slot],
            prevDaySlots[slot],
            `Day ${dayOffset + 1} slot "${slot}": must not repeat D-1 item #${prevDaySlots[slot]}`
          );
        }
      }

      // Record today's outfit as worn for next day's D-1 hard gate
      wearLogs.unshift({
        worn_date: targetDate,
        item_ids: JSON.stringify(look1.itemIds),
        status: 'worn',
      });
      prevDaySlots = currentDaySlots;
    }
  });

  it('Law #2 (All-Slot Non-Consecutive + Virtual D-1): rotates every slot without wear_logs when consecutive dates are queried', () => {
    const closet = buildColdwaveCloset().concat([
      // Add a second -20°C heavy outer so outer can also rotate!
      makeGarment({
        id: 109,
        name: '차콜 구스다운 헤비 푸퍼 파카',
        name_en: 'Charcoal Heavy Goose Down Puffer Parka',
        category: 'outer',
        subcategory: 'short_padding',
        slot_key: 'outer',
        fabric: 'down',
        color_name: '차콜',
        color_hex: '#2F3237',
        min_temp: -25,
        max_temp: 4,
        thickness: 'thick',
      }),
    ]);

    const day1Weather = {
      date: '2026-01-20',
      cityKey: 'seoul',
      cityName: '서울',
      condition: '영하 18도 맑음',
      tempMin: -20,
      tempMax: -14,
      precipProb: 5,
      windSpeed: 15,
    };
    const day2Weather = { ...day1Weather, date: '2026-01-21' };

    const resDay1 = buildWeatherRecommendations(day1Weather, closet, [], null, {
      look1Style: 'comfortable_casual',
      look2Style: 'street',
      closetOwner: 'virtual_d1_user',
      isPremium: true,
    });
    const resDay2 = buildWeatherRecommendations(day2Weather, closet, [], null, {
      look1Style: 'comfortable_casual',
      look2Style: 'street',
      closetOwner: 'virtual_d1_user',
      isPremium: true,
    });

    const d1Slots = resDay1.recommendations[0].loadoutBySlot;
    const d2Slots = resDay2.recommendations[0].loadoutBySlot;
    for (const slot of ['outer', 'top', 'bottom', 'shoes', 'accessory', 'headwear', 'neckwear', 'gloves', 'socks', 'underwear']) {
      assert.ok(d1Slots[slot]?.id, `Day 1 slot "${slot}" should be populated`);
      assert.ok(d2Slots[slot]?.id, `Day 2 slot "${slot}" should be populated`);
      assert.notEqual(
        d2Slots[slot].id,
        d1Slots[slot].id,
        `Virtual D-1 rotation must avoid repeating slot "${slot}" across consecutive dates`
      );
    }
  });

  it('Street vs Hip-Hop Grammar on real LUXURY_STREET_CATALOG: produces distinct core silhouettes, suppresses classic fringe cashmere scarf on hiphop, and penalizes all-black monotony', () => {
    const streetCatalogGarments: Array<Record<string, any>> = LUXURY_STREET_CATALOG.map((item, idx) => ({
      ...item,
      id: item.idOffset || 400 + idx,
      status: 'active',
      wear_count: idx % 3,
      water_resistant: item.water_resistant ? 1 : 0,
    }));
    // Add the exact classic fringe cashmere scarf that previously collided with hiphop looks
    streetCatalogGarments.push({
      key: 'classic_fringe_scarf',
      idOffset: 999,
      id: 999,
      name: '헤더 그레이 프린지 캐시미어 머플러',
      name_en: 'Heather Grey Fringe Cashmere Muffler Scarf',
      category: 'neckwear',
      subcategory: 'scarf',
      slot_key: 'neckwear',
      fabric: 'cashmere',
      color_name: '헤더 그레이',
      color_hex: '#9A9EA4',
      primary_season: '겨울',
      seasons: ['가을', '겨울'],
      min_temp: -15,
      max_temp: 10,
      water_resistant: 0,
      formality: 'smart',
      brand: 'JOHNSTONS',
      price: 380000,
      image_url: '/seed/acc-grey-scarf.webp',
      sleeveLength: 'none',
      hemLength: 'none',
      shoeExposure: 'none',
      layerOrder: 52,
      status: 'active',
      wear_count: 0,
    });

    const coldWeather = {
      date: '2026-12-03',
      cityKey: 'seoul',
      cityName: '서울',
      condition: '겨울 맑음',
      tempMin: -8,
      tempMax: -1,
      precipProb: 10,
      windSpeed: 18,
    };

    const res = buildWeatherRecommendations(coldWeather, streetCatalogGarments, [], null, {
      look1Style: 'street',
      look2Style: 'hiphop',
      closetOwner: 'sample',
      isPremium: true,
    });

    assert.equal(res.recommendations.length, 2);
    const streetLook = res.recommendations[0];
    const hiphopLook = res.recommendations[1];

    // Check unified field sync (`stylePreset === presetKey === styleKey`)
    assert.equal(streetLook.stylePreset, 'street');
    assert.equal(streetLook.presetKey, 'street');
    assert.equal(streetLook.styleKey, 'street');
    assert.equal(hiphopLook.stylePreset, 'hiphop');
    assert.equal(hiphopLook.presetKey, 'hiphop');
    assert.equal(hiphopLook.styleKey, 'hiphop');

    // Core slots (outer, top, bottom, shoes) should be genuinely distinct (>= 3 of 4 different)
    const coreSlots = ['outer', 'top', 'bottom', 'shoes'];
    let distinctCount = 0;
    for (const s of coreSlots) {
      if (streetLook.loadoutBySlot[s]?.id !== hiphopLook.loadoutBySlot[s]?.id) {
        distinctCount += 1;
      }
    }
    assert.ok(
      distinctCount >= 3,
      `Expected at least 3/4 distinct core slots between street and hiphop, got ${distinctCount}`
    );

    // Hip-Hop look must NEVER equip the classic fringe cashmere scarf (#999)
    assert.notEqual(
      hiphopLook.loadoutBySlot.neckwear?.id,
      999,
      'Hip-hop preset must suppress classic fringe cashmere scarf'
    );

    // Anti-all-black monotony check in computePaletteBalanceScore
    const allBlackFour = [
      makeGarment({ id: 1, color_hex: '#111111' }),
      makeGarment({ id: 2, color_hex: '#141518' }),
      makeGarment({ id: 3, color_hex: '#18191C' }),
      makeGarment({ id: 4, color_hex: '#101012' }),
    ];
    const contrastedFour = [
      makeGarment({ id: 1, color_hex: '#5B634B' }), // olive
      makeGarment({ id: 2, color_hex: '#F3EEE5' }), // ivory
      makeGarment({ id: 3, color_hex: '#18191C' }), // black
      makeGarment({ id: 4, color_hex: '#8C6239' }), // brown
    ];
    assert.ok(
      computePaletteBalanceScore(contrastedFour, 'street') >
        computePaletteBalanceScore(allBlackFour, 'street'),
      'Balanced contrast palette must outscore 4-piece all-black monotony'
    );
  });

  it('Look 1 & Look 2 × 3 Variants (`1 / 2 / 3`) + Free vs Premium Paywall Masking & Tiny Closet handling', () => {
    const closet = buildColdwaveCloset();
    const mildWeather = {
      date: '2026-04-12',
      cityKey: 'seoul',
      cityName: '서울',
      condition: '맑음',
      tempMin: 6,
      tempMax: 15,
      precipProb: 10,
      windSpeed: 10,
    };

    // Premium user: all 3 variants unlocked & distinct
    const premiumRes = buildWeatherRecommendations(mildWeather, closet, [], null, {
      look1Style: 'business_casual',
      look2Style: 'comfortable_casual',
      closetOwner: 'premium_tester',
      isPremium: true,
    });
    for (const look of premiumRes.recommendations) {
      assert.equal(look.variants.length, 3);
      assert.equal(look.variants[0].locked, false);
      assert.equal(look.variants[1].locked, false);
      assert.equal(look.variants[2].locked, false);
      const sigs = new Set(
        look.variants
          .filter((v: any) => v.available)
          .map((v: any) => (v.itemIds || []).slice().sort((a: number, b: number) => a - b).join('-'))
      );
      assert.equal(sigs.size, 3, `All 3 variants for ${look.id} must be genuinely distinct`);
    }

    // Free user: variant 0 unlocked; variants 1 & 2 masked (`locked: true`, NO `items` or `loadoutBySlot`)
    const freeRes = buildWeatherRecommendations(mildWeather, closet, [], null, {
      look1Style: 'business_casual',
      look2Style: 'comfortable_casual',
      closetOwner: 'free_tester',
      isPremium: false,
    });
    for (const look of freeRes.recommendations) {
      assert.equal(look.variants.length, 3);
      assert.equal(look.variants[0].locked, false);
      assert.ok(Array.isArray(look.variants[0].items) && look.variants[0].items.length > 0);
      for (const vIdx of [1, 2]) {
        const v = look.variants[vIdx];
        assert.equal(v.locked, true, `Free user variant ${vIdx + 1} must be locked`);
        assert.equal(v.available, true);
        assert.equal('items' in v, false, `Locked variant ${vIdx + 1} must NOT leak items`);
        assert.equal('loadoutBySlot' in v, false, `Locked variant ${vIdx + 1} must NOT leak loadoutBySlot`);
      }
    }

    // applyPaywallToRecommendations immutability check
    const maskedCopy = applyPaywallToRecommendations(premiumRes.recommendations, false);
    assert.equal(premiumRes.recommendations[0].variants[1].locked, false, 'Original payload must remain unmutated');
    assert.equal(maskedCopy[0].variants[1].locked, true);
    assert.equal('items' in maskedCopy[0].variants[1], false);

    // Tiny closet (only 1 top + 1 bottom + 1 shoe): variant 1 available, variants 2 & 3 `available: false`
    const tinyCloset = [
      makeGarment({ id: 1, category: 'top', subcategory: 'shirt', min_temp: 5, max_temp: 25 }),
      makeGarment({ id: 2, category: 'bottom', subcategory: 'slacks', min_temp: 5, max_temp: 25 }),
      makeGarment({ id: 3, category: 'shoes', subcategory: 'sneakers', min_temp: 5, max_temp: 25 }),
    ];
    const tinyPool = generateStyledLookCandidates({
      weatherCtx: { avgTemp: 15, tempMin: 11, tempMax: 19, diurnalSwing: 8, needOuter: false },
      garments: tinyCloset,
      presetKey: 'minimal_daily',
      targetDateStr: '2026-04-12',
    });
    const tinySelected = selectDistinctVariantsFromCandidates(tinyPool.candidates, { count: 3 });
    const tinyPayload = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'minimal_daily',
      selectedVariants: tinySelected,
      weatherCtx: { avgTemp: 15, tempMin: 11, tempMax: 19, needOuter: false },
      isPremium: true,
    });
    assert.ok(tinyPayload);
    assert.equal(tinyPayload.variants[0].available, true);
    assert.equal(tinyPayload.variants[1].available, false);
    assert.equal(tinyPayload.variants[2].available, false);

    // extractCooldownContext parses 7-day buckets cleanly
    const ctx = extractCooldownContext(
      [
        { worn_date: '2026-04-11', item_ids: '[10, 20]', status: 'worn' },
        { worn_date: '2026-04-09', item_ids: '[30]', status: 'worn' },
        { worn_date: '2026-04-06', item_ids: '[40]', status: 'planned' },
      ],
      '2026-04-12'
    );
    assert.equal(ctx.hardPreviousDayIds.has(10), true);
    assert.equal(ctx.cooldown2To3Ids.has(30), true);
    assert.equal(ctx.cooldown4To7Ids.has(40), true);
  });

  it('Law #1 Edge Cases & 2-Item-Per-Slot Virtual D-1: enforces Tier-4 disqualifications, rainstorm waterproof lock, heatwave outer suppression, and preserves all 3 variants on 2-item closets', () => {
    // 1) Tier-4 disqualifications & rainstorm waterproof lock even when worn D-1
    const stormCloset = [
      makeGarment({ id: 1, name: '방수 쉘 파카', category: 'outer', subcategory: 'windbreaker', water_resistant: 1, min_temp: 5, max_temp: 18 }),
      makeGarment({ id: 2, name: '스웨이드 자켓', category: 'outer', subcategory: 'jacket', fabric: 'suede', water_resistant: 0, min_temp: 5, max_temp: 18 }),
      makeGarment({ id: 3, name: '코튼 니트', category: 'top', subcategory: 'sweater', min_temp: 5, max_temp: 18 }),
      makeGarment({ id: 4, name: '나시 탱크탑', category: 'top', subcategory: 'tank_top', min_temp: 24, max_temp: 35 }),
      makeGarment({ id: 5, name: '다크 슬랙스', category: 'bottom', subcategory: 'slacks', min_temp: 5, max_temp: 20 }),
      makeGarment({ id: 6, name: '반바지 쇼츠', category: 'bottom', subcategory: 'shorts', min_temp: 22, max_temp: 35 }),
      makeGarment({ id: 7, name: '방수 레더 부츠', category: 'shoes', subcategory: 'chelsea_boots', water_resistant: 1, min_temp: 0, max_temp: 20 }),
      makeGarment({ id: 8, name: '비치 샌들', category: 'shoes', subcategory: 'sandals', min_temp: 22, max_temp: 35 }),
      makeGarment({ id: 9, name: '수영복 원피스', category: 'dress', subcategory: 'swimsuit', min_temp: 28, max_temp: 38 }),
    ];
    const rainRes = buildWeatherRecommendations(
      { date: '2026-04-15', cityKey: 'seoul', cityName: '서울', condition: '호우', tempMin: 9, tempMax: 13, precipProb: 85, windSpeed: 18, alertStylingDirectives: ['rain_storm'] },
      stormCloset,
      [{ worn_date: '2026-04-14', item_ids: '[1]', status: 'worn' }],
      null,
      { look1Style: 'comfortable_casual', look2Style: 'minimal_daily', isPremium: true }
    );
    const rainLook = rainRes.recommendations[0];
    assert.equal(rainLook.loadoutBySlot.outer?.id, 1, 'Sole waterproof outer must survive D-1 during rain_storm');
    assert.notEqual(rainLook.loadoutBySlot.top?.id, 4, 'tank_top must be Tier-4 disqualified at 11°C');
    assert.notEqual(rainLook.loadoutBySlot.bottom?.id, 6, 'shorts must be Tier-4 disqualified at 11°C');
    assert.notEqual(rainLook.loadoutBySlot.shoes?.id, 8, 'sandals must be Tier-4 disqualified in rain');

    // 2) Extreme heatwave (35°C) must suppress outer
    const heatCloset = [
      makeGarment({ id: 21, name: '울 코트', category: 'outer', subcategory: 'coat', min_temp: -10, max_temp: 10 }),
      makeGarment({ id: 22, name: '린넨 반팔 셔츠', category: 'top', subcategory: 'shirt', fabric: 'linen', min_temp: 22, max_temp: 38 }),
      makeGarment({ id: 23, name: '코튼 반바지', category: 'bottom', subcategory: 'shorts', min_temp: 22, max_temp: 38 }),
      makeGarment({ id: 24, name: '레더 샌들', category: 'shoes', subcategory: 'sandals', min_temp: 22, max_temp: 38 }),
    ];
    const heatRes = buildWeatherRecommendations(
      { date: '2026-08-05', cityKey: 'seoul', cityName: '서울', condition: '폭염', tempMin: 27, tempMax: 35, precipProb: 5, windSpeed: 6, alertStylingDirectives: ['extreme_heat'] },
      heatCloset,
      [],
      null,
      { look1Style: 'comfortable_casual', look2Style: 'minimal_daily', isPremium: true }
    );
    assert.equal(heatRes.recommendations[0].loadoutBySlot.outer ?? null, null, 'Heatwave must omit outer');

    // 3) 2-item-per-slot closet (2×2×2 = 8 combos): Virtual D-1 alternates Primary cleanly AND preserves all 3 distinct variants
    const twoPerSlotCloset = [
      makeGarment({ id: 31, name: '아이보리 셔츠', category: 'top', subcategory: 'shirt', color_hex: '#F2EDE4', min_temp: 10, max_temp: 26 }),
      makeGarment({ id: 32, name: '네이비 니트', category: 'top', subcategory: 'sweater', color_hex: '#1E314E', min_temp: 10, max_temp: 26 }),
      makeGarment({ id: 33, name: '차콜 슬랙스', category: 'bottom', subcategory: 'slacks', color_hex: '#34373D', min_temp: 10, max_temp: 26 }),
      makeGarment({ id: 34, name: '베이지 치노', category: 'bottom', subcategory: 'chino', color_hex: '#CBB89D', min_temp: 10, max_temp: 26 }),
      makeGarment({ id: 35, name: '화이트 스니커즈', category: 'shoes', subcategory: 'sneakers', color_hex: '#F4F4F4', min_temp: 10, max_temp: 26 }),
      makeGarment({ id: 36, name: '브라운 로퍼', category: 'shoes', subcategory: 'loafer', color_hex: '#6E482A', min_temp: 10, max_temp: 26 }),
    ];
    const mildDay1 = { date: '2026-05-10', cityKey: 'seoul', cityName: '서울', condition: '맑음', tempMin: 18, tempMax: 24, precipProb: 5, windSpeed: 6 };
    const mildDay2 = { ...mildDay1, date: '2026-05-11' };
    const rD1 = buildWeatherRecommendations(mildDay1, twoPerSlotCloset, [], null, {
      look1Style: 'minimal_daily',
      look2Style: 'comfortable_casual',
      closetOwner: 'two_item_user',
      isPremium: true,
    });
    const rD2 = buildWeatherRecommendations(mildDay2, twoPerSlotCloset, [], null, {
      look1Style: 'minimal_daily',
      look2Style: 'comfortable_casual',
      closetOwner: 'two_item_user',
      isPremium: true,
    });
    const l1d1 = rD1.recommendations[0];
    const l1d2 = rD2.recommendations[0];
    assert.equal(l1d1.variants.filter((v: any) => v.available).length, 3, '2-item-per-slot closet must preserve all 3 variants');
    for (const slot of ['top', 'bottom', 'shoes']) {
      assert.notEqual(l1d2.loadoutBySlot[slot]?.id, l1d1.loadoutBySlot[slot]?.id, `2-item slot "${slot}" must alternate Primary across consecutive dates`);
    }
  });

  it('forwards directorRationaleKo/En & directorItemNotes to unlocked variants and strips them completely from locked Free variants', () => {
    const sampleVariants = [0, 1, 2].map((idx) => ({
      candidateId: `C${idx + 1}`,
      items: [makeGarment({ id: 900 + idx, name: `상의 ${idx + 1}`, category: 'top' })],
      loadoutBySlot: { top: makeGarment({ id: 900 + idx, name: `상의 ${idx + 1}`, category: 'top' }) },
      ensembleScore: 90 - idx,
      directorTitleKo: `디렉터 제목 ${idx + 1}`,
      directorRationaleKo: `전체 이유 ${idx + 1}`,
      directorRationaleEn: `Overall rationale ${idx + 1}`,
      directorItemNotes: {
        [String(900 + idx)]: { ko: `아이템 이유 ${idx + 1}`, en: `Item reason ${idx + 1}` },
      },
    }));

    const freeRec = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'business_casual',
      selectedVariants: sampleVariants,
      weatherCtx: { avgTemp: 12, tempMin: 8, tempMax: 16 },
      isPremium: false,
    });
    assert.ok(freeRec, 'Free payload should build cleanly');
    assert.equal(freeRec.directorRationaleKo, '전체 이유 1');
    assert.equal(freeRec.directorItemNotes?.['900']?.ko, '아이템 이유 1');
    assert.equal(freeRec.variants[0].locked, false);
    assert.equal(freeRec.variants[0].directorItemNotes?.['900']?.ko, '아이템 이유 1');
    for (const lockedVar of [freeRec.variants[1], freeRec.variants[2]]) {
      assert.equal(lockedVar.locked, true);
      assert.equal('directorRationaleKo' in lockedVar, false, 'Locked Free variant must strip directorRationaleKo');
      assert.equal('directorRationaleEn' in lockedVar, false, 'Locked Free variant must strip directorRationaleEn');
      assert.equal('directorItemNotes' in lockedVar, false, 'Locked Free variant must strip directorItemNotes');
      assert.equal('items' in lockedVar, false, 'Locked Free variant must strip items');
    }

    const premiumRec = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'business_casual',
      selectedVariants: sampleVariants,
      weatherCtx: { avgTemp: 12, tempMin: 8, tempMax: 16 },
      isPremium: true,
    });
    assert.ok(premiumRec, 'Premium payload should build cleanly');
    assert.equal(premiumRec.variants[1].locked, false);
    assert.equal(premiumRec.variants[1].directorRationaleKo, '전체 이유 2');
    assert.equal(premiumRec.variants[1].directorItemNotes?.['901']?.ko, '아이템 이유 2');

    // Re-applying Free paywall strips director notes from variants 2 & 3 while preserving variant 1
    const [downgraded] = applyPaywallToRecommendations([premiumRec], false);
    assert.equal(downgraded.variants[0].directorItemNotes?.['900']?.ko, '아이템 이유 1');
    assert.equal('directorItemNotes' in downgraded.variants[1], false);
    assert.equal('directorRationaleKo' in downgraded.variants[2], false);
  });

  it('explains missing outerwear when needOuter is true and checks finite tempMax otherwise', () => {
    const baseVariants = [
      {
        candidateId: 'C1',
        items: [makeGarment({ id: 701, name: '코튼 셔츠', category: 'top' })],
        loadoutBySlot: { top: makeGarment({ id: 701, name: '코튼 셔츠', category: 'top' }) },
        ensembleScore: 90,
      },
    ];
    const missingOuter = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'minimal_daily',
      selectedVariants: baseVariants,
      weatherCtx: { avgTemp: 10, tempMin: 6, tempMax: 14, needOuter: true },
      isPremium: true,
    });
    assert.equal(missingOuter?.outerMissing, true);
    assert.equal(missingOuter?.variants[0].outerMissing, true);
    assert.equal(missingOuter?.rationale, MISSING_OUTER_RATIONALE_KO);

    const noOuterWarm = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'minimal_daily',
      selectedVariants: baseVariants,
      weatherCtx: { avgTemp: 22, tempMin: 18, tempMax: 26, needOuter: false },
      isPremium: true,
    });
    assert.equal(noOuterWarm?.outerMissing, false);
    assert.equal(noOuterWarm?.variants[0].outerMissing, false);
    assert.equal(
      noOuterWarm?.rationale,
      '낮 기온이 26°C까지 올라 아우터 없이 쾌적한 단품 실루엣을 구성했습니다.'
    );

    const noOuterUnknownTemp = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'minimal_daily',
      selectedVariants: baseVariants,
      weatherCtx: { avgTemp: 22, tempMin: 18, tempMax: Number.NaN, needOuter: false },
      isPremium: true,
    });
    assert.equal(noOuterUnknownTemp?.outerMissing, false);
    assert.equal(noOuterUnknownTemp?.rationale, '겉옷 없이 구성했습니다.');
  });

  it('sets outerMissing on top level and unlocked variants, keeps director fields plain, and adds the notice once to rationale/rationaleEn when needed', () => {
    const countOccurrences = (text: string | null | undefined, needle: string) =>
      text ? text.split(needle).length - 1 : 0;

    const topItem = makeGarment({ id: 711, name: '코튼 셔츠', category: 'top' });
    const outerItem = makeGarment({ id: 712, name: '울 코트', category: 'outer' });

    const directorNoOuter = Object.freeze({
      candidateId: 'C1',
      items: [topItem],
      loadoutBySlot: Object.freeze({ top: topItem }),
      ensembleScore: 90,
      directorRationaleKo: '단정한 단품 조합입니다.',
      directorRationaleEn: 'A clean single-layer pairing.',
    });

    const missingOuterRec = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'minimal_daily',
      selectedVariants: [directorNoOuter],
      weatherCtx: { avgTemp: 10, tempMin: 6, tempMax: 14, needOuter: true },
      isPremium: true,
    });
    assert.equal(missingOuterRec?.outerMissing, true);
    assert.equal(missingOuterRec?.variants[0].outerMissing, true);
    assert.equal(missingOuterRec?.rationale, `단정한 단품 조합입니다. ${MISSING_OUTER_RATIONALE_KO}`);
    assert.equal(missingOuterRec?.directorRationaleKo, '단정한 단품 조합입니다.');
    assert.equal(missingOuterRec?.directorRationaleEn, 'A clean single-layer pairing.');
    assert.equal(missingOuterRec?.rationaleEn, `A clean single-layer pairing. ${MISSING_OUTER_RATIONALE_EN}`);
    assert.equal(missingOuterRec?.variants[0].rationale, `단정한 단품 조합입니다. ${MISSING_OUTER_RATIONALE_KO}`);
    assert.equal(missingOuterRec?.variants[0].directorRationaleKo, '단정한 단품 조합입니다.');
    assert.equal(missingOuterRec?.variants[0].directorRationaleEn, 'A clean single-layer pairing.');
    assert.equal(missingOuterRec?.variants[0].rationaleEn, `A clean single-layer pairing. ${MISSING_OUTER_RATIONALE_EN}`);
    assert.equal(directorNoOuter.directorRationaleKo, '단정한 단품 조합입니다.');
    assert.equal(directorNoOuter.directorRationaleEn, 'A clean single-layer pairing.');

    // Already containing the notices must not duplicate them in rationale / rationaleEn
    const alreadyNoticed = Object.freeze({
      ...directorNoOuter,
      directorRationaleKo: `단정한 단품 조합입니다. ${MISSING_OUTER_RATIONALE_KO}`,
      directorRationaleEn: `A clean single-layer pairing. ${MISSING_OUTER_RATIONALE_EN}`,
    });
    const dedupedRec = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'minimal_daily',
      selectedVariants: [alreadyNoticed],
      weatherCtx: { avgTemp: 10, tempMin: 6, tempMax: 14, needOuter: true },
      isPremium: true,
    });
    assert.equal(dedupedRec?.outerMissing, true);
    assert.equal(countOccurrences(dedupedRec?.rationale, MISSING_OUTER_RATIONALE_KO), 1);
    assert.equal(countOccurrences(dedupedRec?.rationaleEn, MISSING_OUTER_RATIONALE_EN), 1);
    assert.equal(dedupedRec?.directorRationaleKo, alreadyNoticed.directorRationaleKo);
    assert.equal(dedupedRec?.directorRationaleEn, alreadyNoticed.directorRationaleEn);

    // No director text + needOuter + no outer sets outerMissing true and leaves director/rationaleEn null
    const noDirectorNoOuter = Object.freeze({
      candidateId: 'C1',
      items: [topItem],
      loadoutBySlot: Object.freeze({ top: topItem }),
      ensembleScore: 90,
    });
    const noDirectorRec = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'minimal_daily',
      selectedVariants: [noDirectorNoOuter],
      weatherCtx: { avgTemp: 10, tempMin: 6, tempMax: 14, needOuter: true },
      isPremium: true,
    });
    assert.equal(noDirectorRec?.outerMissing, true);
    assert.equal(noDirectorRec?.variants[0].outerMissing, true);
    assert.equal(noDirectorRec?.rationale, MISSING_OUTER_RATIONALE_KO);
    assert.equal(noDirectorRec?.directorRationaleKo, null);
    assert.equal(noDirectorRec?.directorRationaleEn, null);
    assert.equal(noDirectorRec?.rationaleEn, null);

    // With outer present: outerMissing is false and notices are absent
    const directorWithOuter = Object.freeze({
      candidateId: 'C2',
      items: [outerItem, topItem],
      loadoutBySlot: Object.freeze({ outer: outerItem, top: topItem }),
      ensembleScore: 92,
      directorRationaleKo: '단정한 코트 조합입니다.',
      directorRationaleEn: 'A clean coated pairing.',
    });
    const withOuterRec = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'minimal_daily',
      selectedVariants: [directorWithOuter],
      weatherCtx: { avgTemp: 10, tempMin: 6, tempMax: 14, needOuter: true },
      isPremium: true,
    });
    assert.equal(withOuterRec?.outerMissing, false);
    assert.equal(withOuterRec?.variants[0].outerMissing, false);
    assert.equal(withOuterRec?.rationale, '단정한 코트 조합입니다.');
    assert.equal(withOuterRec?.directorRationaleKo, '단정한 코트 조합입니다.');
    assert.equal(withOuterRec?.directorRationaleEn, 'A clean coated pairing.');
    assert.equal(withOuterRec?.rationaleEn, 'A clean coated pairing.');
    assert.equal(countOccurrences(withOuterRec?.rationale, MISSING_OUTER_RATIONALE_KO), 0);
    assert.equal(countOccurrences(withOuterRec?.rationaleEn, MISSING_OUTER_RATIONALE_EN), 0);

    // Without needOuter: outerMissing is false and notices are absent even without an outer
    const withoutNeedOuterRec = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'minimal_daily',
      selectedVariants: [directorNoOuter],
      weatherCtx: { avgTemp: 22, tempMin: 18, tempMax: 26, needOuter: false },
      isPremium: true,
    });
    assert.equal(withoutNeedOuterRec?.outerMissing, false);
    assert.equal(withoutNeedOuterRec?.variants[0].outerMissing, false);
    assert.equal(withoutNeedOuterRec?.rationale, '단정한 단품 조합입니다.');
    assert.equal(withoutNeedOuterRec?.directorRationaleKo, '단정한 단품 조합입니다.');
    assert.equal(withoutNeedOuterRec?.directorRationaleEn, 'A clean single-layer pairing.');
    assert.equal(withoutNeedOuterRec?.rationaleEn, 'A clean single-layer pairing.');
    assert.equal(countOccurrences(withoutNeedOuterRec?.rationale, MISSING_OUTER_RATIONALE_KO), 0);
    assert.equal(countOccurrences(withoutNeedOuterRec?.rationaleEn, MISSING_OUTER_RATIONALE_EN), 0);

    // Mixed variants: unlocked variants carry their own outerMissing, top level follows primary, locked variants omit it
    const mixedPremium = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'minimal_daily',
      selectedVariants: [directorNoOuter, directorWithOuter],
      weatherCtx: { avgTemp: 10, tempMin: 6, tempMax: 14, needOuter: true },
      isPremium: true,
    });
    assert.equal(mixedPremium?.outerMissing, true);
    assert.equal(mixedPremium?.variants[0].outerMissing, true);
    assert.equal(mixedPremium?.variants[1].outerMissing, false);

    const mixedFree = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'minimal_daily',
      selectedVariants: [directorNoOuter, directorWithOuter],
      weatherCtx: { avgTemp: 10, tempMin: 6, tempMax: 14, needOuter: true },
      isPremium: false,
    });
    assert.equal(mixedFree?.outerMissing, true);
    assert.equal(mixedFree?.variants[0].outerMissing, true);
    assert.equal(mixedFree?.variants[1].locked, true);
    assert.equal('outerMissing' in (mixedFree?.variants[1] || {}), false);
  });

  it('includes boolean hasSnowIceAlert and hasExtremeHeatAlert in server and standalone weather responses', async () => {
    const closet = buildColdwaveCloset();
    const baseWeather = {
      date: '2026-01-15',
      cityKey: 'seoul',
      cityName: '서울',
      condition: '맑음',
      tempMin: 10,
      tempMax: 18,
      precipProb: 10,
      windSpeed: 8,
    };

    const snowDirectiveRes = buildWeatherRecommendations(
      { ...baseWeather, alertStylingDirectives: ['snow_ice'] },
      closet
    );
    assert.equal(snowDirectiveRes.weather.hasSnowIceAlert, true);
    assert.equal(snowDirectiveRes.weather.hasExtremeHeatAlert, false);

    const snowAlertListRes = buildWeatherRecommendations(
      { ...baseWeather, dayTarget: 'tomorrow', alerts: [{ stylingDirective: 'snow_ice' }] },
      closet
    );
    assert.equal(snowAlertListRes.weather.dayTarget, 'tomorrow');
    assert.equal(snowAlertListRes.weather.hasSnowIceAlert, true);
    assert.equal(snowAlertListRes.weather.hasExtremeHeatAlert, false);

    const heatDirectiveRes = buildWeatherRecommendations(
      { ...baseWeather, alertStylingDirectives: ['extreme_heat'] },
      closet
    );
    assert.equal(heatDirectiveRes.weather.hasSnowIceAlert, false);
    assert.equal(heatDirectiveRes.weather.hasExtremeHeatAlert, true);

    const mildRes = buildWeatherRecommendations(baseWeather, closet);
    assert.equal(mildRes.weather.hasSnowIceAlert, false);
    assert.equal(mildRes.weather.hasExtremeHeatAlert, false);

    const standaloneCases = [
      { scenario: 'snowy_winter', dayTarget: 'today', snowIce: true, extremeHeat: false },
      { scenario: 'sleet', dayTarget: 'tomorrow', snowIce: true, extremeHeat: false },
      { scenario: 'summer_heatwave', dayTarget: 'today', snowIce: false, extremeHeat: true },
      { scenario: 'crisp_autumn', dayTarget: 'today', snowIce: false, extremeHeat: false },
    ];
    for (const c of standaloneCases) {
      const res = await handleStandaloneApiFallback(
        `/weather/recommendations?scenario=${c.scenario}&day_target=${c.dayTarget}`
      );
      const w = res.weather as Record<string, unknown>;
      assert.equal(w.hasSnowIceAlert, c.snowIce, `scenario=${c.scenario} hasSnowIceAlert`);
      assert.equal(w.hasExtremeHeatAlert, c.extremeHeat, `scenario=${c.scenario} hasExtremeHeatAlert`);
    }

    const origFetch = globalThis.fetch;
    const seoulDate = (offsetDays: number) => {
      const dt = new Date(Date.now() + offsetDays * 86_400_000);
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Seoul',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(dt);
    };
    const todayIso = seoulDate(0);
    const tomorrowIso = seoulDate(1);
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('air-quality-api.open-meteo.com')) {
        return new Response(null, { status: 404 });
      }
      return new Response(
        JSON.stringify({
          timezone: 'Asia/Seoul',
          current: {
            temperature_2m: 12,
            relative_humidity_2m: 50,
            weather_code: 1,
            wind_speed_10m: 8,
          },
          daily: {
            time: [todayIso, tomorrowIso],
            weather_code: [1, 1],
            temperature_2m_min: [8, 9],
            temperature_2m_max: [16, 17],
            precipitation_probability_max: [10, 10],
            wind_speed_10m_max: [12, 12],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;
    try {
      const liveRes = await handleStandaloneApiFallback(
        '/weather/recommendations?scenario=live&lat=35.10&lon=129.00'
      );
      const liveW = liveRes.weather as Record<string, unknown>;
      assert.equal(liveW.isSimulated, false);
      assert.equal(liveW.hasSnowIceAlert, false);
      assert.equal(liveW.hasExtremeHeatAlert, false);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('filters excludeGarmentIds before gender fallback and respects them in standaloneFallback exclude_ids', async () => {
    const umbrella = makeGarment({
      id: 991,
      name: '투명 우산',
      category: 'accessory',
      subcategory: 'umbrella',
      slot_key: 'acc_umbrella',
      min_temp: -30,
      max_temp: 40,
    });
    const maleTop = makeGarment({
      id: 811,
      name: '남성 셔츠',
      category: 'top',
      subcategory: 'shirt',
      gender: 'male',
      min_temp: 0,
      max_temp: 30,
    });
    const femaleTop = makeGarment({
      id: 812,
      name: '여성 블라우스',
      category: 'top',
      subcategory: 'blouse',
      gender: 'female',
      min_temp: 0,
      max_temp: 30,
    });
    const femaleBottom = makeGarment({
      id: 813,
      name: '여성 슬랙스',
      category: 'bottom',
      subcategory: 'slacks',
      slot_key: 'bottom',
      gender: 'female',
      min_temp: 0,
      max_temp: 30,
    });
    const femaleShoes = makeGarment({
      id: 814,
      name: '여성 로퍼',
      category: 'shoes',
      subcategory: 'loafers',
      slot_key: 'shoes',
      gender: 'female',
      min_temp: 0,
      max_temp: 30,
    });
    const rainyWeather = {
      date: '2026-03-10',
      cityKey: 'seoul',
      cityName: '서울',
      condition: '비',
      tempMin: 10,
      tempMax: 15,
      precipProb: 80,
      isRainy: true,
      windSpeed: 10,
    };

    const withArrayExclude = buildWeatherRecommendations(
      rainyWeather,
      [maleTop, femaleTop, femaleBottom, femaleShoes, umbrella],
      [],
      null,
      { gender: 'male', excludeGarmentIds: [811, 991], isPremium: true }
    );
    const look1Ids = new Set(
      (withArrayExclude.recommendations[0]?.items || []).map((g: { id: number }) => Number(g.id))
    );
    assert.equal(look1Ids.has(811), false);
    assert.equal(look1Ids.has(991), false);
    // Leaving clothes out by id gives the same looks as a closet that never held them.
    const withoutThem = buildWeatherRecommendations(
      rainyWeather,
      [femaleTop, femaleBottom, femaleShoes],
      [],
      null,
      { gender: 'male', isPremium: true }
    );
    assert.ok(look1Ids.size > 0);
    assert.deepEqual(withArrayExclude.recommendations, withoutThem.recommendations);

    const allExcluded = buildWeatherRecommendations(
      rainyWeather,
      [maleTop, femaleBottom, femaleShoes, umbrella],
      [],
      null,
      { excludeGarmentIds: new Set([811, 813, 814, 991]), isPremium: true }
    );
    assert.deepEqual(allExcluded.recommendations, []);

    const sampleBaseline = await handleStandaloneApiFallback(
      '/weather/recommendations?closet=sample&scenario=crisp_autumn'
    );
    const sampleItems = (sampleBaseline.recommendations as Array<{ items?: Array<{ id: number }> }>)
      .flatMap((r) => r.items || []);
    assert.ok(sampleItems.length > 0);
    const excludedId = Number(sampleItems[0].id);

    const standaloneFiltered = await handleStandaloneApiFallback(
      `/weather/recommendations?closet=sample&scenario=crisp_autumn&exclude_ids=${excludedId},invalid,-5,0,1.5,99999999999999999999`
    );
    assert.equal(standaloneFiltered.laundryExcludedCount, 1);
    for (const rec of standaloneFiltered.recommendations as Array<{ items?: Array<{ id: number }> }>) {
      for (const item of rec.items || []) {
        assert.notEqual(Number(item.id), excludedId);
      }
    }

    const fullGarmentRes = await handleStandaloneApiFallback('/garments?closet=sample');
    const allSampleIds = Array.from(
      new Set(((fullGarmentRes.garments as Array<{ id: number }>) || []).map((g) => Number(g.id)))
    ).filter((id) => Number.isSafeInteger(id) && id > 0);
    assert.ok(allSampleIds.length >= 2);
    const dummy199 = Array.from({ length: 199 }, (_, i) => 900_000 + i);
    const capQuery = [...dummy199, allSampleIds[0], allSampleIds[1]].join(',');
    const cappedRes = await handleStandaloneApiFallback(
      `/weather/recommendations?closet=sample&scenario=crisp_autumn&exclude_ids=${capQuery}`
    );
    assert.equal(cappedRes.laundryExcludedCount, 1);
    for (const rec of cappedRes.recommendations as Array<{ items?: Array<{ id: number }> }>) {
      for (const item of rec.items || []) {
        assert.notEqual(Number(item.id), allSampleIds[0]);
      }
    }
  });
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  deriveCareProfileSource,
  extractRecentCalendarGarmentIds,
  formatCareSummaryTokens,
  getCareFieldLabel,
  getCareFieldState,
  getNextTumbleDryPolicy,
  inferDefaultCareServiceType,
  inferGarmentCareProfile,
  resolveGarmentCareProfile,
  sanitizeGarmentCareProfile,
  selectCareWashMethod,
  sortLaundryBasket,
} from '../../src/utils/garmentCareEngine.ts';
import {
  applyStylingDensityFilter,
  inferTpoFromPlaceTypes,
} from '../../src/services/stylingPreferenceStore.ts';
import { buildLookTagPins } from '../../src/utils/lookTagPins.ts';
import { buildOutfitRationaleNote } from '../../src/utils/outfitRationaleEngine.ts';
import {
  getCurrentDeviceMemberId,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';
import {
  addManyToLaundryBasket,
  loadLaundryBasket,
  markLaundryItemsWashed,
  pushLaundryBasketToServer,
  removePendingLaundryCompletion,
  syncLaundryBasketWithServer,
} from '../../src/services/laundryBasketStore.ts';
import {
  enqueueOfflineMutation,
  flushOfflineQueue,
} from '../../src/utils/offlineSync.ts';

describe('Smart Laundry Care Engine & Mixed-Load Conflict Detection', () => {
  it('infers conservative care profiles for cashmere coats, wool knits, raw denim, and leather goods', () => {
    const cashmereCoat = inferGarmentCareProfile({
      id: 1,
      name: '캐시미어 싱글 코트',
      category: 'outer',
      fabric: 'Cashmere 100%',
      color_name: '카멜',
    });
    assert.equal(cashmereCoat.washMethod, 'dry_clean_only');
    assert.equal(cashmereCoat.waterTempC, 0);

    const woolKnit = inferGarmentCareProfile({
      id: 2,
      name: '메리노 울 니트 스웨터',
      category: 'top',
      subcategory: 'knit',
      fabric: 'Merino Wool',
      color_name: '아이보리',
    });
    assert.equal(woolKnit.washMethod, 'wool_delicate');
    assert.equal(woolKnit.waterTempC, 30);
    assert.equal(woolKnit.tumbleDry, 'no_tumble_flat');
    assert.equal(woolKnit.needsLaundryNet, true);

    const rawDenim = inferGarmentCareProfile({
      id: 3,
      name: '생지 인디고 셀비지 데님',
      category: 'bottom',
      subcategory: 'denim',
      fabric: 'Raw Denim Cotton',
      color_name: '인디고',
    });
    assert.equal(rawDenim.colorBleedRisk, 'high');
    assert.equal(rawDenim.colorGroup, 'denim_indigo');

    const leatherBag = inferGarmentCareProfile({
      id: 4,
      name: '카프스킨 레더 토트백',
      category: 'accessory',
      subcategory: 'tote',
      fabric: 'Leather',
      color_name: '블랙',
    });
    assert.equal(leatherBag.washMethod, 'spot_clean');
  });

  it('prefers saved care_label_scan profile over inferred fallback', () => {
    const garment = {
      id: 10,
      name: '코튼 셔츠',
      category: 'top',
      fabric: 'Cotton',
      garment_details: {
        care_profile: {
          washMethod: 'dry_clean_only',
          waterTempC: 0,
          tumbleDry: 'no_tumble_hang',
          bleach: 'no_bleach',
          iron: 'low_cloth',
          colorBleedRisk: 'low',
          colorGroup: 'white_light',
          needsLaundryNet: false,
          source: 'care_label_scan',
        },
      },
    };
    const resolved = resolveGarmentCareProfile(garment);
    assert.equal(resolved.washMethod, 'dry_clean_only');
    assert.equal(resolved.source, 'care_label_scan');
    const tokens = formatCareSummaryTokens(resolved, 'ko');
    assert.ok(tokens.length >= 2);
  });

  it('shows original unsupported words without filling in a wash, temperature or dryer setting', () => {
    const rawLabelText = { washMethod: '물세탁 금지', waterTempC: '50°C', tumbleDry: 'Do not tumble dry' };
    const garment = { id: 15, fabric: 'Wool', garment_details: { care_profile: {
      source: 'care_label_scan', rawLabelText, washMethod: 'hand_wash', waterTempC: 60, tumbleDry: 'no_tumble_flat',
    } } };
    const care = resolveGarmentCareProfile(garment);
    assert.equal(care.washMethod, undefined);
    assert.equal(care.waterTempC, undefined);
    assert.equal(care.tumbleDry, undefined);
    for (const lang of ['ko', 'en']) {
      const tokens = formatCareSummaryTokens(care, lang);
      for (const word of Object.values(rawLabelText)) {
        assert.ok(tokens.some(t => t.includes(word) && t.includes(lang === 'ko' ? '확인 못 함' : 'unknown')));
      }
      assert.doesNotMatch(tokens.join(' '), /30°C|60°C|Hand Wash|손세탁|Flat Dry|뉘어/);
    }
    const plan = sortLaundryBasket([garment]);
    assert.equal(plan.canWashTogether, false);
    assert.doesNotMatch(plan.buckets[0].settingsEn, /30°C/);
  });

  it('does not turn missing or unsupported label values into fabric defaults', () => {
    const care = resolveGarmentCareProfile({ fabric: 'Wool', care_profile: {
      source: 'care_label_scan', waterTempC: 50, iron: 'no_iron',
    } });
    assert.equal(care.waterTempC, undefined);
    assert.equal(care.washMethod, undefined);
    assert.equal(care.tumbleDry, undefined);
    assert.equal(care.iron, 'no_iron');
    assert.doesNotMatch(formatCareSummaryTokens(care, 'en').join(' '), /Wool|Mesh Bag|60°C/);
  });

  it('keeps legacy temperatures as unknown label text through a detail edit', () => {
    for (const temp of [50, 37.5, '50']) {
      const care = resolveGarmentCareProfile({ care_profile: {
        source: 'user_edited', waterTempC: temp, rawLabelText: { iron: 'See tag' },
      } });
      const edited = resolveGarmentCareProfile(JSON.parse(JSON.stringify({
        name: 'Edited', garment_details: { care_profile: care },
      })));
      assert.equal(edited.waterTempC, undefined);
      assert.deepEqual(edited.rawLabelText, { iron: 'See tag', waterTempC: `${temp}°C` });
      for (const lang of ['ko', 'en']) {
        assert.ok(formatCareSummaryTokens(edited, lang).some(text =>
          text.includes(`${temp}°C`) && text.includes(lang === 'ko' ? '확인 못 함' : 'unknown')
        ));
      }
    }
    assert.equal(sanitizeGarmentCareProfile({
      waterTempC: 50, rawLabelText: { waterTempC: 'Max 50°C' },
    }).rawLabelText?.waterTempC, 'Max 50°C');
  });

  it('checks all unresolved instructions and avoids conflicting wash settings', () => {
    const profile = { source: 'care_label_scan', washMethod: 'machine_normal', colorGroup: 'white_light', waterTempC: 30 };
    for (const field of ['washMethod', 'waterTempC', 'bleach', 'tumbleDry', 'iron']) {
      const plan = sortLaundryBasket([{ care_profile: { ...profile, rawLabelText: { [field]: 'Check tag' } } }]);
      assert.equal(plan.buckets[0].key, 'check_label', field);
      assert.equal(plan.canWashTogether, false);
    }
    const unknown = sortLaundryBasket([{ care_profile: { ...profile, waterTempC: undefined } }]);
    assert.equal(unknown.buckets[0].key, 'check_label');
    const plan = sortLaundryBasket([
      { care_profile: { ...profile, bleach: 'no_bleach' } },
      { care_profile: { ...profile, washMethod: 'hand_wash', tumbleDry: 'no_tumble_hang' } },
    ]);
    for (const bucket of plan.buckets) {
      assert.doesNotMatch(bucket.settingsEn, /bleach safe|flat|40°C/i);
      assert.doesNotMatch(bucket.settingsKo, /표백 가능|뉘어|40°C/);
    }
  });

  it('keeps an unread temperature unknown when choosing a water wash method', () => {
    const unread = sanitizeGarmentCareProfile({ source: 'care_label_scan' });
    for (const method of ['hand_wash', 'machine_normal', 'wool_delicate'] as const) {
      const selected = selectCareWashMethod(unread, method);
      assert.equal(selected.washMethod, method);
      assert.equal(selected.waterTempC, undefined);
      assert.equal(sanitizeGarmentCareProfile(selected).waterTempC, undefined);
      assert.equal(selectCareWashMethod({ ...unread, waterTempC: 40 }, method).waterTempC, 40);
    }
    for (const method of ['dry_clean_only', 'spot_clean'] as const) {
      const dry = selectCareWashMethod(unread, method);
      assert.equal(dry.waterTempC, 0);
      assert.equal(selectCareWashMethod(dry, 'machine_normal').waterTempC, undefined);
    }
  });

  it('keeps label words before sync when the form has no recognized care choices', () => {
    const rawLabelText = { waterTempC: '50°C' };
    const care = resolveGarmentCareProfile({
      fabric: 'Wool', garment_details: { care_label_text: rawLabelText },
    });
    assert.deepEqual(care.rawLabelText, rawLabelText);
    assert.equal(care.source, 'care_label_scan');
    assert.equal(care.waterTempC, undefined);
    assert.equal(care.washMethod, undefined);
  });

  it('keeps colors apart inside one delicate load and never says one course for unknown colors', () => {
    const knit = (id: number, color_name?: string) => ({ id, name: '니트', fabric: 'Wool', color_name });
    for (const pair of [['버건디', '아이보리'], ['네이비', '화이트'], ['화이트', undefined]]) {
      const plan = sortLaundryBasket([knit(1, pair[0]), knit(2, pair[1])]);
      assert.equal(plan.canWashTogether, false, String(pair));
      assert.doesNotMatch(plan.headlineKo, /함께 세탁할 수|1개 코스/);
    }
    assert.equal(sortLaundryBasket([knit(1, '네이비'), knit(2, '블랙')]).canWashTogether, true);
    const plan = sortLaundryBasket([
      { id: 1, name: '청바지', fabric: 'Denim' },
      { id: 2, name: '티셔츠', fabric: 'Cotton' },
    ]);
    assert.equal(plan.canWashTogether, false);
    assert.match(plan.headlineKo, /알 수 없는 옷/);
  });

  it('does not put strong dyes, wash-alone items or items without color evidence into one wash', () => {
    const edited = { washMethod: 'machine_normal', waterTempC: 30, source: 'user_edited' };
    const pairs: Record<string, any>[][] = [
      [{ name: '셔츠', fabric: 'Cotton', color_name: '버건디' }, { name: '티', fabric: 'Cotton', color_name: '네이비' }],
      [{ name: '니트', fabric: 'Wool', color_name: '레드' }, { name: '니트', fabric: 'Wool', color_name: '블랙' }],
      [{ name: '티', fabric: 'Cotton', color_name: '블랙', care_tip: 'Wash separately from white clothes' }, { name: '셔츠', fabric: 'Cotton', color_name: '화이트' }],
      [{ name: '셔츠', color_name: '화이트', care_tip: '세탁 라벨 확인' }, { name: '티', fabric: 'Cotton', color_name: '화이트' }],
      [{ name: '셔츠', color_name: '화이트', care_tip: '물세탁 금지' }, { name: '티', fabric: 'Cotton', color_name: '화이트' }],
      [{ name: '레이스 스카프', fabric: 'Polyester', color_name: '블랙', care_tip: '단독 손세탁' }, { name: '니트', fabric: 'Wool', color_name: '블랙' }],
      [{ name: '셔츠', fabric: 'Cotton', care_profile: { ...resolveGarmentCareProfile({ name: '셔츠', fabric: 'Cotton' }), source: 'user_edited' } }, { name: '셔츠', fabric: 'Cotton', color_name: '네이비' }],
      [{ name: '화이트 데님', fabric: 'Denim', color_name: '화이트' }, { name: '청바지', fabric: 'Denim', color_name: '인디고' }],
      [{ name: '데님', fabric: 'Denim', color_hex: '#FFFFFF' }, { name: '청바지', fabric: 'Denim', color_name: '인디고' }],
      [{ name: '상의', care_profile: edited }, { name: '티', fabric: 'Cotton', color_name: '네이비' }],
    ];
    for (const [i, pair] of pairs.entries()) {
      const plan = sortLaundryBasket(pair.map((g, id) => ({ ...g, id: id + 1 })));
      assert.equal(plan.canWashTogether, false, `pair ${i}`);
      assert.doesNotMatch(plan.headlineKo, /함께 세탁할 수|1개 코스/, `pair ${i}`);
    }
    const together: Record<string, any>[][] = [
      [{ name: '청바지', fabric: 'Denim' }, { name: '데님 셔츠', fabric: 'Denim' }],
      [{ name: '티', fabric: 'Cotton', color_name: '블랙' }, { name: '티', fabric: 'Cotton', color_name: '네이비' }],
      [{ name: '상의', care_profile: { ...edited, colorGroup: 'dark_vivid', colorBleedRisk: 'low' } }, { name: '티', fabric: 'Cotton', color_name: '네이비' }],
      [{ name: '셔츠', color_name: '화이트', care_tip: '세탁기 30도' }, { name: '티', fabric: 'Cotton', color_name: '화이트' }],
    ];
    for (const [i, pair] of together.entries()) {
      assert.equal(sortLaundryBasket(pair.map((g, id) => ({ ...g, id: id + 1 }))).canWashTogether, true, `together ${i}`);
    }
  });

  it('sorts mixed laundry basket into wash buckets and flags critical conflicts', () => {
    const garments = [
      { id: 1, name: '캐시미어 코트', category: 'outer', fabric: 'Cashmere', color_name: '블랙' },
      { id: 2, name: '울 니트', category: 'top', subcategory: 'knit', fabric: 'Wool', color_name: '그레이' },
      { id: 3, name: '생지 데님', category: 'bottom', subcategory: 'denim', fabric: 'Raw Denim', color_name: '인디고' },
      { id: 4, name: '화이트 코튼 티셔츠', category: 'top', fabric: 'Cotton', color_name: '화이트', color_hex: '#FFFFFF' },
    ];

    const plan = sortLaundryBasket(garments);
    assert.equal(plan.totalCount, 4);
    assert.equal(plan.canWashTogether, false);

    const bucketKeys = plan.buckets.map((b) => b.key);
    assert.ok(bucketKeys.includes('dry_clean'));
    assert.ok(bucketKeys.includes('wool_hand'));
    assert.ok(bucketKeys.includes('dark_normal'));
    assert.ok(bucketKeys.includes('light_normal'));

    const conflictCodes = plan.conflicts.map((c) => c.code);
    assert.ok(conflictCodes.includes('dry_clean_mixed'));
    assert.ok(conflictCodes.includes('wool_shrink_risk'));
    assert.ok(conflictCodes.includes('color_bleed_risk'));
    assert.ok(conflictCodes.includes('no_tumble_dry'));
    assert.equal(plan.conflicts.some((c) => c.id === 'color-bleed-risk-same-load'), false);
  });

  it('sends inferred garments without fabric data to check_label and explains the missing fabric', () => {
    const plan = sortLaundryBasket([{ id: 1, name: '기본 티셔츠', category: 'top' }]);
    assert.equal(plan.canWashTogether, false);
    assert.equal(plan.buckets.length, 1);
    assert.equal(plan.buckets[0].key, 'check_label');
    assert.equal(
      plan.headlineKo,
      '1벌은 소재를 몰라서 세탁 방법을 정하지 못했어요. 세탁 라벨을 확인하세요.'
    );
    assert.equal(
      plan.headlineEn,
      '1 item has no fabric information. Check the care labels before washing.'
    );

    const multiPlan = sortLaundryBasket([
      { id: 1, name: '기본 티셔츠', category: 'top' },
      { id: 2, name: '스트라이프 셔츠', category: 'top' },
    ]);
    assert.equal(
      multiPlan.headlineKo,
      '2벌은 소재를 몰라서 세탁 방법을 정하지 못했어요. 세탁 라벨을 확인하세요.'
    );
    assert.equal(
      multiPlan.headlineEn,
      '2 items have no fabric information. Check the care labels before washing.'
    );
  });

  it('flags dark-on-dark color bleed between a burgundy cotton shirt and denim', () => {
    const plan = sortLaundryBasket([
      { id: 1, name: '버건디 셔츠', category: 'top', fabric: 'Cotton', color_name: '버건디' },
      { id: 2, name: '청바지', category: 'bottom', fabric: 'Cotton', color_name: '인디고' },
    ]);
    assert.equal(plan.canWashTogether, false);
    assert.equal(plan.buckets.length, 1);
    assert.equal(plan.buckets[0].key, 'dark_normal');
    const darkConflict = plan.conflicts.find((c) => c.id === 'color-bleed-risk-same-load');
    assert.ok(darkConflict);
    assert.equal(darkConflict.severity, 'critical');
    assert.equal(darkConflict.code, 'color_bleed_risk');
    assert.equal(darkConflict.titleKo, '함께 빨면 이염될 수 있어요');
    assert.equal(darkConflict.titleEn, 'These colors may bleed onto each other');
    assert.equal(darkConflict.detailKo, '진한 색은 밝은 색이나 다른 색과 따로 빨아 주세요.');
    assert.equal(
      darkConflict.detailEn,
      'Wash deep colors apart from light or different colors.'
    );
    assert.deepEqual(darkConflict.affectedGarmentIds, [1, 2]);
    assert.equal(plan.headlineKo, '이염될 수 있는 옷이 있어요. 따로 빨아 주세요.');
    assert.equal(plan.headlineEn, 'Some items may bleed color. Wash them separately.');
  });

  it('marks a single silk item as not washable together with dry-clean guidance', () => {
    const plan = sortLaundryBasket([
      { id: 1, name: '실크 블라우스', category: 'top', fabric: 'Silk', color_name: '아이보리' },
    ]);
    assert.equal(plan.canWashTogether, false);
    assert.equal(plan.buckets.length, 1);
    assert.equal(plan.buckets[0].key, 'dry_clean');
    assert.equal(plan.headlineKo, '물세탁하지 말고 세탁소에 맡기세요. 세탁 라벨도 확인하세요.');
    assert.equal(
      plan.headlineEn,
      'Do not wash in water. Take to a dry cleaner and check the care label.'
    );
  });

  it('marks two silk items as not washable together with dry-clean guidance', () => {
    const plan = sortLaundryBasket([
      { id: 1, name: '실크 블라우스', category: 'top', fabric: 'Silk', color_name: '아이보리' },
      { id: 2, name: '실크 셔츠', category: 'top', fabric: 'Silk', color_name: '블랙' },
    ]);
    assert.equal(plan.canWashTogether, false);
    assert.equal(plan.buckets.length, 1);
    assert.equal(plan.buckets[0].key, 'dry_clean');
    assert.equal(plan.headlineKo, '물세탁하지 말고 세탁소에 맡기세요. 세탁 라벨도 확인하세요.');
    assert.equal(
      plan.headlineEn,
      'Do not wash in water. Take to a dry cleaner and check the care label.'
    );
  });

  it('marks sneakers as not washable together with spot-clean guidance', () => {
    const plan = sortLaundryBasket([
      { id: 1, name: '화이트 스니커즈', category: 'shoes', subcategory: 'sneakers', color_name: '화이트' },
    ]);
    assert.equal(plan.canWashTogether, false);
    assert.equal(plan.buckets.length, 1);
    assert.equal(plan.buckets[0].key, 'spot_clean');
    assert.equal(plan.headlineKo, '세탁기에 넣지 말고 부분 세탁하세요. 세탁 라벨도 확인하세요.');
    assert.equal(
      plan.headlineEn,
      'Do not machine wash. Spot clean and check the care label.'
    );
  });

  it('allows two white cotton items in one wash without saying safe', () => {
    const plan = sortLaundryBasket([
      { id: 1, name: '화이트 티셔츠', category: 'top', fabric: 'Cotton', color_name: '화이트' },
      { id: 2, name: '화이트 셔츠', category: 'top', fabric: 'Cotton', color_name: '화이트' },
    ]);
    assert.equal(plan.canWashTogether, true);
    assert.equal(plan.buckets.length, 1);
    assert.equal(plan.buckets[0].key, 'light_normal');
    assert.equal(
      plan.headlineKo,
      '2벌은 한 코스로 함께 세탁할 수 있어요. 세탁 전에 라벨을 확인하세요.'
    );
    assert.equal(
      plan.headlineEn,
      '2 items can go in one wash. Check the care labels first.'
    );
    assert.doesNotMatch(plan.headlineKo, /안전/);
    assert.doesNotMatch(plan.headlineEn, /safe/i);
  });

  it('blocks washing together when a cotton garment has unknown color in a multi-item machine load', () => {
    const plan = sortLaundryBasket([
      { id: 1, name: '기본 티셔츠', category: 'top', fabric: 'Cotton' },
      { id: 2, name: '네이비 티셔츠', category: 'top', fabric: 'Cotton', color_name: '네이비' },
    ]);
    assert.equal(plan.canWashTogether, false);
    assert.equal(plan.buckets.length, 1);
    assert.equal(plan.buckets[0].key, 'dark_normal');
    assert.equal(plan.conflicts.some((c) => c.severity === 'critical'), false);
    assert.equal(
      plan.headlineKo,
      '이염될 색인지 알 수 없는 옷이 있어요. 세탁 라벨을 확인하고 따로 빨아 주세요.'
    );
    assert.equal(
      plan.headlineEn,
      'Some items may or may not bleed color. Check the care labels and wash them separately.'
    );
  });

  it('keeps a user_edited machine_normal profile without fabric usable', () => {
    const plan = sortLaundryBasket([
      {
        id: 1,
        name: '기본 티셔츠',
        category: 'top',
        garment_details: {
          care_profile: {
            source: 'user_edited',
            washMethod: 'machine_normal',
            waterTempC: 30,
            colorGroup: 'white_light',
            colorBleedRisk: 'low',
          },
        },
      },
    ]);
    assert.equal(plan.canWashTogether, true);
    assert.equal(plan.buckets.length, 1);
    assert.equal(plan.buckets[0].key, 'light_normal');
    assert.equal(
      plan.headlineKo,
      '이 옷은 아래 코스로 세탁하면 돼요. 세탁 전에 라벨을 확인하세요.'
    );
    assert.equal(
      plan.headlineEn,
      'Wash this item on the course below. Check the care label first.'
    );
  });

  it('does not treat jeans named 청바지 without fabric as care unknown', () => {
    const plan = sortLaundryBasket([{ id: 1, name: '청바지', category: 'bottom' }]);
    assert.equal(plan.canWashTogether, true);
    assert.equal(plan.buckets.length, 1);
    assert.equal(plan.buckets[0].key, 'dark_normal');
    assert.equal(
      plan.headlineKo,
      '이 옷은 아래 코스로 세탁하면 돼요. 세탁 전에 라벨을 확인하세요.'
    );
    assert.equal(
      plan.headlineEn,
      'Wash this item on the course below. Check the care label first.'
    );
  });

  it('extracts worn garment IDs from calendar logs within the last 7 days', () => {
    const logs = [
      { worn_date: '2026-11-21', outfit_id: 101 },
      { worn_date: '2026-11-18', garment_ids: [3, 4] },
      { worn_date: '2026-11-01', outfit_id: 102 }, // older than 7 days
    ];
    const outfits = [
      { id: 101, items: [{ id: 1 }, { id: 2 }] },
      { id: 102, items: [{ id: 99 }] },
    ];
    const ids = extractRecentCalendarGarmentIds(logs, outfits, 7, '2026-11-22');
    assert.deepEqual(ids.sort((a, b) => a - b), [1, 2, 3, 4]);
  });

  it('reads item_ids and items without outfits and excludes planned, non-worn, future, and invalid rows', () => {
    const logs = [
      { worn_date: '2026-11-22', status: 'worn', outfit_id: null, item_ids: [10, 11] },
      { worn_date: '2026-11-20', status: 'worn', item_ids: [], items: [{ id: 12 }, { id: 13 }] },
      { worn_date: '2026-11-15', status: 'worn', item_ids: '[14, 10, 0, -2]' }, // exact 7-day boundary
      { worn_date: '2026-11-14', status: 'worn', item_ids: [90] }, // 8 days ago
      { worn_date: '2026-11-21', status: 'planned', outfit_id: 201, item_ids: [91], items: [{ id: 92 }] },
      { worn_date: '2026-11-21', status: 'cancelled', item_ids: [93] },
      { worn_date: '2026-11-23', status: 'worn', item_ids: [94] }, // after today
      { worn_date: '2026-02-30', status: 'worn', item_ids: [95] }, // invalid date
    ];
    const outfits = [{ id: 201, items: [{ id: 96 }] }];
    const ids = extractRecentCalendarGarmentIds(logs, outfits, 7, '2026-11-22');
    assert.deepEqual(ids.sort((a, b) => a - b), [10, 11, 12, 13, 14]);
  });

  it('counts what was worn that day, not what the linked outfit became later', () => {
    const logs = [
      { worn_date: '2026-11-21', status: 'worn', outfit_id: 301, item_ids: [20], items: [{ id: 20 }] },
      { worn_date: '2026-11-20', status: 'worn', outfit_id: 302, item_ids: [], items: [] },
    ];
    const outfits = [
      { id: 301, item_ids: [21], items: [{ id: 21 }] },
      { id: 302, item_ids: '[22]', items: [{ id: 22 }] },
    ];
    const ids = extractRecentCalendarGarmentIds(logs, outfits, 7, '2026-11-22');
    assert.deepEqual(ids.sort((a, b) => a - b), [20, 22]);
  });

  it('infers default nearby care service type from garment material', () => {
    assert.equal(
      inferDefaultCareServiceType({ name: '가죽 자켓', category: 'outer', fabric: 'Leather' }),
      'leather_care'
    );
    assert.equal(
      inferDefaultCareServiceType({ name: '캐시미어 코트', category: 'outer', fabric: 'Cashmere' }),
      'dry_clean'
    );
  });

  it('keeps unread care values unknown and never turns empty tumbleDry into allowed', () => {
    for (const emptyProfile of [null, undefined, {}, { washMethod: 'machine_normal' }]) {
      assert.equal(getCareFieldState(emptyProfile, 'tumbleDry'), 'unknown');
      assert.equal(getCareFieldState(emptyProfile, 'needsLaundryNet'), 'unknown');
      assert.equal(getCareFieldState(emptyProfile, 'colorBleedRisk'), 'unknown');

      assert.equal(getCareFieldLabel(emptyProfile, 'tumbleDry', 'ko'), '건조기: 확인 안 됨');
      assert.equal(getCareFieldLabel(emptyProfile, 'tumbleDry', 'en'), 'Dryer: Not checked');
      assert.equal(getCareFieldLabel(emptyProfile, 'needsLaundryNet', 'ko'), '세탁망: 확인 안 됨');
      assert.equal(getCareFieldLabel(emptyProfile, 'needsLaundryNet', 'en'), 'Mesh bag: Not checked');
      assert.equal(getCareFieldLabel(emptyProfile, 'colorBleedRisk', 'ko'), '이염: 확인 안 됨');
      assert.equal(getCareFieldLabel(emptyProfile, 'colorBleedRisk', 'en'), 'Color bleed: Not checked');
    }

    assert.equal(getCareFieldLabel({ tumbleDry: 'low_heat' }, 'tumbleDry', 'ko'), '저온 건조');
    assert.equal(getCareFieldLabel({ tumbleDry: 'allowed' }, 'tumbleDry', 'en'), 'Tumble Dry OK');
    assert.equal(getCareFieldLabel({ needsLaundryNet: false }, 'needsLaundryNet', 'ko'), '세탁망 불필요');
    assert.equal(getCareFieldLabel({ colorBleedRisk: 'medium' }, 'colorBleedRisk', 'en'), 'Medium Bleed Risk');
    assert.equal(getCareFieldLabel({ colorBleedRisk: 'low' }, 'colorBleedRisk', 'ko'), '이염 위험 낮음');

    assert.equal(getNextTumbleDryPolicy(undefined), 'no_tumble_flat');
    assert.equal(getNextTumbleDryPolicy('no_tumble_flat'), 'low_heat');
    assert.equal(getNextTumbleDryPolicy('no_tumble_hang'), 'low_heat');
    assert.equal(getNextTumbleDryPolicy('low_heat'), 'allowed');
    assert.equal(getNextTumbleDryPolicy('allowed'), 'no_tumble_flat');

    const inferredEmpty = inferGarmentCareProfile({});
    assert.equal(inferredEmpty.tumbleDry, undefined);
    const inferredCotton = inferGarmentCareProfile({ id: 20, name: '코튼 셔츠', category: 'top', fabric: 'Cotton' });
    assert.equal(inferredCotton.tumbleDry, undefined);

    const unresolvedWithEmptyStored = resolveGarmentCareProfile({
      id: 21,
      name: '코튼 셔츠',
      category: 'top',
      fabric: 'Cotton',
      garment_details: {
        care_profile: { washMethod: 'machine_normal', tumbleDry: '', source: 'user_edited' },
      },
    });
    assert.equal(unresolvedWithEmptyStored.tumbleDry, undefined);

    const sanitizedNoFallbackPermission = sanitizeGarmentCareProfile(
      { washMethod: 'machine_normal' },
      { ...inferredCotton, tumbleDry: 'allowed' }
    );
    assert.equal(sanitizedNoFallbackPermission.tumbleDry, undefined);

    const sanitizedMissingRaw = sanitizeGarmentCareProfile(null, {
      ...inferredCotton,
      tumbleDry: 'allowed',
    });
    assert.equal(sanitizedMissingRaw.tumbleDry, undefined);

    const explicitAllowed = resolveGarmentCareProfile({
      id: 22,
      name: '코튼 셔츠',
      category: 'top',
      fabric: 'Cotton',
      garment_details: {
        care_profile: { washMethod: 'machine_normal', tumbleDry: 'allowed', source: 'care_label_scan' },
      },
    });
    assert.equal(explicitAllowed.tumbleDry, 'allowed');

    const inferredUnderwear = inferGarmentCareProfile({ id: 23, name: '면 양말', category: 'accessory' });
    assert.equal(inferredUnderwear.tumbleDry, 'low_heat');

    assert.deepEqual(formatCareSummaryTokens({ washMethod: 'machine_normal' }, 'ko'), ['일반 물세탁']);
    assert.deepEqual(formatCareSummaryTokens({ tumbleDry: '' as never }, 'en'), []);
  });

  it('derives the single stored care profile source honestly from per-field origins', () => {
    assert.equal(deriveCareProfileSource(null, {}), null);
    assert.equal(deriveCareProfileSource(undefined, {}), null);
    assert.equal(deriveCareProfileSource({}, { washMethod: 'label' }), null);

    // Single origins (including falsy valid values 0 and false)
    assert.deepEqual(
      deriveCareProfileSource(
        { washMethod: 'dry_clean_only', waterTempC: 0, needsLaundryNet: false },
        { washMethod: 'label', waterTempC: 'label', needsLaundryNet: 'label' }
      ),
      { source: 'care_label_scan' }
    );
    assert.deepEqual(
      deriveCareProfileSource(
        { washMethod: 'machine_normal', tumbleDry: 'no_tumble_hang' },
        { washMethod: 'photo', tumbleDry: 'photo' }
      ),
      { source: 'inferred' }
    );
    assert.deepEqual(
      deriveCareProfileSource({ needsLaundryNet: true }, { needsLaundryNet: 'hand' }),
      { source: 'user_edited' }
    );

    // Bleach-only label scan after photo guesses must return mixed without analysisSource
    assert.deepEqual(
      deriveCareProfileSource(
        { washMethod: 'machine_normal', tumbleDry: 'no_tumble_hang', bleach: 'no_bleach' },
        { washMethod: 'photo', tumbleDry: 'photo', bleach: 'label' }
      ),
      { source: 'mixed' }
    );

    // Label + hand and photo + hand keep provenance; all three together omit analysisSource
    assert.deepEqual(
      deriveCareProfileSource(
        { washMethod: 'hand_wash', bleach: 'no_bleach' },
        { washMethod: 'hand', bleach: 'label' }
      ),
      { source: 'mixed', analysisSource: 'care_label_scan' }
    );
    assert.deepEqual(
      deriveCareProfileSource(
        { washMethod: 'hand_wash', waterTempC: 30 },
        { washMethod: 'hand', waterTempC: 'photo' }
      ),
      { source: 'mixed', analysisSource: 'inferred' }
    );
    assert.deepEqual(
      deriveCareProfileSource(
        { washMethod: 'hand_wash', waterTempC: 30, bleach: 'no_bleach' },
        { washMethod: 'hand', waterTempC: 'photo', bleach: 'label' }
      ),
      { source: 'mixed' }
    );

    // Absent keys in fieldOrigins are ignored; missing origin on a present key never claims label
    assert.deepEqual(
      deriveCareProfileSource(
        { bleach: 'no_bleach' },
        { washMethod: 'photo', bleach: 'label' }
      ),
      { source: 'care_label_scan' }
    );
    assert.deepEqual(
      deriveCareProfileSource(
        { washMethod: 'machine_normal', bleach: 'no_bleach' },
        { bleach: 'label' }
      ),
      { source: 'mixed' }
    );
    assert.deepEqual(
      deriveCareProfileSource({ needsLaundryNet: true, source: 'user_edited' }, {}),
      { source: 'user_edited' }
    );
    assert.deepEqual(deriveCareProfileSource({ washMethod: 'machine_normal' }, {}), {
      source: 'inferred',
    });
  });
});

describe('Styling Density, TPO Inference, 0°/180° Tag Pins, and Outfit Rationale', () => {
  it('filters equipped slots cleanly by Minimal / Balanced / Layered and Bag/Accessory toggles', () => {
    const fullSlots = {
      outer: { id: 1, name: '트렌치 코트' },
      outer_mid: { id: 2, name: '울 가디건' },
      top: { id: 3, name: '코튼 셔츠' },
      bottom: { id: 4, name: '슬랙스' },
      shoes: { id: 5, name: '로퍼' },
      acc_bag: { id: 6, name: '레더 토트백' },
      acc_eye: { id: 7, name: '안경' },
      acc_ring: { id: 8, name: '실버 링' },
    };

    const minimalNoBag = applyStylingDensityFilter(
      fullSlots,
      { density: 'minimal', includeBag: false, includeAccessory: false },
      { tempMax: 20, tempMin: 14 }
    );
    assert.equal(minimalNoBag.outer_mid, null);
    assert.equal(minimalNoBag.outer, null);
    assert.equal(minimalNoBag.acc_bag, null);
    assert.equal(minimalNoBag.acc_eye, null);
    assert.equal(minimalNoBag.acc_ring, null);
    assert.ok(minimalNoBag.top && minimalNoBag.bottom && minimalNoBag.shoes);

    const balancedWithBag = applyStylingDensityFilter(
      fullSlots,
      { density: 'balanced', includeBag: true, includeAccessory: false },
      { tempMax: 18, tempMin: 14 }
    );
    assert.ok(balancedWithBag.outer);
    assert.equal(balancedWithBag.outer_mid, null);
    assert.ok(balancedWithBag.acc_bag);
    assert.equal(balancedWithBag.acc_eye, null);

    const layeredFull = applyStylingDensityFilter(
      fullSlots,
      { density: 'layered', includeBag: true, includeAccessory: true },
      { tempMax: 10, tempMin: 3 }
    );
    assert.ok(layeredFull.outer && layeredFull.outer_mid && layeredFull.acc_bag && layeredFull.acc_eye);
  });

  it('infers TPO category from Google Places types and Korean/English place names', () => {
    assert.equal(inferTpoFromPlaceTypes('corporate_office', [], '여의도 IFC').tpoCategory, 'office');
    assert.equal(inferTpoFromPlaceTypes('cafe', ['coffee_shop'], '성수동 카페').tpoCategory, 'cafe_casual');
    assert.equal(inferTpoFromPlaceTypes('park', [], '한강공원').tpoCategory, 'outdoor_active');
    assert.equal(inferTpoFromPlaceTypes('art_gallery', [], '리움 미술관').tpoCategory, 'formal_dining');
  });

  it('renders interactive look tag pins strictly at 0° and 180° and returns empty for side angles', () => {
    const slots = {
      top: { id: 1, name: '울 크루넥 니트', brand: 'COS', product_code: 'COS-101', price: 150000, fabric: 'Wool 100%' },
      bottom: { id: 2, name: '와이드 슬랙스', brand: 'Lemaire', product_code: 'LM-202', price: 540000, fabric: 'Wool Twill' },
      shoes: { id: 3, name: '더비 슈즈', brand: 'Paraboot', product_code: 'PB-303', price: 620000, fabric: 'Calf Leather' },
    };

    const frontPins = buildLookTagPins({ slots, viewAngleDeg: 0, lang: 'ko' });
    const backPins = buildLookTagPins({ slots, viewAngleDeg: 180, lang: 'ko' });
    const side45 = buildLookTagPins({ slots, viewAngleDeg: 45, lang: 'ko' });
    const side90 = buildLookTagPins({ slots, viewAngleDeg: 90, lang: 'ko' });
    const side270 = buildLookTagPins({ slots, viewAngleDeg: 270, lang: 'ko' });

    assert.equal(frontPins.length, 3);
    assert.equal(backPins.length, 3);
    assert.equal(side45.length, 0);
    assert.equal(side90.length, 0);
    assert.equal(side270.length, 0);

    assert.equal(frontPins[0].brand, 'COS');
    assert.equal(frontPins[0].productCode, 'COS-101');
    assert.ok(frontPins[0].priceText.includes('150,000'));
    assert.equal(frontPins[0].materialText, 'Wool 100%');
  });

  it('builds a 4-row Outfit Rationale Note reflecting Place/TPO, Weather, Density, and Skin Tone', () => {
    const note = buildOutfitRationaleNote({
      slots: {
        outer: { id: 1, name: '네이비 블레이저', color_name: '네이비' },
        top: { id: 2, name: '화이트 셔츠', color_name: '화이트' },
        bottom: { id: 3, name: '차콜 슬랙스', color_name: '차콜' },
        shoes: { id: 4, name: '블랙 로퍼', color_name: '블랙' },
      },
      weather: { avgTemp: 15, tempMin: 11, tempMax: 18, summary: '맑음' },
      selectedPlace: {
        placeId: 'p1',
        name: '여의도 IFC몰',
        formattedAddress: '서울 영등포구',
        lat: 37.525,
        lng: 126.925,
        tpoCategory: 'office',
        tpoLabelKo: '오피스 · 비즈니스',
        tpoLabelEn: 'Office · Business',
      },
      stylingPref: { density: 'balanced', includeBag: true, includeAccessory: false },
      skinProfile: { seasonLabel: '겨울 쿨톤' },
      lang: 'ko',
    });

    assert.equal(note.equippedCount, 4);
    assert.equal(note.items.length, 4);
    assert.ok(note.headline.includes('여의도 IFC몰'));
    assert.ok(note.items.some((r) => r.key === 'tpo' && r.summary.includes('여의도 IFC몰')));
    assert.ok(note.items.some((r) => r.key === 'density' && r.summary.includes('밸런스')));
  });
});

describe('Laundry basket pending completions and offline queue coalescing', () => {
  it('persists pending completions across reload, keeps them on offline queue or conflict, and clears only once accepted', async () => {
    const store = new Map<string, string>();
    const prevWindow = globalThis.window;
    const mockLocalStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    globalThis.window = {
      localStorage: mockLocalStorage,
      dispatchEvent: () => true,
    } as unknown as Window & typeof globalThis;

    const prevMemberId = getCurrentDeviceMemberId();
    const closetKey = 'closet_test';
    const memberId = 101;
    setCurrentDeviceMemberId(memberId);

    try {
      addManyToLaundryBasket([11, 22, 33], closetKey);
      const c1 = { id: 'comp_reload_1', washDate: '2026-12-24', garmentIds: [11] };
      const c2 = { id: 'comp_reload_2', washDate: '2026-12-24', garmentIds: [22] };
      const afterWash1 = markLaundryItemsWashed([11], c1, closetKey);
      const offlineRes = await pushLaundryBasketToServer(closetKey, afterWash1, async () => ({
        ok: true,
        offlineQueued: true,
      }));
      assert.equal(offlineRes.offlineQueued, true);

      markLaundryItemsWashed([22], c2, closetKey);

      // Simulate reload by reading straight from persisted localStorage.
      const reloaded = loadLaundryBasket(closetKey, memberId);
      assert.deepEqual(reloaded.garmentIds, [33]);
      assert.deepEqual(reloaded.completions, [c1, c2]);

      // Conflict keeps pending completions until the server accepts a save.
      const conflictRes = await pushLaundryBasketToServer(closetKey, reloaded, async () => {
        const err = new Error('conflict') as Error & {
          status?: number;
          data?: { basket?: Record<string, unknown> };
        };
        err.status = 409;
        err.data = {
          basket: {
            garmentIds: [33],
            lastWashedByGarmentId: { '11': '2026-12-24' },
            version: 2,
            initialized: true,
          },
        };
        throw err;
      });
      assert.equal(conflictRes.ok, false);
      assert.equal(conflictRes.conflict, true);
      assert.deepEqual(loadLaundryBasket(closetKey, memberId).completions, [c1, c2]);

      // Removing a rejected online completion drops only that id.
      removePendingLaundryCompletion('comp_reload_2', closetKey, memberId);
      assert.deepEqual(loadLaundryBasket(closetKey, memberId).completions, [c1]);
      markLaundryItemsWashed([22], c2, closetKey);

      // Next sync sends pending completions with the remote basket version and clears them on acceptance.
      const putBodies: Array<Record<string, unknown>> = [];
      const synced = await syncLaundryBasketWithServer(closetKey, async (reqPath, init) => {
        if (!init?.method || init.method === 'GET') {
          return {
            ok: true,
            basket: {
              garmentIds: [33],
              lastWashedByGarmentId: {},
              version: 2,
              initialized: true,
            },
          };
        }
        assert.equal(reqPath, '/laundry-basket');
        const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
        putBodies.push(body);
        return {
          ok: true,
          basket: {
            garmentIds: body.garmentIds,
            lastWashedByGarmentId: body.lastWashedByGarmentId,
            version: 3,
            initialized: true,
          },
          completions: [
            { id: c1.id, status: 'saved' },
            { id: c2.id, status: 'saved' },
          ],
        };
      });
      assert.equal(putBodies.length, 1);
      assert.equal(putBodies[0].baseVersion, 2);
      assert.deepEqual(putBodies[0].completions, [c1, c2]);
      assert.equal(synced.completions, undefined);
      assert.equal(loadLaundryBasket(closetKey, memberId).completions, undefined);
    } finally {
      setCurrentDeviceMemberId(prevMemberId);
      globalThis.window = prevWindow;
    }
  });

  it('preserves and deduplicates laundry completions when offlineSync coalesces PUT /laundry-basket', async () => {
    const c1 = { id: 'q_comp_1', washDate: '2026-12-24', garmentIds: [1] };
    const c2 = { id: 'q_comp_2', washDate: '2026-12-24', garmentIds: [2] };

    await enqueueOfflineMutation({
      path: '/laundry-basket',
      method: 'PUT',
      body: {
        closet_owner: 'closet_offline_coalesce',
        garmentIds: [2, 3],
        lastWashedByGarmentId: { '1': '2026-12-24' },
        baseVersion: 4,
        completions: [c1],
      },
    });
    // Later toggle without completions must not wipe c1.
    await enqueueOfflineMutation({
      path: '/laundry-basket',
      method: 'PUT',
      body: {
        closet_owner: 'closet_offline_coalesce',
        garmentIds: [2],
        lastWashedByGarmentId: {},
        baseVersion: 5,
      },
    });
    // Second completion using legacy single `completion` field merges with c1.
    await enqueueOfflineMutation({
      path: '/laundry-basket',
      method: 'PUT',
      body: {
        closet_owner: 'closet_offline_coalesce',
        garmentIds: [],
        lastWashedByGarmentId: { '2': '2026-12-24' },
        completion: c2,
      },
    });

    const sentBodies: Array<Record<string, unknown>> = [];
    const flushed = await flushOfflineQueue(async (reqPath, opts) => {
      if (reqPath === '/laundry-basket') {
        sentBodies.push(JSON.parse(String(opts.body || '{}')) as Record<string, unknown>);
      }
      return {
        ok: true,
        completions: [
          { id: c1.id, status: 'saved' },
          { id: c2.id, status: 'saved' },
        ],
      };
    });
    assert.equal(flushed, 1);
    assert.equal(sentBodies.length, 1);
    assert.equal(sentBodies[0].baseVersion, 4);
    assert.equal('completion' in sentBodies[0], false);
    assert.deepEqual(sentBodies[0].completions, [c1, c2]);
    assert.deepEqual(sentBodies[0].lastWashedByGarmentId, {
      '1': '2026-12-24',
      '2': '2026-12-24',
    });
  });
});

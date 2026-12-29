import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildStudioOutfitExplanation,
  computeIsActiveVariantCustomEdited,
  curateStyledRecommendations,
  normalizeServerVariants,
  readStoredLookStyleConfig,
  stripDirectorFields,
  writeStoredLookStyleConfig,
} from '../../src/components/studio/outfitStudioRecommendations.ts';
import {
  MISSING_OUTER_RATIONALE_EN,
  MISSING_OUTER_RATIONALE_KO,
} from '../../src/shared/outfitStylingEngine.js';
import {
  DEFAULT_LOOK_STYLE_CONFIG,
  EMPTY_STUDIO_SLOTS,
  LOOK_STYLE_PRESETS,
} from '../../src/components/studio/outfitStudioConstants.ts';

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

describe('outfitStudioRecommendations (pure Look 1/2 curation, paywall & explanation helpers)', () => {
  const sampleGarments = [
    {
      id: 11,
      category: 'outer',
      subcategory: 'coat',
      name: 'Charcoal Wool Coat',
      color_name: 'Charcoal',
      color_hex: '#36363A',
      formality: 'smart',
      seasons: ['가을', '겨울'],
      min_temp: -2,
      max_temp: 16,
    },
    {
      id: 12,
      category: 'outer',
      subcategory: 'jacket',
      name: 'Navy Bomber Jacket',
      color_name: 'Navy',
      color_hex: '#1E293B',
      formality: 'casual',
      seasons: ['봄', '가을'],
      min_temp: 6,
      max_temp: 20,
    },
    {
      id: 21,
      category: 'top',
      subcategory: 'shirt',
      name: 'White Oxford Shirt',
      color_name: 'White',
      color_hex: '#F8FAFC',
      formality: 'smart',
      seasons: ['봄', '여름', '가을', '겨울'],
      min_temp: 5,
      max_temp: 28,
    },
    {
      id: 22,
      category: 'top',
      subcategory: 'knit',
      name: 'Beige Merino Knit',
      color_name: 'Beige',
      color_hex: '#D6C7B2',
      formality: 'casual',
      seasons: ['봄', '가을', '겨울'],
      min_temp: 2,
      max_temp: 20,
    },
    {
      id: 23,
      category: 'top',
      subcategory: 'sweatshirt',
      name: 'Heather Gray Sweatshirt',
      color_name: 'Gray',
      color_hex: '#94A3B8',
      formality: 'casual',
      seasons: ['봄', '가을', '겨울'],
      min_temp: 4,
      max_temp: 22,
    },
    {
      id: 31,
      category: 'bottom',
      subcategory: 'slacks',
      name: 'Black Wool Slacks',
      color_name: 'Black',
      color_hex: '#18181B',
      formality: 'smart',
      seasons: ['봄', '가을', '겨울'],
      min_temp: 0,
      max_temp: 22,
    },
    {
      id: 32,
      category: 'bottom',
      subcategory: 'denim',
      name: 'Indigo Straight Jeans',
      color_name: 'Indigo',
      color_hex: '#1E3A5F',
      formality: 'casual',
      seasons: ['봄', '가을', '겨울'],
      min_temp: 0,
      max_temp: 24,
    },
    {
      id: 41,
      category: 'shoes',
      subcategory: 'loafers',
      name: 'Black Penny Loafers',
      color_name: 'Black',
      color_hex: '#18181B',
      formality: 'smart',
      seasons: ['봄', '가을', '겨울'],
      min_temp: 0,
      max_temp: 28,
    },
    {
      id: 42,
      category: 'shoes',
      subcategory: 'sneakers',
      name: 'White Minimal Sneakers',
      color_name: 'White',
      color_hex: '#F8FAFC',
      formality: 'casual',
      seasons: ['봄', '여름', '가을', '겨울'],
      min_temp: -5,
      max_temp: 32,
    },
    {
      id: 51,
      category: 'accessory',
      subcategory: 'umbrella',
      name: 'Clear Rain Umbrella',
      color_name: 'Clear',
      color_hex: '#CBD5E1',
      formality: 'casual',
      seasons: ['봄', '여름', '가을', '겨울'],
      min_temp: -10,
      max_temp: 40,
    },
  ];

  it('reads and writes stored look style config with fallback and invalid-key sanitization', () => {
    assert.deepEqual(readStoredLookStyleConfig(), DEFAULT_LOOK_STYLE_CONFIG);

    const validKeyA = LOOK_STYLE_PRESETS[2]?.key || LOOK_STYLE_PRESETS[0].key;
    const validKeyB = LOOK_STYLE_PRESETS[3]?.key || LOOK_STYLE_PRESETS[1].key;

    withMockWindowStorage((store) => {
      assert.deepEqual(readStoredLookStyleConfig(), DEFAULT_LOOK_STYLE_CONFIG);

      writeStoredLookStyleConfig({
        look1Style: validKeyA,
        look2Style: validKeyB,
      });
      assert.deepEqual(readStoredLookStyleConfig(), {
        look1Style: validKeyA,
        look2Style: validKeyB,
      });

      store.set(
        'ainventory_look_style_config_v1',
        JSON.stringify({ look1Style: 'not_a_real_style', look2Style: validKeyA })
      );
      assert.deepEqual(readStoredLookStyleConfig(), {
        look1Style: DEFAULT_LOOK_STYLE_CONFIG.look1Style,
        look2Style: validKeyA,
      });
    });
  });

  it('normalizes server variants into 3 slots and locks variants 2 & 3 for free users', () => {
    const preset = LOOK_STYLE_PRESETS[0];
    const freeSingle = normalizeServerVariants(
      {
        id: 'commute',
        title: '출근 룩',
        items: [sampleGarments[2], sampleGarments[5], sampleGarments[7]],
        loadoutBySlot: { top: sampleGarments[2], bottom: sampleGarments[5] },
      },
      preset,
      false
    );
    assert.equal(freeSingle.length, 3);
    assert.equal(freeSingle[0].locked, false);
    assert.equal(freeSingle[0].available, true);
    assert.equal(freeSingle[1].locked, true);
    assert.equal(freeSingle[1].available, false);
    assert.equal(freeSingle[2].locked, true);

    const threeVariantServerRec = {
      id: 'commute',
      styleKey: 'business_casual',
      items: [sampleGarments[2], sampleGarments[5], sampleGarments[7]],
      variants: [
        { id: 'v1', variantIndex: 0, slotNumber: 1, available: true, items: [sampleGarments[2]] },
        { id: 'v2', variantIndex: 1, slotNumber: 2, available: true, items: [sampleGarments[3]] },
        { id: 'v3', variantIndex: 2, slotNumber: 3, available: true, items: [sampleGarments[4]] },
      ],
    };
    const freeMasked = normalizeServerVariants(threeVariantServerRec, preset, false);
    assert.equal(freeMasked[0].locked, false);
    assert.equal(freeMasked[1].locked, true);
    assert.equal(freeMasked[2].locked, true);

    const premiumUnlocked = normalizeServerVariants(threeVariantServerRec, preset, true);
    assert.equal(premiumUnlocked[1].locked, false);
    assert.equal(premiumUnlocked[2].locked, false);
  });

  it('preserves matching server director recommendations and falls back locally with indoor umbrella stripping', () => {
    const serverDirectorRec = {
      id: 'commute',
      stylePreset: 'business_casual',
      presetKey: 'business_casual',
      title: '서버 디렉터 시그니처 룩',
      items: [sampleGarments[2], sampleGarments[5], sampleGarments[7]],
      loadoutBySlot: {
        top: sampleGarments[2],
        bottom: sampleGarments[5],
        shoes: sampleGarments[7],
      },
      variants: [
        {
          id: 'commute_v1',
          variantIndex: 0,
          slotNumber: 1,
          available: true,
          locked: false,
          items: [sampleGarments[2], sampleGarments[5], sampleGarments[7]],
        },
        {
          id: 'commute_v2',
          variantIndex: 1,
          slotNumber: 2,
          available: true,
          locked: false,
          items: [sampleGarments[3], sampleGarments[5], sampleGarments[7]],
        },
        {
          id: 'commute_v3',
          variantIndex: 2,
          slotNumber: 3,
          available: false,
          locked: false,
        },
      ],
    };

    const preserved = curateStyledRecommendations({
      rawRecs: [serverDirectorRec],
      garments: sampleGarments,
      weather: { avgTemp: 12, tempMin: 8, tempMax: 16, cityKey: 'seoul' },
      lookStyleConfig: DEFAULT_LOOK_STYLE_CONFIG,
      allowOutdoorUmbrella: true,
      isPremium: true,
    });
    assert.equal(preserved.length, 2);
    assert.equal(preserved[0].title, '서버 디렉터 시그니처 룩');
    assert.equal(preserved[0].variants.length, 3);
    // Look 2 falls back locally because rawRecs[1] was missing
    assert.equal(preserved[1].styleKey, 'comfortable_casual');
    assert.equal(preserved[1].variants.length, 3);

    const indoorRainy = curateStyledRecommendations({
      rawRecs: [],
      garments: sampleGarments,
      weather: {
        avgTemp: 11,
        tempMin: 9,
        tempMax: 13,
        isRainy: true,
        scenarioKey: 'rainy_cool',
        cityKey: 'seoul',
      },
      lookStyleConfig: DEFAULT_LOOK_STYLE_CONFIG,
      allowOutdoorUmbrella: false,
      isPremium: false,
    });
    assert.equal(indoorRainy.length, 2);
    for (const look of indoorRainy) {
      assert.equal(look.variants[1].locked, true);
      assert.equal(look.variants[2].locked, true);
      for (const item of look.items || []) {
        assert.notEqual(item?.subcategory, 'umbrella');
      }
      assert.equal(look.loadoutBySlot?.umbrella ?? null, null);
      assert.equal(look.loadoutBySlot?.acc_umbrella ?? null, null);
    }

    const emptyWearable = curateStyledRecommendations({
      rawRecs: [{ id: 'fallback_1', title: 'Empty Closet Look', items: [] }],
      garments: [],
      weather: null,
      lookStyleConfig: DEFAULT_LOOK_STYLE_CONFIG,
      isPremium: false,
    });
    assert.equal(emptyWearable.length, 1);
    assert.equal(emptyWearable[0].variants.length, 3);
  });

  it('refills stale server recs containing excluded garments and returns empty when nothing can form an outfit', () => {
    const staleRec = {
      id: 'commute',
      stylePreset: 'business_casual',
      presetKey: 'business_casual',
      title: '예전 서버 추천',
      items: [sampleGarments[2], sampleGarments[5], sampleGarments[7]],
      loadoutBySlot: {
        top: sampleGarments[2],
        bottom: sampleGarments[5],
        shoes: sampleGarments[7],
      },
      variants: [
        {
          id: 'commute_v1',
          variantIndex: 0,
          slotNumber: 1,
          available: true,
          locked: false,
          items: [sampleGarments[2], sampleGarments[5], sampleGarments[7]],
        },
        {
          id: 'commute_v2',
          variantIndex: 1,
          slotNumber: 2,
          available: true,
          locked: false,
          items: [sampleGarments[3], sampleGarments[5], sampleGarments[7]],
        },
        {
          id: 'commute_v3',
          variantIndex: 2,
          slotNumber: 3,
          available: false,
          locked: false,
        },
      ],
    };

    const withoutSlacks31 = sampleGarments.filter((g) => g.id !== 31);
    const refilled = curateStyledRecommendations({
      rawRecs: [staleRec],
      garments: withoutSlacks31,
      weather: { avgTemp: 12, tempMin: 8, tempMax: 16, cityKey: 'seoul' },
      lookStyleConfig: DEFAULT_LOOK_STYLE_CONFIG,
      isPremium: true,
    });
    assert.ok(refilled.length >= 1);
    for (const look of refilled) {
      for (const item of look.items || []) {
        assert.notEqual(item?.id, 31);
      }
      for (const variant of look.variants || []) {
        for (const item of variant.items || []) {
          assert.notEqual(item?.id, 31);
        }
      }
    }

    const emptiedByBasket = curateStyledRecommendations({
      rawRecs: [staleRec],
      garments: [],
      dropEmptyLooks: true,
      weather: { avgTemp: 12, tempMin: 8, tempMax: 16, cityKey: 'seoul' },
      lookStyleConfig: DEFAULT_LOOK_STYLE_CONFIG,
      isPremium: true,
    });
    assert.deepEqual(emptiedByBasket, []);

    const oneGarmentLeft = curateStyledRecommendations({
      rawRecs: [staleRec],
      garments: [sampleGarments[2]],
      dropEmptyLooks: true,
      weather: { avgTemp: 12, tempMin: 8, tempMax: 16, cityKey: 'seoul' },
      lookStyleConfig: DEFAULT_LOOK_STYLE_CONFIG,
      isPremium: true,
    });
    assert.deepEqual(oneGarmentLeft, []);
  });

  it('detects active variant custom edits and builds outfit explanation data only when popup is open', () => {
    const baseRec = {
      id: 'commute',
      styleKey: 'business_casual',
      title: '출근 룩',
    };
    const originalIds = new Set([21, 31, 41]);
    const matchingSlots = {
      ...EMPTY_STUDIO_SLOTS,
      top: sampleGarments[2],
      bottom: sampleGarments[5],
      shoes: sampleGarments[7],
    };
    const editedSlots = {
      ...matchingSlots,
      top: sampleGarments[3],
    };

    assert.equal(
      computeIsActiveVariantCustomEdited({
        userEditedFromRec: false,
        effectiveActiveRec: baseRec,
        originalVariantItemIds: originalIds,
        slots: editedSlots,
      }),
      false
    );
    assert.equal(
      computeIsActiveVariantCustomEdited({
        userEditedFromRec: true,
        effectiveActiveRec: baseRec,
        originalVariantItemIds: originalIds,
        slots: matchingSlots,
      }),
      false
    );
    assert.equal(
      computeIsActiveVariantCustomEdited({
        userEditedFromRec: true,
        effectiveActiveRec: baseRec,
        originalVariantItemIds: originalIds,
        slots: editedSlots,
      }),
      true
    );

    assert.equal(
      buildStudioOutfitExplanation({
        explanationPopupOpen: false,
        effectiveActiveRec: baseRec,
        activeVariantObj: null,
        slots: matchingSlots,
        weather: { avgTemp: 14, tempMin: 10, tempMax: 18 },
        activeLookIdx: 0,
        activeVariantIdx: 0,
        lookStyleConfig: DEFAULT_LOOK_STYLE_CONFIG,
        outfitTitle: '',
        lang: 'ko',
        isActiveVariantCustomEdited: false,
        originalVariantItemIds: originalIds,
      }),
      null
    );

    const explanation = buildStudioOutfitExplanation({
      explanationPopupOpen: true,
      effectiveActiveRec: baseRec,
      activeVariantObj: null,
      slots: editedSlots,
      weather: { avgTemp: 14, tempMin: 10, tempMax: 18 },
      activeLookIdx: 0,
      activeVariantIdx: 0,
      lookStyleConfig: DEFAULT_LOOK_STYLE_CONFIG,
      outfitTitle: '내 출근 코디',
      lang: 'ko',
      isActiveVariantCustomEdited: true,
      originalVariantItemIds: originalIds,
    });
    assert.ok(explanation);
    assert.equal(explanation.title, '내 출근 코디');
    assert.equal(explanation.isCustomEdited, true);
  });

  it('includes the necklace in personal notes and in sample notes', () => {
    const input = {
      explanationPopupOpen: true,
      effectiveActiveRec: null,
      activeVariantObj: null,
      slots: { jwl_neck: { id: 17, category: 'jewelry', name: '실버 초커' } },
      weather: { avgTemp: 14 },
      activeLookIdx: 0,
      activeVariantIdx: 0,
      lookStyleConfig: DEFAULT_LOOK_STYLE_CONFIG,
      outfitTitle: '샘플 코디 1',
      lang: 'ko',
      isActiveVariantCustomEdited: true,
      originalVariantItemIds: new Set<number>(),
    };
    assert.equal(buildStudioOutfitExplanation(input)?.itemReasons[0]?.name, '실버 초커');
    const notes = buildStudioOutfitExplanation({ ...input, isDemoShowcaseOutfitEquipped: true });
    assert.equal(notes?.itemReasons[0]?.name, '실버 초커');
    assert.equal(notes?.isCustomEdited, false);
    assert.doesNotMatch(JSON.stringify(notes), /직접 (편집|바꾸신)|custom mix|Edited \(/u);
  });

  it('preserves outerMissing when stripping AI text fields and normalizing variants, and surfaces the notice once on snowy coatless recommendations', () => {
    const countOccurrences = (text: string | undefined, needle: string) =>
      text ? text.split(needle).length - 1 : 0;

    const strippedTrue = stripDirectorFields(
      {
        id: 'commute',
        outerMissing: true,
        directorTitleKo: 'AI 제목',
        directorTitleEn: 'AI Title',
        directorRationaleKo: 'AI 해설',
        directorRationaleEn: 'AI Rationale',
        directorItemNotes: { '21': { ko: '메모', en: 'Note' } },
        directorUsed: true,
      },
      'AI_CONSENT_REQUIRED'
    );
    assert.equal(strippedTrue.outerMissing, true);
    assert.equal(strippedTrue.directorRationaleKo, null);
    assert.equal(strippedTrue.directorRationaleEn, null);
    assert.equal((strippedTrue as Record<string, unknown>).aiSkippedReason, 'AI_CONSENT_REQUIRED');

    const strippedFalse = stripDirectorFields(
      { id: 'daily', outerMissing: false, directorRationaleKo: 'AI 해설' },
      'AI_CONSENT_REQUIRED'
    );
    assert.equal(strippedFalse.outerMissing, false);

    // normalizeServerVariants preserves outerMissing on primaryBase when fewer than 3 variants exist
    const preset = LOOK_STYLE_PRESETS[0];
    const singleVariant = normalizeServerVariants(
      {
        id: 'commute',
        outerMissing: true,
        items: [sampleGarments[2], sampleGarments[5], sampleGarments[7]],
        loadoutBySlot: {
          top: sampleGarments[2],
          bottom: sampleGarments[5],
          shoes: sampleGarments[7],
        },
      },
      preset,
      true,
      'AI_CONSENT_REQUIRED'
    );
    assert.equal(singleVariant[0].outerMissing, true);
    assert.equal(singleVariant[0].aiSkippedReason, 'AI_CONSENT_REQUIRED');
    assert.equal(singleVariant[0].directorTitleKo, null);

    // normalizeServerVariants keeps outerMissing on unlocked variants and strips it on locked Free variants
    const threeVariantMasked = normalizeServerVariants(
      {
        id: 'commute',
        outerMissing: true,
        items: [sampleGarments[2], sampleGarments[5], sampleGarments[7]],
        variants: [
          { id: 'v1', variantIndex: 0, slotNumber: 1, available: true, outerMissing: true, items: [sampleGarments[2]] },
          { id: 'v2', variantIndex: 1, slotNumber: 2, available: true, outerMissing: false, items: [sampleGarments[3]] },
          { id: 'v3', variantIndex: 2, slotNumber: 3, available: true, outerMissing: true, items: [sampleGarments[4]] },
        ],
      },
      preset,
      false,
      'AI_CONSENT_REQUIRED'
    );
    assert.equal(threeVariantMasked[0].outerMissing, true);
    assert.equal(threeVariantMasked[1].locked, true);
    assert.equal('outerMissing' in threeVariantMasked[1], false);

    // End-to-end: AI not agreed + snowy + coatless closet -> notice once in ko & en, omitted after adding an outer
    const coatlessGarments = sampleGarments.filter((g) => g.category !== 'outer');
    const snowyWeather = {
      avgTemp: 0,
      tempMin: -3,
      tempMax: 2,
      isSnowy: true,
      scenarioKey: 'snowy_winter',
      cityKey: 'seoul',
    };
    const curated = curateStyledRecommendations({
      rawRecs: [],
      garments: coatlessGarments,
      weather: snowyWeather,
      lookStyleConfig: DEFAULT_LOOK_STYLE_CONFIG,
      isPremium: true,
      aiSkippedReason: 'AI_CONSENT_REQUIRED',
    });
    assert.equal(curated[0].outerMissing, true);
    assert.equal(curated[0].variants[0].outerMissing, true);
    assert.equal(curated[0].aiSkippedReason, 'AI_CONSENT_REQUIRED');

    const slotsWithoutOuter = {
      ...EMPTY_STUDIO_SLOTS,
      top: sampleGarments[2],
      bottom: sampleGarments[5],
      shoes: sampleGarments[7],
    };
    const missingNote = buildStudioOutfitExplanation({
      explanationPopupOpen: true,
      effectiveActiveRec: curated[0],
      activeVariantObj: curated[0].variants[0],
      slots: slotsWithoutOuter,
      weather: snowyWeather,
      activeLookIdx: 0,
      activeVariantIdx: 0,
      lookStyleConfig: DEFAULT_LOOK_STYLE_CONFIG,
      outfitTitle: '',
      lang: 'ko',
      isActiveVariantCustomEdited: false,
      originalVariantItemIds: new Set<number>([21, 31, 41]),
    });
    assert.ok(missingNote);
    assert.equal(countOccurrences(missingNote.overallSummaryKo, MISSING_OUTER_RATIONALE_KO), 1);
    assert.equal(countOccurrences(missingNote.overallSummaryEn, MISSING_OUTER_RATIONALE_EN), 1);
    assert.ok(missingNote.overallSummaryKo.startsWith(MISSING_OUTER_RATIONALE_KO));
    assert.ok(missingNote.overallSummaryEn.startsWith(MISSING_OUTER_RATIONALE_EN));
    assert.doesNotMatch(missingNote.overallSummaryKo, /보온이 확실한|아우터와|최우선으로/);
    assert.doesNotMatch(missingNote.overallSummaryEn, /warm insulation|sturdy footwear|outer layer/i);

    const addedOuterNote = buildStudioOutfitExplanation({
      explanationPopupOpen: true,
      effectiveActiveRec: curated[0],
      activeVariantObj: curated[0].variants[0],
      slots: { ...slotsWithoutOuter, outer: sampleGarments[0] },
      weather: snowyWeather,
      activeLookIdx: 0,
      activeVariantIdx: 0,
      lookStyleConfig: DEFAULT_LOOK_STYLE_CONFIG,
      outfitTitle: '',
      lang: 'ko',
      isActiveVariantCustomEdited: true,
      originalVariantItemIds: new Set<number>([21, 31, 41]),
    });
    assert.ok(addedOuterNote);
    assert.equal(countOccurrences(addedOuterNote.overallSummaryKo, MISSING_OUTER_RATIONALE_KO), 0);
    assert.equal(countOccurrences(addedOuterNote.overallSummaryEn, MISSING_OUTER_RATIONALE_EN), 0);
  });
});

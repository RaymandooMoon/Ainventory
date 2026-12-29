// UPM-STUDIO-03 — Isomorphic Outfit Explanation Builder unit tests
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildItemSelectionReason,
  buildOutfitExplanation,
} from '../../src/shared/outfitExplanationBuilder.js';
import {
  MISSING_OUTER_RATIONALE_EN,
  MISSING_OUTER_RATIONALE_KO,
  buildLookRecommendationPayload,
} from '../../src/shared/outfitStylingEngine.js';

const FORBIDDEN_COPY_REGEX =
  /혁신적|압도적|차세대|누끼|파편화된|원천\s*차단|seamless|revolutionary|effortlessly|delve|tapestry/i;

const SAMPLE_SLOTS = {
  outer: {
    id: 101,
    name: '블랙 숏 패딩',
    name_en: 'Black Short Puffer',
    category: 'outer',
    color_name: '블랙',
    color_hex: '#1c1c1e',
    fabric: 'down',
    season: '겨울',
    fit: 'relaxed',
    water_resistant: 1,
    wear_count: 2,
  },
  top: {
    id: 102,
    name: '아이보리 울 니트',
    name_en: 'Ivory Wool Knit',
    category: 'top',
    color_name: '아이보리',
    color_hex: '#f5f2eb',
    fabric: 'wool',
    season: '겨울',
    fit: 'regular',
    wear_count: 1,
  },
  bottom: {
    id: 103,
    name: '차콜 와이드 슬랙스',
    name_en: 'Charcoal Wide Slacks',
    category: 'bottom',
    color_name: '차콜',
    color_hex: '#3f3f46',
    fabric: 'wool',
    season: '겨울',
    fit: 'wide',
    wear_count: 4,
  },
  shoes: {
    id: 104,
    name: '블랙 레더 더비',
    name_en: 'Black Leather Derby',
    category: 'shoes',
    color_name: '블랙',
    color_hex: '#18181b',
    fabric: 'leather',
    season: '사계절',
    wear_count: 3,
  },
};

const COLD_WEATHER = {
  avgTemp: 2,
  tempMin: -2,
  tempMax: 6,
  isRainy: false,
  isSnowy: false,
  isWindy: true,
  precipProb: 10,
};

describe('Outfit Explanation Builder — Whole-Outfit & Item-by-Item Notes', () => {
  it('builds natural KO/EN whole-outfit summary and per-item reasons for every equipped garment', () => {
    const result = buildOutfitExplanation({
      rec: { id: 'commute', title: '출근용 스마트 코디', styleKey: 'business_casual' },
      variant: {
        slotNumber: 1,
        title: '겨울 데일리 레이어드',
        directorRationaleKo: '차분한 아이보리 니트로 겨울 아우터에 답답함을 덜어낸 조합이에요.',
        directorRationaleEn: 'Balances dark winter layers with a bright ivory wool knit.',
        directorItemNotes: {
          '101': {
            ko: '영하권 출근길에 바람을 확실히 막아주는 숏 패딩이에요.',
            en: 'Shields against freezing morning wind without adding bulk.',
          },
        },
      },
      equippedSlots: SAMPLE_SLOTS,
      weather: COLD_WEATHER,
      lookIdx: 0,
      variantIdx: 0,
      styleKey: 'business_casual',
      isCustomEdited: false,
    });

    assert.equal(result.lookNumber, 1);
    assert.equal(result.slotNumber, 1);
    assert.equal(result.isCustomEdited, false);
    assert.equal(result.itemReasons.length, 4, 'Every equipped garment must have a reason entry');
    assert.ok(result.overallSummaryKo.includes('아이보리 니트'), 'Must prefer director overall rationale when present');
    assert.ok(result.overallSummaryEn.includes('ivory wool knit'));

    const outerReason = result.itemReasons.find((r) => r.slotKey === 'outer');
    assert.ok(outerReason, 'Outer slot reason must exist');
    assert.equal(
      outerReason.reasonKo,
      '영하권 출근길에 바람을 확실히 막아주는 숏 패딩이에요.',
      'Must prefer allowlisted director itemNote for garment #101'
    );
    assert.equal(outerReason.isUserPicked, false);

    // Wide bottom fit branch should reflect wide/relaxed silhouette naturally
    const bottomReason = result.itemReasons.find((r) => r.slotKey === 'bottom');
    assert.ok(bottomReason, 'Bottom slot reason must exist');
    assert.match(bottomReason.reasonKo, /여유|와이드|실루엣/);

    // Non-director items must receive concrete deterministic reasons without AI cliché buzzwords
    for (const item of result.itemReasons) {
      assert.ok(item.reasonKo.length >= 12, `KO reason too short for ${item.slotKey}`);
      assert.ok(item.reasonEn.length >= 12, `EN reason too short for ${item.slotKey}`);
      assert.doesNotMatch(item.reasonKo, FORBIDDEN_COPY_REGEX);
      assert.doesNotMatch(item.reasonEn, FORBIDDEN_COPY_REGEX);
    }
    assert.doesNotMatch(result.overallSummaryKo, FORBIDDEN_COPY_REGEX);
    assert.doesNotMatch(result.overallSummaryEn, FORBIDDEN_COPY_REGEX);
  });

  it('does NOT bleed Option 1 rec.directorItemNotes onto Option 2 or Option 3 when variant.directorItemNotes is null', () => {
    const recWithPrimaryNotes = {
      id: 'commute',
      title: '출근용 스마트 코디',
      styleKey: 'business_casual',
      directorRationaleKo: '1번 전용 전체 해설이에요.',
      directorRationaleEn: 'Option 1 only summary.',
      directorItemNotes: {
        '101': {
          ko: '1번 조합에서만 쓰는 아우터 메모예요.',
          en: 'Option 1 only outer note.',
        },
      },
    };

    const option2 = buildOutfitExplanation({
      rec: recWithPrimaryNotes,
      variant: { slotNumber: 2, title: '2번 대안 코디', directorItemNotes: null },
      equippedSlots: SAMPLE_SLOTS,
      weather: COLD_WEATHER,
      lookIdx: 0,
      variantIdx: 1,
      styleKey: 'business_casual',
    });

    const outer2 = option2.itemReasons.find((r) => r.garmentId === 101);
    assert.ok(outer2, 'Outer reason must exist for Option 2');
    assert.notEqual(
      outer2.reasonKo,
      '1번 조합에서만 쓰는 아우터 메모예요.',
      'Option 2 must NOT inherit Option 1 rec.directorItemNotes'
    );
    assert.notEqual(outer2.reasonEn, 'Option 1 only outer note.');
    assert.equal(option2.overallSummaryKo.includes('1번 전용 전체 해설이에요.'), false);
  });

  it('re-evaluates custom-edited outfits in real time, warns on cold outer removal & warm weather outer, and tags user-picked pieces', () => {
    const editedSlots = {
      top: {
        id: 555,
        name: '그린 코튼 반팔 티셔츠',
        name_en: 'Green Cotton Tee',
        category: 'top',
        color_name: '그린',
        color_hex: '#2e6f40',
        fabric: 'cotton',
        season: '여름',
        min_temp: 20,
        max_temp: 35,
        wear_count: 0,
      },
      bottom: SAMPLE_SLOTS.bottom,
      shoes: SAMPLE_SLOTS.shoes,
    };

    const coldEdited = buildOutfitExplanation({
      rec: { id: 'commute', styleKey: 'street' },
      variant: { slotNumber: 1, title: '스트릿 데일리' },
      equippedSlots: editedSlots,
      weather: { ...COLD_WEATHER, avgTemp: -1, tempMin: -5, tempMax: 2 },
      lookIdx: 0,
      variantIdx: 0,
      styleKey: 'street',
      isCustomEdited: true,
      originalVariantItemIds: new Set([101, 102, 103, 104]),
    });

    assert.equal(coldEdited.isCustomEdited, true);
    assert.match(coldEdited.overallSummaryKo, /아우터|겉옷/, 'Must advise adding outer layer in sub-zero weather');
    assert.match(coldEdited.overallSummaryEn, /outer layer/i);

    const userTop = coldEdited.itemReasons.find((r) => r.garmentId === 555);
    const keptBottom = coldEdited.itemReasons.find((r) => r.garmentId === 103);
    assert.equal(userTop?.isUserPicked, true, 'Newly swapped garment must be flagged isUserPicked');
    assert.equal(keptBottom?.isUserPicked, false, 'Original variant garment must stay isUserPicked=false');
    assert.match(userTop?.reasonKo || '', /얇을 수 있어|보온/, 'Cold-weather tier>=3 user pick should warn about warmth');

    // Heat-risk custom edit warning (heavy outer at 29°C)
    const heatEdited = buildOutfitExplanation({
      rec: { id: 'daily', styleKey: 'minimal_daily' },
      variant: { slotNumber: 1, title: '여름 데일리' },
      equippedSlots: {
        outer: { ...SAMPLE_SLOTS.outer, min_temp: -15, max_temp: 5 },
        top: editedSlots.top,
        bottom: SAMPLE_SLOTS.bottom,
      },
      weather: { avgTemp: 29, tempMin: 25, tempMax: 33, isRainy: false, isSnowy: false, isWindy: false },
      lookIdx: 1,
      variantIdx: 0,
      styleKey: 'minimal_daily',
      isCustomEdited: true,
      originalVariantItemIds: new Set([555, 103]),
    });
    assert.match(heatEdited.overallSummaryKo, /더울 수 있어요/);
    assert.match(heatEdited.overallSummaryEn, /feel warm/i);
  });

  it('deduplicates accidental same-garment entries across slots and explains rainy water_resistant outer & umbrella cleanly', () => {
    const rainResult = buildOutfitExplanation({
      equippedSlots: {
        outer: {
          ...SAMPLE_SLOTS.outer,
          id: 699,
          name: '발수 트렌치코트',
          fabric: 'cotton',
          water_resistant: 1,
          min_temp: 6,
          max_temp: 18,
        },
        underwear_top: { id: 700, name: '기모 이너탑', color_name: '블랙', fabric: 'cotton' },
        underwear: { id: 700, name: '기모 이너탑', color_name: '블랙', fabric: 'cotton' },
        acc_umbrella: { id: 701, name: '블랙 장우산', color_name: '블랙' },
      },
      weather: { avgTemp: 11, tempMin: 8, tempMax: 14, isRainy: true, precipProb: 80 },
      lookIdx: 1,
      variantIdx: 2,
      styleKey: 'minimal_daily',
    });

    assert.equal(rainResult.lookNumber, 2);
    assert.equal(rainResult.slotNumber, 3);
    assert.equal(rainResult.itemReasons.length, 3, 'Duplicate garment ID across slots must be deduplicated');
    const rainOuter = rainResult.itemReasons.find((r) => r.slotKey === 'outer');
    assert.match(rainOuter?.reasonKo || '', /방수|발수|비/);
    assert.match(rainOuter?.reasonEn || '', /water-resistant|rain/i);
    const umbrella = rainResult.itemReasons.find((r) => r.slotKey === 'acc_umbrella');
    assert.ok(umbrella?.reasonKo.includes('80%'));
    assert.ok(umbrella?.reasonEn.includes('80%'));
  });

  it('ignores non-matching director note when isUserPicked is true', () => {
    const note = buildItemSelectionReason({
      garment: SAMPLE_SLOTS.top,
      slotKey: 'top',
      weather: COLD_WEATHER,
      styleKey: 'minimal_daily',
      allEquipped: Object.values(SAMPLE_SLOTS),
      isUserPicked: true,
      directorNote: { ko: 'AI가 원래 골랐던 설명', en: 'Original AI note' },
    });
    assert.notEqual(note.reasonKo, 'AI가 원래 골랐던 설명');
    assert.match(note.reasonKo, /직접 (선택하신|고르신)/);
    assert.match(note.reasonEn, /Your /i);
  });

  it('merges partial single-locale directorNote without leaking Korean into English UI', () => {
    const partial = buildItemSelectionReason({
      garment: SAMPLE_SLOTS.top,
      slotKey: 'top',
      weather: COLD_WEATHER,
      styleKey: 'minimal_daily',
      allEquipped: Object.values(SAMPLE_SLOTS),
      isUserPicked: false,
      directorNote: { ko: '한국어 디렉터 메모예요.', en: '' },
    });
    assert.equal(partial.reasonKo, '한국어 디렉터 메모예요.');
    assert.doesNotMatch(partial.reasonEn, /[가-힣]/, 'English reason must never leak Korean directorNote');
    assert.ok(partial.reasonEn.length >= 12);
  });
});

describe('styling note covers every worn piece', () => {
  it('counts the bag, gloves and jewelry the studio keeps in its own slots', () => {
    const piece = (id: number, category: string, subcategory: string) => ({
      id,
      category,
      subcategory,
      name: `옷 ${id}`,
      name_en: `Piece ${id}`,
    });
    const gloves = piece(8, 'accessory', 'leather_gloves');
    const equippedSlots = {
      outer: piece(1, 'outer', 'coat'),
      top: piece(2, 'top', 'knit'),
      bottom: piece(3, 'bottom', 'slacks'),
      shoes: piece(4, 'shoes', 'boots'),
      accessory: piece(7, 'bag', 'tote'),
      acc_hand_left: gloves,
      acc_hand_right: gloves,
      jwl_neck: piece(9, 'jewelry', 'necklace'),
      acc_belt: null,
    };
    const note = buildOutfitExplanation({ equippedSlots, weather: { avgTemp: 2 } });
    const byId = new Map(note.itemReasons.map((r) => [r.garmentId, r]));
    assert.equal(note.itemReasons.length, 7);
    assert.equal(byId.get(7)?.slotLabelKo, '가방');
    assert.equal(byId.get(8)?.slotLabelKo, '장갑');
    assert.match(byId.get(8)?.reasonKo ?? '', /손 보온/);
    assert.equal(byId.get(9)?.slotLabelKo, '목걸이');
  });
});

describe('missing-outer notice in outfit explanation summaries', () => {
  const countOccurrences = (text: string, needle: string) => text.split(needle).length - 1;

  const noOuterCand = {
    candidateId: 'C1',
    items: [SAMPLE_SLOTS.top, SAMPLE_SLOTS.bottom, SAMPLE_SLOTS.shoes],
    loadoutBySlot: {
      top: SAMPLE_SLOTS.top,
      bottom: SAMPLE_SLOTS.bottom,
      shoes: SAMPLE_SLOTS.shoes,
    },
    ensembleScore: 90,
    directorRationaleKo: '차분한 니트 중심 조합이에요.',
    directorRationaleEn: 'A calm knit-led outfit.',
  };

  const withOuterCand = {
    ...noOuterCand,
    items: [SAMPLE_SLOTS.outer, ...noOuterCand.items],
    loadoutBySlot: { outer: SAMPLE_SLOTS.outer, ...noOuterCand.loadoutBySlot },
  };

  it('starts summaries with the notice once when AI is agreed with director text, and omits it when an outer is present or not needed', () => {
    const missingOuterRec = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'minimal_daily',
      selectedVariants: [noOuterCand],
      weatherCtx: { avgTemp: 10, tempMin: 6, tempMax: 14, needOuter: true },
      isPremium: true,
    });
    assert.ok(missingOuterRec);
    const missingOuterExplanation = buildOutfitExplanation({
      rec: missingOuterRec,
      variant: missingOuterRec.variants[0],
      equippedSlots: missingOuterRec.variants[0].loadoutBySlot,
      weather: { avgTemp: 10, tempMin: 6, tempMax: 14, needOuter: true },
      lookIdx: 0,
      variantIdx: 0,
      styleKey: 'minimal_daily',
    });
    assert.equal(countOccurrences(missingOuterExplanation.overallSummaryKo, MISSING_OUTER_RATIONALE_KO), 1);
    assert.equal(countOccurrences(missingOuterExplanation.overallSummaryEn, MISSING_OUTER_RATIONALE_EN), 1);
    assert.ok(missingOuterExplanation.overallSummaryKo.startsWith(`${MISSING_OUTER_RATIONALE_KO} 차분한 니트 중심 조합이에요.`));
    assert.ok(missingOuterExplanation.overallSummaryEn.startsWith(`${MISSING_OUTER_RATIONALE_EN} A calm knit-led outfit.`));
    assert.match(missingOuterExplanation.overallSummaryKo, /미니멀|뉴트럴 톤/);
    assert.match(missingOuterExplanation.overallSummaryEn, /neutral tonal contrast/i);
    const weatherChip = missingOuterExplanation.highlights.find((h) => h.key === 'weather');
    assert.equal(weatherChip?.ko, '10°C · 겉옷 없음');
    assert.equal(weatherChip?.en, '10°C · No coat');

    // Already-noticed director text is deduplicated to one leading notice
    const dupDirectorExplanation = buildOutfitExplanation({
      rec: { ...missingOuterRec, directorRationaleKo: `차분한 니트 중심 조합이에요. ${MISSING_OUTER_RATIONALE_KO}`, directorRationaleEn: `A calm knit-led outfit. ${MISSING_OUTER_RATIONALE_EN}` },
      variant: {
        ...missingOuterRec.variants[0],
        directorRationaleKo: `차분한 니트 중심 조합이에요. ${MISSING_OUTER_RATIONALE_KO}`,
        directorRationaleEn: `A calm knit-led outfit. ${MISSING_OUTER_RATIONALE_EN}`,
      },
      equippedSlots: missingOuterRec.variants[0].loadoutBySlot,
      weather: { avgTemp: 10, tempMin: 6, tempMax: 14, needOuter: true },
      lookIdx: 0,
      variantIdx: 0,
      styleKey: 'minimal_daily',
    });
    assert.equal(countOccurrences(dupDirectorExplanation.overallSummaryKo, MISSING_OUTER_RATIONALE_KO), 1);
    assert.equal(countOccurrences(dupDirectorExplanation.overallSummaryEn, MISSING_OUTER_RATIONALE_EN), 1);
    assert.ok(dupDirectorExplanation.overallSummaryKo.startsWith(`${MISSING_OUTER_RATIONALE_KO} 차분한 니트 중심 조합이에요.`));
    assert.ok(dupDirectorExplanation.overallSummaryEn.startsWith(`${MISSING_OUTER_RATIONALE_EN} A calm knit-led outfit.`));

    const withOuterRec = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'minimal_daily',
      selectedVariants: [withOuterCand],
      weatherCtx: { avgTemp: 10, tempMin: 6, tempMax: 14, needOuter: true },
      isPremium: true,
    });
    assert.ok(withOuterRec);
    const withOuterExplanation = buildOutfitExplanation({
      rec: withOuterRec,
      variant: withOuterRec.variants[0],
      equippedSlots: withOuterRec.variants[0].loadoutBySlot,
      weather: { avgTemp: 10, tempMin: 6, tempMax: 14, needOuter: true },
      lookIdx: 0,
      variantIdx: 0,
      styleKey: 'minimal_daily',
    });
    assert.equal(countOccurrences(withOuterExplanation.overallSummaryKo, MISSING_OUTER_RATIONALE_KO), 0);
    assert.equal(countOccurrences(withOuterExplanation.overallSummaryEn, MISSING_OUTER_RATIONALE_EN), 0);

    const warmRec = buildLookRecommendationPayload({
      lookId: 'commute',
      lookIdx: 0,
      presetKey: 'minimal_daily',
      selectedVariants: [noOuterCand],
      weatherCtx: { avgTemp: 22, tempMin: 18, tempMax: 26, needOuter: false },
      isPremium: true,
    });
    assert.ok(warmRec);
    const warmExplanation = buildOutfitExplanation({
      rec: warmRec,
      variant: warmRec.variants[0],
      equippedSlots: warmRec.variants[0].loadoutBySlot,
      weather: { avgTemp: 22, tempMin: 18, tempMax: 26, needOuter: false },
      lookIdx: 0,
      variantIdx: 0,
      styleKey: 'minimal_daily',
    });
    assert.equal(countOccurrences(warmExplanation.overallSummaryKo, MISSING_OUTER_RATIONALE_KO), 0);
    assert.equal(countOccurrences(warmExplanation.overallSummaryEn, MISSING_OUTER_RATIONALE_EN), 0);
  });

  it('shows the notice once in ko and en with no coat or comfort claim when AI is not agreed on a snowy day without a coat', () => {
    const snowyWeather = { avgTemp: 0, tempMin: -3, tempMax: 2, isSnowy: true, needOuter: true };
    const noConsentRec = {
      id: 'commute',
      outerMissing: true,
      aiSkippedReason: 'AI_CONSENT_REQUIRED',
      directorRationaleKo: null,
      directorRationaleEn: null,
    };
    const noConsentVariant = {
      slotNumber: 1,
      outerMissing: true,
      aiSkippedReason: 'AI_CONSENT_REQUIRED',
      directorRationaleKo: null,
      directorRationaleEn: null,
    };
    const noOuterSlots = {
      top: SAMPLE_SLOTS.top,
      bottom: SAMPLE_SLOTS.bottom,
      shoes: SAMPLE_SLOTS.shoes,
    };

    const explanation = buildOutfitExplanation({
      rec: noConsentRec,
      variant: noConsentVariant,
      equippedSlots: noOuterSlots,
      weather: snowyWeather,
      lookIdx: 0,
      variantIdx: 0,
      styleKey: 'minimal_daily',
    });
    assert.equal(countOccurrences(explanation.overallSummaryKo, MISSING_OUTER_RATIONALE_KO), 1);
    assert.equal(countOccurrences(explanation.overallSummaryEn, MISSING_OUTER_RATIONALE_EN), 1);
    assert.ok(explanation.overallSummaryKo.startsWith(MISSING_OUTER_RATIONALE_KO));
    assert.ok(explanation.overallSummaryEn.startsWith(MISSING_OUTER_RATIONALE_EN));
    assert.doesNotMatch(explanation.overallSummaryKo, /보온이 확실한|아우터와|최우선으로|쾌적한 보온감/);
    assert.doesNotMatch(explanation.overallSummaryEn, /warm insulation|sturdy footwear|comfortable layering|outer layer/i);
    assert.match(explanation.overallSummaryKo, /뉴트럴 톤/);
    assert.match(explanation.overallSummaryEn, /neutral tonal contrast/i);
    const snowChip = explanation.highlights.find((h) => h.key === 'weather');
    assert.equal(snowChip?.ko, '0°C · 보온 보완 권장');
    assert.equal(snowChip?.en, '0°C · Add Warmth');

    // Non-coldwave weather without outer uses the dedicated no-coat highlight
    const mildMissing = buildOutfitExplanation({
      rec: noConsentRec,
      variant: noConsentVariant,
      equippedSlots: noOuterSlots,
      weather: { avgTemp: 10, tempMin: 6, tempMax: 14, isWindy: true, needOuter: true },
      lookIdx: 0,
      variantIdx: 0,
      styleKey: 'minimal_daily',
    });
    assert.ok(mildMissing.overallSummaryKo.startsWith(MISSING_OUTER_RATIONALE_KO));
    assert.ok(mildMissing.overallSummaryEn.startsWith(MISSING_OUTER_RATIONALE_EN));
    assert.doesNotMatch(mildMissing.overallSummaryKo, /방풍 레이어드|쾌적한 보온감/);
    assert.doesNotMatch(mildMissing.overallSummaryEn, /wind-shielding layers|comfortable layering/i);
    const mildChip = mildMissing.highlights.find((h) => h.key === 'weather');
    assert.equal(mildChip?.ko, '10°C · 겉옷 없음');
    assert.equal(mildChip?.en, '10°C · No coat');

    // Even when director text is present on the input object, aiSkippedReason keeps it hidden while showing the notice
    const withSkippedDirector = buildOutfitExplanation({
      rec: {
        ...noConsentRec,
        directorRationaleKo: '숨겨져야 할 디렉터 문구입니다.',
        directorRationaleEn: 'Hidden director text.',
      },
      variant: {
        ...noConsentVariant,
        directorRationaleKo: '숨겨져야 할 디렉터 문구입니다.',
        directorRationaleEn: 'Hidden director text.',
      },
      equippedSlots: noOuterSlots,
      weather: snowyWeather,
      lookIdx: 0,
      variantIdx: 0,
      styleKey: 'minimal_daily',
    });
    assert.equal(countOccurrences(withSkippedDirector.overallSummaryKo, MISSING_OUTER_RATIONALE_KO), 1);
    assert.equal(countOccurrences(withSkippedDirector.overallSummaryEn, MISSING_OUTER_RATIONALE_EN), 1);
    assert.equal(withSkippedDirector.overallSummaryKo.includes('숨겨져야 할 디렉터 문구입니다.'), false);
    assert.equal(withSkippedDirector.overallSummaryEn.includes('Hidden director text.'), false);
  });

  it('omits the notice when the member added an outer afterwards and still shows it on custom edits missing an outer', () => {
    const baseRec = { id: 'commute', outerMissing: true };
    const baseVariant = { slotNumber: 1, outerMissing: true };
    const addedOuterSlots = { ...SAMPLE_SLOTS };

    for (const isCustomEdited of [false, true]) {
      const addedExplanation = buildOutfitExplanation({
        rec: baseRec,
        variant: baseVariant,
        equippedSlots: addedOuterSlots,
        weather: { avgTemp: 10, tempMin: 6, tempMax: 14, isSnowy: false, needOuter: true },
        lookIdx: 0,
        variantIdx: 0,
        styleKey: 'minimal_daily',
        isCustomEdited,
      });
      assert.equal(countOccurrences(addedExplanation.overallSummaryKo, MISSING_OUTER_RATIONALE_KO), 0);
      assert.equal(countOccurrences(addedExplanation.overallSummaryEn, MISSING_OUTER_RATIONALE_EN), 0);
      const chip = addedExplanation.highlights.find((h) => h.key === 'weather');
      assert.equal(chip?.ko, '체감 10°C 적정');
      assert.equal(chip?.en, '10°C Weather Fit');
    }

    // Adding an outer_mid piece also clears the missing-coat notice
    const addedMidOuter = buildOutfitExplanation({
      rec: baseRec,
      variant: baseVariant,
      equippedSlots: {
        outer_mid: { ...SAMPLE_SLOTS.outer, id: 109, name: '울 자켓' },
        top: SAMPLE_SLOTS.top,
        bottom: SAMPLE_SLOTS.bottom,
        shoes: SAMPLE_SLOTS.shoes,
      },
      weather: { avgTemp: 10, tempMin: 6, tempMax: 14, needOuter: true },
      lookIdx: 0,
      variantIdx: 0,
      styleKey: 'minimal_daily',
      isCustomEdited: true,
    });
    assert.equal(countOccurrences(addedMidOuter.overallSummaryKo, MISSING_OUTER_RATIONALE_KO), 0);
    assert.equal(countOccurrences(addedMidOuter.overallSummaryEn, MISSING_OUTER_RATIONALE_EN), 0);

    // Custom edit that still has no outer must lead with the notice and not claim weather comfort
    const customStillMissing = buildOutfitExplanation({
      rec: baseRec,
      variant: baseVariant,
      equippedSlots: {
        top: SAMPLE_SLOTS.top,
        bottom: SAMPLE_SLOTS.bottom,
        shoes: SAMPLE_SLOTS.shoes,
      },
      weather: { avgTemp: 10, tempMin: 6, tempMax: 14, needOuter: true },
      lookIdx: 0,
      variantIdx: 0,
      styleKey: 'minimal_daily',
      isCustomEdited: true,
    });
    assert.equal(countOccurrences(customStillMissing.overallSummaryKo, MISSING_OUTER_RATIONALE_KO), 1);
    assert.equal(countOccurrences(customStillMissing.overallSummaryEn, MISSING_OUTER_RATIONALE_EN), 1);
    assert.ok(customStillMissing.overallSummaryKo.startsWith(MISSING_OUTER_RATIONALE_KO));
    assert.ok(customStillMissing.overallSummaryEn.startsWith(MISSING_OUTER_RATIONALE_EN));
    assert.doesNotMatch(customStillMissing.overallSummaryKo, /무리 없이 잘 맞아요/);
    assert.doesNotMatch(customStillMissing.overallSummaryEn, /fits today's|comfortably/i);
    const missingChip = customStillMissing.highlights.find((h) => h.key === 'weather');
    assert.equal(missingChip?.ko, '10°C · 겉옷 없음');
    assert.equal(missingChip?.en, '10°C · No coat');
  });

  it('scopes outerMissing strictly to the shown variant (or rec for variant 0 only) and keeps unknown-weather highlights intact', () => {
    const noOuterSlots = {
      top: SAMPLE_SLOTS.top,
      bottom: SAMPLE_SLOTS.bottom,
      shoes: SAMPLE_SLOTS.shoes,
    };

    const variant0Fallback = buildOutfitExplanation({
      rec: { id: 'commute', outerMissing: true },
      variant: { slotNumber: 1 },
      equippedSlots: noOuterSlots,
      weather: { avgTemp: 10, tempMin: 6, tempMax: 14 },
      lookIdx: 0,
      variantIdx: 0,
      styleKey: 'minimal_daily',
    });
    assert.ok(variant0Fallback.overallSummaryKo.startsWith(MISSING_OUTER_RATIONALE_KO));

    const variant0ExplicitFalse = buildOutfitExplanation({
      rec: { id: 'commute', outerMissing: true },
      variant: { slotNumber: 1, outerMissing: false },
      equippedSlots: noOuterSlots,
      weather: { avgTemp: 10, tempMin: 6, tempMax: 14 },
      lookIdx: 0,
      variantIdx: 0,
      styleKey: 'minimal_daily',
    });
    assert.equal(countOccurrences(variant0ExplicitFalse.overallSummaryKo, MISSING_OUTER_RATIONALE_KO), 0);

    const variant1NoBleed = buildOutfitExplanation({
      rec: { id: 'commute', outerMissing: true },
      variant: { slotNumber: 2 },
      equippedSlots: noOuterSlots,
      weather: { avgTemp: 10, tempMin: 6, tempMax: 14 },
      lookIdx: 0,
      variantIdx: 1,
      styleKey: 'minimal_daily',
    });
    assert.equal(countOccurrences(variant1NoBleed.overallSummaryKo, MISSING_OUTER_RATIONALE_KO), 0);

    const variant1ExplicitTrue = buildOutfitExplanation({
      rec: { id: 'commute', outerMissing: false },
      variant: { slotNumber: 2, outerMissing: true },
      equippedSlots: noOuterSlots,
      weather: { avgTemp: 10, tempMin: 6, tempMax: 14 },
      lookIdx: 0,
      variantIdx: 1,
      styleKey: 'minimal_daily',
    });
    assert.ok(variant1ExplicitTrue.overallSummaryKo.startsWith(MISSING_OUTER_RATIONALE_KO));

    const unknownTempMissing = buildOutfitExplanation({
      rec: { id: 'commute', outerMissing: true },
      variant: { slotNumber: 1, outerMissing: true },
      equippedSlots: noOuterSlots,
      weather: { reading: 'unavailable' },
      lookIdx: 0,
      variantIdx: 0,
      styleKey: 'minimal_daily',
    });
    assert.ok(unknownTempMissing.overallSummaryKo.startsWith(MISSING_OUTER_RATIONALE_KO));
    assert.ok(unknownTempMissing.overallSummaryEn.startsWith(MISSING_OUTER_RATIONALE_EN));
    const unknownChip = unknownTempMissing.highlights.find((h) => h.key === 'weather');
    assert.equal(unknownChip?.ko, '날씨를 읽지 못했어요');
    assert.equal(unknownChip?.en, 'Weather unavailable');
  });
});

describe('item selection reason accuracy', () => {
  it('describes socks color placement cleanly in Korean and English', () => {
    const reason = buildItemSelectionReason({
      garment: { id: 801, name: '블랙 양말', color_name: '블랙' },
      slotKey: 'socks',
      weather: { avgTemp: 5 },
    });
    assert.equal(reason.reasonKo, '신발과 하의 사이에 블랙 컬러를 더했어요.');
    assert.equal(reason.reasonEn, 'Adds black between hem and footwear.');
  });

  it('limits cold-weather warmth claims on underwear to thermal items and ignores non-fabric 울 words, notes, and brands', () => {
    const nonThermalItems = [
      {
        name: '실리콘 누드 브라',
        name_en: 'Silicone Nude Bra',
        fabric: 'silicone',
        subcategory: 'bra',
        notes: '겨울 드레스용',
      },
      { name: '서울 코튼 이너', notes: '거울 앞에서 핏 확인' },
      { name: '코튼 이너', notes: '보온용 아님' },
      { name: '이너', notes: 'merino blend' },
      { name: '울트라 씬 심리스 브라' },
      { name: '블랙 히트텍 이너', fabric: 'poly', subcategory: 'inner' },
    ];
    for (const garment of nonThermalItems) {
      const reason = buildItemSelectionReason({
        garment,
        slotKey: 'underwear',
        weather: { avgTemp: 1 },
      });
      assert.equal(reason.reasonKo, '겉옷 실루엣이 깔끔하게 떨어지도록 받쳐주는 기본 이너예요.');
      assert.equal(reason.reasonEn, "Base layer that keeps the drape clean under today's outfit.");
    }

    const thermalItems = [
      { name: '발열 이너탑' },
      { name: '기모 긴팔 이너' },
      { name: '겨울 내복 상의' },
      { name: '보온 이너' },
      { name: '써멀 탑' },
      { name: '이너', name_en: 'Thermal top' },
      { name: '이너', fabric: 'fleece' },
      { name: '이너', fabric: 'wool' },
      { name: '블랙 울 이너' },
      { name: '울 100% 이너' },
      { name: '울혼방 이너' },
      { name: '메리노 이너' },
    ];
    for (const garment of thermalItems) {
      const reason = buildItemSelectionReason({
        garment,
        slotKey: 'underwear_top',
        weather: { avgTemp: 1 },
      });
      assert.match(reason.reasonKo, /속보온/);
      assert.match(reason.reasonEn, /base warmth/i);
    }

    const warmDayThermal = buildItemSelectionReason({
      garment: { name: '울 이너탑', fabric: 'wool' },
      slotKey: 'underwear_top',
      weather: { avgTemp: 15 },
    });
    assert.equal(
      warmDayThermal.reasonKo,
      '겉옷 실루엣이 깔끔하게 떨어지도록 받쳐주는 기본 이너예요.'
    );
    assert.equal(
      warmDayThermal.reasonEn,
      "Base layer that keeps the drape clean under today's outfit."
    );
  });

  it('omits low-temperature wording for gloves above 10°C', () => {
    const gloves = { id: 901, name: '블랙 가죽 장갑', color_name: '블랙' };
    const mild = buildItemSelectionReason({
      garment: gloves,
      slotKey: 'acc_gloves',
      weather: { avgTemp: 15 },
    });
    assert.equal(mild.reasonKo, '외출 시 손 보온을 챙기면서 전체 블랙 톤과 어우러지게 매치했어요.');
    assert.equal(mild.reasonEn, 'Keeps hands warm in a coordinated black finish.');
    assert.doesNotMatch(mild.reasonKo, /낮아|15°C/);
    assert.doesNotMatch(mild.reasonEn, /15°C/);

    const cool = buildItemSelectionReason({
      garment: gloves,
      slotKey: 'acc_gloves',
      weather: { avgTemp: 10 },
    });
    assert.match(cool.reasonKo, /기온이 10°C로 낮아/);
    assert.match(cool.reasonEn, /at 10°C/);
  });
});

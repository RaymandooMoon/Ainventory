import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  deduplicateSavedOutfits,
  doesGarmentMatchOccasion,
  normalizeSeasonToken,
  parseSeasons,
  resolveBagCarryBadge,
  resolveEffectiveStudioWeather,
  weatherForDressing,
  resolveGarmentDisplayName,
  resolveGarmentInspectorSpecs,
  resolveInspectorMaterialLabel,
  resolveInspectorSeasonLabel,
  resolveInspectorSubcategoryLabel,
  resolveStudioCityDisplayLabel,
  sanitizeZeroHangulEn,
} from '../../src/components/studio/outfitStudioFormatters.ts';
import { DEFAULT_CITIES } from '../../src/components/studio/outfitStudioConstants.ts';

describe('outfitStudioFormatters (pure studio formatting & weather resolution)', () => {
  it('matches garments against all/daily/office/formal occasion filters accurately', () => {
    assert.equal(doesGarmentMatchOccasion(null, 'all'), true);
    assert.equal(doesGarmentMatchOccasion(null, 'daily'), false);

    assert.equal(doesGarmentMatchOccasion({ formality: 'casual' }, 'daily'), true);
    assert.equal(doesGarmentMatchOccasion({ occasion: '데일리 외출' }, 'daily'), true);
    assert.equal(doesGarmentMatchOccasion({ subcategory: 'sneakers' }, 'daily'), true);
    assert.equal(doesGarmentMatchOccasion({ name: 'Plain Item' }, 'daily'), true);
    assert.equal(doesGarmentMatchOccasion({ name: 'Cashmere Suit', formality: '' }, 'daily'), false);

    assert.equal(doesGarmentMatchOccasion({ formality: 'smart' }, 'office'), true);
    assert.equal(doesGarmentMatchOccasion({ occasion: '출근룩' }, 'office'), true);
    assert.equal(doesGarmentMatchOccasion({ subcategory: 'blazer' }, 'office'), true);
    assert.equal(doesGarmentMatchOccasion({ subcategory: 'hoodie', formality: 'casual' }, 'office'), false);

    assert.equal(doesGarmentMatchOccasion({ formality: 'formal' }, 'formal'), true);
    assert.equal(doesGarmentMatchOccasion({ occasion: '하객룩' }, 'formal'), true);
    assert.equal(doesGarmentMatchOccasion({ fabric: 'cashmere' }, 'formal'), true);
    assert.equal(doesGarmentMatchOccasion({ subcategory: 'sneakers', formality: 'casual' }, 'formal'), false);
  });

  it('normalizes season tokens and parses array, JSON string, and delimited strings', () => {
    assert.equal(normalizeSeasonToken('Spring'), '봄');
    assert.equal(normalizeSeasonToken('fall'), '가을');
    assert.equal(normalizeSeasonToken('겨울'), '겨울');
    assert.equal(normalizeSeasonToken('  '), '');

    assert.deepEqual(parseSeasons(['spring', 'FALL', '']), ['봄', '가을']);
    assert.deepEqual(parseSeasons('["summer","winter"]'), ['여름', '겨울']);
    assert.deepEqual(parseSeasons('봄, 가을 / winter | spring'), ['봄', '가을', '겨울', '봄']);
    assert.deepEqual(parseSeasons('[broken json'), ['[broken json']);
    assert.deepEqual(parseSeasons(null), []);
  });

  it('enforces zero-Hangul sanitization in English mode while preserving Korean mode', () => {
    assert.equal(sanitizeZeroHangulEn('블랙 코트', 'ko', 'Fallback'), '블랙 코트');
    assert.equal(sanitizeZeroHangulEn('Cashmere Coat', 'en', 'Fallback'), 'Cashmere Coat');
    assert.equal(sanitizeZeroHangulEn('   ', 'en', 'Fallback'), 'Fallback');

    const localized = sanitizeZeroHangulEn('블랙 코트 2026', 'en', 'Wardrobe Item');
    assert.equal(/[\uAC00-\uD7A3\u3131-\u318E]/.test(localized), false);
    assert.ok(localized.length > 0);

    const strippedJamo = sanitizeZeroHangulEn('ㄱㄴㄷ 2026', 'en', 'Wardrobe Item');
    assert.equal(strippedJamo, '2026');

    const pureJamoFallback = sanitizeZeroHangulEn('ㄱㄴㄷ', 'en', 'Wardrobe Item');
    assert.equal(pureJamoFallback, 'Wardrobe Item');
  });

  it('resolves garment display names, subcategories, materials, seasons, and full inspector specs', () => {
    assert.equal(resolveGarmentDisplayName(null, 'ko'), '');
    assert.equal(
      resolveGarmentDisplayName({ name: '블랙 코트', name_en: 'Black Wool Coat' }, 'en'),
      'Black Wool Coat'
    );
    assert.equal(
      resolveGarmentDisplayName({ name: '블랙 코트', name_en: '한글포함' }, 'en').includes('한'),
      false
    );

    assert.equal(resolveInspectorSubcategoryLabel({ subcategory: 'trench-coat' }, 'ko'), '트렌치코트');
    assert.equal(resolveInspectorSubcategoryLabel({ subcategory: 'trench_coat' }, 'en'), 'Trench Coat');
    assert.equal(resolveInspectorSubcategoryLabel({ subcategory: 'custom_vest' }, 'en'), 'Custom Vest');
    assert.equal(resolveInspectorSubcategoryLabel({ category: 'outer', subcategory: '' }, 'en'), 'Outerwear');

    assert.equal(resolveInspectorMaterialLabel('', 'en'), 'Cotton Blend');
    assert.equal(resolveInspectorMaterialLabel('', 'ko'), '코튼 혼방');
    assert.equal(resolveInspectorMaterialLabel('코튼 개버딘 100%', 'en'), 'Cotton Gabardine');
    assert.equal(resolveInspectorMaterialLabel('Japanese Selvedge Denim', 'ko'), '데님');
    assert.equal(resolveInspectorMaterialLabel('Merino Wool', 'en'), 'Merino Wool');

    assert.equal(resolveInspectorSeasonLabel(['봄', '여름', '가을', '겨울'], 'ko'), '사계절');
    assert.equal(resolveInspectorSeasonLabel([], 'en'), 'All Seasons');
    assert.equal(resolveInspectorSeasonLabel(['spring', 'fall', 'spring'], 'ko'), '봄·가을');
    assert.equal(resolveInspectorSeasonLabel(['spring', 'fall'], 'en'), 'Spring/Autumn');

    const specs = resolveGarmentInspectorSpecs(
      {
        name: '캐시미어 코트',
        name_en: 'Cashmere Coat',
        brand: '',
        subcategory: 'coat',
        color_hex: '',
        color_name: '',
        fabric: 'cashmere',
        seasons: ['가을', '겨울'],
      },
      'en'
    );
    assert.deepEqual(specs, {
      displayName: 'Cashmere Coat',
      brandLabel: 'Ainventory Closet',
      subcategoryLabel: 'Coat',
      colorHex: '#8E8E93',
      colorLabel: 'Neutral',
      materialLabel: 'Cashmere',
      seasonLabel: 'Autumn/Winter',
    });
  });

  it('resolves bag carry badges accurately for bags and returns null for non-bags', () => {
    assert.equal(resolveBagCarryBadge({ category: 'top', subcategory: 'shirt' }, 'ko'), null);

    const backpackBadge = resolveBagCarryBadge(
      { category: 'accessory', subcategory: 'backpack', name: '나일론 백팩' },
      'en'
    );
    assert.deepEqual(backpackBadge, {
      strapBadge: 'strap',
      carryStyle: 'backpack',
      label: 'Dual Straps · Backpack',
    });

    const clutchBadge = resolveBagCarryBadge(
      { category: 'accessory', subcategory: 'clutch', name: '레더 클러치' },
      'ko'
    );
    assert.deepEqual(clutchBadge, {
      strapBadge: 'no-strap',
      carryStyle: 'hand_only',
      label: '끈 없음 · 핸드캐리',
    });
  });

  it('dresses every look with one stand-in temperature when the weather could not be read', () => {
    const unread = resolveEffectiveStudioWeather(
      { scenarioKey: 'live', weatherUnavailable: true },
      'live',
      'today'
    );
    assert.equal(unread.reading, 'unavailable');
    assert.equal(weatherForDressing(unread).avgTemp, 13);
    const read = { reading: 'live', avgTemp: -4 };
    assert.equal(weatherForDressing(read), read);
  });

  it('resolves effective studio weather across all 8 scenario overrides and live fallback', () => {
    const rainyFallback = resolveEffectiveStudioWeather(null, 'rainy_cool', 'tomorrow');
    assert.equal(rainyFallback.scenarioKey, 'rainy_cool');
    assert.equal(rainyFallback.dayTarget, 'tomorrow');
    assert.equal(rainyFallback.avgTemp, 11);
    assert.equal(rainyFallback.isRainy, true);
    assert.equal(rainyFallback.isRaining, true);
    assert.equal(rainyFallback.isSnowy, false);

    const rainyRawMatch = resolveEffectiveStudioWeather(
      { scenarioKey: 'rainy_cool', dayTarget: 'today', avgTemp: 15, tempMin: 12, tempMax: 18, cityName: '부산' },
      'rainy_cool',
      'today'
    );
    assert.equal(rainyRawMatch.avgTemp, 15);
    assert.equal(rainyRawMatch.cityName, '부산');
    assert.equal(rainyRawMatch.isRainy, true);

    const cold = resolveEffectiveStudioWeather(null, 'winter_cold', 'today');
    assert.equal(cold.avgTemp, -7);
    assert.equal(cold.windSpeed, 28);
    assert.equal(cold.isWindy, true);

    const snowy = resolveEffectiveStudioWeather(null, 'snowy_winter', 'today');
    assert.equal(snowy.isSnowy, true);
    assert.equal(snowy.avgTemp, -1);

    const windy = resolveEffectiveStudioWeather(null, 'windy_gale', 'today');
    assert.equal(windy.windSpeed, 31);
    assert.equal(windy.isWindy, true);

    const heat = resolveEffectiveStudioWeather(null, 'summer_heatwave', 'today');
    assert.equal(heat.avgTemp, 31);

    const spring = resolveEffectiveStudioWeather(null, 'warm_spring', 'today');
    assert.equal(spring.avgTemp, 18.5);
    const autumn = resolveEffectiveStudioWeather(null, 'crisp_autumn', 'today');
    assert.equal(autumn.avgTemp, 12.5);

    const liveFallback = resolveEffectiveStudioWeather(null, 'live', 'tomorrow');
    assert.equal(liveFallback.scenarioKey, 'live');
    assert.equal(liveFallback.reading, 'pending');
    assert.equal(liveFallback.condition, undefined);
    assert.equal(liveFallback.avgTemp, undefined);
    assert.equal(liveFallback.tempMin, undefined);
    assert.equal(liveFallback.tempMax, undefined);

    const liveMatched = resolveEffectiveStudioWeather(
      { scenarioKey: 'live', currentTemp: 21, avgTemp: 21, cityName: '도쿄' },
      'live',
      'today'
    );
    assert.equal(liveMatched.scenarioKey, 'live');
    assert.equal(liveMatched.reading, 'live');
    assert.equal(liveMatched.avgTemp, 21);
    assert.equal(liveMatched.dayTarget, 'today');
  });

  it('resolves city display labels and deduplicates saved outfits up to the configured limit', () => {
    assert.equal(
      resolveStudioCityDisplayLabel({
        selectedPlace: { name: 'Blue Bottle', tpoLabelKo: '카페', tpoLabelEn: 'Cafe' },
        cityKey: 'seoul',
        gpsCoords: null,
        cities: DEFAULT_CITIES,
        weather: null,
        lang: 'en',
      }),
      'Blue Bottle · Cafe'
    );
    assert.equal(
      resolveStudioCityDisplayLabel({
        selectedPlace: null,
        cityKey: 'gps',
        gpsCoords: { label: '서울 마포구 합정동' },
        cities: DEFAULT_CITIES,
        weather: null,
        lang: 'ko',
      }),
      '서울 마포구 합정동'
    );
    assert.equal(
      resolveStudioCityDisplayLabel({
        selectedPlace: null,
        cityKey: 'seoul',
        gpsCoords: null,
        cities: DEFAULT_CITIES,
        weather: null,
        lang: 'en',
      }),
      'Seoul · Myeongdong, Jung-gu'
    );

    const deduped = deduplicateSavedOutfits([
      { id: 1, title: '  출근 룩  ' },
      { id: 2, title: '출근 룩' },
      { id: 3, title: '' },
      { id: 4, title: 'Look 2' },
      { id: 5, title: 'Look 3' },
      { id: 6, title: 'Look 4' },
      { id: 7, title: 'Look 5' },
      { id: 8, title: 'Look 6' },
      { id: 9, title: 'Look 7' },
    ]);
    assert.deepEqual(
      deduped.map((o) => o.id),
      [1, 4, 5, 6, 7, 8]
    );
  });
});

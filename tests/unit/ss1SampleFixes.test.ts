import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeCalendarKpiSummary } from '../../src/components/calendar/calendarHelpers.js';
import { prepareWeatherRecommendationPlan } from '../../server/engine.js';
import {
  SITE_DEMO_MAPS_BLOCKED_CODE,
  resolveMapsErrorMessage,
} from '../../src/services/mapsClientService.ts';
import {
  formatSampleOutfitTitle,
  resolveDisplayedOutfitTitle,
  resolveWeatherTipText,
} from '../../src/components/studio/outfitStudioFormatters.ts';
import { parseOpenMeteoForecastPayload } from '../../src/utils/liveWeatherClient.ts';

const HANGUL_RE = /[가-힣]/;

function makeOpenMeteoPayload({
  code,
  tempMin,
  tempMax,
  precipProb,
  windSpeed,
}: {
  code: number;
  tempMin: number;
  tempMax: number;
  precipProb: number;
  windSpeed: number;
}) {
  return {
    timezone: 'Asia/Seoul',
    daily: {
      time: ['2026-12-28', '2026-12-29'],
      weather_code: [code, code],
      temperature_2m_min: [tempMin, tempMin],
      temperature_2m_max: [tempMax, tempMax],
      precipitation_probability_max: [precipProb, precipProb],
      wind_speed_10m_max: [windSpeed, windSpeed],
      sunrise: ['2026-12-28T07:45', '2026-12-29T07:45'],
      sunset: ['2026-12-28T17:20', '2026-12-29T17:20'],
    },
  };
}

describe('STEP SS1 sample screen fixes', () => {
  it('counts worn, planned, and active days within each calendar view period only', () => {
    const weekCells = [
      { dateStr: '2026-12-27', entries: [{ status: 'worn' }, { status: 'planned' }] },
      { dateStr: '2026-12-28', entries: [{ status: 'worn' }] },
      { dateStr: '2026-12-29', entries: [] },
      { dateStr: '2026-12-30', entries: [{ status: 'planned' }] },
      { dateStr: '2026-12-31', entries: [] },
      { dateStr: '2027-01-01', entries: [] },
      { dateStr: '2027-01-02', entries: [] },
    ];
    const monthCells = [
      { dateStr: '2026-11-29', isCurrentMonth: false, entries: [{ status: 'worn' }] },
      { dateStr: '2026-12-01', isCurrentMonth: true, entries: [{ status: 'worn' }] },
      { dateStr: '2026-12-10', isCurrentMonth: true, entries: [{ status: 'planned' }] },
      { dateStr: '2026-12-27', isCurrentMonth: true, entries: [{ status: 'worn' }, { status: 'planned' }] },
      { dateStr: '2026-12-28', isCurrentMonth: true, entries: [{ status: 'worn' }] },
      { dateStr: '2026-12-30', isCurrentMonth: true, entries: [{ status: 'planned' }] },
      { dateStr: '2027-01-01', isCurrentMonth: false, entries: [{ status: 'planned' }] },
    ];

    assert.deepEqual(
      computeCalendarKpiSummary({ viewMode: 'week', weekCells, monthCells }),
      { wornTotal: 2, plannedTotal: 2, activeDays: 3 }
    );
    assert.deepEqual(
      computeCalendarKpiSummary({ viewMode: 'month', weekCells, monthCells }),
      { wornTotal: 3, plannedTotal: 3, activeDays: 5 }
    );
  });

  it('generates matching English weatherTipEn for all five server engine branches', () => {
    const cases = [
      {
        name: 'rainy',
        weather: {
          dayTarget: 'today',
          weatherCode: 61,
          tempMin: 10,
          tempMax: 15,
          precipProb: 80,
          windSpeed: 10,
          cityKey: 'seoul',
          cityName: '서울 · 중구 명동',
          condition: '비',
        },
        expectIncludes: ['today', '80%', 'light-colored hems', 'suede shoes', 'water-resistant outerwear', 'leather shoes'],
      },
      {
        name: 'windy',
        weather: {
          dayTarget: 'today',
          weatherCode: 2,
          tempMin: 10,
          tempMax: 15,
          precipProb: 10,
          windSpeed: 30,
          cityKey: 'seoul',
          cityName: '서울 · 중구 명동',
          condition: '구름 조금',
        },
        expectIncludes: ['30 km/h', 'trench', 'overcoat', 'scarf'],
      },
      {
        name: 'wide diurnal swing',
        weather: {
          dayTarget: 'tomorrow',
          weatherCode: 1,
          tempMin: 6,
          tempMax: 18,
          precipProb: 10,
          windSpeed: 8,
          cityKey: 'seoul',
          cityName: '서울 · 중구 명동',
          condition: '맑음',
        },
        expectIncludes: ['tomorrow', '12°C', '6°C', '18°C', 'outer layer', 'base layer'],
      },
      {
        name: 'cold',
        weather: {
          dayTarget: 'today',
          weatherCode: 1,
          tempMin: -2,
          tempMax: 4,
          precipProb: 10,
          windSpeed: 8,
          cityKey: 'seoul',
          cityName: '서울 · 중구 명동',
          condition: '맑음',
        },
        expectIncludes: ['cold', 'today', '-2°C', '4°C', 'cashmere', 'wool', 'scarf', 'gloves'],
      },
      {
        name: 'pleasant',
        weather: {
          dayTarget: 'today',
          weatherCode: 1,
          tempMin: 14,
          tempMax: 20,
          precipProb: 10,
          windSpeed: 8,
          cityKey: 'seoul',
          cityName: '서울 · 중구 명동',
          condition: '맑음',
        },
        expectIncludes: ['Seoul · Myeongdong, Jung-gu', 'today', '14°C', '20°C', 'comfortable'],
      },
    ];

    for (const tc of cases) {
      const plan = prepareWeatherRecommendationPlan(tc.weather, [], [], null, {});
      assert.ok(plan.weatherTip.length > 0, `${tc.name} ko tip missing`);
      assert.ok(plan.weatherTipEn.length > 0, `${tc.name} en tip missing`);
      assert.equal(HANGUL_RE.test(plan.weatherTipEn), false, `${tc.name} en tip contains Hangul: ${plan.weatherTipEn}`);
      for (const token of tc.expectIncludes) {
        assert.ok(
          plan.weatherTipEn.includes(token),
          `${tc.name} en tip missing "${token}": ${plan.weatherTipEn}`
        );
      }
    }
  });

  it('generates matching English weatherTipEn for all five Open-Meteo client branches and resolves by lang', () => {
    const options = {
      cityKey: 'seoul',
      cityName: '서울 · 중구 명동',
      lat: 37.5665,
      lon: 126.978,
      dayTarget: 'tomorrow' as const,
    };
    const cases = [
      { input: { code: 61, tempMin: 10, tempMax: 15, precipProb: 80, windSpeed: 10 }, token: 'water-resistant outerwear' },
      { input: { code: 2, tempMin: 10, tempMax: 15, precipProb: 10, windSpeed: 30 }, token: '30 km/h' },
      { input: { code: 1, tempMin: 6, tempMax: 18, precipProb: 10, windSpeed: 8 }, token: '12°C swing' },
      { input: { code: 1, tempMin: -2, tempMax: 4, precipProb: 10, windSpeed: 8 }, token: 'cashmere or wool' },
      { input: { code: 1, tempMin: 14, tempMax: 20, precipProb: 10, windSpeed: 8 }, token: 'Seoul · Myeongdong, Jung-gu' },
    ];

    for (const tc of cases) {
      const parsed = parseOpenMeteoForecastPayload(makeOpenMeteoPayload(tc.input), options);
      assert.ok(parsed, `expected parsed payload for ${tc.token}`);
      assert.equal(HANGUL_RE.test(parsed.weatherTipEn), false, parsed.weatherTipEn);
      assert.ok(parsed.weatherTipEn.includes(tc.token), parsed.weatherTipEn);
      assert.equal(resolveWeatherTipText({ ...parsed }, parsed.isRainy, 'tomorrow', 'en'), parsed.weatherTipEn);
      assert.equal(resolveWeatherTipText({ ...parsed }, parsed.isRainy, 'tomorrow', 'ko'), parsed.weatherTip);
    }

    assert.equal(
      resolveWeatherTipText(
        { weatherTip: '한글 팁', weatherTipEn: '한글이 섞인 팁' },
        false,
        'today',
        'en'
      ),
      "Balanced layering curated for today's temperature range."
    );
    assert.equal(resolveWeatherTipText({ reading: 'pending' }, false, 'today', 'en'), 'Checking the weather.');
    assert.equal(
      resolveWeatherTipText({ reading: 'unavailable' }, false, 'today', 'ko'),
      '날씨 정보를 가져오지 못해 현재 기온과 예보 상태를 표시하지 않고 있어요.'
    );
  });

  it('localizes SITE_DEMO_MAPS_BLOCKED in the screen language and preserves other errors', () => {
    assert.equal(
      resolveMapsErrorMessage(
        { code: SITE_DEMO_MAPS_BLOCKED_CODE, error: '서버 메시지' },
        'ko',
        '기본 오류',
        'Fallback error'
      ),
      '샘플 화면에서는 장소를 검색할 수 없어요. 로그인하면 쓸 수 있어요.'
    );
    assert.equal(
      resolveMapsErrorMessage(
        { code: SITE_DEMO_MAPS_BLOCKED_CODE, error: '서버 메시지' },
        'en',
        '기본 오류',
        'Fallback error'
      ),
      "Place search isn't available in the sample. Sign in to use it."
    );
    assert.equal(
      resolveMapsErrorMessage(
        { code: 'OTHER_ERROR', error: 'Server detail' },
        'en',
        '기본 오류',
        'Fallback error'
      ),
      'Server detail'
    );
    assert.equal(
      resolveMapsErrorMessage({}, 'en', '기본 오류', 'Fallback error'),
      'Fallback error'
    );
  });

  it('derives the sample outfit name from its number when language changes', () => {
    assert.equal(formatSampleOutfitTitle(1, 'ko'), '샘플 코디 1');
    assert.equal(formatSampleOutfitTitle(1, 'en'), 'Sample outfit 1');
    assert.equal(formatSampleOutfitTitle(2, 'en'), 'Sample outfit 2');

    assert.equal(
      resolveDisplayedOutfitTitle({
        outfitTitle: '',
        hasCustomOutfitTitle: false,
        sampleOutfitNumber: 1,
        lang: 'ko',
      }),
      '샘플 코디 1'
    );
    assert.equal(
      resolveDisplayedOutfitTitle({
        outfitTitle: '',
        hasCustomOutfitTitle: false,
        sampleOutfitNumber: 1,
        lang: 'en',
      }),
      'Sample outfit 1'
    );
    assert.equal(
      resolveDisplayedOutfitTitle({
        outfitTitle: 'My weekend look',
        hasCustomOutfitTitle: true,
        sampleOutfitNumber: 1,
        lang: 'ko',
      }),
      'My weekend look'
    );
    assert.equal(
      resolveDisplayedOutfitTitle({
        outfitTitle: '',
        hasCustomOutfitTitle: false,
        sampleOutfitNumber: null,
        lang: 'en',
      }),
      ''
    );
  });

  it('blocks place search only for the sample, and keeps a typed name when the same sample is pressed again', () => {
    const view = readFileSync(new URL('../../src/components/OutfitStudioView.jsx', import.meta.url), 'utf8');
    assert.match(view, /placeSearchDisabled=\{Boolean\(user\?\.isSampleDemo\) \|\| isSiteDemoUser\(user\)\}/);
    const branch = view.slice(view.indexOf('      if (applyShowcase) {'), view.indexOf('triggerGoldTitleAnimation();\n        return;'));
    const keep = branch.indexOf('if (isDemoShowcaseOutfitEquipped && hasCustomOutfitTitleRef.current) return;');
    assert.ok(keep > 0 && keep < branch.indexOf("setOutfitTitle('')"));
  });
});

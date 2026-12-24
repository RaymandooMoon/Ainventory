import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MORNING_WEATHER_MAX_AGE_MS,
  buildMorningLooks,
  describeMorningWeather,
  isTodayLiveWeatherPayload,
  morningShownKey,
  pickHeadlineItems,
  shouldAutoOpenMorning,
} from '../../src/services/morningLook.ts';

const coat = { id: 1, name: '블랙 울 코트', category: 'outer', subcategory: 'coat' };
const knit = { id: 2, name: '차콜 터틀넥', category: 'top', subcategory: 'knit' };
const slacks = { id: 3, name: '차콜 슬랙스', category: 'bottom', subcategory: 'slacks' };
const boots = { id: 4, name: '블랙 첼시 부츠', category: 'shoes', subcategory: 'boots' };
const socks = { id: 5, name: '블랙 크루 양말', category: 'socks', subcategory: 'socks' };
const briefs = { id: 6, name: '코튼 드로즈', category: 'underwear', subcategory: 'boxer_briefs' };
const bag = { id: 7, name: '레더 브리프케이스', category: 'accessory', subcategory: 'briefcase' };
const scarf = { id: 8, name: '그레이 울 머플러', category: 'accessory', subcategory: 'scarf' };
const dress = { id: 9, name: '블랙 니트 원피스', category: 'dress', subcategory: 'dress' };
const shirt = { id: 10, name: '화이트 셔츠', category: 'top', subcategory: 'shirt' };
const loafers = { id: 11, name: '다크 브라운 로퍼', category: 'shoes', subcategory: 'loafers' };

describe('morningLook pure service helpers', () => {
  it('buildMorningLooks puts base looks first, then unlocked available variants, and skips duplicates and empty looks', () => {
    const recs = [
      {
        id: 'empty',
        title: '빈 코디',
        items: [],
      },
      {
        id: 'commute',
        title: '단정한 코트 코디',
        presetLabelKo: '비즈니스 캐주얼',
        items: [coat, knit, slacks, boots],
        variants: [
          {
            variantIndex: 0,
            available: true,
            locked: false,
            items: [boots, slacks, knit, coat],
          },
          {
            variantIndex: 1,
            available: true,
            locked: true,
            title: '잠긴 변주',
            items: [coat, shirt, slacks, loafers],
          },
          {
            variantIndex: 2,
            available: false,
            locked: false,
            title: '없는 변주',
            items: [coat, shirt, slacks, boots],
          },
        ],
      },
      {
        id: 'daily',
        title: '편한 데일리 코디',
        presetLabelKo: '편한 캐주얼',
        items: [knit, slacks, loafers],
        variants: [
          {
            variantIndex: 1,
            available: true,
            locked: false,
            title: '변주 셔츠 룩',
            items: [coat, shirt, slacks, loafers],
          },
          {
            variantIndex: 2,
            available: true,
            locked: false,
            title: '초과 룩',
            items: [coat, dress, boots],
          },
        ],
      },
    ];

    const looks = buildMorningLooks(recs, 3);
    assert.equal(looks.length, 3);
    assert.equal(looks[0].recId, 'commute');
    assert.equal(looks[0].variantIndex, 0);
    assert.equal(looks[0].occasionLabel, '비즈니스 캐주얼');
    assert.deepEqual(looks[0].itemIds, [1, 2, 3, 4]);
    assert.equal(looks[0].items[0], coat);

    assert.equal(looks[1].recId, 'daily');
    assert.equal(looks[1].variantIndex, 0);
    assert.equal(looks[1].occasionLabel, '편한 캐주얼');

    assert.equal(looks[2].recId, 'daily');
    assert.equal(looks[2].variantIndex, 1);
    assert.equal(looks[2].title, '변주 셔츠 룩');
    assert.equal(looks[2].occasionLabel, '편한 캐주얼');
  });

  it('pickHeadlineItems orders outer, top, bottom, shoes and counts remaining items', () => {
    const result = pickHeadlineItems([boots, socks, coat, briefs, slacks, bag, knit, scarf]);
    assert.deepEqual(result.items, [coat, knit, slacks, boots]);
    assert.equal(result.moreCount, 4);
  });

  it('pickHeadlineItems counts dress as top and fills from bags/accessories without underwear or socks', () => {
    const dressResult = pickHeadlineItems([socks, briefs, bag, boots, dress]);
    assert.deepEqual(dressResult.items, [dress, boots, bag]);
    assert.equal(dressResult.moreCount, 2);
  });

  it('describeMorningWeather returns known false with zero digits when missing, unavailable, or unrescued fallback', () => {
    const cases = [
      null,
      undefined,
      { cityName: '서울', tempMin: 1, tempMax: 7, currentTemp: 4, weatherUnavailable: true },
      { cityName: '서울', tempMin: 9, tempMax: 18, condition: '오늘 예보 · 구름 조금', fallbackUsed: true },
      { cityName: '서울', condition: '맑음' },
    ];

    for (const input of cases) {
      const view = describeMorningWeather(input, 'ko');
      assert.equal(view.known, false);
      assert.equal(/\d/.test(view.place), false);
      assert.equal(/\d/.test(view.temp), false);
      assert.equal(/\d/.test(view.condition), false);
      assert.equal(/\d/.test(view.range), false);
      assert.equal(/\d/.test(view.summary), false);
      assert.equal(view.summary, '날씨를 읽지 못했어요. 기본 기온으로 고른 코디예요.');
    }
  });

  it('describeMorningWeather accepts rescued Open-Meteo weather and never shows the estimated feels-like', () => {
    const rescued = {
      cityName: '서울',
      condition: '구름 조금',
      currentTemp: 4,
      tempC: 4,
      tempMin: 1,
      tempMax: 7,
      avgTemp: 4,
      isSimulated: false,
      fallbackUsed: false,
      weatherUnavailable: false,
      fetchedAt: 1766540000000,
    };
    const koView = describeMorningWeather(rescued, 'ko', rescued.fetchedAt + 60_000);
    assert.equal(koView.known, true);
    assert.equal(koView.place, '서울');
    assert.equal(koView.temp, '4°');
    assert.equal(koView.condition, '구름 조금');
    assert.equal(koView.range, '1° / 7°');
    assert.equal(koView.summary.includes('체감'), false);

    const enView = describeMorningWeather(
      { ...rescued, feelsLikeTemp: 1 },
      'en',
      rescued.fetchedAt + 60_000
    );
    assert.equal(enView.known, true);
    assert.equal(enView.condition, 'Partly Cloudy');
    assert.equal(enView.summary.includes('Feels'), false);
  });

  it('describeMorningWeather treats simulated or stale (>3h) weather as unknown', () => {
    const baseNow = 1766540000000 + 60_000;
    const baseWeather = {
      cityName: '서울',
      condition: '맑음',
      currentTemp: 6,
      tempMin: 2,
      tempMax: 9,
      isSimulated: false,
      fallbackUsed: false,
      weatherUnavailable: false,
      fetchedAt: baseNow,
    };

    const simulated = describeMorningWeather({ ...baseWeather, isSimulated: true }, 'ko', baseNow);
    assert.equal(simulated.known, false);
    assert.equal(/\d/.test(simulated.summary), false);

    const atLimit = describeMorningWeather(
      { ...baseWeather, fetchedAt: baseNow - MORNING_WEATHER_MAX_AGE_MS },
      'ko',
      baseNow
    );
    assert.equal(atLimit.known, true);

    const stale = describeMorningWeather(
      { ...baseWeather, fetchedAt: baseNow - MORNING_WEATHER_MAX_AGE_MS - 1 },
      'ko',
      baseNow
    );
    assert.equal(stale.known, false);
    assert.equal(/\d/.test(stale.summary), false);

    const badTimestamp = describeMorningWeather(
      { ...baseWeather, fetchedAt: Number.NaN },
      'ko',
      baseNow
    );
    assert.equal(badTimestamp.known, false);
  });

  it('isTodayLiveWeatherPayload allows only live non-simulated today (or missing dayTarget) payloads', () => {
    assert.equal(
      isTodayLiveWeatherPayload({
        weather: { scenarioKey: 'live', dayTarget: 'today', isSimulated: false },
      }),
      true
    );
    assert.equal(
      isTodayLiveWeatherPayload({
        weather: { scenarioKey: 'live' },
      }),
      true
    );
    assert.equal(isTodayLiveWeatherPayload(null), false);
    assert.equal(isTodayLiveWeatherPayload({}), false);
    assert.equal(
      isTodayLiveWeatherPayload({
        weather: { scenarioKey: 'rainy_cool', dayTarget: 'today', isSimulated: false },
      }),
      false
    );
    assert.equal(
      isTodayLiveWeatherPayload({
        weather: { scenarioKey: 'live', dayTarget: 'tomorrow', isSimulated: false },
      }),
      false
    );
    assert.equal(
      isTodayLiveWeatherPayload({
        weather: { scenarioKey: 'live', dayTarget: 'today', isSimulated: true },
      }),
      false
    );
  });

  it('shouldAutoOpenMorning enforces 05:00 to 10:59 local time and blocks sample or already shown users', () => {
    const base = {
      closetHasGarments: true,
      isMember: true,
      blocked: false,
      todayLogged: false,
      lastShownDate: '2026-12-23',
      todayKey: '2026-12-24',
    };

    assert.equal(shouldAutoOpenMorning({ ...base, now: new Date(2026, 11, 24, 4, 59) }), false);
    assert.equal(shouldAutoOpenMorning({ ...base, now: new Date(2026, 11, 24, 5, 0) }), true);
    assert.equal(shouldAutoOpenMorning({ ...base, now: new Date(2026, 11, 24, 10, 59) }), true);
    assert.equal(shouldAutoOpenMorning({ ...base, now: new Date(2026, 11, 24, 11, 0) }), false);

    assert.equal(
      shouldAutoOpenMorning({ ...base, now: new Date(2026, 11, 24, 8, 0), isMember: false }),
      false
    );
    assert.equal(
      shouldAutoOpenMorning({ ...base, now: new Date(2026, 11, 24, 8, 0), closetHasGarments: false }),
      false
    );
    assert.equal(
      shouldAutoOpenMorning({ ...base, now: new Date(2026, 11, 24, 8, 0), blocked: true }),
      false
    );
    assert.equal(
      shouldAutoOpenMorning({ ...base, now: new Date(2026, 11, 24, 8, 0), todayLogged: true }),
      false
    );
    assert.equal(
      shouldAutoOpenMorning({
        ...base,
        now: new Date(2026, 11, 24, 8, 0),
        lastShownDate: '2026-12-24',
      }),
      false
    );

    assert.equal(
      shouldAutoOpenMorning({ ...base, now: new Date(2026, 11, 24, 7, 0), autoOpenEnabled: false }),
      false
    );
    assert.equal(morningShownKey(42), 'ainventory_morning_shown_42');
  });

  it('buildMorningLooks keeps the English names for the English screen', () => {
    const [look] = buildMorningLooks([
      {
        id: 'a',
        title: '비즈니스 캐주얼 코디',
        titleEn: 'Business Casual',
        presetLabelKo: '비즈니스 캐주얼',
        presetLabelEn: 'Business Casual',
        items: [{ id: 1, name: '코트', category: 'outer' }],
      },
    ]);
    assert.equal(look.titleEn, 'Business Casual');
    assert.equal(look.occasionLabelEn, 'Business Casual');
  });
});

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

function localDateKey(ms: number): string {
  const dt = new Date(ms);
  const year = dt.getFullYear();
  const month = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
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
    const baseMs = new Date(2026, 11, 24, 8, 0, 0, 0).getTime();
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
      fetchedAt: baseMs,
      receivedAt: baseMs,
      receivedDateKey: localDateKey(baseMs),
    };
    const koView = describeMorningWeather(rescued, 'ko', baseMs + 60_000);
    assert.equal(koView.known, true);
    assert.equal(koView.place, '서울');
    assert.equal(koView.temp, '4°');
    assert.equal(koView.condition, '구름 조금');
    assert.equal(koView.range, '1° / 7°');
    assert.equal(koView.summary.includes('체감'), false);

    const enView = describeMorningWeather(
      { ...rescued, feelsLikeTemp: 1 },
      'en',
      baseMs + 60_000
    );
    assert.equal(enView.known, true);
    assert.equal(enView.condition, 'Partly Cloudy');
    assert.equal(enView.summary.includes('Feels'), false);
  });

  it('describeMorningWeather and isTodayLiveWeatherPayload enforce receivedAt, receivedDateKey, and older-of receivedAt/fetchedAt', () => {
    const baseNow = new Date(2026, 11, 24, 10, 0, 0, 0).getTime();
    const todayKey = localDateKey(baseNow);
    const yesterdayKey = localDateKey(new Date(2026, 11, 23, 23, 30, 0, 0).getTime());
    const baseWeather = {
      scenarioKey: 'live',
      dayTarget: 'today',
      cityName: '서울',
      condition: '맑음',
      currentTemp: 6,
      tempMin: 2,
      tempMax: 9,
      isSimulated: false,
      fallbackUsed: false,
      weatherUnavailable: false,
      receivedAt: baseNow,
      receivedDateKey: todayKey,
    };

    const simulated = describeMorningWeather({ ...baseWeather, isSimulated: true }, 'ko', baseNow);
    assert.equal(simulated.known, false);
    assert.equal(/\d/.test(simulated.summary), false);

    // Without receivedAt -> unknown / false
    const missingReceivedAt = { ...baseWeather, receivedAt: undefined, fetchedAt: baseNow };
    assert.equal(describeMorningWeather(missingReceivedAt, 'ko', baseNow).known, false);
    assert.equal(isTodayLiveWeatherPayload({ weather: missingReceivedAt }, baseNow), false);

    // A forecast made for yesterday but received after midnight is not today's weather
    const oldForecast = { ...baseWeather, date: yesterdayKey };
    assert.equal(describeMorningWeather(oldForecast, 'ko', baseNow).known, false);
    // The morning screen can still open; it only says that the weather is not known
    assert.equal(isTodayLiveWeatherPayload({ weather: oldForecast }, baseNow), true);
    const todayForecast = { ...baseWeather, date: todayKey };
    assert.equal(describeMorningWeather(todayForecast, 'ko', baseNow).known, true);

    // Without receivedDateKey or from yesterday (even within 3 hours across midnight) -> unknown / false
    const missingDateKey = { ...baseWeather, receivedDateKey: undefined };
    assert.equal(describeMorningWeather(missingDateKey, 'ko', baseNow).known, false);
    assert.equal(isTodayLiveWeatherPayload({ weather: missingDateKey }, baseNow), false);

    const afterMidnight = new Date(2026, 11, 24, 0, 30, 0, 0).getTime();
    const yesterdayStamp = {
      ...baseWeather,
      receivedAt: afterMidnight - 60 * 60 * 1000,
      receivedDateKey: yesterdayKey,
    };
    assert.equal(describeMorningWeather(yesterdayStamp, 'ko', afterMidnight).known, false);
    assert.equal(isTodayLiveWeatherPayload({ weather: yesterdayStamp }, afterMidnight), false);

    // Exact 3-hour limit by receivedAt -> known / true; 1ms past -> unknown / false
    const atLimit = { ...baseWeather, receivedAt: baseNow - MORNING_WEATHER_MAX_AGE_MS };
    assert.equal(describeMorningWeather(atLimit, 'ko', baseNow).known, true);
    assert.equal(isTodayLiveWeatherPayload({ weather: atLimit }, baseNow), true);

    const staleByReceived = { ...baseWeather, receivedAt: baseNow - MORNING_WEATHER_MAX_AGE_MS - 1 };
    assert.equal(describeMorningWeather(staleByReceived, 'ko', baseNow).known, false);
    assert.equal(isTodayLiveWeatherPayload({ weather: staleByReceived }, baseNow), false);
    assert.equal(/\d/.test(describeMorningWeather(staleByReceived, 'ko', baseNow).summary), false);

    // When fetchedAt exists, the older timestamp counts
    const staleFetchedFreshReceived = {
      ...baseWeather,
      receivedAt: baseNow - 60_000,
      fetchedAt: baseNow - MORNING_WEATHER_MAX_AGE_MS - 1,
    };
    assert.equal(describeMorningWeather(staleFetchedFreshReceived, 'ko', baseNow).known, false);
    assert.equal(isTodayLiveWeatherPayload({ weather: staleFetchedFreshReceived }, baseNow), false);

    const staleReceivedFreshFetched = {
      ...baseWeather,
      receivedAt: baseNow - MORNING_WEATHER_MAX_AGE_MS - 1,
      fetchedAt: baseNow - 60_000,
    };
    assert.equal(describeMorningWeather(staleReceivedFreshFetched, 'ko', baseNow).known, false);
    assert.equal(isTodayLiveWeatherPayload({ weather: staleReceivedFreshFetched }, baseNow), false);

    const freshBoth = {
      ...baseWeather,
      receivedAt: baseNow - 60_000,
      fetchedAt: baseNow - 120_000,
    };
    assert.equal(describeMorningWeather(freshBoth, 'ko', baseNow).known, true);
    assert.equal(isTodayLiveWeatherPayload({ weather: freshBoth }, baseNow), true);

    const badTimestamp = { ...baseWeather, receivedAt: Number.NaN };
    assert.equal(describeMorningWeather(badTimestamp, 'ko', baseNow).known, false);
    assert.equal(isTodayLiveWeatherPayload({ weather: badTimestamp }, baseNow), false);

    const badFetched = { ...baseWeather, fetchedAt: Number.NaN };
    assert.equal(describeMorningWeather(badFetched, 'ko', baseNow).known, false);
    assert.equal(isTodayLiveWeatherPayload({ weather: badFetched }, baseNow), false);
  });

  it('isTodayLiveWeatherPayload allows only live non-simulated today (or missing dayTarget) payloads', () => {
    const baseNow = new Date(2026, 11, 24, 9, 0, 0, 0).getTime();
    const receipt = { receivedAt: baseNow, receivedDateKey: localDateKey(baseNow) };
    assert.equal(
      isTodayLiveWeatherPayload(
        {
          weather: { scenarioKey: 'live', dayTarget: 'today', isSimulated: false, ...receipt },
        },
        baseNow
      ),
      true
    );
    assert.equal(
      isTodayLiveWeatherPayload(
        {
          weather: { scenarioKey: 'live', ...receipt },
        },
        baseNow
      ),
      true
    );
    assert.equal(isTodayLiveWeatherPayload(null, baseNow), false);
    assert.equal(isTodayLiveWeatherPayload({}, baseNow), false);
    assert.equal(
      isTodayLiveWeatherPayload(
        {
          weather: { scenarioKey: 'rainy_cool', dayTarget: 'today', isSimulated: false, ...receipt },
        },
        baseNow
      ),
      false
    );
    assert.equal(
      isTodayLiveWeatherPayload(
        {
          weather: { scenarioKey: 'live', dayTarget: 'tomorrow', isSimulated: false, ...receipt },
        },
        baseNow
      ),
      false
    );
    assert.equal(
      isTodayLiveWeatherPayload(
        {
          weather: { scenarioKey: 'live', dayTarget: 'today', isSimulated: true, ...receipt },
        },
        baseNow
      ),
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

  it('describeMorningWeather decides cross-day readings by the place timezone and sets matchesRecordDay', () => {
    const laEveningUtc = Date.UTC(2026, 11, 25, 0, 30, 0); // LA 2026-12-24 16:30, Seoul 2026-12-25 09:30
    const seoulAfterMidnightUtc = Date.UTC(2026, 11, 25, 15, 30, 0); // Seoul 2026-12-26 00:30
    const baseWeather = {
      scenarioKey: 'live',
      dayTarget: 'today',
      cityName: '서울',
      condition: '흐림',
      currentTemp: 1,
      tempMin: -2,
      tempMax: 4,
      isSimulated: false,
      fallbackUsed: false,
      weatherUnavailable: false,
      receivedAt: laEveningUtc,
      receivedDateKey: '2026-12-24',
    };

    // (a) Device day before the place day with valid time zone -> known, matchesRecordDay false
    const placeAheadView = describeMorningWeather(
      { ...baseWeather, date: '2026-12-25', timezone: 'Asia/Seoul' },
      'ko',
      laEveningUtc,
      '2026-12-24'
    );
    assert.equal(placeAheadView.known, true);
    assert.equal(placeAheadView.matchesRecordDay, false);
    assert.equal(placeAheadView.temp, '1°');
    assert.equal(placeAheadView.condition, '흐림');

    // (b) Yesterday's forecast after the place's midnight -> unknown
    const afterPlaceMidnight = describeMorningWeather(
      {
        ...baseWeather,
        date: '2026-12-25',
        timezone: 'Asia/Seoul',
        receivedAt: seoulAfterMidnightUtc,
        receivedDateKey: '2026-12-26',
      },
      'ko',
      seoulAfterMidnightUtc,
      '2026-12-26'
    );
    assert.equal(afterPlaceMidnight.known, false);
    assert.equal(afterPlaceMidnight.matchesRecordDay, false);

    // (b2) The place has just passed midnight while the device day still equals the forecast day
    const placeJustPassed = describeMorningWeather(
      {
        ...baseWeather,
        date: '2026-12-24',
        timezone: 'Asia/Seoul',
      },
      'ko',
      laEveningUtc,
      '2026-12-24'
    );
    assert.equal(placeJustPassed.known, false);

    // (c) No time zone (or invalid time zone) and other date -> unknown
    const noTimezoneOtherDate = describeMorningWeather(
      { ...baseWeather, date: '2026-12-25' },
      'ko',
      laEveningUtc,
      '2026-12-24'
    );
    assert.equal(noTimezoneOtherDate.known, false);
    assert.equal(noTimezoneOtherDate.matchesRecordDay, false);

    const invalidTimezoneOtherDate = describeMorningWeather(
      { ...baseWeather, date: '2026-12-25', timezone: 'Invalid/Zone' },
      'ko',
      laEveningUtc,
      '2026-12-24'
    );
    assert.equal(invalidTimezoneOtherDate.known, false);
    assert.equal(invalidTimezoneOtherDate.matchesRecordDay, false);

    // (d) Same day -> known, matchesRecordDay true
    const sameDayView = describeMorningWeather(
      {
        ...baseWeather,
        date: '2026-12-25',
        timezone: 'Asia/Seoul',
        receivedDateKey: '2026-12-25',
      },
      'ko',
      laEveningUtc,
      '2026-12-25'
    );
    assert.equal(sameDayView.known, true);
    assert.equal(sameDayView.matchesRecordDay, true);

    // Tomorrow forecast never counts as today's
    const tomorrowView = describeMorningWeather(
      {
        ...baseWeather,
        dayTarget: 'tomorrow',
        date: '2026-12-25',
        timezone: 'Asia/Seoul',
      },
      'ko',
      laEveningUtc,
      '2026-12-24'
    );
    assert.equal(tomorrowView.known, false);
    assert.equal(tomorrowView.matchesRecordDay, false);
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

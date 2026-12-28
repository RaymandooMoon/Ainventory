import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildWeatherRecommendations, fetchTomorrowWeather } from '../../server/engine.js';
import { buildHeatWeatherTip, resolveHeatLevel } from '../../src/shared/heatWeatherTip.js';
import { parseOpenMeteoForecastPayload } from '../../src/utils/liveWeatherClient.ts';

const sampleCloset = [
  {
    id: 1,
    name: '린넨 반팔 셔츠',
    name_en: 'Linen Short-Sleeve Shirt',
    category: 'top',
    subcategory: 'shirt',
    slot_key: 'top',
    fabric: 'linen',
    color_name: '화이트',
    color_hex: '#F2F2F0',
    min_temp: 18,
    max_temp: 38,
    formality: 'casual',
    status: 'active',
  },
  {
    id: 2,
    name: '코튼 치노 팬츠',
    name_en: 'Cotton Chino Pants',
    category: 'bottom',
    subcategory: 'chino',
    slot_key: 'bottom',
    fabric: 'cotton',
    color_name: '베이지',
    color_hex: '#CBB89D',
    min_temp: 10,
    max_temp: 36,
    formality: 'casual',
    status: 'active',
  },
  {
    id: 3,
    name: '화이트 레더 스니커즈',
    name_en: 'White Leather Sneakers',
    category: 'shoes',
    subcategory: 'sneakers',
    slot_key: 'shoes',
    fabric: 'leather',
    color_name: '화이트',
    color_hex: '#F5F5F5',
    min_temp: 5,
    max_temp: 38,
    formality: 'casual',
    status: 'active',
  },
];

describe('heatWeatherTip', () => {
  it('classifies heat levels across thresholds and ignores null, undefined, and NaN', () => {
    assert.equal(resolveHeatLevel({ tempMax: 27 }), 0);
    assert.equal(resolveHeatLevel({ tempMax: 28 }), 1);
    assert.equal(resolveHeatLevel({ tempMax: 32 }), 1);
    assert.equal(resolveHeatLevel({ tempMax: 33 }), 2);
    assert.equal(resolveHeatLevel({ tempMax: 34, feelsLikeMax: 37 }), 3);
    assert.equal(resolveHeatLevel({ tempMax: 35 }), 3);

    assert.equal(
      resolveHeatLevel({ tempMax: null, feelsLikeMax: undefined, feelsLikeTemp: Number.NaN }),
      0
    );
    assert.equal(
      resolveHeatLevel({ tempMax: -5, feelsLikeMax: null, feelsLikeTemp: Number.NaN }),
      0
    );
    assert.equal(
      resolveHeatLevel({ tempMax: null, feelsLikeMax: 33, feelsLikeTemp: Number.NaN }),
      2
    );
    assert.equal(
      resolveHeatLevel({ tempMax: undefined, feelsLikeMax: null, feelsLikeTemp: 35 }),
      3
    );
  });

  it('builds bilingual tips for levels 1-3 without comfortable wording and null for level 0', () => {
    assert.equal(buildHeatWeatherTip({ dayTarget: 'today', tempMin: 16, tempMax: 27 }), null);

    const cases = [
      {
        level: 1,
        input: { dayTarget: 'today', tempMin: 22, tempMax: 28 },
        ko: '오늘 최저 22°C, 최고 28°C로 덥습니다. 얇고 바람이 잘 통하는 반팔이나 민소매를 추천합니다.',
        en: 'It will be hot today (low 22°C, high 28°C). Go for thin, breathable short sleeves or sleeveless tops.',
      },
      {
        level: 2,
        input: { dayTarget: 'tomorrow', tempMin: 24, tempMax: 33 },
        ko: '내일 최저 24°C, 최고 33°C로 매우 덥습니다. 통기성 좋은 린넨·코튼 옷을 입고 물을 자주 마셔 주세요.',
        en: 'It will be very hot tomorrow (low 24°C, high 33°C). Wear breathable linen or cotton and drink water often.',
      },
      {
        level: 3,
        input: { dayTarget: 'today', tempMin: 26, tempMax: 34, feelsLikeMax: 37 },
        ko: '오늘 최저 26°C, 최고 34°C, 체감 최고 37°C로 위험할 만큼 덥습니다. 통기성 좋은 린넨·코튼 옷을 입고 한낮 야외 활동은 줄여 주세요.',
        en: 'Dangerous heat today (low 26°C, high 34°C, feels like up to 37°C). Wear breathable linen or cotton and limit time outdoors at midday.',
      },
    ];

    for (const c of cases) {
      const tip = buildHeatWeatherTip(c.input);
      assert.ok(tip, `Expected tip for level ${c.level}`);
      assert.equal(tip.ko, c.ko);
      assert.equal(tip.en, c.en);
      assert.equal(tip.ko.includes('쾌적'), false);
      assert.equal(/comfortable/i.test(tip.en), false);
    }
  });

  it('counts an estimated feels-like maximum only without an hourly forecast, and hides missing readings', () => {
    assert.equal(resolveHeatLevel({ tempMax: 27, feelsLikeMax: 36, hourlyFeelsLikeMax: 29 }), 1);
    assert.equal(resolveHeatLevel({ tempMax: 27, feelsLikeMax: 36, hourlyFeelsLikeMax: null }), 3);
    const tip = buildHeatWeatherTip({ dayTarget: 'today', tempMin: null, hourlyFeelsLikeMax: 34 });
    assert.ok(tip);
    assert.match(tip.ko, /^오늘 체감 최고 34°C로 매우 덥습니다\./);
    assert.doesNotMatch(tip.ko + tip.en, /null|undefined|NaN/);
  });

  it('uses the hottest hour of the target day on the server and on the web, today and tomorrow', async () => {
    const now = Date.now();
    const seoulDay = (offset: number) =>
      new Date(now + 9 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
    const days = [seoulDay(0), seoulDay(1), seoulDay(2)];
    const hours = [8, 14, 16, 19];
    // Only 16:00 is dangerous, and only on the day under test.
    for (const dayTarget of ['today', 'tomorrow'] as const) {
      const hotDay = dayTarget === 'today' ? days[0] : days[1];
      const time = days.flatMap((d) => hours.map((h) => `${d}T${String(h).padStart(2, '0')}:00`));
      const payload = {
        timezone: 'Asia/Seoul',
        daily: {
          time: days,
          temperature_2m_min: [25, 25, 25],
          temperature_2m_max: [32, 32, 32],
          weather_code: [0, 0, 0],
          precipitation_probability_max: [5, 5, 5],
          wind_speed_10m_max: [8, 8, 8],
        },
        hourly: {
          time,
          temperature_2m: time.map(() => 30),
          apparent_temperature: time.map((t) => (t === `${hotDay}T16:00` ? 37 : 31)),
          precipitation_probability: time.map(() => 0),
        },
      };
      const web = parseOpenMeteoForecastPayload(payload, {
        cityKey: 'seoul',
        cityName: '서울',
        cityNameEn: 'Seoul',
        lat: 37.5665,
        lon: 126.978,
        dayTarget,
      });
      const realFetch = globalThis.fetch;
      globalThis.fetch = (async (url: string | URL | Request) =>
        String(url).includes('api.open-meteo.com')
          ? Response.json(payload)
          : new Response('', { status: 503 })) as typeof fetch;
      try {
        const weather = await fetchTomorrowWeather('seoul', 'live', null, dayTarget);
        const server = buildWeatherRecommendations(weather, sampleCloset, [], null, { isPremium: true });
        assert.match(server.weather.weatherTip, /최고 32°C, 체감 최고 37°C로 위험할 만큼 덥습니다/);
        assert.equal(web?.weatherTip, server.weather.weatherTip);
        assert.equal(web?.weatherTipEn, server.weather.weatherTipEn);
      } finally {
        globalThis.fetch = realFetch;
      }
    }
  });

  it('returns level 3 heat tip from server for summer_heatwave and keeps mild day sentence', async () => {
    const heatWeather = await fetchTomorrowWeather('seoul', 'summer_heatwave');
    const heatRes = buildWeatherRecommendations(heatWeather, sampleCloset, [], null, {
      isPremium: true,
    });
    const expectedHeat = buildHeatWeatherTip({
      dayTarget: 'today',
      tempMin: 26,
      tempMax: 34,
      feelsLikeMax: 37,
      feelsLikeTemp: 35,
    });
    assert.ok(expectedHeat);
    assert.equal(heatRes.weather.weatherTip.includes('쾌적'), false);
    assert.equal(/comfortable/i.test(heatRes.weather.weatherTipEn), false);
    assert.equal(heatRes.weather.weatherTip, expectedHeat.ko);
    assert.equal(heatRes.weather.weatherTipEn, expectedHeat.en);

    const mildRes = buildWeatherRecommendations(
      {
        date: '2026-05-10',
        cityKey: 'seoul',
        cityName: '서울',
        condition: '맑음',
        tempMin: 15,
        tempMax: 21,
        precipProb: 5,
        windSpeed: 8,
      },
      sampleCloset,
      [],
      null,
      { isPremium: true }
    );
    assert.equal(
      mildRes.weather.weatherTip,
      '오늘 서울 기온은 15°C ~ 21°C로 활동하기 쾌적합니다.'
    );
    assert.match(mildRes.weather.weatherTipEn, /15°C to 21°C, comfortable for being out\.$/);
  });

  it('prefers heat tip over wind tip in live weather parsing and keeps mild day sentence', () => {
    const hotHourly = parseOpenMeteoForecastPayload(
      {
        timezone: 'Asia/Seoul',
        daily: {
          time: ['2026-08-05'],
          temperature_2m_min: [26],
          temperature_2m_max: [34],
          weather_code: [0],
          precipitation_probability_max: [10],
          wind_speed_10m_max: [28],
        },
        hourly: {
          time: ['2026-08-05T08:00', '2026-08-05T14:00', '2026-08-05T19:00'],
          temperature_2m: [28, 34, 30],
          apparent_temperature: [30, 37, 32],
          precipitation_probability: [0, 10, 5],
        },
      },
      {
        cityKey: 'seoul',
        cityName: '서울',
        cityNameEn: 'Seoul',
        lat: 37.5665,
        lon: 126.978,
        dayTarget: 'today',
      }
    );
    assert.ok(hotHourly);
    assert.equal(hotHourly.weatherTip.includes('쾌적'), false);
    assert.equal(/comfortable/i.test(hotHourly.weatherTipEn), false);
    assert.equal(hotHourly.weatherTip.includes('머플러'), false);
    assert.equal(/scarf/i.test(hotHourly.weatherTipEn), false);
    assert.equal(
      hotHourly.weatherTip,
      buildHeatWeatherTip({
        dayTarget: 'today',
        tempMin: 26,
        tempMax: 34,
        feelsLikeMax: 37,
      })?.ko
    );

    const mild = parseOpenMeteoForecastPayload(
      {
        timezone: 'Asia/Seoul',
        daily: {
          time: ['2026-05-10'],
          temperature_2m_min: [15],
          temperature_2m_max: [21],
          weather_code: [1],
          precipitation_probability_max: [5],
          wind_speed_10m_max: [8],
        },
      },
      {
        cityKey: 'seoul',
        cityName: '서울',
        cityNameEn: 'Seoul',
        lat: 37.5665,
        lon: 126.978,
        dayTarget: 'today',
      }
    );
    assert.ok(mild);
    assert.equal(mild.weatherTip, '오늘 서울 기온은 15°C ~ 21°C로 활동하기 쾌적합니다.');
    assert.equal(
      mild.weatherTipEn,
      'Temperatures in Seoul today range from 15°C to 21°C, comfortable for being out.'
    );
  });
});

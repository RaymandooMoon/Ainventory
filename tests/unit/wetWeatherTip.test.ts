import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildWeatherRecommendations, fetchTomorrowWeather } from '../../server/engine.js';
import { buildWetWeatherTip, isSnowWeatherCode, resolveSnowfallKind, resolveWetWeatherKind } from '../../src/shared/wetWeatherTip.js';
import { mapGoogleConditionToWmo, normalizeGoogleWeatherResponses } from '../../server/googleWeatherService.js';
import { classifyWeatherSurface } from '../../src/utils/weatherSurfaceTheme.ts';
import {
  getWeatherStageBadgeMeta,
  resolveEffectiveWeatherFromRaw,
} from '../../src/services/weatherPromptBuilder.ts';
import { parseOpenMeteoForecastPayload } from '../../src/utils/liveWeatherClient.ts';
import { DEFAULT_SCENARIOS } from '../../src/components/studio/outfitStudioConstants.ts';

const sampleCloset = [
  {
    id: 1,
    name: '울 니트',
    name_en: 'Wool Knit',
    category: 'top',
    subcategory: 'knit',
    slot_key: 'top',
    fabric: 'wool',
    color_name: '아이보리',
    color_hex: '#F2F0EA',
    min_temp: -10,
    max_temp: 12,
    formality: 'casual',
    status: 'active',
  },
  {
    id: 2,
    name: '울 슬랙스',
    name_en: 'Wool Slacks',
    category: 'bottom',
    subcategory: 'slacks',
    slot_key: 'bottom',
    fabric: 'wool',
    color_name: '차콜',
    color_hex: '#3A3B3E',
    min_temp: -10,
    max_temp: 15,
    formality: 'casual',
    status: 'active',
  },
  {
    id: 3,
    name: '블랙 부츠',
    name_en: 'Black Boots',
    category: 'shoes',
    subcategory: 'boots',
    slot_key: 'shoes',
    fabric: 'leather',
    color_name: '블랙',
    color_hex: '#1C1C1E',
    min_temp: -15,
    max_temp: 15,
    formality: 'casual',
    status: 'active',
  },
];

describe('wetWeatherTip', () => {
  it('resolves snow, sleet, rain, and null kinds accurately', () => {
    assert.equal(resolveWetWeatherKind({ isRainy: true, isSnowy: true, weatherCode: 73 }), 'snow');
    assert.equal(resolveWetWeatherKind({ isRainy: true, precipitationType: 'SLEET' }), 'sleet');
    assert.equal(resolveWetWeatherKind({ isSnowy: true, precipitationType: 'sleet' }), 'sleet');
    assert.equal(resolveWetWeatherKind({ isRainy: true, weatherCode: 68 }), 'sleet');
    assert.equal(resolveWetWeatherKind({ isRainy: false, isSnowy: false, precipitationType: 'SLEET' }), null);
    assert.equal(resolveWetWeatherKind({ isSnowy: true, precipitationType: 'RAIN_AND_SNOW' }), 'sleet');
    assert.equal(resolveWetWeatherKind({ isRainy: true, weatherCode: 61 }), 'rain');
    // Rain with an ice alert stays rain; without a sign of rain or snow it is an advisory.
    assert.equal(resolveWetWeatherKind({ isRainy: true, isSnowy: true, weatherCode: 61 }), 'rain');
    assert.equal(resolveWetWeatherKind({ isRainy: true, isSnowy: true, weatherCode: 3 }), 'ice');
    assert.equal(resolveWetWeatherKind({ isRainy: false, isSnowy: true, weatherCode: 1 }), 'ice');
    assert.equal(resolveWetWeatherKind({ isRainy: false, isSnowy: false, weatherCode: 1 }), null);
  });

  it('builds Korean and English tips for all three kinds, without probability, and for tomorrow', () => {
    assert.deepEqual(buildWetWeatherTip({ dayTarget: 'today', precipProb: 80, kind: 'rain' }), {
      ko: '오늘 비 소식(80%)이 있습니다. 밝은 밑단 바지나 스웨이드 슈즈는 피하고 발수 아우터·가죽 슈즈 위주로 준비하세요.',
      en: 'Rain is in the forecast today (80%). Avoid light-colored hems and suede shoes, and go with water-resistant outerwear and leather shoes.',
    });
    assert.deepEqual(buildWetWeatherTip({ dayTarget: 'today', precipProb: 85, kind: 'snow' }), {
      ko: '오늘 눈 소식(85%)이 있습니다. 스웨이드 슈즈는 피하고 보온이 되는 아우터와 미끄럽지 않은 신발을 준비하세요.',
      en: 'Snow is in the forecast today (85%). Avoid suede shoes, and go with warm outerwear and shoes with good grip.',
    });
    assert.deepEqual(buildWetWeatherTip({ dayTarget: 'today', precipProb: 70, kind: 'sleet' }), {
      ko: '오늘 눈이나 비 소식(70%)이 있습니다. 스웨이드 슈즈는 피하고 물에 강한 아우터와 미끄럽지 않은 신발을 준비하세요.',
      en: 'Snow or rain is in the forecast today (70%). Avoid suede shoes, and go with water-resistant outerwear and shoes with good grip.',
    });
    assert.deepEqual(buildWetWeatherTip({ dayTarget: 'today', precipProb: 50, kind: 'ice' }), {
      ko: '오늘 눈이나 결빙 특보가 있습니다. 길이 미끄러울 수 있으니 미끄럽지 않은 신발과 보온이 되는 아우터를 준비하세요.',
      en: 'A snow or ice advisory is in place today. Roads can be slippery, so go with shoes with good grip and warm outerwear.',
    });
    assert.deepEqual(buildWetWeatherTip({ dayTarget: 'today', precipProb: null, kind: 'snow' }), {
      ko: '오늘 눈 소식이 있습니다. 스웨이드 슈즈는 피하고 보온이 되는 아우터와 미끄럽지 않은 신발을 준비하세요.',
      en: 'Snow is in the forecast today. Avoid suede shoes, and go with warm outerwear and shoes with good grip.',
    });
    assert.deepEqual(buildWetWeatherTip({ dayTarget: 'tomorrow', precipProb: Number.NaN, kind: 'sleet' }), {
      ko: '내일 눈이나 비 소식이 있습니다. 스웨이드 슈즈는 피하고 물에 강한 아우터와 미끄럽지 않은 신발을 준비하세요.',
      en: 'Snow or rain is in the forecast tomorrow. Avoid suede shoes, and go with water-resistant outerwear and shoes with good grip.',
    });
  });

  it('reports snow instead of rain at 85% and matches between server and web client', async () => {
    const snowWeather = await fetchTomorrowWeather('seoul', 'snowy_winter');
    const server = buildWeatherRecommendations(snowWeather, sampleCloset, [], null, {
      isPremium: true,
    });
    const web = parseOpenMeteoForecastPayload(
      {
        timezone: 'Asia/Seoul',
        daily: {
          time: ['2026-12-29'],
          temperature_2m_min: [-4],
          temperature_2m_max: [1],
          weather_code: [73],
          precipitation_probability_max: [85],
          wind_speed_10m_max: [12],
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

    assert.ok(web);
    assert.equal(server.weather.weatherTip.includes('눈 소식(85%)'), true);
    assert.equal(server.weather.weatherTip.includes('비 소식'), false);
    assert.equal(web.weatherTip, server.weather.weatherTip);
    assert.equal(web.weatherTipEn, server.weather.weatherTipEn);
  });

  it('answers the sleet preview with sleet, not with the live forecast', async () => {
    const sleet = await fetchTomorrowWeather('seoul', 'sleet_freezing');
    assert.equal(sleet.scenarioKey, 'sleet_freezing');
    assert.equal(sleet.condition, '진눈깨비');
    assert.equal(sleet.isSimulated, true);
    const olderName = await fetchTomorrowWeather('seoul', 'sleet');
    assert.equal(olderName.scenarioKey, 'sleet');
    assert.equal(olderName.condition, '진눈깨비');
    const plan = buildWeatherRecommendations(sleet, sampleCloset, [], null, { isPremium: true });
    assert.equal(plan.weather.weatherTip.includes('눈이나 비 소식(85%)'), true);
    assert.equal(resolveEffectiveWeatherFromRaw({ scenarioKey: 'sleet_freezing', weatherCode: 1, tempMin: -6, tempMax: 2 }), 'sleet');
  });

  it('answers every preview scenario except live with its own simulated weather', async () => {
    const previewKeys = DEFAULT_SCENARIOS.map((scenario) => scenario.key).filter((key) => key !== 'live');
    for (const key of previewKeys) {
      const weather = await fetchTomorrowWeather('seoul', key);
      assert.equal(weather.scenarioKey, key, key);
      assert.equal(weather.isSimulated, true, key);
    }
  });

  it('counts 80 to 82 as rain showers, not snow', () => {
    assert.deepEqual([71, 77, 85, 86].map(isSnowWeatherCode), [true, true, true, true]);
    assert.deepEqual([61, 80, 81, 82, 95].map(isSnowWeatherCode), [false, false, false, false, false]);
  });

  it('draws snow on the stage only when snow really falls', () => {
    const day = { tempMin: 2, tempMax: 6 };
    const mode = (raw: Record<string, unknown>) => resolveEffectiveWeatherFromRaw({ ...day, ...raw });
    // A snow day whose chance of precipitation is high is snow, not sleet.
    assert.equal(mode({ weatherCode: 73, isSnowy: true, isRainy: true, precipProb: 85 }), 'snow');
    assert.equal(mode({ weatherCode: 73, isSnowy: true, isRainy: true, precipitationType: 'SLEET' }), 'sleet');
    // An ice advisory sets isSnowy without snowfall.
    assert.equal(mode({ weatherCode: 1, isSnowy: true, isRainy: false, precipitationType: 'NONE' }), 'clear');
    assert.equal(mode({ weatherCode: 61, isSnowy: true, isRainy: true, precipitationType: 'RAIN' }), 'rain');
    // Without a code or a type the flags stand.
    assert.equal(mode({ isSnowy: true }), 'snow');
    // Freezing rain is sleet even when isSnowy is off.
    assert.equal(mode({ weatherCode: 67, isSnowy: false, isRainy: true }), 'sleet');
    assert.equal(resolveSnowfallKind({ isSnowy: true, weatherCode: 1 }), null);
    assert.equal(resolveSnowfallKind({ weatherCode: 86 }), 'snow');
  });

  it('gives the page the same reading as the stage', () => {
    const base = { currentTemp: 3, feelsLikeTemp: 2, windSpeed: 5, precipProb: 85, isDay: true };
    const surface = (input: Record<string, unknown>) => classifyWeatherSurface({ ...base, ...input }).surface;
    assert.equal(surface({ weatherCode: 73, isSnowy: true, isRainy: true, precipitationType: 'RAIN_AND_SNOW' }), 'sleet_freezing');
    assert.equal(surface({ weatherCode: 77, isSnowy: true, isRainy: true }), 'snow');
    // An ice advisory on a dry day draws no snow, and neither does a day-wide type while it is dry now.
    assert.notEqual(surface({ weatherCode: 1, isSnowy: true, precipProb: 10, precipitationType: 'NONE' }), 'snow');
    assert.notEqual(surface({ weatherCode: 1, currentWeatherCode: 1, isSnowy: true, precipitationType: 'SNOW' }), 'snow');
    assert.equal(mapGoogleConditionToWmo('RAIN_AND_SNOW')?.code, 67);
    assert.equal(mapGoogleConditionToWmo('SNOWSTORM')?.code, 75);
    assert.equal(mapGoogleConditionToWmo('HEAVY_SNOW_STORM')?.code, 75);
    assert.equal(mapGoogleConditionToWmo('THUNDERSTORM')?.code, 95);
  });

  it('ignores a precipitation type that comes with a low chance', () => {
    type Period = [string, number, string?];
    const period = ([type, percent, precipitation]: Period) => ({
      weatherCondition: { type },
      precipitation: { probability: { percent, type: precipitation } },
    });
    const read = (now: Period, day: Period, night: Period = ['CLEAR', 0, 'RAIN'], dayTarget = 'today') =>
      normalizeGoogleWeatherResponses({
        currentPayload: {
          temperature: { degrees: 1 },
          ...period(now),
        },
        dailyPayload: {
          timeZone: { id: 'Asia/Seoul' },
          forecastDays: [
            {
              displayDate: { year: 2026, month: 12, day: 25 },
              minTemperature: { degrees: -2 },
              maxTemperature: { degrees: 3 },
              daytimeForecast: period(day),
              nighttimeForecast: period(night),
            },
          ],
        },
        alertsPayload: { weatherAlerts: [] },
        targetDateStr: '2026-12-25',
        nowMs: Date.parse(dayTarget === 'today' ? '2026-12-25T03:00:00Z' : '2026-12-24T03:00:00Z'),
        lat: 37.57,
        lon: 126.98,
        cityKey: 'seoul',
        cityName: '서울',
        dayTarget,
      });
    const clearDay = read(['CLEAR', 0, 'SNOW'], ['CLEAR', 5, 'RAIN']);
    assert.equal(clearDay?.precipitationType, 'NONE');
    assert.equal(clearDay?.isSnowy, false);
    assert.equal(clearDay?.isRainy, false);
    // The type of the likeliest period counts when precipitation is likely.
    const snowLater = read(['CLOUDY', 10, 'RAIN'], ['SNOW', 80, 'SNOW']);
    assert.equal(snowLater?.precipitationType, 'SNOW');
    assert.equal(snowLater?.isSnowy, true);
    // Falling now counts whatever the chance says.
    assert.equal(read(['LIGHT_SNOW', 20, 'SNOW'], ['CLOUDY', 20, 'SNOW'])?.isSnowy, true);
    // Rain now stays rain when snow is due tonight.
    assert.equal(read(['RAIN', 20, 'RAIN'], ['RAIN', 50, 'RAIN'], ['SNOW', 80, 'SNOW'])?.precipitationType, 'RAIN');
    // A wet condition without a named type still counts.
    assert.equal(read(['RAIN', 20], ['RAIN', 50, 'RAIN'], ['SNOW', 80, 'SNOW'])?.precipitationType, 'RAIN');
    assert.equal(read(['CLEAR', 0, 'RAIN'], ['CLEAR', 5, 'RAIN'], ['SNOW', 40], 'tomorrow')?.precipitationType, 'SNOW');
    // A clear day with snow forecast at night keeps the snow, also at 40 percent.
    const snowNight = read(['CLEAR', 0, 'RAIN'], ['CLEAR', 5, 'RAIN'], ['SNOW', 40, 'SNOW'], 'tomorrow');
    assert.equal(snowNight?.precipitationType, 'SNOW');
    // A high chance without a type does not borrow the type of a dry period.
    assert.equal(read(['CLOUDY', 0, 'SNOW'], ['CLOUDY', 80])?.precipitationType, 'NONE');
  });

  it('keeps rain showers as rain', async () => {
    const base = await fetchTomorrowWeather('seoul', 'rainy_cool');
    const showers = buildWeatherRecommendations({ ...base, weatherCode: 81 }, sampleCloset, [], null, {
      isPremium: true,
    });
    assert.match(showers.weather.weatherTip, /비 소식/);
    assert.equal(showers.weather.weatherTip.includes('눈'), false);
  });

  it('names dust, fog, and golden hour previews on the stage weather badge', () => {
    const yellowDust = {
      scenarioKey: 'yellow_dust',
      condition: '황사 · 미세먼지',
      weatherCode: 2,
      tempMin: 10,
      tempMax: 19,
    };
    assert.equal(getWeatherStageBadgeMeta(yellowDust).weatherLabel, '황사');
    assert.equal(
      getWeatherStageBadgeMeta({ scenarioKey: 'fog_mist', condition: '안개', weatherCode: 45 }).weatherLabel,
      '안개'
    );
    assert.equal(
      getWeatherStageBadgeMeta({ scenarioKey: 'golden_hour', condition: '맑음', weatherCode: 0 }).weatherLabel,
      '골든아워'
    );
    assert.equal(getWeatherStageBadgeMeta(yellowDust, 'en').weatherLabel, 'Yellow Dust');
    assert.equal(
      getWeatherStageBadgeMeta({
        scenarioKey: 'live',
        condition: '맑음',
        weatherCode: 1,
        tempMin: 8,
        tempMax: 17,
      }).weatherLabel,
      '맑음'
    );
  });
});

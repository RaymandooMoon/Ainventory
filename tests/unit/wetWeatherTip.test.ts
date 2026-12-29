import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildWeatherRecommendations, fetchTomorrowWeather } from '../../server/engine.js';
import { buildWetWeatherTip, hasSnowfall, isSnowWeatherCode, resolveWetWeatherKind } from '../../src/shared/wetWeatherTip.js';
import { resolveEffectiveWeatherFromRaw } from '../../src/services/weatherPromptBuilder.ts';
import { parseOpenMeteoForecastPayload } from '../../src/utils/liveWeatherClient.ts';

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
    assert.equal(hasSnowfall({ isSnowy: true, weatherCode: 1 }), false);
    assert.equal(hasSnowfall({ weatherCode: 86 }), true);
  });

  it('keeps rain showers as rain', async () => {
    const base = await fetchTomorrowWeather('seoul', 'rainy_cool');
    const showers = buildWeatherRecommendations({ ...base, weatherCode: 81 }, sampleCloset, [], null, {
      isPremium: true,
    });
    assert.match(showers.weather.weatherTip, /비 소식/);
    assert.equal(showers.weather.weatherTip.includes('눈'), false);
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildOpenMeteoForecastUrl,
  buildThreeSlotHourlyTimeline,
  computeFeelsLikeC,
  parseOpenMeteoForecastPayload,
} from '../../src/utils/liveWeatherClient.ts';
import {
  buildHourlyTpoBreakdown,
  normalizeStudioTpo,
} from '../../src/utils/hourlyTpoBreakdown.ts';
import { computeTpoAffinityBonus } from '../../src/shared/outfitStylingPresets.js';

describe('Track B: Hourly Feels-Like Weather & High-Precision TPO Styling Engine', () => {
  it('requests Open-Meteo hourly fields + uv_index_max and computes Wind Chill / Heat Index feels-like temperatures', () => {
    const url = buildOpenMeteoForecastUrl(37.5665, 126.978);
    assert.ok(url.includes('uv_index_max'));
    assert.ok(url.includes('hourly=temperature_2m,apparent_temperature,precipitation_probability,wind_speed_10m,uv_index'));

    // Wind chill when <= 10°C and windy
    const coldFeels = computeFeelsLikeC(5, 24, 50);
    assert.ok(coldFeels < 5, `Expected wind chill < 5°C, got ${coldFeels}`);

    // Heat index when >= 27°C and humid
    const hotFeels = computeFeelsLikeC(32, 8, 82);
    assert.ok(hotFeels > 32, `Expected heat index > 32°C, got ${hotFeels}`);

    // Mild range stays unchanged
    assert.equal(computeFeelsLikeC(18, 10, 50), 18);
  });

  it('extracts exact 08:00 / 14:00 / 19:00 hourly slots from Open-Meteo payload and falls back gracefully when hourly is absent', () => {
    const raw = {
      daily: {
        time: ['2026-12-08'],
        weather_code: [61],
        temperature_2m_min: [9],
        temperature_2m_max: [21],
        precipitation_probability_max: [65],
        wind_speed_10m_max: [18],
        sunrise: ['2026-12-08T07:32'],
        sunset: ['2026-12-08T17:15'],
        uv_index_max: [5],
      },
      hourly: {
        time: ['2026-12-08T08:00', '2026-12-08T14:00', '2026-12-08T19:00'],
        temperature_2m: [11.2, 21.1, 13.4],
        apparent_temperature: [8.1, 20.4, 11.0],
        precipitation_probability: [15, 20, 62],
        wind_speed_10m: [14, 10, 19],
        uv_index: [1.5, 4.8, 0],
      },
    };

    const parsed = parseOpenMeteoForecastPayload(raw, {
      cityKey: 'seoul',
      cityName: '서울',
      lat: 37.5665,
      lon: 126.978,
      dayTarget: 'today',
    });

    assert.ok(parsed);
    assert.equal(parsed.uvIndexMax, 5);
    assert.equal(parsed.hourlySlots?.length, 3);
    assert.equal(parsed.hourlySlots?.[0].tempC, 11);
    assert.equal(parsed.hourlySlots?.[0].feelsLikeC, 8);
    assert.equal(parsed.hourlySlots?.[1].tempC, 21);
    assert.equal(parsed.hourlySlots?.[1].uvLabelKo, 'UV 보통');
    assert.equal(parsed.hourlySlots?.[2].precipProb, 62);

    // Fallback timeline without hourly array
    const fallback = buildThreeSlotHourlyTimeline({
      tempMin: 8,
      tempMax: 20,
      precipProb: 50,
      windSpeed: 16,
    });
    assert.equal(fallback.length, 3);
    assert.equal(fallback[1].tempC, 20);
  });

  it('applies upgraded ±24 TPO affinity weights for sharp destination differentiation', () => {
    const blazer = { subcategory: 'blazer', formality: 'formal', name: '차콜 울 블레이저' };
    const hoodie = { subcategory: 'hoodie', formality: 'casual', name: '그레이 후드티' };
    const runner = { subcategory: 'sneakers', formality: 'casual', name: '러닝 스니커즈', water_resistant: true };

    assert.equal(computeTpoAffinityBonus(blazer, 'formal_dining'), 24);
    assert.equal(computeTpoAffinityBonus(hoodie, 'formal_dining'), -24);
    assert.equal(computeTpoAffinityBonus(blazer, 'office'), 20);
    assert.equal(computeTpoAffinityBonus(hoodie, 'office'), -20);
    assert.equal(computeTpoAffinityBonus(runner, 'outdoor_active'), 22);
  });

  it('builds bilingual 3-slot breakdown, layering alert, slot pin clause, and one-tap tweak rationale', () => {
    assert.equal(normalizeStudioTpo('formal'), 'formal_dining');
    assert.equal(normalizeStudioTpo('date'), 'cafe_casual');
    assert.equal(normalizeStudioTpo(undefined), 'office');

    const res = buildHourlyTpoBreakdown({
      weather: {
        tempMin: 10,
        tempMax: 21,
        precipProb: 60,
        windSpeed: 15,
      },
      tpoCategory: 'office',
      equippedNames: {
        outer: '차콜 테일러드 블레이저',
        top: '화이트 포플린 셔츠',
      },
      pinnedSlots: ['outer'],
      tweakMode: 'warmer',
    });

    assert.equal(res.slots.length, 3);
    assert.ok(res.diurnalSwingC >= 8);
    assert.ok(res.layeringAlertKo.includes('일교차'));
    assert.ok(res.rationaleKo.includes('차콜 테일러드 블레이저'));
    assert.ok(res.rationaleKo.includes('고정한 1개 슬롯'));
    assert.ok(res.rationaleKo.includes('보온 비중'));
    assert.ok(res.rationaleEn.includes('Pinned') || res.rationaleEn.includes('pinned'));
  });
});

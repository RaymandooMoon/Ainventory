import type { GarmentRecord } from '../../src/contracts/carbonDesignContract.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  getKnownStudioTemps,
  resolveEffectiveStudioWeather,
  type StudioWeatherData,
} from '../../src/components/studio/outfitStudioFormatters.ts';
import { buildStudioSwapSuggestions } from '../../src/services/a2uiDecisionSurfaces.ts';
import { getWeatherStageBadgeMeta } from '../../src/services/weatherPromptBuilder.ts';
import {
  buildItemSelectionReason,
  buildOutfitExplanation,
} from '../../src/shared/outfitExplanationBuilder.js';
import { parseOpenMeteoForecastPayload } from '../../src/utils/liveWeatherClient.ts';

function assertNoForecastFields(weather: StudioWeatherData) {
  assert.equal(weather.tempMin, undefined);
  assert.equal(weather.tempMax, undefined);
  assert.equal(weather.avgTemp, undefined);
  assert.equal(weather.tempC, undefined);
  assert.equal(weather.currentTemp, undefined);
  assert.equal(weather.condition, undefined);
  assert.equal(weather.precipProb, undefined);
  assert.equal(weather.windSpeed, undefined);
  assert.equal(weather.weatherTip, undefined);
  assert.equal(weather.isRainy, false);
  assert.equal(weather.isRaining, false);
  assert.equal(weather.isSnowy, false);
  assert.equal(weather.isWindy, false);
}

describe('studio weather reading state', () => {
  it('classifies all four readings: pending, unavailable, live, and scenario', () => {
    const pending = resolveEffectiveStudioWeather(null, 'live', 'today');
    assert.equal(pending.reading, 'pending');
    assert.equal(pending.scenarioKey, 'live');
    assertNoForecastFields(pending);

    const unavailableFromFlag = resolveEffectiveStudioWeather(
      {
        scenarioKey: 'live',
        dayTarget: 'today',
        cityName: '서울',
        weatherUnavailable: true,
        avgTemp: 13,
        tempMin: 9,
        tempMax: 18,
        condition: '맑음',
        isRainy: true,
      },
      'live',
      'today'
    );
    assert.equal(unavailableFromFlag.reading, 'unavailable');
    assertNoForecastFields(unavailableFromFlag);

    const unavailableFromFallback = resolveEffectiveStudioWeather(
      {
        scenarioKey: 'live',
        dayTarget: 'today',
        cityName: '서울',
        fallbackUsed: true,
        avgTemp: 13,
        tempMin: 9,
        tempMax: 18,
        condition: '흐림',
      },
      'live',
      'today'
    );
    assert.equal(unavailableFromFallback.reading, 'unavailable');
    assertNoForecastFields(unavailableFromFallback);

    const live = resolveEffectiveStudioWeather(
      {
        scenarioKey: 'live',
        dayTarget: 'today',
        cityName: '서울',
        currentTemp: 16.4,
        avgTemp: 15.2,
        tempMin: 11,
        tempMax: 20,
        condition: '맑음',
        fallbackUsed: false,
        weatherUnavailable: false,
      },
      'live',
      'today'
    );
    assert.equal(live.reading, 'live');
    assert.equal(live.avgTemp, 15.2);
    assert.equal(live.condition, '맑음');

    const scenarioPreset = resolveEffectiveStudioWeather(null, 'rainy_cool', 'today');
    assert.equal(scenarioPreset.reading, 'scenario');
    assert.equal(scenarioPreset.avgTemp, 11);
    assert.equal(scenarioPreset.tempMin, 9);
    assert.equal(scenarioPreset.tempMax, 13);
    assert.equal(scenarioPreset.isRainy, true);

    const scenarioCustomMatched = resolveEffectiveStudioWeather(
      {
        scenarioKey: 'thunderstorm',
        dayTarget: 'today',
        avgTemp: 16,
        tempMin: 13,
        tempMax: 19,
        condition: '천둥번개',
      },
      'thunderstorm',
      'today'
    );
    assert.equal(scenarioCustomMatched.reading, 'scenario');
    assert.equal(scenarioCustomMatched.avgTemp, 16);

    const scenarioCustomPending = resolveEffectiveStudioWeather(null, 'thunderstorm', 'today');
    assert.equal(scenarioCustomPending.reading, 'pending');
    assertNoForecastFields(scenarioCustomPending);
  });

  it('emits no digits in badge meta, explanation summary, or highlights for pending and unavailable', () => {
    const sampleGarment = {
      id: 1,
      name: '울 코트',
      name_en: 'Wool Coat',
      category: 'outer',
      color_name: '네이비',
      color_hex: '#1c2434',
      fabric: 'wool',
      min_temp: 0,
      max_temp: 14,
      wear_count: 2,
    };

    for (const reading of ['pending', 'unavailable'] as const) {
      const w: StudioWeatherData =
        reading === 'pending'
          ? resolveEffectiveStudioWeather(null, 'live', 'today')
          : resolveEffectiveStudioWeather(
              { scenarioKey: 'live', dayTarget: 'today', weatherUnavailable: true, avgTemp: 13 },
              'live',
              'today'
            );

      for (const lang of ['ko', 'en'] as const) {
        const badge = getWeatherStageBadgeMeta(w, lang);
        assert.equal(badge.tempText, '');
        assert.doesNotMatch(badge.curationLabel, /\d/);
        assert.doesNotMatch(badge.weatherLabel, /\d/);
        assert.doesNotMatch(badge.fullText, /\d/);
      }

      const exp = buildOutfitExplanation({
        equippedSlots: { outer: sampleGarment },
        weather: w,
        styleKey: 'business_casual',
        isCustomEdited: false,
      });
      assert.doesNotMatch(exp.overallSummaryKo, /\d/);
      assert.doesNotMatch(exp.overallSummaryEn, /\d/);
      assert.doesNotMatch(exp.highlights[0].ko, /\d/);
      assert.doesNotMatch(exp.highlights[0].en, /\d/);

      const umbrellaReason = buildItemSelectionReason({
        garment: { ...sampleGarment, id: 2, name: '장우산', category: 'accessory' },
        slotKey: 'acc_umbrella',
        weather: w,
      });
      assert.doesNotMatch(umbrellaReason.reasonKo, /\d/);
      assert.doesNotMatch(umbrellaReason.reasonEn, /\d/);

      const swapSuggestions = buildStudioSwapSuggestions({
        data: exp,
        garments: [
          {
            id: 99,
            name: '헤비 패딩',
            category: 'outer',
            fabric: 'down',
            status: 'active',
            min_temp: -10,
            wear_count: 5,
          } as unknown as GarmentRecord,
        ],
        weather: w,
      });
      assert.deepEqual(swapSuggestions, []);
    }
  });

  it('treats a rescued direct Open-Meteo reading merged over a fallback payload as live', () => {
    const rawFallbackPayload: StudioWeatherData = {
      scenarioKey: 'live',
      dayTarget: 'today',
      cityName: '서울',
      cityKey: 'seoul',
      fallbackUsed: true,
      weatherUnavailable: true,
      tempMin: 9,
      tempMax: 18,
      avgTemp: 13,
      condition: '맑음',
    };
    const rescued = parseOpenMeteoForecastPayload(
      {
        current: {
          temperature_2m: 17.6,
          weather_code: 2,
          wind_speed_10m: 9,
          relative_humidity_2m: 54,
        },
        daily: {
          time: ['2026-12-24'],
          temperature_2m_min: [12.1],
          temperature_2m_max: [21.9],
          weather_code: [2],
          precipitation_probability_max: [20],
          wind_speed_10m_max: [14],
        },
      },
      {
        cityKey: 'seoul',
        cityName: '서울',
        lat: 37.5665,
        lon: 126.978,
        dayTarget: 'today',
      }
    );

    assert.ok(rescued);
    assert.equal(rescued.fallbackUsed, false);
    assert.equal(rescued.weatherUnavailable, false);

    const mergedWeather: StudioWeatherData = {
      ...rawFallbackPayload,
      ...rescued,
      scenarioKey: 'live',
      dayTarget: 'today',
      fallbackUsed: false,
      weatherUnavailable: false,
      isSimulated: false,
    };
    const resolved = resolveEffectiveStudioWeather(mergedWeather, 'live', 'today');
    assert.equal(resolved.reading, 'live');
    assert.equal(resolved.fallbackUsed, false);
    assert.equal(resolved.weatherUnavailable, false);
    assert.deepEqual(getKnownStudioTemps(resolved), {
      current: 18,
      avg: 18,
      min: 12,
      max: 22,
    });
  });

  it('keeps scenario temperatures and flags intact', () => {
    const winter = resolveEffectiveStudioWeather(null, 'winter_cold', 'today');
    assert.equal(winter.reading, 'scenario');
    assert.deepEqual(getKnownStudioTemps(winter), {
      current: null,
      avg: -7,
      min: -10,
      max: -4,
    });
  });

  it('getKnownStudioTemps returns all nulls unless reading is live or scenario', () => {
    assert.deepEqual(getKnownStudioTemps(null), {
      current: null,
      avg: null,
      min: null,
      max: null,
    });
    assert.deepEqual(getKnownStudioTemps(undefined), {
      current: null,
      avg: null,
      min: null,
      max: null,
    });
    assert.deepEqual(
      getKnownStudioTemps({ avgTemp: 13, tempMin: 9, tempMax: 18, currentTemp: 14 }),
      {
        current: null,
        avg: null,
        min: null,
        max: null,
      }
    );
    assert.deepEqual(
      getKnownStudioTemps({
        reading: 'pending',
        avgTemp: 13,
        tempMin: 9,
        tempMax: 18,
        currentTemp: 14,
      }),
      {
        current: null,
        avg: null,
        min: null,
        max: null,
      }
    );
    assert.deepEqual(
      getKnownStudioTemps({
        reading: 'unavailable',
        avgTemp: 13,
        tempMin: 9,
        tempMax: 18,
        currentTemp: 14,
      }),
      {
        current: null,
        avg: null,
        min: null,
        max: null,
      }
    );
    assert.deepEqual(
      getKnownStudioTemps({
        reading: 'live',
        avgTemp: 15.6,
        tempMin: 10.2,
        tempMax: 20.8,
        currentTemp: 16.4,
      }),
      {
        current: 16,
        avg: 16,
        min: 10,
        max: 21,
      }
    );
  });

  it('treats tomorrow with a today payload as pending and strips numbers', () => {
    const todayPayload: StudioWeatherData = {
      scenarioKey: 'live',
      dayTarget: 'today',
      cityName: '서울',
      currentTemp: 14,
      avgTemp: 13,
      tempMin: 8,
      tempMax: 17,
      condition: '맑음',
      isRainy: true,
    };
    const tomorrow = resolveEffectiveStudioWeather(todayPayload, 'live', 'tomorrow');
    assert.equal(tomorrow.reading, 'pending');
    assert.equal(tomorrow.dayTarget, 'tomorrow');
    assertNoForecastFields(tomorrow);
    assert.deepEqual(getKnownStudioTemps(tomorrow), {
      current: null,
      avg: null,
      min: null,
      max: null,
    });
  });
});

import type { GarmentRecord } from '../../src/contracts/carbonDesignContract.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildStudioWeatherRequestKey,
  getKnownStudioTemps,
  resolveCalendarWeatherRecord,
  resolveEffectiveStudioWeather,
  resolveStudioWeatherPlace,
  withStudioPlaceTimezone,
  type StudioWeatherData,
} from '../../src/components/studio/outfitStudioFormatters.ts';
import { buildStudioSwapSuggestions } from '../../src/services/a2uiDecisionSurfaces.ts';
import {
  getWeatherStageBadgeMeta,
  normalizeRawWeatherToContext,
} from '../../src/services/weatherPromptBuilder.ts';
import {
  buildItemSelectionReason,
  buildOutfitExplanation,
} from '../../src/shared/outfitExplanationBuilder.js';
import { hasPlaceDayPassed, parseOpenMeteoForecastPayload } from '../../src/utils/liveWeatherClient.ts';
import { resolveStageLightingFrame } from '../../src/utils/stageLightingEngine.ts';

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
  it('lights Paris while loading or offline without borrowing a forecast or the previous place', () => {
    const paris = resolveStudioWeatherPlace({
      cityKey: 'seoul', selectedPlace: { lat: 48.8566, lng: 2.3522, timezone: 'Europe/Paris', name: 'Paris' },
    });
    assert.deepEqual(paris, { latitude: 48.8566, longitude: 2.3522, timezone: 'Europe/Paris', cityName: 'Paris' });
    const old = {
      scenarioKey: 'live', requestKey: 'old', latitude: 37.5665, longitude: 126.978,
      timezone: 'Asia/Seoul', currentTemp: 11, condition: 'rain', weatherCode: 63,
      isRainy: true, sunrise: '2026-03-29T06:25', sunset: '2026-03-29T18:45',
    };
    const timestampMs = Date.parse('2026-03-29T13:00:00Z');
    const expected = resolveStageLightingFrame({ timestampMs, weather: paris, isOutdoor: true });
    assert.equal(expected.solar.isPostSunset, false);
    for (const raw of [null, old, { ...old, requestKey: 'new', fallbackUsed: true },
      { scenarioKey: 'live', requestKey: 'new', weatherUnavailable: true }]) {
      const weather = resolveEffectiveStudioWeather(raw, 'live', 'today', 'new', paris);
      assert.equal(weather.reading, raw?.requestKey === 'new' ? 'unavailable' : 'pending');
      assertNoForecastFields(weather);
      assert.equal(weather.weatherCode, undefined);
      assert.equal(weather.sunrise, undefined);
      assert.equal(weather.sunset, undefined);
      assert.equal(weather.latitude, paris.latitude);
      assert.equal(weather.longitude, paris.longitude);
      assert.equal(weather.timezone, paris.timezone);
      const { latitude, longitude, timezone } = weather;
      assert.deepEqual(resolveStageLightingFrame({
        timestampMs, weather: { latitude, longitude, timezone }, isOutdoor: true,
      }), expected);
    }
    const failed = resolveEffectiveStudioWeather({ ...paris, scenarioKey: 'live', weatherUnavailable: true }, 'live', 'today');
    assert.equal(failed.timezone, paris.timezone);
    assertNoForecastFields(failed);
  });

  it('uses city and GPS coordinates without assigning the default city zone to a custom place', () => {
    const city = resolveStudioWeatherPlace({ cityKey: 'paris' });
    assert.equal(city.latitude, 48.8566);
    assert.equal(city.longitude, 2.3522);
    assert.equal(city.timezone, 'Europe/Paris');
    const gps = resolveStudioWeatherPlace({ cityKey: 'gps', gpsCoords: { lat: 0, lon: -78.5 } });
    assert.equal(gps.latitude, 0);
    assert.equal(gps.longitude, -78.5);
    assert.equal(gps.timezone, undefined);
    const custom = resolveStudioWeatherPlace({ cityKey: 'seoul', selectedPlace: { lat: 48.86, lng: 2.35 } });
    assert.equal(custom.timezone, undefined);
    const failed = resolveEffectiveStudioWeather({
      scenarioKey: 'live', weatherUnavailable: true, timezone: 'Europe/Paris',
    }, 'live', 'today', undefined, custom);
    assert.equal(failed.timezone, 'Europe/Paris');
    assertNoForecastFields(failed);
    const known = withStudioPlaceTimezone(custom, failed);
    assert.equal(withStudioPlaceTimezone(gps, known).timezone, undefined);
    const neighbour = { ...failed, latitude: 48.864, longitude: 2.346 };
    assert.equal(withStudioPlaceTimezone(custom, neighbour).timezone, 'Europe/Paris');
    const pending = resolveEffectiveStudioWeather(null, 'live', 'today', undefined, known);
    assert.equal(pending.timezone, 'Europe/Paris');
    assertNoForecastFields(pending);
  });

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

  it('gives simulated weather the clock and the coordinates of the chosen place', () => {
    const seoul = resolveStudioWeatherPlace({ cityKey: 'seoul' });
    assert.equal(seoul.timezone, 'Asia/Seoul');

    const presetSeoul = resolveEffectiveStudioWeather(null, 'rainy_cool', 'today', undefined, seoul);
    assert.equal(presetSeoul.reading, 'scenario');
    assert.equal(presetSeoul.timezone, 'Asia/Seoul');
    assert.equal(presetSeoul.latitude, seoul.latitude);
    assert.equal(presetSeoul.longitude, seoul.longitude);

    const customRawSeoul = resolveEffectiveStudioWeather(
      {
        scenarioKey: 'thunderstorm',
        dayTarget: 'today',
        avgTemp: 16,
        tempMin: 13,
        tempMax: 19,
        condition: '천둥번개',
      },
      'thunderstorm',
      'today',
      undefined,
      seoul
    );
    assert.equal(customRawSeoul.reading, 'scenario');
    assert.equal(customRawSeoul.timezone, 'Asia/Seoul');
    assert.equal(customRawSeoul.latitude, seoul.latitude);
    assert.equal(customRawSeoul.longitude, seoul.longitude);

    const customRawWithOwnZone = resolveEffectiveStudioWeather(
      {
        scenarioKey: 'thunderstorm',
        dayTarget: 'today',
        timezone: 'Europe/Paris',
        avgTemp: 16,
        tempMin: 13,
        tempMax: 19,
        condition: '천둥번개',
      },
      'thunderstorm',
      'today',
      undefined,
      seoul
    );
    assert.equal(customRawWithOwnZone.timezone, 'Europe/Paris');

    const customPendingSeoul = resolveEffectiveStudioWeather(
      null,
      'thunderstorm',
      'today',
      undefined,
      seoul
    );
    assert.equal(customPendingSeoul.reading, 'pending');
    assert.equal(customPendingSeoul.timezone, 'Asia/Seoul');
    assert.equal(customPendingSeoul.latitude, seoul.latitude);
    assert.equal(customPendingSeoul.longitude, seoul.longitude);

    const unknownZone = resolveStudioWeatherPlace({
      cityKey: 'gps',
      gpsCoords: { lat: 0, lon: -78.5 },
    });
    assert.equal(unknownZone.timezone, undefined);

    const presetUnknown = resolveEffectiveStudioWeather(
      null,
      'rainy_cool',
      'today',
      undefined,
      unknownZone
    );
    assert.equal(presetUnknown.timezone, undefined);
    assert.equal('timezone' in presetUnknown, false);
    assert.equal(presetUnknown.latitude, unknownZone.latitude);
    assert.equal(presetUnknown.longitude, unknownZone.longitude);

    const customPendingUnknown = resolveEffectiveStudioWeather(
      null,
      'thunderstorm',
      'today',
      undefined,
      unknownZone
    );
    assert.equal(customPendingUnknown.timezone, undefined);
    assert.equal('timezone' in customPendingUnknown, false);
    assert.equal(customPendingUnknown.latitude, unknownZone.latitude);
    assert.equal(customPendingUnknown.longitude, unknownZone.longitude);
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

  it('gives pending when requestKey differs by place, day, or date (or is missing)', () => {
    const seoulTodayKey = buildStudioWeatherRequestKey({
      scenarioKey: 'live',
      dayTarget: 'today',
      localDateKey: '2026-12-24',
      cityKey: 'seoul',
    });
    const busanTodayKey = buildStudioWeatherRequestKey({
      scenarioKey: 'live',
      dayTarget: 'today',
      localDateKey: '2026-12-24',
      cityKey: 'busan',
    });
    const seoulTomorrowKey = buildStudioWeatherRequestKey({
      scenarioKey: 'live',
      dayTarget: 'tomorrow',
      localDateKey: '2026-12-24',
      cityKey: 'seoul',
    });
    const seoulNextDateKey = buildStudioWeatherRequestKey({
      scenarioKey: 'live',
      dayTarget: 'today',
      localDateKey: '2026-12-25',
      cityKey: 'seoul',
    });
    const placeAKey = buildStudioWeatherRequestKey({
      scenarioKey: 'live',
      dayTarget: 'today',
      localDateKey: '2026-12-24',
      cityKey: 'seoul',
      selectedPlace: { lat: 37.5665, lng: 126.978 },
    });
    const placeBKey = buildStudioWeatherRequestKey({
      scenarioKey: 'live',
      dayTarget: 'today',
      localDateKey: '2026-12-24',
      cityKey: 'seoul',
      selectedPlace: { lat: 35.1796, lng: 129.0756 },
    });
    const gpsKey = buildStudioWeatherRequestKey({
      scenarioKey: 'live',
      dayTarget: 'today',
      localDateKey: '2026-12-24',
      cityKey: 'gps',
      gpsCoords: { lat: 37.5512, lon: 126.9245 },
    });

    assert.notEqual(placeAKey, placeBKey);
    assert.notEqual(placeAKey, seoulTodayKey);
    assert.ok(gpsKey.endsWith('|gps:37.55,126.92'));

    const stamped: StudioWeatherData = {
      scenarioKey: 'live',
      dayTarget: 'today',
      requestKey: seoulTodayKey,
      cityName: '서울',
      currentTemp: 12,
      tempMin: 6,
      tempMax: 15,
      avgTemp: 11,
      condition: '맑음',
    };

    assert.equal(resolveEffectiveStudioWeather(stamped, 'live', 'today', seoulTodayKey).reading, 'live');
    assert.equal(resolveEffectiveStudioWeather(stamped, 'live', 'today').reading, 'live');

    for (const [label, key, targetDay] of [
      ['city mismatch', busanTodayKey, 'today'],
      ['place coord mismatch', placeBKey, 'today'],
      ['day mismatch', seoulTomorrowKey, 'tomorrow'],
      ['date mismatch', seoulNextDateKey, 'today'],
    ] as const) {
      const result = resolveEffectiveStudioWeather(stamped, 'live', targetDay, key);
      assert.equal(result.reading, 'pending', label);
      assertNoForecastFields(result);
    }

    const unstamped: StudioWeatherData = {
      scenarioKey: 'live',
      dayTarget: 'today',
      cityName: '서울',
      currentTemp: 12,
      tempMin: 6,
      tempMax: 15,
      avgTemp: 11,
      condition: '맑음',
    };
    const unstampedResult = resolveEffectiveStudioWeather(unstamped, 'live', 'today', seoulTodayKey);
    assert.equal(unstampedResult.reading, 'pending');
    assertNoForecastFields(unstampedResult);
  });

  it('marks simulated and temperature-less live payloads as unavailable', () => {
    const simulated = resolveEffectiveStudioWeather(
      {
        scenarioKey: 'live',
        dayTarget: 'today',
        isSimulated: true,
        currentTemp: 14,
        tempMin: 9,
        tempMax: 18,
        condition: '맑음',
      },
      'live',
      'today'
    );
    assert.equal(simulated.reading, 'unavailable');
    assertNoForecastFields(simulated);

    const noTempCases: StudioWeatherData[] = [
      { scenarioKey: 'live', dayTarget: 'today', condition: '맑음' },
      { scenarioKey: 'live', dayTarget: 'today', avgTemp: 15, condition: '맑음' },
      { scenarioKey: 'live', dayTarget: 'today', tempMin: 9, condition: '맑음' },
      { scenarioKey: 'live', dayTarget: 'today', tempMax: 18, condition: '맑음' },
      {
        scenarioKey: 'live',
        dayTarget: 'today',
        currentTemp: Number.NaN,
        tempMin: Number.NaN,
        tempMax: 18,
      },
    ];
    for (const payload of noTempCases) {
      const resolved = resolveEffectiveStudioWeather(payload, 'live', 'today');
      assert.equal(resolved.reading, 'unavailable');
      assertNoForecastFields(resolved);
    }

    const zeroCurrent = resolveEffectiveStudioWeather(
      { scenarioKey: 'live', dayTarget: 'today', currentTemp: 0, condition: '맑음' },
      'live',
      'today'
    );
    assert.equal(zeroCurrent.reading, 'live');
    assert.equal(getKnownStudioTemps(zeroCurrent).current, 0);

    const minMaxOnly = resolveEffectiveStudioWeather(
      { scenarioKey: 'live', dayTarget: 'today', tempMin: 3, tempMax: 11, condition: '맑음' },
      'live',
      'today'
    );
    assert.equal(minMaxOnly.reading, 'live');
  });

  it('records no weather fields when saving while pending, unavailable, scenario, or mismatched date', () => {
    const todayRef = { recordDateKey: '2026-12-24', todayKey: '2026-12-24' };
    assert.deepEqual(
      resolveCalendarWeatherRecord(
        { reading: 'pending', date: '2026-12-24', condition: '맑음', avgTemp: 14 },
        todayRef
      ),
      { weather_summary: '', temp_c: null }
    );
    assert.deepEqual(
      resolveCalendarWeatherRecord(
        { reading: 'unavailable', date: '2026-12-24', condition: '비', avgTemp: 11 },
        todayRef
      ),
      { weather_summary: '', temp_c: null }
    );
    assert.deepEqual(
      resolveCalendarWeatherRecord(
        { reading: 'scenario', date: '2026-12-24', condition: '한파', avgTemp: -7 },
        todayRef
      ),
      { weather_summary: '', temp_c: null }
    );
    assert.deepEqual(
      resolveCalendarWeatherRecord(
        { reading: 'live', date: '2026-12-24', condition: '맑음', tempMin: 11, tempMax: 19, avgTemp: 15.4 },
        todayRef
      ),
      { weather_summary: '맑음', temp_c: 15 }
    );
    assert.deepEqual(
      resolveCalendarWeatherRecord({ reading: 'live', date: '2026-12-24', currentTemp: 12 }, todayRef),
      { weather_summary: '', temp_c: null }
    );
    // Missing weather.date counts as unknown: save no weather
    assert.deepEqual(
      resolveCalendarWeatherRecord({ reading: 'live', condition: '맑음', avgTemp: 15.4 }, todayRef),
      { weather_summary: '', temp_c: null }
    );
    assert.deepEqual(
      resolveCalendarWeatherRecord(
        { reading: 'live', date: '', condition: '맑음', avgTemp: 15.4 },
        todayRef
      ),
      { weather_summary: '', temp_c: null }
    );
    // Tomorrow's forecast with a worn today record saves no weather
    assert.deepEqual(
      resolveCalendarWeatherRecord(
        { reading: 'live', date: '2026-12-25', dayTarget: 'tomorrow', condition: '비', avgTemp: 9 },
        todayRef
      ),
      { weather_summary: '', temp_c: null }
    );
    // Tomorrow's forecast with a planned tomorrow record saves weather
    assert.deepEqual(
      resolveCalendarWeatherRecord(
        { reading: 'live', date: '2026-12-25', dayTarget: 'tomorrow', condition: '비', tempMin: 6, tempMax: 12, avgTemp: 9 },
        { recordDateKey: '2026-12-25', todayKey: '2026-12-24' }
      ),
      { weather_summary: '비', temp_c: 9 }
    );
    // Today's forecast with a planned tomorrow record saves no weather
    assert.deepEqual(
      resolveCalendarWeatherRecord(
        { reading: 'live', date: '2026-12-24', dayTarget: 'today', condition: '맑음', avgTemp: 12 },
        { recordDateKey: '2026-12-25', todayKey: '2026-12-24' }
      ),
      { weather_summary: '', temp_c: null }
    );
  });

  it('does not save the old tomorrow forecast as worn today, and notices the midnight of the place', () => {
    assert.deepEqual(
      resolveCalendarWeatherRecord(
        { reading: 'live', date: '2026-12-25', dayTarget: 'tomorrow', condition: '비', avgTemp: 9 },
        { recordDateKey: '2026-12-25', todayKey: '2026-12-25' }
      ),
      { weather_summary: '', temp_c: null }
    );
    const paris = { date: '2026-12-24', timezone: 'Europe/Paris', dayTarget: 'today' };
    assert.equal(hasPlaceDayPassed(paris, Date.parse('2026-12-24T22:59:00Z')), false);
    assert.equal(hasPlaceDayPassed(paris, Date.parse('2026-12-24T23:01:00Z')), true);
    assert.equal(
      hasPlaceDayPassed({ ...paris, date: '2026-12-25', dayTarget: 'tomorrow' }, Date.parse('2026-12-24T23:01:00Z')),
      true
    );
    assert.equal(hasPlaceDayPassed({ date: '2026-12-24' }, Date.parse('2027-01-24T00:00:00Z')), false);
  });

  it('saves no weather on a click just after midnight and marks yesterday reading pending after date sync', () => {
    const preMidnightKey = buildStudioWeatherRequestKey({
      scenarioKey: 'live',
      dayTarget: 'today',
      localDateKey: '2026-12-24',
      cityKey: 'seoul',
    });
    const postMidnightKey = buildStudioWeatherRequestKey({
      scenarioKey: 'live',
      dayTarget: 'today',
      localDateKey: '2026-12-25',
      cityKey: 'seoul',
    });
    const yesterdayWeather: StudioWeatherData = {
      reading: 'live',
      scenarioKey: 'live',
      dayTarget: 'today',
      requestKey: preMidnightKey,
      date: '2026-12-24',
      cityName: '서울',
      condition: '맑음',
      currentTemp: 11,
      tempMin: 6,
      tempMax: 14,
      avgTemp: 10,
    };

    assert.deepEqual(
      resolveCalendarWeatherRecord(yesterdayWeather, {
        recordDateKey: '2026-12-25',
        todayKey: '2026-12-25',
      }),
      { weather_summary: '', temp_c: null }
    );

    const afterSync = resolveEffectiveStudioWeather(
      yesterdayWeather,
      'live',
      'today',
      postMidnightKey
    );
    assert.equal(afterSync.reading, 'pending');
    assertNoForecastFields(afterSync);
  });

  it('leaves temperature out in weatherPromptBuilder when unknown (no 16° or 0°/0°)', () => {
    const emptyCtx = normalizeRawWeatherToContext({ mode: 'realtime' });
    assert.equal(emptyCtx.temperature, null);

    const liveNullTempCtx = normalizeRawWeatherToContext({
      reading: 'live',
      tempMin: null,
      tempMax: null,
      avgTemp: null,
      currentTemp: null,
    });
    assert.equal(liveNullTempCtx.temperature, null);

    const badgeNoTemp = getWeatherStageBadgeMeta(
      { reading: 'live', tempMin: null, tempMax: null, currentTemp: null, condition: '흐림' },
      'ko'
    );
    assert.equal(badgeNoTemp.tempText, '');
    assert.doesNotMatch(badgeNoTemp.fullText, /0°\/0°/);
    assert.doesNotMatch(badgeNoTemp.fullText, /16°/);
    assert.doesNotMatch(badgeNoTemp.fullText, /\d/);

    const badgeCurrentOnly = getWeatherStageBadgeMeta(
      { reading: 'live', tempMin: null, tempMax: null, currentTemp: 14.2, condition: '맑음' },
      'en'
    );
    assert.equal(badgeCurrentOnly.tempText, '14°');
    assert.doesNotMatch(badgeCurrentOnly.fullText, /0°\/0°/);

    const badgeWithoutReading = getWeatherStageBadgeMeta({ mode: 'realtime' }, 'ko');
    assert.equal(badgeWithoutReading.tempText, '');
    assert.doesNotMatch(badgeWithoutReading.fullText, /16°/);
  });
});

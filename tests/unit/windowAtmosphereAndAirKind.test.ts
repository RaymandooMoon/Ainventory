import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { airParticleLabel, classifyAirParticles } from '../../src/utils/airParticleKind.ts';
import {
  WEATHER_INTENSITY_STANDARDS,
  formatLiveWeatherBadge,
  formatSliceWeatherLabel,
  mapOpenMeteoToSliceWeather,
  normalizeToHourlyRate,
  resolveSliceWeather,
  resolveSliceWeatherLevel,
  weatherHasLevels,
} from '../../src/dev-hq/exec-slice/sliceWeatherMapping.ts';
import {
  ATMOSPHERE_LEVEL_SCALES,
  SMALL_SCREEN_MAX_RAIN_STROKES,
  WINDOW_ATMOSPHERE_TONES,
  drawWindowAtmosphere,
  resetWindowAtmosphereCache,
  resolveRainStrokeCount,
  resolveVeilColor,
  weatherSunTransmission,
  weatherSunlightRgb,
} from '../../src/dev-hq/exec-slice/windowAtmosphere.ts';
import { parseOpenMeteoForecastPayload } from '../../src/utils/liveWeatherClient.ts';
import { classifyWeatherSurface, formatWeatherSurfaceBadge } from '../../src/utils/weatherSurfaceTheme.ts';

describe('황사 vs 미세먼지 from one air-quality reading', () => {
  it('calls ordinary bad air 미세먼지, not 황사', () => {
    assert.equal(classifyAirParticles({ pm10: 91, pm25: 48, dust: 6, grade: 'bad' }), 'fine_dust');
    assert.equal(airParticleLabel('fine_dust'), '미세먼지');
    assert.equal(mapOpenMeteoToSliceWeather(0, { pm10: 91, pm25: 48, dust: 6, grade: 'bad' }), 'haze');
  });

  it('calls mineral dust 황사', () => {
    assert.equal(classifyAirParticles({ pm10: 145, pm25: 58, dust: 120, grade: 'bad' }), 'yellow_dust');
    assert.equal(classifyAirParticles({ pm10: 260, pm25: 40, grade: 'very_bad' }), 'yellow_dust');
    assert.equal(mapOpenMeteoToSliceWeather(1, { pm10: 145, pm25: 58, dust: 120, grade: 'bad' }), 'yellow_dust');
  });

  it('keeps clean air clear and still accepts a bare grade from older callers', () => {
    assert.equal(classifyAirParticles({ pm10: 22, pm25: 9, dust: 1, grade: 'good' }), null);
    assert.equal(mapOpenMeteoToSliceWeather(0, { pm10: 22, pm25: 9, grade: 'good' }), 'clear');
    assert.equal(mapOpenMeteoToSliceWeather(0, 'bad'), 'haze');
  });

  it('shows precipitation before dust, and rain showers as rain (not snow)', () => {
    assert.equal(mapOpenMeteoToSliceWeather(63, { pm10: 145, dust: 120, grade: 'bad' }), 'rain');
    assert.equal(mapOpenMeteoToSliceWeather(81), 'rain');
    assert.equal(mapOpenMeteoToSliceWeather(85), 'snow');
    assert.equal(mapOpenMeteoToSliceWeather(73), 'snow');
    assert.equal(mapOpenMeteoToSliceWeather(45), 'fog');
    assert.equal(mapOpenMeteoToSliceWeather(95), 'thunderstorm');
  });

  it('labels the app surface 미세먼지 for fine dust and keeps 황사 for mineral dust', () => {
    const fine = classifyWeatherSurface({
      currentWeatherCode: 0,
      currentTemp: 0,
      condition: '맑음',
      airQuality: { pm10: 91, pm25: 48, dust: 6, grade: 'bad' },
      nowMs: Date.parse('2026-12-22T03:00:00Z'),
    } as never);
    assert.equal(fine.labelKo, '미세먼지');
    assert.equal(fine.airKind, 'fine_dust');
    assert.doesNotMatch(formatWeatherSurfaceBadge(fine), /황사/);

    const mineral = classifyWeatherSurface({
      currentWeatherCode: 0,
      currentTemp: 12,
      condition: '황사',
      airQuality: { pm10: 172, pm25: 40, dust: 148, grade: 'very_bad' },
      nowMs: Date.parse('2026-12-22T03:00:00Z'),
    } as never);
    assert.equal(mineral.labelKo, '황사');
    assert.equal(mineral.airKind, 'yellow_dust');
  });

  it('infers yellow_dust from explicit 황사 condition strings when airQuality is absent, and falls back to fine_dust otherwise', () => {
    const advisory = classifyWeatherSurface({
      currentWeatherCode: 0,
      currentTemp: 12,
      condition: '황사',
      nowMs: Date.parse('2026-12-22T03:00:00Z'),
    } as never);
    assert.equal(advisory.airKind, 'yellow_dust');
    assert.equal(advisory.labelKo, '황사');

    const severe = classifyWeatherSurface({
      currentWeatherCode: 0,
      currentTemp: 12,
      condition: '황사경보',
      nowMs: Date.parse('2026-12-22T03:00:00Z'),
    } as never);
    assert.equal(severe.airKind, 'yellow_dust');
    assert.equal(severe.labelKo, '황사');

    const fineFallback = classifyWeatherSurface({
      currentWeatherCode: 0,
      currentTemp: 12,
      condition: '미세먼지',
      nowMs: Date.parse('2026-12-22T03:00:00Z'),
    } as never);
    assert.equal(fineFallback.airKind, 'fine_dust');
    assert.equal(fineFallback.labelKo, '미세먼지');
  });
});

type Call = { name: string; args: unknown[] };
function recordingCtx() {
  const calls: Call[] = [];
  const gradient = {
    addColorStop: (...args: unknown[]) => {
      calls.push({ name: 'addColorStop', args });
    },
  };
  const ctx = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
          return (...args: unknown[]) => {
            calls.push({ name: prop, args });
            return gradient;
          };
        }
        return (...args: unknown[]) => {
          calls.push({ name: prop, args });
        };
      },
      set(_t, prop: string, value: unknown) {
        calls.push({ name: `set:${prop}`, args: [value] });
        return true;
      },
    }
  );
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const baseInput = {
  solar: { day: 1, golden: 0, noir: 0 },
  bounds: { x: 0, y: 0, w: 400, h: 300 },
  stage: { ox: 0, oy: 0, drawW: 1000, drawH: 800, scale: 1 },
  particles: Array.from({ length: 12 }, (_, i) => ({ u: 0.3 + i * 0.01, v: 0.2 + i * 0.02, size: 1.2 + (i % 4) * 0.7 })),
  nowMs: 1000,
  reducedMotion: false,
  lightningFlash: 0,
};

describe('window atmosphere drawing', () => {
  it('draws 황사, 미세먼지 and fog as soft gradients with no dots or flat boxes of color', () => {
    for (const weather of ['yellow_dust', 'haze', 'fog'] as const) {
      const { ctx, calls } = recordingCtx();
      assert.equal(drawWindowAtmosphere(ctx, { ...baseInput, weather }), true);
      assert.equal(calls.filter((c) => c.name === 'arc').length, 0, `${weather}: no circles`);
      const solidFills = calls.filter((c) => c.name === 'set:fillStyle' && typeof c.args[0] === 'string' && !String(c.args[0]).includes('128,128,128'));
      assert.equal(solidFills.length, 0, `${weather}: only gradients and the grey desaturation pass`);
      assert.ok(calls.some((c) => c.name === 'createRadialGradient'), `${weather}: drifting banks`);
    }
  });

  it('draws nothing for clear weather', () => {
    const { ctx, calls } = recordingCtx();
    assert.equal(drawWindowAtmosphere(ctx, { ...baseInput, weather: 'clear' }), false);
    assert.equal(calls.length, 0);
  });

  it('keeps the drift still with reduced motion', () => {
    const a = recordingCtx();
    const b = recordingCtx();
    drawWindowAtmosphere(a.ctx, { ...baseInput, weather: 'haze', reducedMotion: true, nowMs: 1000 });
    drawWindowAtmosphere(b.ctx, { ...baseInput, weather: 'haze', reducedMotion: true, nowMs: 90_000 });
    const radial = (calls: Call[]) => JSON.stringify(calls.filter((c) => c.name === 'createRadialGradient'));
    assert.equal(radial(a.calls), radial(b.calls));
  });

  it('skips lightning flashes during thunderstorms when reduced motion is preferred', () => {
    const normal = recordingCtx();
    const reduced = recordingCtx();
    drawWindowAtmosphere(normal.ctx, { ...baseInput, weather: 'thunderstorm', lightningFlash: 0.9, reducedMotion: false });
    drawWindowAtmosphere(reduced.ctx, { ...baseInput, weather: 'thunderstorm', lightningFlash: 0.9, reducedMotion: true });
    const screenPasses = (calls: Call[]) =>
      calls.filter((c) => c.name === 'set:globalCompositeOperation' && c.args[0] === 'screen').length;
    assert.equal(screenPasses(normal.calls), 1);
    assert.equal(screenPasses(reduced.calls), 0);
  });

  it('uses restrained, near-achromatic tones and darkens at night', () => {
    for (const [weather, tone] of Object.entries(WINDOW_ATMOSPHERE_TONES)) {
      if (!tone) continue;
      for (const rgb of [tone.day, tone.dusk, tone.night]) {
        const spread = Math.max(...rgb) - Math.min(...rgb);
        assert.ok(spread <= 60, `${weather} tone ${rgb.join(',')} too saturated`);
      }
      const day = resolveVeilColor(tone, { day: 1, golden: 0, noir: 0 });
      const night = resolveVeilColor(tone, { day: 0, golden: 0, noir: 1 });
      assert.ok(night[0] + night[1] + night[2] < day[0] + day[1] + day[2], `${weather} night is darker`);
    }
    assert.notEqual(weatherSunlightRgb('yellow_dust', false), '234, 179, 8');
    assert.ok(weatherSunTransmission('yellow_dust') < 1);
    assert.ok(weatherSunTransmission('haze') < 1);
  });
});

it('a low modelled dust value is not overridden by a coarse PM ratio', () => {
  assert.equal(classifyAirParticles({ dust: 12, pm10: 180, pm25: 40 }), 'fine_dust');
  assert.equal(classifyAirParticles({ pm10: 180, pm25: 40 }), 'yellow_dust');
});

describe('3-level weather intensity standards and band edges', () => {
  it('exports all published standards in WEATHER_INTENSITY_STANDARDS', () => {
    assert.equal(WEATHER_INTENSITY_STANDARDS.rain.moderateMinMmH, 3);
    assert.equal(WEATHER_INTENSITY_STANDARDS.rain.heavyMinMmH, 15);
    assert.equal(WEATHER_INTENSITY_STANDARDS.snow.moderateMinCmH, 1);
    assert.equal(WEATHER_INTENSITY_STANDARDS.snow.heavyMinCmH, 3);
    assert.equal(WEATHER_INTENSITY_STANDARDS.fog.heavyBelowM, 200);
    assert.equal(WEATHER_INTENSITY_STANDARDS.fog.moderateBelowM, 500);
    assert.equal(WEATHER_INTENSITY_STANDARDS.fineDust.pm10.moderateMin, 31);
    assert.equal(WEATHER_INTENSITY_STANDARDS.fineDust.pm25.veryBadMin, 76);
    assert.equal(WEATHER_INTENSITY_STANDARDS.yellowDust.pm10.heavyMin, 800);
  });

  it('resolves rain KMA mm/h band edges and WMO code-only fallbacks', () => {
    assert.deepEqual(resolveSliceWeather(61, { precipitationMm: 0 }), { weather: 'rain', level: 1 });
    assert.deepEqual(resolveSliceWeather(65, { precipitationMm: 2.9 }), { weather: 'rain', level: 1 });
    assert.deepEqual(resolveSliceWeather(61, { precipitationMm: 3 }), { weather: 'rain', level: 2 });
    assert.deepEqual(resolveSliceWeather(61, { precipitationMm: 14.9 }), { weather: 'rain', level: 2 });
    assert.deepEqual(resolveSliceWeather(61, { precipitationMm: 15 }), { weather: 'rain', level: 3 });
    for (const c of [51, 53, 56, 61, 66, 80]) assert.deepEqual(resolveSliceWeather(c), { weather: 'rain', level: 1 });
    for (const c of [55, 63, 81]) assert.deepEqual(resolveSliceWeather(c), { weather: 'rain', level: 2 });
    for (const c of [57, 65, 67, 82]) assert.deepEqual(resolveSliceWeather(c), { weather: 'rain', level: 3 });
  });

  it('resolves snow cm/h band edges and WMO 4677 code-only fallbacks', () => {
    assert.deepEqual(resolveSliceWeather(75, { snowfallCm: 0 }), { weather: 'snow', level: 1 });
    assert.deepEqual(resolveSliceWeather(75, { snowfallCm: 0.9 }), { weather: 'snow', level: 1 });
    assert.deepEqual(resolveSliceWeather(71, { snowfallCm: 1 }), { weather: 'snow', level: 2 });
    assert.deepEqual(resolveSliceWeather(71, { snowfallCm: 2.9 }), { weather: 'snow', level: 2 });
    assert.deepEqual(resolveSliceWeather(71, { snowfallCm: 3 }), { weather: 'snow', level: 3 });
    for (const c of [71, 85]) assert.deepEqual(resolveSliceWeather(c), { weather: 'snow', level: 1 });
    assert.deepEqual(resolveSliceWeather(73), { weather: 'snow', level: 2 });
    for (const c of [75, 86]) assert.deepEqual(resolveSliceWeather(c), { weather: 'snow', level: 3 });
  });

  it('resolves thunderstorm WMO codes and rain-band precipitation overrides', () => {
    assert.deepEqual(resolveSliceWeather(95), { weather: 'thunderstorm', level: 1 });
    assert.deepEqual(resolveSliceWeather(96), { weather: 'thunderstorm', level: 2 });
    assert.deepEqual(resolveSliceWeather(99), { weather: 'thunderstorm', level: 3 });
    assert.deepEqual(resolveSliceWeather(99, { precipitationMm: 2.9 }), { weather: 'thunderstorm', level: 1 });
    assert.deepEqual(resolveSliceWeather(95, { precipitationMm: 3 }), { weather: 'thunderstorm', level: 2 });
    assert.deepEqual(resolveSliceWeather(95, { precipitationMm: 14.9 }), { weather: 'thunderstorm', level: 2 });
    assert.deepEqual(resolveSliceWeather(95, { precipitationMm: 15 }), { weather: 'thunderstorm', level: 3 });
  });

  it('resolves fog visibility bands and code-only fallbacks for 45/48', () => {
    assert.deepEqual(resolveSliceWeather(45, { visibilityM: 1000 }), { weather: 'fog', level: 1 });
    assert.deepEqual(resolveSliceWeather(45, { visibilityM: 500 }), { weather: 'fog', level: 1 });
    assert.deepEqual(resolveSliceWeather(45, { visibilityM: 499 }), { weather: 'fog', level: 2 });
    assert.deepEqual(resolveSliceWeather(45, { visibilityM: 200 }), { weather: 'fog', level: 2 });
    assert.deepEqual(resolveSliceWeather(45, { visibilityM: 199 }), { weather: 'fog', level: 3 });
    assert.deepEqual(resolveSliceWeather(48, { visibilityM: 50 }), { weather: 'fog', level: 3 });
    assert.deepEqual(resolveSliceWeather(45), { weather: 'fog', level: 2 });
    assert.deepEqual(resolveSliceWeather(48), { weather: 'fog', level: 2 });
    assert.equal(resolveSliceWeatherLevel('fog', 45, { visibilityM: 1001 }), null);
    assert.equal(resolveSliceWeatherLevel('fog', 48, { visibilityM: 5000 }), null);
    assert.deepEqual(resolveSliceWeather(45, { visibilityM: 1001 }), { weather: 'clear', level: null });
    assert.deepEqual(resolveSliceWeather(48, { visibilityM: 2500, air: { pm10: 91, pm25: 48, dust: 6 } }), { weather: 'haze', level: 2 });
  });

  it('resolves AirKorea 미세먼지 edges using the worse of PM10 and PM2.5', () => {
    assert.deepEqual(resolveSliceWeather(0, { air: { pm10: 30, pm25: 15, dust: 2, grade: 'good' } }), { weather: 'clear', level: null });
    assert.deepEqual(resolveSliceWeather(0, { air: { pm10: 31, pm25: 15, dust: 2 } }), { weather: 'haze', level: 1 });
    assert.deepEqual(resolveSliceWeather(0, { air: { pm10: 30, pm25: 16, dust: 2 } }), { weather: 'haze', level: 1 });
    assert.deepEqual(resolveSliceWeather(0, { air: { pm10: 80, pm25: 35, dust: 2 } }), { weather: 'haze', level: 1 });
    assert.deepEqual(resolveSliceWeather(0, { air: { pm10: 81, pm25: 10, dust: 2 } }), { weather: 'haze', level: 2 });
    assert.deepEqual(resolveSliceWeather(0, { air: { pm10: 40, pm25: 36, dust: 2 } }), { weather: 'haze', level: 2 });
    assert.deepEqual(resolveSliceWeather(0, { air: { pm10: 150, pm25: 75, dust: 2 } }), { weather: 'haze', level: 2 });
    assert.deepEqual(resolveSliceWeather(0, { air: { pm10: 151, pm25: 20, dust: 2 } }), { weather: 'haze', level: 3 });
    assert.deepEqual(resolveSliceWeather(0, { air: { pm10: 40, pm25: 76, dust: 2 } }), { weather: 'haze', level: 3 });
    assert.deepEqual(resolveSliceWeather(0, { air: 'moderate' }), { weather: 'haze', level: 1 });
    assert.deepEqual(resolveSliceWeather(0, { air: 'bad' }), { weather: 'haze', level: 2 });
    assert.deepEqual(resolveSliceWeather(0, { air: 'very_bad' }), { weather: 'haze', level: 3 });
  });

  it('resolves 황사 KMA PM10 bands and modelled dust-only fallbacks', () => {
    assert.deepEqual(resolveSliceWeather(0, { air: { dust: 100, pm10: 81 } }), { weather: 'yellow_dust', level: 1 });
    assert.deepEqual(resolveSliceWeather(0, { air: { dust: 100, pm10: 150 } }), { weather: 'yellow_dust', level: 1 });
    assert.deepEqual(resolveSliceWeather(0, { air: { dust: 100, pm10: 151 } }), { weather: 'yellow_dust', level: 2 });
    assert.deepEqual(resolveSliceWeather(0, { air: { dust: 100, pm10: 799 } }), { weather: 'yellow_dust', level: 2 });
    assert.deepEqual(resolveSliceWeather(0, { air: { dust: 100, pm10: 800 } }), { weather: 'yellow_dust', level: 3 });
    assert.deepEqual(resolveSliceWeather(0, { air: { dust: 80 } }), { weather: 'yellow_dust', level: 1 });
    assert.deepEqual(resolveSliceWeather(0, { air: { dust: 149 } }), { weather: 'yellow_dust', level: 1 });
    assert.deepEqual(resolveSliceWeather(0, { air: { dust: 150 } }), { weather: 'yellow_dust', level: 2 });
    assert.deepEqual(resolveSliceWeather(0, { air: { dust: 399 } }), { weather: 'yellow_dust', level: 2 });
    assert.deepEqual(resolveSliceWeather(0, { air: { dust: 400 } }), { weather: 'yellow_dust', level: 3 });
  });

  it('gives clear no level and formats live weather badges with level words', () => {
    assert.equal(weatherHasLevels('clear'), false);
    for (const k of ['rain', 'snow', 'thunderstorm', 'fog', 'haze', 'yellow_dust'] as const) {
      assert.equal(weatherHasLevels(k), true);
    }
    assert.equal(formatSliceWeatherLabel('rain', 3), '강한 비');
    assert.equal(formatSliceWeatherLabel('fog', 3), '짙은 안개');
    assert.equal(formatSliceWeatherLabel('yellow_dust', 3), '황사 · 강');
    assert.equal(formatSliceWeatherLabel('haze', 3), '미세먼지 매우나쁨');
    assert.equal(
      formatLiveWeatherBadge({ cityName: '서울', tempC: 15, condition: '비 예보', weather: 'rain', level: 3 }),
      '서울 15° · 강한 비'
    );
    assert.equal(
      formatLiveWeatherBadge({ cityName: '서울', tempC: 8, condition: '안개', weather: 'fog', level: 3 }),
      '서울 8° · 짙은 안개'
    );
    assert.equal(
      formatLiveWeatherBadge({ cityName: '서울', tempC: 14, condition: '쾌청함', weather: 'yellow_dust', level: 3 }),
      '서울 14° · 황사 · 강'
    );
    assert.equal(
      formatLiveWeatherBadge({ cityName: '서울', tempC: 10, condition: '쾌청함', weather: 'haze', level: 3 }),
      '서울 10° · 미세먼지 매우나쁨'
    );
    assert.equal(
      formatLiveWeatherBadge({ cityName: '서울', tempC: 18, condition: '쾌청함', weather: 'clear', level: null }),
      '서울 18° · 쾌청함'
    );
  });

  it('parses current.snowfall and current.interval from Open-Meteo payloads', () => {
    const parsed = parseOpenMeteoForecastPayload(
      {
        current: { interval: 900, temperature_2m: -1, weather_code: 73, precipitation: 1.5, snowfall: 2.2 },
        daily: { time: ['2026-12-22'], temperature_2m_min: [-4], temperature_2m_max: [1], weather_code: [73] },
      },
      { cityKey: 'seoul', cityName: '서울', lat: 37.56, lon: 126.97, dayTarget: 'today' }
    );
    assert.equal(parsed?.currentSnowfall, 2.2);
    assert.equal(parsed?.currentIntervalSec, 900);

    const invalidInterval = parseOpenMeteoForecastPayload(
      {
        current: { interval: 0, temperature_2m: 4, weather_code: 61, precipitation: 1 },
        daily: { time: ['2026-12-22'], temperature_2m_min: [1], temperature_2m_max: [6], weather_code: [61] },
      },
      { cityKey: 'seoul', cityName: '서울', lat: 37.56, lon: 126.97, dayTarget: 'today' }
    );
    assert.equal(invalidInterval?.currentIntervalSec, undefined);
  });

  it('normalizes Open-Meteo interval precipitation and snowfall accumulations to hourly rates', () => {
    assert.equal(normalizeToHourlyRate(1.5, 900), 6);
    assert.equal(normalizeToHourlyRate(1.5, 3600), 1.5);
    assert.equal(normalizeToHourlyRate(1.5, undefined), 1.5);
    assert.equal(normalizeToHourlyRate(1.5, 0), 1.5);
    assert.deepEqual(resolveSliceWeather(61, { precipitationMm: 0.74, intervalSec: 900 }), { weather: 'rain', level: 1 });
    assert.deepEqual(resolveSliceWeather(61, { precipitationMm: 0.75, intervalSec: 900 }), { weather: 'rain', level: 2 });
    assert.deepEqual(resolveSliceWeather(61, { precipitationMm: 3.74, intervalSec: 900 }), { weather: 'rain', level: 2 });
    assert.deepEqual(resolveSliceWeather(61, { precipitationMm: 3.75, intervalSec: 900 }), { weather: 'rain', level: 3 });
    assert.deepEqual(resolveSliceWeather(71, { snowfallCm: 0.24, intervalSec: 900 }), { weather: 'snow', level: 1 });
    assert.deepEqual(resolveSliceWeather(71, { snowfallCm: 0.25, intervalSec: 900 }), { weather: 'snow', level: 2 });
    assert.deepEqual(resolveSliceWeather(71, { snowfallCm: 0.74, intervalSec: 900 }), { weather: 'snow', level: 2 });
    assert.deepEqual(resolveSliceWeather(71, { snowfallCm: 0.75, intervalSec: 900 }), { weather: 'snow', level: 3 });
    assert.deepEqual(resolveSliceWeather(95, { precipitationMm: 3.75, intervalSec: 900 }), { weather: 'thunderstorm', level: 3 });

    const parsed = parseOpenMeteoForecastPayload(
      {
        current: { interval: 900, temperature_2m: 9, weather_code: 61, precipitation: 1.0, snowfall: 0 },
        daily: { time: ['2026-12-22'], temperature_2m_min: [5], temperature_2m_max: [12], weather_code: [61] },
      },
      { cityKey: 'seoul', cityName: '서울', lat: 37.56, lon: 126.97, dayTarget: 'today' }
    );
    assert.deepEqual(
      resolveSliceWeather(parsed!.currentWeatherCode!, {
        precipitationMm: parsed!.currentPrecipitation,
        snowfallCm: parsed!.currentSnowfall,
        intervalSec: parsed!.currentIntervalSec,
      }),
      { weather: 'rain', level: 2 }
    );
  });
});

describe('3-level window atmosphere drawing progression', () => {
  const alphaOf = (rgba: unknown) => {
    const m = String(rgba).match(/rgba\([^,]+,[^,]+,[^,]+,([0-9.]+)\)/);
    return m ? Number(m[1]) : 0;
  };

  it('steps veil opacity and density bank count up cleanly (~1x, 1.8x, 3x) for every levelled weather', () => {
    assert.ok(ATMOSPHERE_LEVEL_SCALES[1].veil < ATMOSPHERE_LEVEL_SCALES[2].veil);
    assert.ok(ATMOSPHERE_LEVEL_SCALES[2].veil < ATMOSPHERE_LEVEL_SCALES[3].veil);
    for (const weather of ['yellow_dust', 'haze', 'fog', 'rain', 'thunderstorm', 'snow'] as const) {
      const horizonAlphas: number[] = [];
      const bankCounts: number[] = [];
      for (const level of [1, 2, 3] as const) {
        const { ctx, calls } = recordingCtx();
        drawWindowAtmosphere(ctx, { ...baseInput, weather, level });
        const stops = calls.filter((c) => c.name === 'addColorStop');
        horizonAlphas.push(alphaOf(stops[2]?.args[1]));
        bankCounts.push(calls.filter((c) => c.name === 'createRadialGradient').length);
      }
      assert.ok(horizonAlphas[0] < horizonAlphas[1] && horizonAlphas[1] < horizonAlphas[2], `${weather} veil steps up`);
      assert.ok(bankCounts[0] < bankCounts[1] && bankCounts[1] < bankCounts[2], `${weather} bank count steps up`);
      assert.ok(weatherSunTransmission(weather, 1) > weatherSunTransmission(weather, 2));
      assert.ok(weatherSunTransmission(weather, 2) > weatherSunTransmission(weather, 3));
    }
  });

  it('makes sunset rain visible at level 1 and steps count and streak length up through level 3', () => {
    const sunset = { day: 0.15, golden: 1, noir: 0.17 };
    const counts: number[] = [];
    const maxLengths: number[] = [];
    for (const level of [1, 2, 3] as const) {
      const { ctx, calls } = recordingCtx();
      drawWindowAtmosphere(ctx, { ...baseInput, weather: 'rain', level, solar: sunset });
      counts.push(calls.filter((c) => c.name === 'stroke').length);
      let maxLen = 0;
      for (let i = 0; i < calls.length - 1; i += 1) {
        if (calls[i].name === 'moveTo' && calls[i + 1].name === 'lineTo') {
          const dy = Number(calls[i + 1].args[1]) - Number(calls[i].args[1]);
          if (dy > maxLen) maxLen = dy;
        }
      }
      maxLengths.push(maxLen);
      if (level === 1) {
        // Shadow stroke + legible specular streaks ensure level-1 sunset rain reads at 18:00.
        const strokeAlphas = calls.filter((c) => c.name === 'addColorStop').map((c) => alphaOf(c.args[1]));
        assert.ok(Math.max(...strokeAlphas) >= 0.24, 'level 1 sunset rain must be visible');
      }
    }
    assert.ok(counts[0] < counts[1] && counts[1] < counts[2], 'rain streak count steps up');
    assert.ok(maxLengths[0] < maxLengths[1] && maxLengths[1] < maxLengths[2], 'rain streak length steps up');
  });

  it('keeps level-3 thunderstorm still and lightning-free under reduced motion', () => {
    const a = recordingCtx();
    const b = recordingCtx();
    drawWindowAtmosphere(a.ctx, { ...baseInput, weather: 'thunderstorm', level: 3, lightningFlash: 1, reducedMotion: true, nowMs: 1000 });
    drawWindowAtmosphere(b.ctx, { ...baseInput, weather: 'thunderstorm', level: 3, lightningFlash: 1, reducedMotion: true, nowMs: 90_000 });
    assert.equal(a.calls.filter((c) => c.name === 'set:globalCompositeOperation' && c.args[0] === 'screen').length, 0);
    const radial = (calls: Call[]) => JSON.stringify(calls.filter((c) => c.name === 'createRadialGradient'));
    assert.equal(radial(a.calls), radial(b.calls));
  });

  it('handles empty particle arrays safely for rain, thunderstorm and snow', () => {
    const g = globalThis as unknown as { OffscreenCanvas?: unknown };
    const prevOffscreen = g.OffscreenCanvas;
    class FakeOffscreenCanvas {
      width: number;
      height: number;
      readonly rec = recordingCtx();
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext(type: string) {
        return type === '2d' ? this.rec.ctx : null;
      }
    }
    g.OffscreenCanvas = FakeOffscreenCanvas;
    resetWindowAtmosphereCache();
    try {
      assert.equal(resolveRainStrokeCount(0, 3, baseInput.bounds, baseInput.stage), 0);
      for (const weather of ['rain', 'thunderstorm', 'snow'] as const) {
        for (const reducedMotion of [false, true]) {
          const { ctx, calls } = recordingCtx();
          assert.equal(
            drawWindowAtmosphere(ctx, { ...baseInput, weather, level: 3, particles: [], reducedMotion }),
            true
          );
          assert.equal(calls.filter((c) => c.name === 'stroke').length, 0);
          assert.equal(calls.filter((c) => c.name === 'drawImage').length, 0);
        }
      }
    } finally {
      if (prevOffscreen === undefined) delete g.OffscreenCanvas;
      else g.OffscreenCanvas = prevOffscreen;
      resetWindowAtmosphereCache();
    }
  });

  it('caps heavy-rain strokes on small screens while preserving 3-level progression', () => {
    const denseParticles = Array.from({ length: 180 }, (_, i) => ({
      u: 0.25 + (i % 20) * 0.01,
      v: 0.15 + (i % 15) * 0.02,
      size: 1.2 + (i % 4) * 0.7,
    }));
    const smallBounds = { x: 0, y: 0, w: 150, h: 160 };
    const smallStage = { ox: 0, oy: 0, drawW: 590, drawH: 332, scale: 0.44 };

    assert.equal(resolveRainStrokeCount(denseParticles.length, 3, baseInput.bounds, baseInput.stage), 180);
    assert.equal(resolveRainStrokeCount(denseParticles.length, 3, smallBounds, smallStage), SMALL_SCREEN_MAX_RAIN_STROKES);

    const desktop = recordingCtx();
    drawWindowAtmosphere(desktop.ctx, { ...baseInput, weather: 'rain', level: 3, particles: denseParticles });
    const desktopStrokes = desktop.calls.filter((c) => c.name === 'stroke').length;

    const smallCounts: number[] = [];
    for (const level of [1, 2, 3] as const) {
      const { ctx, calls } = recordingCtx();
      drawWindowAtmosphere(ctx, {
        ...baseInput,
        weather: 'rain',
        level,
        bounds: smallBounds,
        stage: smallStage,
        particles: denseParticles,
      });
      smallCounts.push(calls.filter((c) => c.name === 'stroke').length);
    }
    assert.ok(smallCounts[0] < smallCounts[1] && smallCounts[1] < smallCounts[2], 'small-screen rain still steps up');
    assert.ok(smallCounts[2] <= SMALL_SCREEN_MAX_RAIN_STROKES + 1, 'small-screen heavy rain is capped');
    assert.ok(smallCounts[2] < desktopStrokes, 'small-screen heavy rain uses fewer strokes than desktop');
  });

  it('caches static precipitation to an offscreen canvas under reduced motion and reuses it across frames', () => {
    const g = globalThis as unknown as { OffscreenCanvas?: unknown };
    const prevOffscreen = g.OffscreenCanvas;
    const createdOffscreens: FakeOffscreenCanvas[] = [];
    class FakeOffscreenCanvas {
      width: number;
      height: number;
      readonly rec = recordingCtx();
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        createdOffscreens.push(this);
      }
      getContext(type: string) {
        return type === '2d' ? this.rec.ctx : null;
      }
    }
    g.OffscreenCanvas = FakeOffscreenCanvas;
    resetWindowAtmosphereCache();
    try {
      const denseParticles = Array.from({ length: 180 }, (_, i) => ({
        u: 0.25 + (i % 20) * 0.01,
        v: 0.15 + (i % 15) * 0.02,
        size: 1.2 + (i % 4) * 0.7,
      }));
      const frame1 = recordingCtx();
      const frame2 = recordingCtx();
      const frame3 = recordingCtx();
      drawWindowAtmosphere(frame1.ctx, { ...baseInput, weather: 'rain', level: 3, particles: denseParticles, reducedMotion: true, nowMs: 1000 });
      assert.equal(createdOffscreens.length, 1);
      const precipCanvas = createdOffscreens[0];
      const rainGradsFirst = precipCanvas.rec.calls.filter((c) => c.name === 'createLinearGradient').length;
      assert.equal(rainGradsFirst, 180);
      assert.equal(frame1.calls.filter((c) => c.name === 'stroke').length, 0);
      assert.equal(frame1.calls.filter((c) => c.name === 'drawImage').length, 1);

      drawWindowAtmosphere(frame2.ctx, { ...baseInput, weather: 'rain', level: 3, particles: denseParticles, reducedMotion: true, nowMs: 90_000 });
      assert.equal(createdOffscreens.length, 1);
      assert.equal(precipCanvas.rec.calls.filter((c) => c.name === 'createLinearGradient').length, rainGradsFirst);
      assert.equal(frame2.calls.filter((c) => c.name === 'stroke').length, 0);
      assert.equal(frame2.calls.filter((c) => c.name === 'drawImage').length, 1);

      drawWindowAtmosphere(frame3.ctx, { ...baseInput, weather: 'rain', level: 2, particles: denseParticles, reducedMotion: true, nowMs: 90_000 });
      assert.equal(createdOffscreens.length, 1);
      assert.equal(precipCanvas.rec.calls.filter((c) => c.name === 'createLinearGradient').length, rainGradsFirst + 112);
      assert.equal(frame3.calls.filter((c) => c.name === 'drawImage').length, 1);

      const snow1 = recordingCtx();
      const snow2 = recordingCtx();
      drawWindowAtmosphere(snow1.ctx, { ...baseInput, weather: 'snow', level: 3, particles: denseParticles, reducedMotion: true, nowMs: 1000 });
      assert.equal(createdOffscreens.length, 2);
      const snowDrawsFirst = precipCanvas.rec.calls.filter((c) => c.name === 'drawImage').length;
      assert.equal(snowDrawsFirst, 180);
      assert.equal(snow1.calls.filter((c) => c.name === 'drawImage').length, 1);

      drawWindowAtmosphere(snow2.ctx, { ...baseInput, weather: 'snow', level: 3, particles: denseParticles, reducedMotion: true, nowMs: 90_000 });
      assert.equal(createdOffscreens.length, 2);
      assert.equal(precipCanvas.rec.calls.filter((c) => c.name === 'drawImage').length, snowDrawsFirst);
      assert.equal(snow2.calls.filter((c) => c.name === 'drawImage').length, 1);
    } finally {
      if (prevOffscreen === undefined) delete g.OffscreenCanvas;
      else g.OffscreenCanvas = prevOffscreen;
      resetWindowAtmosphereCache();
    }
  });
});

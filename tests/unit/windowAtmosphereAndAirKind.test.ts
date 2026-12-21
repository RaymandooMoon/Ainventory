import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { airParticleLabel, classifyAirParticles } from '../../src/utils/airParticleKind.ts';
import { mapOpenMeteoToSliceWeather } from '../../src/dev-hq/exec-slice/sliceWeatherMapping.ts';
import {
  WINDOW_ATMOSPHERE_TONES,
  drawWindowAtmosphere,
  resolveVeilColor,
  weatherSunTransmission,
  weatherSunlightRgb,
} from '../../src/dev-hq/exec-slice/windowAtmosphere.ts';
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
  const gradient = { addColorStop: () => {} };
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

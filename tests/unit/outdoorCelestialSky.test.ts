import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { STAGE_BACKGROUNDS } from '../../src/utils/stageBackgroundCatalog.ts';
import {
  computeSolarEphemeris,
  type WeatherOpticalInput,
  resolveStageLightingFrame,
} from '../../src/utils/stageLightingEngine.ts';
import {
  OUTDOOR_SKY_APERTURE_MAP,
  OUTDOOR_ZENITH_STARS,
  buildOutdoorPhotoFilterCss,
  computeLunarPhaseInfo,
  resolveOutdoorCelestialFrame,
  resolveOutdoorSkyPhase,
} from '../../src/utils/outdoorCelestialSky.ts';
import { classifyWeatherSurface } from '../../src/utils/weatherSurfaceTheme.ts';

const ROOT = process.cwd();

describe('Outdoor Celestial Sky System & Weather Glass Stage HUD Parity', () => {
  it('defines calibrated open-sky apertures for every outdoor stage background in STAGE_BACKGROUNDS', () => {
    const outdoorBgs = STAGE_BACKGROUNDS.filter((bg) => bg.isOutdoor);
    assert.equal(outdoorBgs.length, 8);

    for (const bg of outdoorBgs) {
      const aperture = OUTDOOR_SKY_APERTURE_MAP[bg.id];
      assert.ok(aperture, `Missing OUTDOOR_SKY_APERTURE_MAP entry for ${bg.id}`);
      assert.ok(aperture.horizonYPct >= 30 && aperture.horizonYPct <= 52);
      assert.ok(aperture.skyBandBottomPct > aperture.horizonYPct);
      assert.ok(aperture.arcMinXPct >= 20 && aperture.arcMaxXPct <= 78);
      assert.ok(aperture.arcMinXPct <= aperture.arcMaxXPct);
      assert.ok(aperture.sunriseXPct >= aperture.arcMinXPct && aperture.sunriseXPct <= aperture.arcMaxXPct);
      assert.ok(aperture.sunsetXPct >= aperture.arcMinXPct && aperture.sunsetXPct <= aperture.arcMaxXPct);
      assert.ok(aperture.moonXPct >= aperture.arcMinXPct && aperture.moonXPct <= aperture.arcMaxXPct);
    }

    assert.ok(OUTDOOR_ZENITH_STARS.length >= 20);
  });

  it('syncs 16:50 Seoul winter golden hour to sunset sky + setting sun on Seoul Plaza (fixes day/sunset desync)', () => {
    // Matches the exact 16:50 Seoul December golden_hour screenshot where sunset is ~17:15
    const dec1650Ms = Date.parse('2026-12-06T16:50:00+09:00');
    const solar = computeSolarEphemeris({
      timestampMs: dec1650Ms,
      latitude: 37.5665,
      longitude: 126.978,
      timezone: 'Asia/Seoul',
      sunriseIso: '2026-12-06T07:32',
      sunsetIso: '2026-12-06T17:15',
    });

    const goldenSurface = classifyWeatherSurface({
      weatherCode: 0,
      tempC: 12,
      isDay: true,
      sunrise: '2026-12-06T07:32:00+09:00',
      sunset: '2026-12-06T17:15:00+09:00',
      nowMs: Date.parse('2026-12-06T16:50:00+09:00'),
    });
    assert.equal(goldenSurface.surface, 'golden_hour');

    const phase = resolveOutdoorSkyPhase({
      scenarioKey: 'live',
      weatherSurface: goldenSurface,
      solar,
      clockNowMs: dec1650Ms,
    });
    assert.equal(phase, 'sunset');

    const frame = resolveOutdoorCelestialFrame({
      backgroundId: 'b_seoul_plaza_outdoor',
      phase,
      solar,
      opticalRegime: 'clear',
      weatherSurface: goldenSurface,
      clockNowMs: dec1650Ms,
    });
    assert.equal(frame.phase, 'sunset');
    assert.equal(frame.body, 'sun');
    assert.equal(frame.sunsetIntensity, 1);
    assert.equal(frame.bodyVisibility, 1);
    assert.equal(frame.starOpacity, 0);
    assert.ok(frame.xPct >= 62 && frame.xPct <= 74, `expected sun in Seoul Plaza open sky, got ${frame.xPct}`);
    assert.ok(frame.yPct < frame.horizonYPct, `expected sun above horizon (${frame.horizonYPct}), got ${frame.yPct}`);

    const photoFilter = buildOutdoorPhotoFilterCss({
      phase: 'sunset',
      baseBrightness: 0.86,
      isDark: true,
      isCyberNeon: false,
    });
    assert.match(photoFilter, /sepia\(0\.32\)/);
    assert.match(photoFilter, /hue-rotate\(-14deg\)/);

    const lighting = resolveStageLightingFrame({
      backgroundId: 'b_seoul_plaza_outdoor',
      isOutdoor: true,
      weather: {
        weatherCode: 0,
        timezone: 'Asia/Seoul',
        sunrise: '2026-12-06T07:32',
        sunset: '2026-12-06T17:15',
      },
      timestampMs: dec1650Ms,
      theme: 'dark',
      todOverride: 'sunset',
    });
    assert.equal(lighting.fixtureOnFactor, 0);
    assert.ok(lighting.characterRelightStrength > 0.3);
  });

  it('activates sunset sky when previewing golden_hour scenario at midday and renders sunrise, moon & stars at appropriate phases', () => {
    const noonMs = new Date(2026, 5, 15, 12, 30, 0).getTime();
    const noonSolar = computeSolarEphemeris({
      timestampMs: noonMs,
      sunriseIso: '2026-06-15T05:11',
      sunsetIso: '2026-06-15T19:54',
    });

    // Midday preview of golden_hour immediately forces sunset sky
    const previewSunset = resolveOutdoorSkyPhase({
      scenarioKey: 'golden_hour',
      solar: noonSolar,
      clockNowMs: noonMs,
    });
    assert.equal(previewSunset, 'sunset');

    // Sunrise window
    const sunriseMs = new Date(2026, 5, 15, 5, 25, 0).getTime();
    const sunriseSolar = computeSolarEphemeris({
      timestampMs: sunriseMs,
      sunriseIso: '2026-06-15T05:11',
      sunsetIso: '2026-06-15T19:54',
    });
    assert.equal(
      resolveOutdoorSkyPhase({ scenarioKey: 'live', solar: sunriseSolar, clockNowMs: sunriseMs }),
      'sunrise'
    );

    // Clear Night renders Moon + Stars and deepens outdoor photo exposure
    const nightMs = new Date(2026, 5, 15, 22, 15, 0).getTime();
    const nightSolar = computeSolarEphemeris({
      timestampMs: nightMs,
      sunriseIso: '2026-06-15T05:11',
      sunsetIso: '2026-06-15T19:54',
    });
    const clearNightSurface = classifyWeatherSurface({
      weatherCode: 0,
      tempC: 18,
      cloudCover: 8,
      isDay: false,
      nowMs: nightMs,
    });
    const nightPhase = resolveOutdoorSkyPhase({
      scenarioKey: 'live',
      weatherSurface: clearNightSurface,
      solar: nightSolar,
      clockNowMs: nightMs,
    });
    assert.equal(nightPhase, 'night');

    const moonFrame = resolveOutdoorCelestialFrame({
      backgroundId: 'a_hannam_terrace_outdoor',
      phase: 'night',
      solar: nightSolar,
      opticalRegime: 'clear',
      weatherSurface: clearNightSurface,
      clockNowMs: nightMs,
    });
    assert.equal(moonFrame.body, 'moon');
    assert.ok(moonFrame.bodyVisibility >= 0.9);
    assert.ok(moonFrame.starOpacity >= 0.85);
    assert.ok(moonFrame.moonPhase.litMaskPath.startsWith('M 32 8'));

    // Heavy rain veils Moon & hides stars
    const rainyNightFrame = resolveOutdoorCelestialFrame({
      backgroundId: 'a_hannam_terrace_outdoor',
      phase: 'night',
      solar: nightSolar,
      opticalRegime: 'rain',
      weatherSurface: classifyWeatherSurface({
        weatherCode: 65,
        currentPrecipitation: 5.0,
        isDay: false,
        nowMs: nightMs,
      }),
      clockNowMs: nightMs,
    });
    assert.equal(rainyNightFrame.starOpacity, 0);
    assert.ok(rainyNightFrame.bodyVisibility < 0.2);

    // Lunar phase cycle covers crescent, quarter, full, and waning paths cleanly
    const epochMs = Date.UTC(2000, 0, 6, 18, 14, 0);
    const fullMoon = computeLunarPhaseInfo(epochMs + 14.765 * 86_400_000);
    assert.ok(fullMoon.illumination > 0.98);
    assert.match(fullMoon.litMaskPath, /A 24 24 0 1 1/);

    const firstQuarter = computeLunarPhaseInfo(epochMs + 7.38 * 86_400_000);
    assert.equal(firstQuarter.isWaxing, true);
    assert.ok(firstQuarter.illumination > 0.45 && firstQuarter.illumination < 0.55);

    const lastQuarter = computeLunarPhaseInfo(epochMs + 22.15 * 86_400_000);
    assert.equal(lastQuarter.isWaxing, false);
    assert.ok(lastQuarter.illumination > 0.45 && lastQuarter.illumination < 0.55);
  });

  it('includes top-left stage utility buttons and bottom-right (+) button in WeatherGlassThreeOverlay & CSS Tier 3, and keeps zero <canvas> in backdrop', () => {
    const overlaySrc = fs.readFileSync(
      path.join(ROOT, 'src/components/ui/WeatherGlassThreeOverlay.tsx'),
      'utf8'
    );
    assert.match(overlaySrc, /\.studio-top-left-vton-utility-stack a/);
    assert.match(overlaySrc, /\.studio-top-left-vton-utility-stack button/);
    assert.match(overlaySrc, /\.studio-stage-blur-switcher/);
    assert.match(overlaySrc, /\.studio-bottom-right-add-btn/);
    assert.match(overlaySrc, /data-lookbook-overlay/);

    const glassCss = fs.readFileSync(
      path.join(ROOT, 'src/styles/weatherGlassSurface.css'),
      'utf8'
    );
    assert.match(glassCss, /\.studio-top-left-vton-utility-stack > :is\(a, button\)/);
    assert.match(glassCss, /\.studio-bottom-right-add-btn/);
    assert.match(glassCss, /\[data-weather-rim='moonlight-silver'\]/);

    const backdropSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/FittingAtelierBackdrop.tsx'),
      'utf8'
    );
    const celestialLayerSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/OutdoorCelestialSkyLayer.tsx'),
      'utf8'
    );
    const stripComments = (code: string) =>
      code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    assert.doesNotMatch(stripComments(backdropSrc), /<canvas\b/);
    assert.doesNotMatch(stripComments(celestialLayerSrc), /<canvas\b/);
    assert.match(celestialLayerSrc, /data-outdoor-celestial-sky="true"/);
    assert.match(celestialLayerSrc, /data-celestial-orb=/);
  });

  it('cuts the blended sky layers only where their gradients are already clear', () => {
    const css = fs.readFileSync(
      path.join(ROOT, 'src/components/Studio2DFittingViewer.css'),
      'utf8'
    );
    // One 3D transform or will-change in here and the browser mixes every layer again per frame.
    const sky = css.slice(
      css.indexOf('.atelier-outdoor-celestial-sky {'),
      css.indexOf('/* Cyberpunk Neon Stages')
    );
    assert.ok(sky.includes('.atelier-celestial-ground-bounce {'));
    assert.doesNotMatch(sky, /translate3d|translateZ|will-change/);

    // Distance from the glow's centre to its clear edge, in % of the stage height.
    const reach = (phase: string) => {
      const rule = css.match(
        new RegExp(`\\.is-phase-${phase} \\.atelier-celestial-horizon-bloom \\{([^}]*background[^}]*)\\}`)
      );
      assert.ok(rule, phase);
      const ellipses = [...rule[1].matchAll(/ellipse \S+ ([\d.]+)% at[\s\S]*?transparent ([\d.]+)%/g)];
      assert.ok(ellipses.length > 0, phase);
      return Math.max(...ellipses.map((m) => (Number(m[1]) * Number(m[2])) / 100));
    };
    const clips = [
      ...css.matchAll(
        /horizon-bloom \{[^}]*?clip-path: inset\(\s*calc\(var\((--celestial-[a-z-]+), \d+%\) - (\d+)%\) 0 calc\((\d+)% -/g
      ),
    ].map((m) => ({ centre: m[1], up: Number(m[2]), down: 100 - Number(m[3]) }));
    assert.deepEqual(
      clips.map((c) => c.centre),
      ['--celestial-horizon-y', '--celestial-y']
    );
    for (const phase of ['sunset', 'sunrise']) {
      assert.ok(reach(phase) <= Math.min(clips[0].up, clips[0].down), phase);
    }
    for (const phase of ['night', 'day']) {
      assert.ok(reach(phase) <= Math.min(clips[1].up, clips[1].down), phase);
    }
    // Each phase's glow must sit where its cut is centred.
    for (const [phase, centre] of [
      ['sunset', '--celestial-horizon-y'],
      ['sunrise', '--celestial-horizon-y'],
      ['night', '--celestial-y'],
      ['day', '--celestial-y'],
    ]) {
      const rule = css.match(
        new RegExp(`\\.is-phase-${phase} \\.atelier-celestial-horizon-bloom \\{([^}]*background[^}]*)\\}`)
      )![1];
      for (const m of rule.matchAll(/ellipse \S+ \S+ at \S+(?: \d+%\))? var\((--[a-z-]+)/g)) {
        assert.equal(m[1], centre, phase);
      }
    }

    // Sky colour: cut exactly where its mask has become clear.
    const grade = css.match(/\.atelier-celestial-sky-grade \{([^}]*)\}/)![1];
    const gradeCut = grade.match(/clip-path: inset\(0 0 calc\((\d+)% - var\(--celestial-sky-bottom/);
    const maskEnd = grade.match(/transparent calc\(var\(--celestial-sky-bottom, \d+%\) \+ (\d+)%\)/);
    assert.ok(gradeCut && maskEnd);
    assert.ok(100 - Number(gradeCut[1]) >= Number(maskEnd[1]));

    // Ground light: cut above the first row any phase paints.
    const groundCut = css.match(
      /ground-bounce \{[^}]*?clip-path: inset\(min\((\d+)%, calc\(var\(--celestial-horizon-y, \d+%\) \+ (\d+)%\)\) 0 0 0\)/
    );
    assert.ok(groundCut);
    const grounds = [...css.matchAll(/ \.atelier-celestial-ground-bounce \{([^}]*background[^}]*)\}/g)];
    assert.equal(grounds.length, 3);
    for (const [, body] of grounds) {
      const start = body.match(/transparent calc\(var\(--celestial-horizon-y, \d+%\) \+ (\d+)%\)/);
      assert.ok(start && Number(groundCut[2]) <= Number(start[1]));
      for (const m of body.matchAll(/ellipse \S+ ([\d.]+)% at var\([^)]*\) ([\d.]+)%[\s\S]*?transparent ([\d.]+)%/g)) {
        assert.ok(Number(groundCut[1]) <= Number(m[2]) - (Number(m[1]) * Number(m[3])) / 100);
      }
    }
  });
});

it('uses the live solar windows even with another city’s night or a stale sunset', () => {
  const timestampMs = Date.parse('2026-03-29T13:00:00Z');
  const paris = { latitude: 48.8566, longitude: 2.3522, timezone: 'Europe/Paris' };
  const solar = computeSolarEphemeris({ ...paris, timestampMs });
  const night = classifyWeatherSurface({
    latitude: 37.5665, longitude: 126.978, timezone: 'Asia/Seoul', nowMs: timestampMs,
  });
  const dusk = classifyWeatherSurface({ ...paris, nowMs: solar.sunsetMs });
  assert.equal(night.surface, 'clear_night');
  assert.equal(dusk.surface, 'golden_hour');
  for (const weatherSurface of [night, dusk]) {
    assert.equal(resolveOutdoorSkyPhase({ solar, weatherSurface }), 'day');
    assert.equal(resolveOutdoorSkyPhase({ solar, weatherSurface, clockNowMs: solar.sunriseMs }), 'sunrise');
    assert.equal(resolveOutdoorSkyPhase({ solar, weatherSurface, clockNowMs: solar.sunsetMs }), 'sunset');
    assert.equal(resolveOutdoorSkyPhase({ solar, weatherSurface, clockNowMs: solar.sunsetMs + 3600000 }), 'night');
  }
  assert.equal(resolveOutdoorSkyPhase({ solar, weatherSurface: night, scenarioKey: 'clear_night' }), 'night');
  assert.equal(resolveOutdoorSkyPhase({ solar, weatherSurface: night, explicitTodOverride: 'sunset' }), 'sunset');
});

it('keeps stage lighting, weather glass and sky on the same place day across device zones', () => {
  const seoul = { latitude: 37.5665, longitude: 126.978, timezone: 'Asia/Seoul' };
  const current = { sunrise: '2026-12-27T07:46', sunset: '2026-12-27T17:20' };
  function observe(deviceZone: string) {
    process.env.TZ = deviceZone;
    function stage(now: string, weather: WeatherOpticalInput) {
      const nowMs = Date.parse(now);
      const { solar } = resolveStageLightingFrame({ timestampMs: nowMs, weather, isOutdoor: true });
      const weatherSurface = classifyWeatherSurface({ ...weather, weatherCode: 0, nowMs });
      const phase = resolveOutdoorSkyPhase({ solar, weatherSurface, scenarioKey: 'live' });
      return { solar, timePhase: weatherSurface.timePhase, phase };
    }
    const dusk = '2026-12-27T08:20:00Z';
    return {
      wall: stage(dusk, { ...seoul, ...current }),
      instant: stage(dusk, { ...seoul, sunrise: '2026-12-26T22:46:00Z', sunset: '2026-12-27T08:20:00Z' }),
      night: stage('2026-12-26T15:10:00Z', { ...seoul, ...current }),
      offset: stage(dusk, { ...seoul, sunrise: '2026-12-27T07:46:00+09:00', sunset: '2026-12-27T09:20:15+01:00' }),
      stale: stage(dusk, { ...seoul, sunrise: '2026-12-26T07:46', sunset: '2026-12-26T17:20' }),
      computed: stage(dusk, seoul),
      coordinates: stage(dusk, { ...seoul, timezone: undefined, sunrise: '2026-12-27T01:00', sunset: '2026-12-27T23:00' }),
      paris: stage('2026-07-12T19:50:00Z', {
        latitude: 48.86, longitude: 2.35, timezone: 'Europe/Paris',
        sunrise: '2026-07-12T05:59', sunset: '2026-07-12T21:50',
      }),
      sydney: stage('2026-12-26T18:43:00Z', {
        latitude: -33.87, longitude: 151.21, timezone: 'Australia/Sydney',
        sunrise: '2026-12-27T05:43', sunset: '2026-12-27T20:09',
      }),
    };
  }
  const original = process.env.TZ;
  try {
    const result = observe('Asia/Seoul');
    assert.deepEqual(observe('America/New_York'), result);
    assert.deepEqual(result.wall, result.instant);
    assert.deepEqual(result.stale, result.computed);
    assert.equal(result.wall.solar.sunriseMs, Date.parse('2026-12-26T22:46:00Z'));
    assert.equal(result.wall.solar.twilightBlend, 0.5);
    assert.equal(result.wall.phase, 'sunset');
    assert.equal(result.wall.timePhase, 'golden');
    assert.equal(result.night.solar.dayOfYear, 361);
    assert.equal(result.night.solar.sunriseMs, result.wall.solar.sunriseMs);
    assert.equal(result.night.timePhase, 'night');
    assert.equal(result.offset.solar.sunriseMs, result.wall.solar.sunriseMs);
    assert.equal(result.offset.solar.sunsetMs, Date.parse('2026-12-27T08:20:15Z'));
    assert.ok(Math.abs(result.coordinates.solar.sunriseMs - result.wall.solar.sunriseMs) < 15 * 60_000);
    assert.ok(Math.abs(result.coordinates.solar.sunsetMs - result.wall.solar.sunsetMs) < 15 * 60_000);
    assert.equal(result.coordinates.timePhase, 'golden');
    assert.equal(result.paris.solar.sunsetMs, Date.parse('2026-07-12T19:50:00Z'));
    assert.equal(result.paris.timePhase, 'golden');
    assert.equal(result.sydney.solar.sunriseMs, Date.parse('2026-12-26T18:43:00Z'));
    assert.equal(result.sydney.phase, 'sunrise');
    assert.ok(result.sydney.solar.azimuthDeg < 180);
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

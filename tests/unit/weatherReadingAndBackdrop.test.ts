import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clampBackdropImageSize,
  clampStreetViewHeading,
  isOfficialGroundStreetViewMetadata,
  isValidPlacePhotoName,
  isValidStreetViewPanoId,
  normalizePlacePhotosList,
  normalizeStreetViewMetadata,
  sanitizeMapsExternalUrl,
} from '../../server/mapsBackdropService.js';
import { fetchTomorrowWeather } from '../../server/engine.js';
import {
  fetchGoogleWeatherSnapshot,
  mapGoogleConditionToWmo,
  normalizeGoogleWeatherResponses,
} from '../../server/googleWeatherService.js';
import type { GarmentRecord } from '../../src/contracts/carbonDesignContract.ts';
import { buildStudioSwapSuggestions } from '../../src/services/a2uiDecisionSurfaces.ts';
import {
  EMPTY_PLACE_BACKDROP_DATA,
  clampPlaceBackdropBlurPx,
  resolveActivePlaceBackdropVisual,
  sanitizePlaceBackdropPref,
} from '../../src/services/placeBackdropStore.ts';
import { classifyStreetViewPano } from '../../src/services/streetViewProbeService.ts';
import { STAGE_BACKGROUNDS } from '../../src/utils/stageBackgroundCatalog.ts';
import { STAGE_PARALLAX_IDS, getStageParallaxSpec, isStageParallaxEnabledTier } from '../../src/utils/stageParallaxCatalog.ts';
import { computeStageParallaxOffset } from '../../src/hooks/useStageParallaxRig.ts';
import {
  buildStudioWeatherRequestKey, getKnownStudioTemps, resolveCalendarWeatherRecord,
  resolveEffectiveStudioWeather, type StudioWeatherData,
} from '../../src/components/studio/outfitStudioFormatters.ts';
import {
  computeStudioActivePlaceBackdrop,
  formatPlaceBackdropLoadError,
  resolvePlaceBackdropTarget,
} from '../../src/components/studio/useStudioPlaceBackdrop.ts';
import { getWeatherStageBadgeMeta, normalizeRawWeatherToContext } from '../../src/services/weatherPromptBuilder.ts';
import { buildItemSelectionReason, buildOutfitExplanation } from '../../src/shared/outfitExplanationBuilder.js';
import { fetchDirectOpenMeteoWeather, hasPlaceDayPassed, parseOpenMeteoForecastPayload } from '../../src/utils/liveWeatherClient.ts';
import { googleWeatherBudget } from '../../server/googleWeatherService.js';

// The daily cap has its own test (tests/api/googleWeatherCap.test.ts); here every call may go out.
googleWeatherBudget.take = async () => true;

type FetchFn = (input: string | URL | Request) => Promise<Response>;
const PANO = 'rZ9KeTyhA11i0VppYNzsSg';
const EMPTY = { weather_summary: '', temp_c: null };
const STRIP_KEYS = ['tempMin', 'tempMax', 'avgTemp', 'tempC', 'currentTemp', 'condition', 'precipProb', 'windSpeed', 'weatherTip'] as const;
const res = (body: unknown, ok = true, status = 200) => ({ ok, status, json: async () => body }) as unknown as Response;
const om = (time: unknown[], code: unknown[], min: unknown[], max: unknown[], tz?: string) => ({
  ...(tz ? { timezone: tz } : {}),
  daily: { time, weather_code: code, temperature_2m_min: min, temperature_2m_max: max },
});
const gDay = (day: number, min: number | null, max: number | null, type?: string) => ({
  displayDate: { year: 2026, month: 12, day },
  minTemperature: { degrees: min },
  maxTemperature: { degrees: max },
  ...(type ? { daytimeForecast: { weatherCondition: { type } } } : {}),
});
const omFetch = (p: Record<string, unknown>, hit?: () => void): FetchFn => async (u) => {
  if (String(u).includes('air-quality')) return res({}, false, 503);
  hit?.();
  return res(p);
};
const stripped = (w: StudioWeatherData) => {
  for (const k of STRIP_KEYS) assert.equal(w[k], undefined, k);
  assert.deepEqual([w.isRainy, w.isRaining, w.isSnowy, w.isWindy], [false, false, false, false]);
};
async function withClock(fn: (now: (iso: string) => void, setFetch: (f: FetchFn) => void) => Promise<void>) {
  const f0 = globalThis.fetch;
  const n0 = Date.now;
  const saved = ['GOOGLE_MAPS_API_KEY', 'VITE_GOOGLE_MAPS_API_KEY'].map((k) => [k, process.env[k]] as const);
  for (const [k] of saved) delete process.env[k];
  try {
    await fn((iso) => { Date.now = () => Date.parse(iso); }, (f) => { globalThis.fetch = f as typeof fetch; });
  } finally {
    globalThis.fetch = f0;
    Date.now = n0;
    for (const [k, v] of saved) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}

describe('maps backdrop security & 9-stage parallax', () => {
  it('mapsBackdropService validators block SSRF / injection payloads and accept valid Google Maps IDs', () => {
    for (const [fn, id, ok] of [
      [isValidPlacePhotoName, 'places/ChIJ2fzCmcW7j4AR2JzfXBBoh6E/photos/AUacShh3_Dd8yvV2JZMtNjjbb', true],
      [isValidPlacePhotoName, 'places/1234567/photos/12345678', false],
      [isValidPlacePhotoName, 'places/../etc/passwd/photos/abc123456', false],
      [isValidPlacePhotoName, 'https://evil.com/photo.jpg', false],
      [isValidStreetViewPanoId, PANO, true],
      [isValidStreetViewPanoId, '1234567', false],
      [isValidStreetViewPanoId, '../../../etc/passwd', false],
      [isValidStreetViewPanoId, 'pano&key=leak', false],
    ] as const) assert.equal(fn(id), ok, id);
    assert.equal(clampStreetViewHeading(450), 90);
    assert.equal(clampStreetViewHeading(-90), 270);
    assert.deepEqual(clampBackdropImageSize(9999, 100, 640, 640), { width: 640, height: 320 });
  });
  it('sanitizeMapsExternalUrl normalizes protocol-relative URLs and blocks unsafe schemes', () => {
    for (const [raw, expected] of [
      ['//maps.google.com/maps/contrib/101563', 'https://maps.google.com/maps/contrib/101563'],
      ['https://www.google.com/maps', 'https://www.google.com/maps'],
      ['javascript:alert(1)', null],
      ['data:text/html,xss', null],
    ] as const) assert.equal(sanitizeMapsExternalUrl(raw), expected, raw);
  });
  it('filters SSRF photo names, sanitizes author URIs, and gates backdrop quota, billing, and stale pins', () => {
    const photos = normalizePlacePhotosList([
      {
        name: 'places/ChIJ2fzCmcW7j4AR2JzfXBBoh6E/photos/AUacShh3_Dd8yvV2JZMtNjjbb',
        widthPx: 4000,
        heightPx: 3000,
        authorAttributions: [
          { displayName: 'Minjun Kim', uri: '//maps.google.com/maps/contrib/12345' },
          { displayName: 'Bad Actor', uri: 'javascript:alert(1)' },
        ],
      },
      { name: 'https://evil.example/ssrf', widthPx: 800, heightPx: 600 },
    ]);
    assert.equal(photos.length, 1);
    assert.equal(photos[0].authorAttributions[0].uri, 'https://maps.google.com/maps/contrib/12345');
    assert.equal(photos[0].authorAttributions[1].uri, null);

    const okSv = normalizeStreetViewMetadata({ status: 'OK', pano_id: PANO, copyright: '© 2026 Google' });
    assert.equal(okSv.available, true);
    assert.match(String(okSv.reportProblemLink), /^https:\/\/cbks0\.googleapis\.com\/cbk\?output=report&panoid=/);
    assert.deepEqual(
      [normalizeStreetViewMetadata({ status: 'ZERO_RESULTS' }).available, normalizeStreetViewMetadata({ status: 'ZERO_RESULTS' }).panoId],
      [false, null]
    );

    assert.deepEqual([clampPlaceBackdropBlurPx(-5), clampPlaceBackdropBlurPx(99)], [0, 24]);
    assert.equal(
      sanitizePlaceBackdropPref({
        enabled: true,
        sourceMode: 'street_view',
        blurPx: 14,
        selectedPhotoIndex: 2,
        streetViewHeading: -90,
      }).streetViewHeading,
      270
    );

    const baseData = {
      ...EMPTY_PLACE_BACKDROP_DATA,
      placeId: 'ChIJ2fzCmcW7j4AR2JzfXBBoh6E',
      placeName: '광화문',
      lat: 37.5759,
      lng: 126.9768,
      photos,
      streetView: { available: true, panoId: 'server_verified_pano_1234', copyright: '© Google', date: '2026-05', reportProblemLink: null },
    };
    const visualPref = { enabled: true, sourceMode: 'place_photo' as const, blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 0 };
    assert.equal(
      resolveActivePlaceBackdropVisual({
        pref: { ...visualPref, enabled: false },
        data: baseData,
        buildPhotoUrl: (n) => n,
        buildStreetViewUrl: (p) => p,
      }).active,
      false
    );
    assert.equal(
      resolveActivePlaceBackdropVisual({
        pref: visualPref,
        data: { ...baseData, quotaExceeded: true },
        buildPhotoUrl: (n) => n,
        buildStreetViewUrl: (p) => p,
      }).active,
      false
    );

    const targetA = resolvePlaceBackdropTarget(null, { latitude: 37.5759, longitude: 126.9768, cityName: '광화문' });
    const targetB = resolvePlaceBackdropTarget(null, { latitude: 35.1587, longitude: 129.1604, cityName: '해운대' });
    const customSpot = {
      targetKey: targetA.targetKey,
      lat: 37.5761,
      lng: 126.9772,
      panoId: 'custom_pin_pano_98765432',
      copyright: '© 2026 Google',
      panoQuality: 'ground_street' as const,
    };
    const stalePinRes = computeStudioActivePlaceBackdrop({
      pref: { enabled: true, sourceMode: 'street_view', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 0 },
      data: baseData,
      target: targetB,
      selectedPlace: null,
      weatherCityName: '해운대',
      customSpot,
      liveSvUnavailableKey: '',
      liveSvBillingError: false,
      liveSvCopyright: null,
      failedBackdropUrls: new Set(),
      buildPhotoUrl: (n) => `/photo?n=${n}`,
      buildStreetViewUrl: (p, h) => `/sv?pano=${p}&h=${h}`,
    });
    assert.equal(stalePinRes.hasCustomSpot, false);
    assert.equal(stalePinRes.streetViewPanoId, 'server_verified_pano_1234');

    const noPanoData = { ...EMPTY_PLACE_BACKDROP_DATA, placeName: '성수동', lat: 37.5445, lng: 127.056 };
    const billingBlocked = computeStudioActivePlaceBackdrop({
      pref: { enabled: true, sourceMode: 'street_view', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 0 },
      data: noPanoData,
      target: targetA,
      selectedPlace: null,
      weatherCityName: '성수동',
      customSpot: null,
      liveSvUnavailableKey: '',
      liveSvBillingError: true,
      liveSvCopyright: null,
      failedBackdropUrls: new Set(),
      buildPhotoUrl: (n) => `/photo?n=${n}`,
      buildStreetViewUrl: (p, h) => `/sv?pano=${p}&h=${h}`,
    });
    assert.deepEqual([billingBlocked.active, billingBlocked.imageUrl, billingBlocked.liveMapMode], [false, null, null]);

    const brokenPhotoRes = computeStudioActivePlaceBackdrop({
      pref: { enabled: true, sourceMode: 'place_photo', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 0 },
      data: { ...noPanoData, photos: [{ photoName: 'places/p1/photos/ph1', widthPx: 800, heightPx: 1000, authorAttributions: [] }] },
      target: targetA,
      selectedPlace: null,
      weatherCityName: '성수동',
      customSpot: null,
      liveSvUnavailableKey: '',
      liveSvBillingError: false,
      liveSvCopyright: null,
      failedBackdropUrls: new Set(['/photo?n=places/p1/photos/ph1']),
      buildPhotoUrl: (n) => `/photo?n=${n}`,
      buildStreetViewUrl: (p, h) => `/sv?pano=${p}&h=${h}`,
    });
    assert.deepEqual([brokenPhotoRes.active, brokenPhotoRes.imageUrl, brokenPhotoRes.liveMapMode], [false, null, null]);

    assert.equal(formatPlaceBackdropLoadError(new Error('QUOTA_EXCEEDED'), 'ko').quotaExceeded, true);
    assert.equal(formatPlaceBackdropLoadError(new Error('network_down'), 'en').quotaExceeded, false);
  });
  it('classifies ground Street View vs floating/UGC photospheres', () => {
    for (const [panoId, copyright, linksCount, quality, official] of [
      [PANO, '© 2026 Google', 2, 'ground_street', true],
      ['a'.repeat(35), '© 2026 Google', 2, 'user_photosphere', false],
      ['CAoSLEFGMVFpcE9aY0Z1aHdqbWRpWTVyWUp6', '© 2026 Google', 2, 'user_photosphere', false],
      ['CIHM0ogKEICAgIDg57a3qwE', '© 2026 Google', 1, 'user_photosphere', false],
      ['AF1QipAbcdefgh123456', '© 2026 Google', 2, 'user_photosphere', false],
      [PANO, '© SD "SDKM" KIM', 1, 'user_photosphere', false],
      [PANO, '© 2026 Google', 0, 'user_photosphere', true],
      ['', '© 2026 Google', undefined, 'none', false],
    ] as const) {
      assert.equal(classifyStreetViewPano({ panoId, copyright, linksCount }), quality);
      assert.equal(isOfficialGroundStreetViewMetadata(panoId, copyright), official);
    }
  });
  it('enables parallax for exactly 9 Grade A..S+ stages and zeroes under reduced motion', () => {
    const eligible = STAGE_BACKGROUNDS.filter((bg) => isStageParallaxEnabledTier(bg.tier));
    const classic = STAGE_BACKGROUNDS.filter((bg) => !isStageParallaxEnabledTier(bg.tier));
    assert.deepEqual([eligible.length, classic.length, STAGE_PARALLAX_IDS.length], [9, 9, 9]);
    for (const bg of eligible) {
      const cinema = bg.tier === 'S' || bg.tier === 'S+';
      const spec = getStageParallaxSpec(bg.id);
      assert.deepEqual([spec?.tierLevel, spec?.planes.length], [cinema ? '4-plane-cinema' : '3-plane-relight', cinema ? 3 : 2]);
    }
    const rig = {
      angleScrollDeg: 90, pointerNormX: 0, pointerNormY: 0, gyroNormX: 0, gyroNormY: 0,
      elapsedSec: 0, pointerActive: true, gyroActive: false, reducedMotion: false, isCompact: false,
    };
    assert.deepEqual(computeStageParallaxOffset({ ...rig, pointerNormX: 0.8, reducedMotion: true }), { px: 0, py: 0 });
    assert.deepEqual(computeStageParallaxOffset(rig), { px: -11.45, py: 0 });
    assert.deepEqual(computeStageParallaxOffset({ ...rig, angleScrollDeg: -90, pointerNormX: 1, pointerNormY: 2, isCompact: true }), { px: 11, py: 3.25 });
  });
});

describe('studio weather truthfulness & midnight rules', () => {
  it('emits no digits in badge meta, explanation summary, or highlights for pending and unavailable', () => {
    const coat = { id: 1, name: '울 코트', category: 'outer', color_name: '네이비', fabric: 'wool', min_temp: 0, max_temp: 14 };
    const unavail = { scenarioKey: 'live', dayTarget: 'today', weatherUnavailable: true, avgTemp: 13 };
    const fallback = resolveEffectiveStudioWeather({ scenarioKey: 'live', dayTarget: 'today', fallbackUsed: true, avgTemp: 13 }, 'live', 'today');
    assert.equal(fallback.reading, 'unavailable');
    stripped(fallback);
    for (const [w, ko, en] of [
      [resolveEffectiveStudioWeather(null, 'live', 'today'), '날씨 불러오는 중', 'Loading weather'],
      [resolveEffectiveStudioWeather(unavail, 'live', 'today'), '날씨를 읽지 못했어요', 'Weather unavailable'],
    ] as const) {
      for (const [lang, label] of [['ko', ko], ['en', en]] as const) {
        assert.deepEqual(getWeatherStageBadgeMeta(w, lang), { effectiveWeather: 'clear', curationLabel: label, weatherLabel: label, tempText: '', fullText: label });
      }
      const exp = buildOutfitExplanation({ equippedSlots: { outer: coat }, weather: w, styleKey: 'business_casual' });
      for (const s of [exp.overallSummaryKo, exp.overallSummaryEn, exp.highlights[0].ko, exp.highlights[0].en]) {
        assert.doesNotMatch(s, /\d/);
      }
      const umbrella = buildItemSelectionReason({
        garment: { ...coat, id: 2, name: '장우산', category: 'accessory' },
        slotKey: 'acc_umbrella',
        weather: w,
      });
      assert.doesNotMatch(umbrella.reasonKo, /\d/);
      assert.doesNotMatch(umbrella.reasonEn, /\d/);
      const swaps = buildStudioSwapSuggestions({
        data: exp,
        garments: [{ id: 99, name: '헤비 패딩', category: 'outer', fabric: 'down', status: 'active', min_temp: -10, wear_count: 5 } as unknown as GarmentRecord],
        weather: w,
      });
      assert.deepEqual(swaps, []);
    }
    const emptyTemps = { current: null, avg: null, min: null, max: null };
    assert.deepEqual(getKnownStudioTemps(null), emptyTemps);
    assert.deepEqual(getKnownStudioTemps(undefined), emptyTemps);
    assert.deepEqual(getKnownStudioTemps({ avgTemp: 13, tempMin: 9, tempMax: 18, currentTemp: 14 }), emptyTemps);
    assert.deepEqual(getKnownStudioTemps({ reading: 'unavailable', avgTemp: 13 }), emptyTemps);
  });
  it('marks mismatched requestKeys and unstamped payloads pending, and marks simulated or temp-less live payloads unavailable', () => {
    const seoulKey = buildStudioWeatherRequestKey({ scenarioKey: 'live', dayTarget: 'today', localDateKey: '2026-12-24', cityKey: 'seoul' });
    const busanKey = buildStudioWeatherRequestKey({ scenarioKey: 'live', dayTarget: 'today', localDateKey: '2026-12-24', cityKey: 'busan' });
    const placeBKey = buildStudioWeatherRequestKey({
      scenarioKey: 'live', dayTarget: 'today', localDateKey: '2026-12-24', cityKey: 'seoul',
      selectedPlace: { lat: 35.1796, lng: 129.0756 },
    });
    const tmrKey = buildStudioWeatherRequestKey({ scenarioKey: 'live', dayTarget: 'tomorrow', localDateKey: '2026-12-24', cityKey: 'seoul' });
    const stamped: StudioWeatherData = {
      scenarioKey: 'live', dayTarget: 'today', requestKey: seoulKey,
      currentTemp: 12, tempMin: 6, tempMax: 15, avgTemp: 11, condition: '맑음',
    };
    for (const [key, day] of [[busanKey, 'today'], [placeBKey, 'today'], [tmrKey, 'tomorrow']] as const) {
      const mismatched = resolveEffectiveStudioWeather(stamped, 'live', day, key);
      assert.equal(mismatched.reading, 'pending');
      stripped(mismatched);
    }
    const unstamped = resolveEffectiveStudioWeather({ ...stamped, requestKey: undefined }, 'live', 'today', seoulKey);
    assert.equal(unstamped.reading, 'pending');
    stripped(unstamped);

    const badCases: StudioWeatherData[] = [
      { scenarioKey: 'live', dayTarget: 'today', isSimulated: true, currentTemp: 14, tempMin: 9, tempMax: 18 },
      { scenarioKey: 'live', dayTarget: 'today', condition: '맑음' },
      { scenarioKey: 'live', dayTarget: 'today', avgTemp: 15, condition: '맑음' },
      { scenarioKey: 'live', dayTarget: 'today', currentTemp: Number.NaN, tempMin: Number.NaN, tempMax: 18 },
    ];
    for (const bad of badCases) {
      const resData = resolveEffectiveStudioWeather(bad, 'live', 'today');
      assert.equal(resData.reading, 'unavailable');
      stripped(resData);
    }
  });
  it('treats tomorrow with a today payload as pending and strips numbers', () => {
    const today: StudioWeatherData = { scenarioKey: 'live', dayTarget: 'today', currentTemp: 14, avgTemp: 13, tempMin: 8, tempMax: 17, condition: '맑음', isRainy: true };
    const tmr = resolveEffectiveStudioWeather(today, 'live', 'tomorrow');
    assert.deepEqual([tmr.reading, tmr.dayTarget, getKnownStudioTemps(tmr)], ['pending', 'tomorrow', { current: null, avg: null, min: null, max: null }]);
    stripped(tmr);
  });
  it('records no weather fields when saving while pending, unavailable, scenario, or mismatched date', () => {
    const ref = { recordDateKey: '2026-12-24', todayKey: '2026-12-24' };
    const plan = { recordDateKey: '2026-12-25', todayKey: '2026-12-24' };
    for (const [w, opt, expected] of [
      [{ reading: 'pending', date: '2026-12-24', condition: '맑음', avgTemp: 14 }, ref, EMPTY],
      [{ reading: 'unavailable', date: '2026-12-24', condition: '비', avgTemp: 11 }, ref, EMPTY],
      [{ reading: 'scenario', date: '2026-12-24', condition: '한파', avgTemp: -7 }, ref, EMPTY],
      [{ reading: 'live', date: '2026-12-24', condition: '맑음', tempMin: 11, tempMax: 19, avgTemp: 4 }, ref, { weather_summary: '맑음', temp_c: 15 }],
      [{ reading: 'live', date: '2026-12-24', currentTemp: 12 }, ref, EMPTY],
      [{ reading: 'live', condition: '맑음', avgTemp: 15.4 }, ref, EMPTY],
      [{ reading: 'live', date: '2026-12-25', dayTarget: 'tomorrow', condition: '비', avgTemp: 9 }, ref, EMPTY],
      [{ reading: 'live', date: '2026-12-25', dayTarget: 'tomorrow', condition: '비', tempMin: 6, tempMax: 12, avgTemp: 1 }, plan, { weather_summary: '비', temp_c: 9 }],
      [{ reading: 'live', date: '2026-12-24', dayTarget: 'today', condition: '맑음', avgTemp: 12 }, plan, EMPTY],
    ] as const) assert.deepEqual(resolveCalendarWeatherRecord(w as StudioWeatherData, opt), expected);
  });
  it('does not save the old tomorrow forecast as worn today, and notices the midnight of the place', () => {
    const tmr: StudioWeatherData = { reading: 'live', date: '2026-12-25', dayTarget: 'tomorrow', condition: '비', avgTemp: 9 };
    assert.deepEqual(resolveCalendarWeatherRecord(tmr, { recordDateKey: '2026-12-25', todayKey: '2026-12-25' }), EMPTY);
    const paris = { date: '2026-12-24', timezone: 'Europe/Paris', dayTarget: 'today' };
    assert.deepEqual([
      hasPlaceDayPassed(paris, Date.parse('2026-12-24T22:59:00Z')),
      hasPlaceDayPassed(paris, Date.parse('2026-12-24T23:01:00Z')),
      hasPlaceDayPassed({ date: '2026-12-24' }, Date.parse('2027-01-24T00:00:00Z')),
    ], [false, true, false]);
  });
  it('saves no weather on a click just after midnight and marks yesterday reading pending after date sync', () => {
    const pre = buildStudioWeatherRequestKey({ scenarioKey: 'live', dayTarget: 'today', localDateKey: '2026-12-24', cityKey: 'seoul' });
    const post = buildStudioWeatherRequestKey({ scenarioKey: 'live', dayTarget: 'today', localDateKey: '2026-12-25', cityKey: 'seoul' });
    const yest: StudioWeatherData = { reading: 'live', scenarioKey: 'live', dayTarget: 'today', requestKey: pre, date: '2026-12-24', condition: '맑음', currentTemp: 11, tempMin: 6, tempMax: 14, avgTemp: 10 };
    assert.deepEqual(resolveCalendarWeatherRecord(yest, { recordDateKey: '2026-12-25', todayKey: '2026-12-25' }), EMPTY);
    const synced = resolveEffectiveStudioWeather(yest, 'live', 'today', post);
    assert.equal(synced.reading, 'pending');
    stripped(synced);
  });
  it('leaves temperature out in weatherPromptBuilder when unknown (no 16° or 0°/0°)', () => {
    assert.equal(normalizeRawWeatherToContext({ mode: 'realtime' }).temperature, null);
    assert.equal(normalizeRawWeatherToContext({ reading: 'live', tempMin: null, tempMax: null, avgTemp: null, currentTemp: null }).temperature, null);
    const noTemp = getWeatherStageBadgeMeta({ reading: 'live', tempMin: null, tempMax: null, currentTemp: null, condition: '흐림' }, 'ko');
    assert.equal(noTemp.tempText, '');
    assert.doesNotMatch(noTemp.fullText, /\d/);
    assert.equal(getWeatherStageBadgeMeta({ reading: 'live', tempMin: null, tempMax: null, currentTemp: 14.2, condition: '맑음' }, 'en').tempText, '14°');
  });
});

describe('weather providers, midnight caches & requester isolation', () => {
  const gBase = { cityKey: 'seoul', cityName: '서울', lat: 37.5665, lon: 126.978, dayTarget: 'today' as const, targetDateStr: '2026-12-24', alertsPayload: { weatherAlerts: [] } };
  const gCur = { temperature: { degrees: 12 }, weatherCondition: { type: 'CLEAR' } };
  it('Open-Meteo client rejects null temperatures, missing weather codes, and missing tomorrow rows', () => {
    const opts = { cityKey: 'seoul', cityName: '서울', lat: 37.5665, lon: 126.978, dayTarget: 'today' as const };
    for (const [payload, target] of [
      [{ current: { temperature_2m: 12, weather_code: 2 }, ...om(['2026-12-24'], [2], [null], [15]) }, opts],
      [{ current: { temperature_2m: 12, weather_code: 2 }, ...om(['2026-12-24'], [2], [5], [null]) }, opts],
      [{ current: { temperature_2m: 12, weather_code: null }, ...om(['2026-12-24'], [null], [5], [15]) }, opts],
      [om(['2026-12-24'], [2], [5], [15]), { ...opts, dayTarget: 'tomorrow' as const }],
      ...[[], [''], [null]].map((t) => [om(t, [2], [5], [15]), opts] as const),
    ] as const) assert.equal(parseOpenMeteoForecastPayload(payload, target), null);
    const ok = parseOpenMeteoForecastPayload({ current: { temperature_2m: null, weather_code: null }, ...om(['2026-12-24'], [0], [2], [9]) }, opts);
    assert.deepEqual([ok?.source, ok?.weatherCode, ok?.currentTemp, ok?.windSpeed, ok?.humidity, ok?.precipProb], ['open-meteo', 0, undefined, null, null, null]);
    assert.doesNotMatch(ok?.weatherTip ?? '', /null/);
    const rainyNoProb = parseOpenMeteoForecastPayload(om(['2026-12-24'], [61], [8], [14]), opts);
    assert.doesNotMatch(rainyNoProb?.weatherTip ?? '', /null/);
    const tomorrowNoCurrent = parseOpenMeteoForecastPayload(
      { current: { temperature_2m: 12, weather_code: 2 }, ...om(['2026-12-24', '2026-12-25'], [2, 1], [5, 4], [15, 13]) },
      { ...opts, dayTarget: 'tomorrow' as const }
    );
    assert.equal(tomorrowNoCurrent?.date, '2026-12-25');
    assert.equal(tomorrowNoCurrent?.currentTemp, undefined);
  });
  it('Google normalizer rejects null temperatures, missing condition types, and missing tomorrow rows', () => {
    assert.deepEqual([mapGoogleConditionToWmo(null), mapGoogleConditionToWmo(''), mapGoogleConditionToWmo('TYPE_UNSPECIFIED'), mapGoogleConditionToWmo('CLEAR')], [null, null, null, { code: 0, ko: '맑음' }]);
    const histCur = { ...gCur, currentConditionsHistory: { minTemperature: { degrees: 4 }, maxTemperature: { degrees: 14 } } };
    const noDate = { minTemperature: { degrees: 4 }, maxTemperature: { degrees: 13 }, daytimeForecast: { weatherCondition: { type: 'CLEAR' } } };
    for (const args of [
      { ...gBase, currentPayload: gCur, dailyPayload: { forecastDays: [gDay(24, null, 15, 'CLEAR')] } },
      { ...gBase, currentPayload: { temperature: { degrees: 12 }, weatherCondition: {} }, dailyPayload: { forecastDays: [gDay(24, 5, 15)] } },
      { ...gBase, dayTarget: 'tomorrow' as const, targetDateStr: '2026-12-25', currentPayload: gCur, dailyPayload: { forecastDays: [gDay(24, 5, 15, 'CLEAR')] } },
      { ...gBase, dayTarget: 'tomorrow' as const, targetDateStr: '2026-12-25', currentPayload: histCur, dailyPayload: { forecastDays: [gDay(24, 4, 14, 'CLEAR'), gDay(25, null, 16, 'CLEAR')] } },
      { ...gBase, currentPayload: gCur, dailyPayload: { forecastDays: [noDate] } },
    ]) assert.equal(normalizeGoogleWeatherResponses(args), null);
    const ok = normalizeGoogleWeatherResponses({ ...gBase, currentPayload: { temperature: { degrees: null }, weatherCondition: { type: 'PARTLY_CLOUDY' } }, dailyPayload: { forecastDays: [gDay(24, 4, 13, 'PARTLY_CLOUDY')] } });
    assert.deepEqual([ok?.source, ok?.date, ok?.currentTemp, ok?.windSpeed, ok?.humidity, ok?.precipProb], ['google', '2026-12-24', undefined, null, null, null]);

    // Before 7 AM Google's first row is yesterday; match by date rather than array index
    const rows = [23, 24, 25].map((day) => gDay(day, day - 23, day - 13, 'CLEAR'));
    const early = normalizeGoogleWeatherResponses({
      ...gBase,
      dayTarget: 'today' as const,
      targetDateStr: '2026-12-24',
      nowMs: Date.parse('2026-12-23T20:30:00Z'),
      currentPayload: { ...gCur, timeZone: { id: 'Asia/Seoul' } },
      dailyPayload: { forecastDays: rows, timeZone: { id: 'Asia/Seoul' } },
    });
    assert.deepEqual([early?.date, early?.tempMin], ['2026-12-24', 1]);
  });
  it('invalidates direct and server weather caches across midnight and rejects wrong-date answers', async () => {
    await withClock(async (now, setFetch) => {
      let [calls, date] = [0, '2026-12-24'];
      setFetch((u) => omFetch(om([date], [1], [date === '2026-12-24' ? 2 : 5], [8], 'Asia/Seoul'), () => { calls += 1; })(u));
      const dOpts = { cityKey: 'gps', cityName: 'DC', lat: 36.11, lon: 128.11, dayTarget: 'today' as const };
      const sc = { lat: 36.22, lon: 128.22, label: 'SC' };
      for (const [run, steps] of [
        [() => fetchDirectOpenMeteoWeather(dOpts), [
          ['2026-12-24T14:55:00Z', '2026-12-24', '2026-12-24', 1],
          ['2026-12-24T14:59:00Z', '2026-12-24', '2026-12-24', 1],
          ['2026-12-24T15:01:00Z', '2026-12-24', undefined, 2],
          ['2026-12-24T15:01:00Z', '2026-12-25', '2026-12-25', 3],
        ]],
        [() => fetchTomorrowWeather('gps', 'live', sc, 'today'), [
          ['2026-12-24T14:55:00Z', '2026-12-24', '2026-12-24', 1],
          ['2026-12-24T14:59:00Z', '2026-12-24', '2026-12-24', 1],
          ['2026-12-24T15:01:00Z', '2026-12-25', '2026-12-25', 2],
        ]],
      ] as const) {
        calls = 0;
        for (const [iso, d, wantDate, wantCalls] of steps) {
          now(iso);
          date = d;
          assert.deepEqual([(await run())?.date, calls], [wantDate, wantCalls]);
        }
      }
      for (const [lat, lon, dt, payload] of [
        [35.11, 129.01, 'today', om(['2026-12-25'], [2], [null], [14])],
        [35.22, 129.02, 'today', om(['2026-12-25'], [null], [4], [14])],
        [35.33, 129.03, 'tomorrow', om(['2026-12-25'], [2], [4], [14])],
        [36.33, 128.33, 'today', om(['2026-12-24'], [2], [4], [14], 'Asia/Seoul')],
        [36.44, 128.44, 'today', om(['2026-12-23'], [2], [4], [14])],
        [36.55, 128.55, 'tomorrow', om(['2026-12-25', '2026-12-25'], [2, 3], [4, 5], [14, 15], 'Asia/Seoul')],
      ] as const) {
        setFetch(omFetch(payload));
        const r = await fetchTomorrowWeather('gps', 'live', { lat, lon, label: 'Bad' }, dt);
        assert.deepEqual([r.weatherUnavailable, r.fallbackUsed, r.source], [true, true, undefined]);
      }

      // Google wrong-date answer is rejected, not cached, and falls through to Open-Meteo; midnight invalidates cache
      process.env.GOOGLE_MAPS_API_KEY = 'test-key';
      let googleDay = 24;
      let googleDailyCalls = 0;
      setFetch(async (input) => {
        const url = String(input);
        if (url.includes('air-quality')) return res({}, false, 503);
        if (url.includes('weather.googleapis.com/v1/currentConditions')) return res(gCur);
        if (url.includes('weather.googleapis.com/v1/forecast/days')) {
          googleDailyCalls += 1;
          return res({ timeZone: { id: 'Asia/Seoul' }, forecastDays: [gDay(googleDay, 3, 11, 'CLEAR')] });
        }
        if (url.includes('weather.googleapis.com/v1/publicAlerts')) return res({ weatherAlerts: [] });
        return res(om(['2026-12-25'], [3], [4], [10], 'Asia/Seoul'));
      });
      const fallthrough = await fetchTomorrowWeather('gps', 'live', { lat: 36.66, lon: 128.66, label: 'GF' }, 'today');
      assert.deepEqual([fallthrough.weatherUnavailable, fallthrough.source, fallthrough.date, googleDailyCalls], [false, 'open-meteo', '2026-12-25', 1]);

      now('2026-12-25T14:55:00Z');
      googleDay = 25;
      const gArgs = { lat: 36.66, lon: 128.66, cityKey: 'gps', cityName: 'GC', dayTarget: 'today' as const, targetDateStr: '2026-12-25' };
      assert.equal((await fetchGoogleWeatherSnapshot(gArgs)).weather?.date, '2026-12-25');
      now('2026-12-25T14:59:00Z');
      assert.equal((await fetchGoogleWeatherSnapshot(gArgs)).weather?.date, '2026-12-25');
      assert.equal(googleDailyCalls, 2);
      now('2026-12-25T15:01:00Z');
      googleDay = 26;
      assert.equal((await fetchGoogleWeatherSnapshot({ ...gArgs, targetDateStr: '2026-12-26' })).weather?.date, '2026-12-26');
      assert.equal(googleDailyCalls, 3);
    });
  });
  it('keeps Los Angeles valid and preserves its real date while Seoul is a day ahead', async () => {
    await withClock(async (now, setFetch) => {
      const laNow = Date.parse('2026-12-24T15:30:00Z');
      now('2026-12-24T15:30:00Z');
      const laDaily = { timeZone: { id: 'America/Los_Angeles' }, forecastDays: [gDay(24, 11, 20, 'CLEAR')] };
      const krDaily = { timeZone: { id: 'Asia/Seoul' }, forecastDays: [gDay(24, -2, 5, 'CLEAR')] };
      const laG = normalizeGoogleWeatherResponses({ ...gBase, cityName: 'LA', lat: 34.05, lon: -118.24, targetDateStr: '2026-12-25', nowMs: laNow, currentPayload: gCur, dailyPayload: laDaily });
      assert.deepEqual([laG?.date, laG?.timezone], ['2026-12-24', 'America/Los_Angeles']);
      assert.equal(normalizeGoogleWeatherResponses({ ...gBase, targetDateStr: '2026-12-25', nowMs: laNow, currentPayload: gCur, dailyPayload: krDaily }), null);
      let [laToday, laTomorrow, laCalls] = ['2026-12-24', '2026-12-25', 0];
      setFetch((u) => omFetch(om([laToday, laTomorrow], [0, 1], [11, 12], [20, 21], 'America/Los_Angeles'), () => { laCalls += 1; })(u));
      const la = { lat: 34.05, lon: -118.24, label: 'Los Angeles' };
      const dOpts = { cityKey: 'gps', cityName: 'Los Angeles', lat: la.lat, lon: la.lon, dayTarget: 'today' as const };
      const [laDirect, laTodayRes, laTmr] = await Promise.all([
        fetchDirectOpenMeteoWeather(dOpts),
        fetchTomorrowWeather('gps', 'live', la, 'today'),
        fetchTomorrowWeather('gps', 'live', la, 'tomorrow'),
      ]);
      assert.deepEqual([laDirect?.date, laTodayRes.date, laTmr.date], ['2026-12-24', '2026-12-24', '2026-12-25']);

      // LA crosses midnight while Seoul stays on 2026-12-25
      now('2026-12-25T07:55:00Z');
      laCalls = 0;
      assert.deepEqual([(await fetchDirectOpenMeteoWeather(dOpts))?.date, (await fetchTomorrowWeather('gps', 'live', la, 'today')).date, laCalls], ['2026-12-24', '2026-12-24', 2]);
      now('2026-12-25T07:59:00Z');
      await fetchDirectOpenMeteoWeather(dOpts);
      await fetchTomorrowWeather('gps', 'live', la, 'today');
      assert.equal(laCalls, 2);
      now('2026-12-25T08:05:00Z');
      laToday = '2026-12-25';
      laTomorrow = '2026-12-26';
      assert.deepEqual([(await fetchDirectOpenMeteoWeather(dOpts))?.date, (await fetchTomorrowWeather('gps', 'live', la, 'today')).date, laCalls], ['2026-12-25', '2026-12-25', 4]);
    });
  });
  it('never hands one member’s place name or coordinates to another member nearby', async () => {
    await withClock(async (_now, setFetch) => {
      setFetch(async () => { await new Promise((r) => setTimeout(r, 20)); throw new Error('offline'); });
      const first = { lat: 37.51234, lon: 127.04321, label: 'First member home' };
      const second = { lat: 37.51111, lon: 127.04444, label: 'Second member office' };
      const [a, b] = await Promise.all([fetchTomorrowWeather('seoul', 'live', first), fetchTomorrowWeather('seoul', 'live', second)]);
      const c = await fetchTomorrowWeather('seoul', 'live', { ...second, label: 'Third member cafe' });
      assert.deepEqual([a.cityName, b.cityName, c.cityName], [first.label, second.label, 'Third member cafe']);
      for (const ans of [b, c]) {
        assert.deepEqual([ans.latitude, ans.longitude], [second.lat, second.lon]);
        for (const secret of [first.label, String(first.lat), String(first.lon)]) assert.equal(JSON.stringify(ans).includes(secret), false, secret);
      }
    });
  });
});

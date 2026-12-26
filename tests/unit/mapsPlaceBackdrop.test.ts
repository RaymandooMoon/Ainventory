import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  isValidPlacePhotoName,
  isValidStreetViewPanoId,
  sanitizeMapsExternalUrl,
  clampStreetViewHeading,
  clampBackdropImageSize,
  normalizePlacePhotosList,
  normalizeStreetViewMetadata,
  isOfficialGroundStreetViewMetadata,
} from '../../server/mapsBackdropService.js';
import {
  EMPTY_PLACE_BACKDROP_DATA,
  clampPlaceBackdropBlurPx,
  resolveBlurPresetKey,
  sanitizePlaceBackdropPref,
  resolveActivePlaceBackdropVisual,
} from '../../src/services/placeBackdropStore.ts';
import {
  classifyStreetViewPano,
  filterPlacesByEyeLevelStreetView,
} from '../../src/services/streetViewProbeService.ts';
import {
  STREET_VIEW_LIVE_ZOOM,
  STREET_VIEW_PORTRAIT_FOV,
  STREET_VIEW_PORTRAIT_PITCH,
  computePlaceBackdropOptics,
} from '../../src/utils/placeBackdropOptics.ts';
import {
  fetchGoogleMapsBrowserKey,
  getGoogleMapsAuthScope,
  resetGoogleMapsBrowserKeyCache,
} from '../../src/services/mapsClientService.ts';
import {
  applyCustomSpotToBackdropData,
  buildVerifiedDestinationTpoPlace,
  collectBackdropPreloadUrls,
  computeStudioActivePlaceBackdrop,
  formatPlaceBackdropLoadError,
  resolvePlaceBackdropTarget,
} from '../../src/components/studio/useStudioPlaceBackdrop.ts';

test('mapsBackdropService validators block SSRF / injection payloads and accept valid Google Maps IDs', () => {
  assert.equal(
    isValidPlacePhotoName('places/ChIJ2fzCmcW7j4AR2JzfXBBoh6E/photos/AUacShh3_Dd8yvV2JZMtNjjbb'),
    true
  );
  assert.equal(isValidPlacePhotoName('places/../etc/passwd/photos/abc123456'), false);
  assert.equal(isValidPlacePhotoName('https://evil.com/photo.jpg'), false);
  assert.equal(isValidPlacePhotoName('places/short/photos/short'), false);

  assert.equal(isValidStreetViewPanoId('rZ9KeTyhA11i0VppYNzsSg'), true);
  assert.equal(isValidStreetViewPanoId('../../../etc/passwd'), false);
  assert.equal(isValidStreetViewPanoId('pano&key=leak'), false);

  assert.equal(clampStreetViewHeading(450), 90);
  assert.equal(clampStreetViewHeading(-90), 270);
  assert.deepEqual(clampBackdropImageSize(9999, 100, 640, 640), { width: 640, height: 320 });
});

test('sanitizeMapsExternalUrl normalizes protocol-relative URLs and blocks unsafe schemes', () => {
  assert.equal(
    sanitizeMapsExternalUrl('//maps.google.com/maps/contrib/101563'),
    'https://maps.google.com/maps/contrib/101563'
  );
  assert.equal(
    sanitizeMapsExternalUrl('https://www.google.com/maps'),
    'https://www.google.com/maps'
  );
  assert.equal(sanitizeMapsExternalUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeMapsExternalUrl('data:text/html,xss'), null);
  assert.equal(sanitizeMapsExternalUrl(''), null);
});

test('normalizePlacePhotosList and normalizeStreetViewMetadata parse live Google payloads cleanly', () => {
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
    {
      name: 'https://evil.example/ssrf',
      widthPx: 800,
      heightPx: 600,
    },
  ]);

  assert.equal(photos.length, 1);
  assert.equal(photos[0].authorAttributions.length, 2);
  assert.equal(photos[0].authorAttributions[0].uri, 'https://maps.google.com/maps/contrib/12345');
  assert.equal(photos[0].authorAttributions[1].uri, null);

  const okSv = normalizeStreetViewMetadata({
    status: 'OK',
    pano_id: 'rZ9KeTyhA11i0VppYNzsSg',
    copyright: '© 2026 Google',
    date: '2026-03',
  });
  assert.equal(okSv.available, true);
  assert.equal(okSv.panoId, 'rZ9KeTyhA11i0VppYNzsSg');
  assert.match(String(okSv.reportProblemLink), /^https:\/\/cbks0\.googleapis\.com\/cbk\?output=report&panoid=rZ9KeTyhA11i0VppYNzsSg/);

  const missingSv = normalizeStreetViewMetadata({ status: 'ZERO_RESULTS' });
  assert.equal(missingSv.available, false);
  assert.equal(missingSv.panoId, null);
});

test('placeBackdropStore handles 3-step blur presets, fine slider clamping, and source fallback', () => {
  assert.equal(clampPlaceBackdropBlurPx(-5), 0);
  assert.equal(clampPlaceBackdropBlurPx(99), 24);
  assert.equal(resolveBlurPresetKey(0), 'sharp');
  assert.equal(resolveBlurPresetKey(8), 'soft');
  assert.equal(resolveBlurPresetKey(16), 'strong');
  assert.equal(resolveBlurPresetKey(11), 'custom');

  const sanitized = sanitizePlaceBackdropPref({
    enabled: true,
    sourceMode: 'street_view',
    blurPx: 14,
    selectedPhotoIndex: 2,
    streetViewHeading: -90,
  });
  assert.equal(sanitized.blurPx, 14);
  assert.equal(sanitized.streetViewHeading, 270);

  const baseData = {
    placeId: 'ChIJ2fzCmcW7j4AR2JzfXBBoh6E',
    placeName: '성수 카페',
    lat: 37.5445,
    lng: 127.056,
    photos: [
      {
        photoName: 'places/ChIJ2fzCmcW7j4AR2JzfXBBoh6E/photos/AUacShh3_Dd8yvV2JZMtNjjbb',
        widthPx: 1200,
        heightPx: 900,
        authorAttributions: [{ displayName: 'Photographer A', uri: 'https://maps.google.com/a' }],
      },
    ],
    streetView: {
      available: false,
      panoId: null,
      copyright: null,
      date: null,
      reportProblemLink: null,
    },
    loading: false,
    error: null,
    quotaExceeded: false,
  };

  // Street View requested with coords but no server Static pano -> switches to live Maps JS Street View
  const liveSv = resolveActivePlaceBackdropVisual({
    pref: { enabled: true, sourceMode: 'street_view', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 90 },
    data: baseData,
    buildPhotoUrl: (n) => `/api/maps/place-photo?name=${encodeURIComponent(n)}`,
    buildStreetViewUrl: (p, h) => `/api/maps/streetview?panoId=${p}&heading=${h}`,
  });
  assert.equal(liveSv.active, true);
  assert.equal(liveSv.sourceMode, 'street_view');
  assert.equal(liveSv.liveMapMode, 'street_view');

  // Place Photo requested when photos exist -> returns Place Photo with attribution
  const photoActive = resolveActivePlaceBackdropVisual({
    pref: { enabled: true, sourceMode: 'place_photo', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 0 },
    data: baseData,
    buildPhotoUrl: (n) => `/api/maps/place-photo?name=${encodeURIComponent(n)}`,
    buildStreetViewUrl: (p, h) => `/api/maps/streetview?panoId=${p}&heading=${h}`,
  });
  assert.equal(photoActive.active, true);
  assert.equal(photoActive.sourceMode, 'place_photo');
  assert.equal(photoActive.attributions[0].displayName, 'Photographer A');

  // No Place Photos returned (e.g. demo key) -> falls back to eye-level outdoor Street View, or inactive if unavailable
  const svFallback = resolveActivePlaceBackdropVisual({
    pref: { enabled: true, sourceMode: 'place_photo', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 0 },
    data: { ...baseData, photos: [] },
    buildPhotoUrl: (n) => `/api/maps/place-photo?name=${encodeURIComponent(n)}`,
    buildStreetViewUrl: (p, h) => `/api/maps/streetview?panoId=${p}&heading=${h}`,
  });
  assert.equal(svFallback.active, true);
  assert.equal(svFallback.sourceMode, 'street_view');
  assert.equal(svFallback.liveMapMode, 'street_view');

  const studioFallback = resolveActivePlaceBackdropVisual({
    pref: { enabled: true, sourceMode: 'place_photo', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 0 },
    data: { ...baseData, photos: [] },
    liveStreetViewUnavailable: true,
    buildPhotoUrl: (n) => `/api/maps/place-photo?name=${encodeURIComponent(n)}`,
    buildStreetViewUrl: (p, h) => `/api/maps/streetview?panoId=${p}&heading=${h}`,
  });
  assert.equal(studioFallback.active, false);

  // Street View Static available -> switches cleanly to proxied Street View with heading and copyright
  const svActive = resolveActivePlaceBackdropVisual({
    pref: { enabled: true, sourceMode: 'street_view', blurPx: 12, selectedPhotoIndex: 0, streetViewHeading: 180 },
    data: {
      ...baseData,
      streetView: {
        available: true,
        panoId: 'rZ9KeTyhA11i0VppYNzsSg',
        copyright: '© 2026 Google',
        date: '2026-02',
        reportProblemLink: 'https://cbks0.googleapis.com/cbk?output=report&panoid=rZ9KeTyhA11i0VppYNzsSg',
      },
    },
    buildPhotoUrl: (n) => `/api/maps/place-photo?name=${encodeURIComponent(n)}`,
    buildStreetViewUrl: (p, h) => `/api/maps/streetview?panoId=${p}&heading=${h}`,
  });
  assert.equal(svActive.active, true);
  assert.equal(svActive.sourceMode, 'street_view');
  assert.equal(svActive.imageUrl, '/api/maps/streetview?panoId=rZ9KeTyhA11i0VppYNzsSg&heading=180');
  assert.equal(svActive.streetViewCopyright, '© 2026 Google');

  // Disabled or quotaExceeded -> inactive (keeps default architectural studio backdrop)
  assert.equal(
    resolveActivePlaceBackdropVisual({
      pref: { enabled: false, sourceMode: 'place_photo', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 0 },
      data: baseData,
      buildPhotoUrl: (n) => n,
      buildStreetViewUrl: (p) => p,
    }).active,
    false
  );
  assert.equal(
    resolveActivePlaceBackdropVisual({
      pref: { enabled: true, sourceMode: 'place_photo', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 0 },
      data: { ...baseData, quotaExceeded: true },
      buildPhotoUrl: (n) => n,
      buildStreetViewUrl: (p) => p,
    }).active,
    false
  );
});

test('filterPlacesByEyeLevelStreetView retains only verified outdoor Street View locations with snapped metadata', async () => {
  const candidates = [
    {
      placeId: 'ChIJ_seongsu_cafe_01',
      fullText: '성수동 카페거리',
      mainText: '성수동 카페거리',
      secondaryText: '서울 성동구',
      formattedAddress: '서울 성동구 성수동',
      lat: 37.5446,
      lng: 127.058,
      primaryType: 'cafe',
      types: ['cafe'],
      googleMapsUri: null,
    },
    {
      placeId: 'ChIJ_ifc_mall_indoor_02',
      fullText: 'IFC몰',
      mainText: 'IFC몰',
      secondaryText: '서울 영등포구',
      formattedAddress: '서울 영등포구 국제금융로 10',
      lat: 37.5252,
      lng: 126.9255,
      primaryType: 'shopping_mall',
      types: ['shopping_mall'],
      googleMapsUri: null,
    },
  ];

  const verified = await filterPlacesByEyeLevelStreetView(candidates, {
    onlySupported: true,
    probeFn: async (lat) =>
      lat > 37.54
        ? {
            available: true,
            panoId: 'rZ9KeTyhA11i0VppYNzsSg',
            snappedLat: 37.5447,
            snappedLng: 127.0581,
            copyright: '© 2026 Google',
            source: 'outdoor',
          }
        : {
            available: false,
            panoId: null,
            snappedLat: null,
            snappedLng: null,
            copyright: null,
            source: 'none',
          },
  });

  assert.equal(verified.totalChecked, 2);
  assert.equal(verified.filteredOutCount, 1);
  assert.equal(verified.places.length, 1);
  assert.equal(verified.places[0].placeId, 'ChIJ_seongsu_cafe_01');
  assert.equal(verified.places[0].streetViewAvailable, true);
  assert.equal(verified.places[0].streetViewPanoId, 'rZ9KeTyhA11i0VppYNzsSg');
  assert.equal(verified.places[0].streetViewLat, 37.5447);
});

test('computePlaceBackdropOptics aligns eye-level horizon by avatar height and scales edge-bleed across 3 blur steps', () => {
  assert.equal(STREET_VIEW_PORTRAIT_FOV, 16);
  assert.equal(STREET_VIEW_PORTRAIT_PITCH, -4);
  assert.ok(STREET_VIEW_LIVE_ZOOM >= 3.4);

  const sharp = computePlaceBackdropOptics({
    heightCm: 172,
    sourceMode: 'street_view',
    blurPx: 0,
  });
  const soft = computePlaceBackdropOptics({
    heightCm: 172,
    sourceMode: 'street_view',
    blurPx: 8,
  });
  const strong = computePlaceBackdropOptics({
    heightCm: 172,
    sourceMode: 'street_view',
    blurPx: 16,
  });

  // 3-step blur increases overscan edge-bleed scale monotonically and splits DoF naturally
  assert.equal(sharp.blurPx, 0);
  assert.equal(sharp.groundFocusBlurPx, 0);
  assert.equal(sharp.liveDofOverlayBlurPx, 0);
  assert.ok(soft.edgeBleedScale > sharp.edgeBleedScale);
  assert.ok(strong.edgeBleedScale > soft.edgeBleedScale);
  assert.ok(strong.groundFocusBlurPx > 0 && strong.groundFocusBlurPx < strong.blurPx);
  assert.ok(strong.liveDofOverlayBlurPx > soft.liveDofOverlayBlurPx);
  assert.equal(sharp.transformOrigin, '50% 34%');

  // Height-coupled eye-level perspective alignment
  const shorter = computePlaceBackdropOptics({
    heightCm: 155,
    sourceMode: 'street_view',
    blurPx: 8,
  });
  const taller = computePlaceBackdropOptics({
    heightCm: 192,
    sourceMode: 'street_view',
    blurPx: 8,
  });
  assert.ok(taller.objectPositionY > shorter.objectPositionY);
  assert.ok(taller.liveTopOffsetPct < shorter.liveTopOffsetPct);
});

test('resolveActivePlaceBackdropVisual fast-paths verified fallbackStreetViewPanoId to Static proxy immediately', () => {
  const loadingData = {
    placeId: null,
    placeName: '',
    lat: null,
    lng: null,
    photos: [],
    streetView: {
      available: false,
      panoId: null,
      copyright: null,
      date: null,
      reportProblemLink: null,
    },
    loading: true,
    error: null,
    quotaExceeded: false,
  };

  const fastPath = resolveActivePlaceBackdropVisual({
    pref: { enabled: true, sourceMode: 'street_view', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 90 },
    data: loadingData,
    fallbackLat: 37.5759,
    fallbackLng: 126.9768,
    fallbackPlaceName: '경복궁 광화문',
    fallbackStreetViewPanoId: 'gwanghwamun_verified_pano_01',
    fallbackStreetViewCopyright: '© 2026 Google',
    buildPhotoUrl: (n) => `/api/maps/place-photo?name=${encodeURIComponent(n)}`,
    buildStreetViewUrl: (p, h) => `/api/maps/streetview?panoId=${p}&heading=${h}`,
  });

  assert.equal(fastPath.active, true);
  assert.equal(fastPath.liveMapMode, null);
  assert.equal(
    fastPath.imageUrl,
    '/api/maps/streetview?panoId=gwanghwamun_verified_pano_01&heading=90'
  );
  assert.equal(fastPath.streetViewCopyright, '© 2026 Google');
  assert.match(String(fastPath.streetViewReportUrl), /panoid=gwanghwamun_verified_pano_01/);
});

test('classifyStreetViewPano and isOfficialGroundStreetViewMetadata distinguish ground streets from floating/UGC photospheres', () => {
  // Official Google connected ground-level Street View car/trekker pano
  assert.equal(
    classifyStreetViewPano({
      panoId: 'rZ9KeTyhA11i0VppYNzsSg',
      copyright: '© 2026 Google',
      linksCount: 2,
    }),
    'ground_street'
  );
  assert.equal(
    isOfficialGroundStreetViewMetadata('rZ9KeTyhA11i0VppYNzsSg', '© 2026 Google'),
    true
  );

  // User-uploaded photosphere ID prefixes (drone/rooftop/balcony)
  assert.equal(
    classifyStreetViewPano({
      panoId: 'CAoSLEFGMVFpcE9aY0Z1aHdqbWRpWTVyWUp6',
      copyright: '© 2026 Google',
      linksCount: 2,
    }),
    'user_photosphere'
  );
  assert.equal(
    isOfficialGroundStreetViewMetadata('CAoSLEFGMVFpcE9aY0Z1aHdqbWRpWTVyWUp6', '© 2026 Google'),
    false
  );
  assert.equal(
    classifyStreetViewPano({
      panoId: 'CIHM0ogKEICAgIDg57a3qwE',
      copyright: '© 2026 Google',
      linksCount: 1,
    }),
    'user_photosphere'
  );
  assert.equal(
    isOfficialGroundStreetViewMetadata('CIHM0ogKEICAgIDg57a3qwE', '© 2026 Google'),
    false
  );

  // Third-party copyright author or isolated 0-link photosphere
  assert.equal(
    classifyStreetViewPano({
      panoId: 'rZ9KeTyhA11i0VppYNzsSg',
      copyright: '© SD "SDKM" KIM',
      linksCount: 1,
    }),
    'user_photosphere'
  );
  assert.equal(
    isOfficialGroundStreetViewMetadata('rZ9KeTyhA11i0VppYNzsSg', '© SD "SDKM" KIM'),
    false
  );
  assert.equal(
    classifyStreetViewPano({
      panoId: 'rZ9KeTyhA11i0VppYNzsSg',
      copyright: '© 2026 Google',
      linksCount: 0,
    }),
    'user_photosphere'
  );

  // Empty panoId
  assert.equal(classifyStreetViewPano({ panoId: '', copyright: '© 2026 Google' }), 'none');
  assert.equal(isOfficialGroundStreetViewMetadata('', '© 2026 Google'), false);
});

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

test('resolvePlaceBackdropTarget prioritizes selectedPlace and handles missing weather coords cleanly', () => {
  const fromPlace = resolvePlaceBackdropTarget(
    {
      placeId: 'ChIJ_seongsu',
      name: '성수 카페거리',
      formattedAddress: '서울 성동구',
      lat: 37.5445,
      lng: 127.056,
      tpoCategory: 'cafe_casual',
      tpoLabelKo: '카페 · 데일리 외출',
      tpoLabelEn: 'Cafe · Casual Outing',
    },
    { latitude: 35.1796, longitude: 129.0756, cityName: '부산' }
  );
  assert.equal(fromPlace.placeId, 'ChIJ_seongsu');
  assert.equal(fromPlace.lat, 37.5445);
  assert.equal(fromPlace.lng, 127.056);
  assert.equal(fromPlace.query, '성수 카페거리');
  assert.equal(fromPlace.targetKey, 'ChIJ_seongsu|37.5445|127.056|성수 카페거리');

  const fromWeather = resolvePlaceBackdropTarget(null, {
    latitude: 37.5665,
    longitude: 126.978,
    cityName: '서울',
  });
  assert.equal(fromWeather.placeId, '');
  assert.equal(fromWeather.lat, 37.5665);
  assert.equal(fromWeather.lng, 126.978);
  assert.equal(fromWeather.query, '서울');

  const missingCoords = resolvePlaceBackdropTarget(null, { cityName: '서울' });
  assert.equal(missingCoords.lat, null);
  assert.equal(missingCoords.lng, null);
  assert.equal(missingCoords.targetKey, '|||서울');
});

test('applyCustomSpotToBackdropData and computeStudioActivePlaceBackdrop apply matching custom map pin and ignore stale target pins', () => {
  const target = resolvePlaceBackdropTarget(null, {
    latitude: 37.5759,
    longitude: 126.9768,
    cityName: '광화문',
  });
  const baseData = {
    ...EMPTY_PLACE_BACKDROP_DATA,
    placeName: '광화문',
    lat: 37.5759,
    lng: 126.9768,
    streetView: {
      available: true,
      panoId: 'server_verified_pano_1234',
      copyright: '© Google',
      date: '2026-05',
      reportProblemLink: null,
    },
  };
  const customSpot = {
    targetKey: target.targetKey,
    lat: 37.5761,
    lng: 126.9772,
    panoId: 'custom_pin_pano_98765432',
    copyright: '© 2026 Google',
    panoQuality: 'ground_street' as const,
  };

  const overridden = applyCustomSpotToBackdropData(baseData, customSpot);
  assert.notEqual(overridden, baseData);
  assert.equal(overridden.streetView.panoId, 'custom_pin_pano_98765432');
  assert.match(String(overridden.streetView.reportProblemLink), /panoid=custom_pin_pano_98765432/);

  const activeWithPin = computeStudioActivePlaceBackdrop({
    pref: { enabled: true, sourceMode: 'street_view', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 90 },
    data: baseData,
    target,
    selectedPlace: null,
    weatherCityName: '광화문',
    customSpot,
    liveSvUnavailableKey: '',
    liveSvBillingError: false,
    liveSvCopyright: null,
    failedBackdropUrls: new Set(),
    buildPhotoUrl: (n) => `/photo?n=${n}`,
    buildStreetViewUrl: (p, h) => `/sv?pano=${p}&h=${h}`,
  });
  assert.equal(activeWithPin.active, true);
  assert.equal(activeWithPin.hasCustomSpot, true);
  assert.equal(activeWithPin.lat, 37.5761);
  assert.equal(activeWithPin.lng, 126.9772);
  assert.equal(activeWithPin.streetViewPanoId, 'custom_pin_pano_98765432');
  assert.equal(activeWithPin.imageUrl, '/sv?pano=custom_pin_pano_98765432&h=90');

  const staleTarget = resolvePlaceBackdropTarget(null, {
    latitude: 35.1587,
    longitude: 129.1604,
    cityName: '해운대',
  });
  const activeWithStalePin = computeStudioActivePlaceBackdrop({
    pref: { enabled: true, sourceMode: 'street_view', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 0 },
    data: baseData,
    target: staleTarget,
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
  assert.equal(activeWithStalePin.active, true);
  assert.equal(activeWithStalePin.hasCustomSpot, false);
  assert.equal(activeWithStalePin.streetViewPanoId, 'server_verified_pano_1234');
});

test('computeStudioActivePlaceBackdrop safely degrades on broken image URL, live SV unavailable, or billing error', () => {
  const target = resolvePlaceBackdropTarget(null, {
    latitude: 37.5445,
    longitude: 127.056,
    cityName: '성수동',
  });
  const noPanoData = {
    ...EMPTY_PLACE_BACKDROP_DATA,
    placeName: '성수동',
    lat: 37.5445,
    lng: 127.056,
  };

  const unavailableRes = computeStudioActivePlaceBackdrop({
    pref: { enabled: true, sourceMode: 'street_view', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 0 },
    data: noPanoData,
    target,
    selectedPlace: null,
    weatherCityName: '성수동',
    customSpot: null,
    liveSvUnavailableKey: target.targetKey,
    liveSvBillingError: false,
    liveSvCopyright: null,
    failedBackdropUrls: new Set(),
    buildPhotoUrl: (n) => `/photo?n=${n}`,
    buildStreetViewUrl: (p, h) => `/sv?pano=${p}&h=${h}`,
  });
  assert.equal(unavailableRes.active, false);
  assert.equal(unavailableRes.imageUrl, null);
  assert.equal(unavailableRes.liveMapMode, null);
  assert.equal('hasCustomSpot' in unavailableRes, false);

  const billingRes = computeStudioActivePlaceBackdrop({
    pref: { enabled: true, sourceMode: 'street_view', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 0 },
    data: noPanoData,
    target,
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
  assert.equal(billingRes.active, false);
  assert.equal(billingRes.liveMapMode, null);

  const brokenPhotoData = {
    ...noPanoData,
    photos: [{ photoName: 'places/p1/photos/ph1', widthPx: 800, heightPx: 1000, authorAttributions: [] }],
  };
  const brokenRes = computeStudioActivePlaceBackdrop({
    pref: { enabled: true, sourceMode: 'place_photo', blurPx: 8, selectedPhotoIndex: 0, streetViewHeading: 0 },
    data: brokenPhotoData,
    target,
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
  assert.equal(brokenRes.active, false);
  assert.equal(brokenRes.imageUrl, null);
  assert.equal(brokenRes.liveMapMode, null);
});

test('buildVerifiedDestinationTpoPlace rejects invalid candidates and builds TPO-enriched SelectedTpoPlace', () => {
  assert.equal(buildVerifiedDestinationTpoPlace(null), null);
  assert.equal(buildVerifiedDestinationTpoPlace({ placeId: '', lat: 37.5, lng: 127.0 }), null);
  assert.equal(buildVerifiedDestinationTpoPlace({ placeId: 'p1', lat: null, lng: 127.0 }), null);

  const cafe = buildVerifiedDestinationTpoPlace({
    placeId: 'ChIJ_seongsu_cafe',
    mainText: '성수 블루보틀',
    formattedAddress: '서울 성동구 아차산로 7',
    lat: 37.5479,
    lng: 127.0445,
    primaryType: 'cafe',
    types: ['cafe', 'coffee_shop'],
    streetViewPanoId: 'verified_seongsu_pano',
    streetViewLat: 37.548,
    streetViewLng: 127.0446,
    streetViewCopyright: '© 2026 Google',
  });
  assert.ok(cafe);
  assert.equal(cafe.name, '성수 블루보틀');
  assert.equal(cafe.tpoCategory, 'cafe_casual');
  assert.equal(cafe.streetViewLat, 37.548);
  assert.equal(cafe.streetViewLng, 127.0446);

  const office = buildVerifiedDestinationTpoPlace({
    placeId: 'ChIJ_yeouido_ifc',
    fullText: '여의도 IFC 타워',
    secondaryText: '서울 영등포구',
    lat: 37.5252,
    lng: 126.9255,
    primaryType: 'corporate_office',
  });
  assert.ok(office);
  assert.equal(office.tpoCategory, 'office');
  assert.equal(office.streetViewLat, 37.5252);
  assert.equal(office.streetViewLng, 126.9255);
  assert.equal(office.streetViewCopyright, '© Google');
});

test('collectBackdropPreloadUrls preloads sibling Street View headings and cyclic next Place Photo only when imageUrl is active', () => {
  const disabled = collectBackdropPreloadUrls({
    enabled: false,
    activeBackdrop: {
      active: true,
      imageUrl: '/sv?pano=p1&h=90',
      sourceMode: 'street_view',
      streetViewPanoId: 'p1',
      streetViewHeading: 90,
      photoIndex: 0,
    },
    photos: [],
  });
  assert.deepEqual(disabled, []);

  const liveMapNoImage = collectBackdropPreloadUrls({
    enabled: true,
    activeBackdrop: {
      active: true,
      imageUrl: null,
      sourceMode: 'street_view',
      streetViewPanoId: 'p1',
      streetViewHeading: 90,
      photoIndex: 0,
    },
    photos: [],
  });
  assert.deepEqual(liveMapNoImage, []);

  const siblingHeadings = collectBackdropPreloadUrls({
    enabled: true,
    activeBackdrop: {
      active: true,
      imageUrl: '/sv?pano=p1&h=90',
      sourceMode: 'street_view',
      streetViewPanoId: 'p1',
      streetViewHeading: 90,
      photoIndex: 0,
    },
    photos: [],
    buildStreetViewUrl: (p, h) => `/sv?pano=${p}&h=${h}`,
  });
  assert.deepEqual(siblingHeadings, [
    '/sv?pano=p1&h=0',
    '/sv?pano=p1&h=180',
    '/sv?pano=p1&h=270',
  ]);

  const cyclicPhoto = collectBackdropPreloadUrls({
    enabled: true,
    activeBackdrop: {
      active: true,
      imageUrl: '/photo?n=p2',
      sourceMode: 'place_photo',
      streetViewPanoId: null,
      streetViewHeading: 0,
      photoIndex: 2,
    },
    photos: [
      { photoName: 'p0', widthPx: 800, heightPx: 1000, authorAttributions: [] },
      { photoName: 'p1', widthPx: 800, heightPx: 1000, authorAttributions: [] },
      { photoName: 'p2', widthPx: 800, heightPx: 1000, authorAttributions: [] },
    ],
    buildPhotoUrl: (n) => `/photo?n=${n}`,
  });
  assert.deepEqual(cyclicPhoto, ['/photo?n=p0']);
});

test('formatPlaceBackdropLoadError and OutfitStudioView wiring keep place backdrop hook isolated and clean dead place-search leftovers', () => {
  const quotaKo = formatPlaceBackdropLoadError(new Error('QUOTA_EXCEEDED'), 'ko');
  assert.equal(quotaKo.quotaExceeded, true);
  assert.match(quotaKo.error, /할당량 한도/);

  const genericEn = formatPlaceBackdropLoadError(new Error('network_down'), 'en');
  assert.equal(genericEn.quotaExceeded, false);
  assert.match(genericEn.error, /Unable to load place backdrop/);

  const hookSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/studio/useStudioPlaceBackdrop.ts'),
    'utf8'
  );
  const studioSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/OutfitStudioView.jsx'),
    'utf8'
  );

  assert.ok(hookSrc.split('\n').length < 800, 'useStudioPlaceBackdrop.ts must stay <800 lines');
  assert.doesNotMatch(hookSrc, /from\s+['"]three(?:\/|['"])/);
  assert.doesNotMatch(hookSrc, /^import\s+(?!type\b).*\.tsx['"];/m);
  assert.match(hookSrc, /export function useStudioPlaceBackdrop/);

  assert.match(
    studioSrc,
    /import\s*\{\s*useStudioPlaceBackdrop\s*\}\s*from\s*'\.\/studio\/useStudioPlaceBackdrop\.ts';/
  );
  assert.match(
    studioSrc,
    /import\s*\{\s*notifyGmpQuotaExceeded\s*\}\s*from\s*'\.\.\/services\/mapsClientService\.ts';/
  );
  assert.doesNotMatch(studioSrc, /from\s*'\.\.\/services\/placeBackdropStore\.ts'/);
  assert.doesNotMatch(studioSrc, /from\s*'\.\.\/utils\/placeBackdropOptics\.ts'/);
  assert.doesNotMatch(studioSrc, /from\s*'\.\.\/services\/streetViewProbeService\.ts'/);
  for (const deadSymbol of [
    'runDestinationPlaceSearch',
    'handlePlaceQueryChange',
    'handleToggleStreetViewOnlySearch',
    'handlePickDestinationPlace',
    'handleClearSelectedPlace',
    'handleSelectCity',
    'handleUseGpsLocation',
    'locatingGps',
  ]) {
    assert.doesNotMatch(
      studioSrc,
      new RegExp(`\\b${deadSymbol}\\b`),
      `expected dead symbol ${deadSymbol} to be removed from OutfitStudioView.jsx`
    );
  }
});

test('fetchGoogleMapsBrowserKey scopes key cache by auth state, reloads on sign-in, and skips caching errors', async () => {
  const prevFetch = globalThis.fetch;
  const prevLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockLocalStorage,
    configurable: true,
    writable: true,
  });

  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let nextStatus = 200;
  let nextBody: Record<string, unknown> = { configured: false, apiKey: null };

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify(nextBody), {
      status: nextStatus,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    resetGoogleMapsBrowserKeyCache();

    // 1. Visitor receives null without Authorization header
    assert.equal(getGoogleMapsAuthScope(), 'visitor');
    assert.equal(await fetchGoogleMapsBrowserKey(), null);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init?.credentials, 'same-origin');
    const visitorHeaders = (calls[0].init?.headers || {}) as Record<string, string>;
    assert.equal(visitorHeaders.Authorization, undefined);

    // 2. Sign-in invalidates visitor scope immediately and sends Bearer token
    store.set('ainventory_auth_token', 'member-tok-1');
    nextStatus = 200;
    nextBody = { configured: true, apiKey: 'test-member-maps-key' };
    assert.equal(getGoogleMapsAuthScope(), 'bearer:member-tok-1');
    assert.equal(await fetchGoogleMapsBrowserKey(), 'test-member-maps-key');
    assert.equal(calls.length, 2);
    const memberHeaders = (calls[1].init?.headers || {}) as Record<string, string>;
    assert.equal(memberHeaders.Authorization, 'Bearer member-tok-1');

    // 3. Cached for the same signed-in scope
    assert.equal(await fetchGoogleMapsBrowserKey(), 'test-member-maps-key');
    assert.equal(calls.length, 2);

    // 4. Sign-out drops the member key immediately
    store.delete('ainventory_auth_token');
    nextBody = { configured: false, apiKey: null };
    assert.equal(getGoogleMapsAuthScope(), 'visitor');
    assert.equal(await fetchGoogleMapsBrowserKey(), null);
    assert.equal(calls.length, 3);

    // 5. Demo mode sends X-Demo-Mode: sample
    store.set('ainventory_sample_demo_mode', '1');
    assert.equal(getGoogleMapsAuthScope(), 'demo');
    assert.equal(await fetchGoogleMapsBrowserKey(), null);
    const demoHeaders = (calls[3].init?.headers || {}) as Record<string, string>;
    assert.equal(demoHeaders['X-Demo-Mode'], 'sample');

    // 6. Non-OK responses are not cached as null
    store.delete('ainventory_sample_demo_mode');
    store.set('ainventory_auth_token', 'member-tok-retry');
    nextStatus = 500;
    nextBody = { error: 'temporary' };
    assert.equal(await fetchGoogleMapsBrowserKey(), null);
    assert.equal(calls.length, 5);
    nextStatus = 200;
    nextBody = { configured: true, apiKey: 'recovered-key' };
    assert.equal(await fetchGoogleMapsBrowserKey(), 'recovered-key');
    assert.equal(calls.length, 6);
  } finally {
    resetGoogleMapsBrowserKeyCache();
    globalThis.fetch = prevFetch;
    if (prevLocalStorageDesc) {
      Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDesc);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  }
});

test('fetchGoogleMapsBrowserKey never bypasses /maps/config with VITE key and times out after 10 seconds', async () => {
  const clientSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/services/mapsClientService.ts'),
    'utf8'
  );
  assert.doesNotMatch(clientSrc, /VITE_GOOGLE_MAPS_API_KEY/);

  const prevFetch = globalThis.fetch;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  const capturedTimers: Array<{ fn: () => void; ms: number | undefined }> = [];
  const capturedSignals: Array<AbortSignal | undefined> = [];
  let clearedCount = 0;

  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    capturedTimers.push({ fn, ms });
    return 12345 as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
    if (id === (12345 as unknown as ReturnType<typeof setTimeout>)) {
      clearedCount += 1;
    }
  }) as typeof clearTimeout;

  let fetchCount = 0;
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
    fetchCount += 1;
    capturedSignals.push(init?.signal as AbortSignal | undefined);
    if (fetchCount === 1) {
      // Simulate a /maps/config request that never answers (even ignoring AbortSignal)
      return new Promise<Response>(() => {});
    }
    return Promise.resolve(
      new Response(JSON.stringify({ configured: false, apiKey: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
  }) as typeof fetch;

  try {
    resetGoogleMapsBrowserKeyCache();
    const pending = fetchGoogleMapsBrowserKey();
    assert.equal(capturedTimers.length, 1);
    assert.equal(capturedTimers[0].ms, 10_000);
    capturedTimers[0].fn();
    assert.equal(await pending, null);
    assert.equal(capturedSignals[0]?.aborted, true);
    assert.equal(clearedCount, 1);

    // Timeout must not be cached as null, so a later call retries cleanly
    assert.equal(await fetchGoogleMapsBrowserKey(), null);
    assert.equal(fetchCount, 2);
  } finally {
    resetGoogleMapsBrowserKeyCache();
    globalThis.fetch = prevFetch;
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  }
});

/**
 * server/routes/mapsRoutes.js
 * ---------------------------------------------------------------------------
 * Read-only Google Maps Platform server proxies (paid upstream, rate-limited).
 *
 * Extracted verbatim from `server/api.js#createApiRouter` (refactor/api-domain-routers)
 * with zero API behavior change: identical paths, middleware order, and response
 * schemas. The register call stays at the exact original position inside
 * createApiRouter, so global guards mounted earlier there (e.g. `router.use(requireAuth)`)
 * still run first. Closure/module helpers are injected through `deps`.
 * CBT autonomous runner policy: BLOCKED from autonomous edits (scripts/cbt-approved-dev-runner.mjs).
 */

import db from '../db.js';
import {
  fetchPlaceBackdropBundle,
  proxyPlacePhotoMedia,
  proxyStreetViewImage,
} from '../mapsBackdropService.js';
import {
  autocompletePlaces,
  getPlaceDetails,
  getServerGoogleMapsApiKey,
  searchNearbyCareShops,
  searchPlacesWithLocation,
} from '../mapsProxyService.js';
import { SITE_DEMO_ROLE_CODE, getUserRbacContext, hasPermission } from '../rbac.js';
import { sessionTokenLookupKeys } from '../sessionTokenStore.js';

function getMapsAuthToken(req) {
  const authHeader = req?.headers?.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookieHeader = req?.headers?.cookie || '';
  const match = cookieHeader.match(/(?:^|;\s*)ainventory_token=([^;]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerMapsRoutes(router, deps) {
  const {
    blockIfSessionLacksPermission,
    checkRateLimit,
  } = deps;

  // Browser Maps key is returned only to signed-in non-demo members with maps:proxy permission.
  router.get('/maps/config', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const rate = checkRateLimit(`maps:config:${req.ip || 'local'}`, 90);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '지도 설정 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
      });
    }
    const isDemoMode = req.headers?.['x-demo-mode'] === 'sample';
    const token = isDemoMode ? null : getMapsAuthToken(req);
    if (!token) {
      return res.json({ configured: false, apiKey: null });
    }
    try {
      const session = await db
        .prepare(
          `SELECT s.expires_at, u.id, u.username, u.role
           FROM sessions s
           JOIN users u ON u.id = s.user_id
           WHERE s.token IN (?, ?)`
        )
        .get(...sessionTokenLookupKeys(token));
      if (!session || new Date(session.expires_at) < new Date()) {
        return res.json({ configured: false, apiKey: null });
      }
      if (
        String(session.username || '').toLowerCase() === 'site_demo' ||
        session.role === SITE_DEMO_ROLE_CODE
      ) {
        return res.json({ configured: false, apiKey: null });
      }
      const rbac = await getUserRbacContext(db, session);
      if (
        rbac.roleCode === SITE_DEMO_ROLE_CODE ||
        !hasPermission(rbac.permissions, 'maps:proxy')
      ) {
        return res.json({ configured: false, apiKey: null });
      }
    } catch (err) {
      console.error('[RBAC] Permission lookup failed in maps config:', err?.message || err);
      return res.status(503).json({
        error: '권한 확인 중 일시적인 오류가 발생했습니다.',
        code: 'RBAC_UNAVAILABLE',
      });
    }
    const apiKey = getServerGoogleMapsApiKey();
    return res.json({
      configured: Boolean(apiKey),
      apiKey: apiKey || null,
    });
  });

  const guardMapsProxy = blockIfSessionLacksPermission(
    'maps:proxy',
    '사이트 데모 권한에서는 지도·장소 배경 API를 사용할 수 없습니다.',
    'SITE_DEMO_MAPS_BLOCKED'
  );

  router.post('/maps/autocomplete', guardMapsProxy, async (req, res) => {
    const rate = checkRateLimit(`maps:ac:${req.ip || 'local'}`, 90);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '장소 검색 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
      });
    }
    try {
      const { input, sessionToken, languageCode, regionCode, lat, lng } = req.body || {};
      const result = await autocompletePlaces({
        input,
        sessionToken,
        languageCode,
        regionCode,
        lat,
        lng,
      });
      res.json(result);
    } catch (err) {
      const status = Number(err?.status) || 502;
      res.status(status).json({
        error: String(err?.message || '장소 자동완성 요청에 실패했습니다.'),
        code: String(err?.code || 'MAPS_AUTOCOMPLETE_ERROR'),
      });
    }
  });

  router.post('/maps/search-places', guardMapsProxy, async (req, res) => {
    const rate = checkRateLimit(`maps:search:${req.ip || 'local'}`, 90);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '장소 검색 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
      });
    }
    try {
      const { input, languageCode, regionCode, lat, lng } = req.body || {};
      const result = await searchPlacesWithLocation({
        input,
        languageCode,
        regionCode,
        lat,
        lng,
      });
      res.json(result);
    } catch (err) {
      const status = Number(err?.status) || 502;
      res.status(status).json({
        error: String(err?.message || '거리뷰 지원 장소 검색에 실패했습니다.'),
        code: String(err?.code || 'MAPS_SEARCH_PLACES_ERROR'),
      });
    }
  });

  router.get('/maps/place/:placeId', guardMapsProxy, async (req, res) => {
    const rate = checkRateLimit(`maps:place:${req.ip || 'local'}`, 90);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '장소 조회 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
      });
    }
    try {
      const result = await getPlaceDetails({
        placeId: req.params.placeId,
        sessionToken: typeof req.query.sessionToken === 'string' ? req.query.sessionToken : '',
        languageCode: typeof req.query.languageCode === 'string' ? req.query.languageCode : 'ko',
      });
      res.json(result);
    } catch (err) {
      const status = Number(err?.status) || 502;
      res.status(status).json({
        error: String(err?.message || '장소 상세 정보를 불러오지 못했습니다.'),
        code: String(err?.code || 'MAPS_PLACE_DETAILS_ERROR'),
      });
    }
  });

  router.post('/maps/nearby-care', guardMapsProxy, async (req, res) => {
    const rate = checkRateLimit(`maps:care:${req.ip || 'local'}`, 60);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '주변 검색 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
      });
    }
    try {
      const { lat, lng, serviceType, languageCode, regionCode, radiusMeters } = req.body || {};
      const result = await searchNearbyCareShops({
        lat,
        lng,
        serviceType,
        languageCode,
        regionCode,
        radiusMeters,
      });
      res.json(result);
    } catch (err) {
      const status = Number(err?.status) || 502;
      res.status(status).json({
        error: String(err?.message || '주변 세탁·수선소 검색에 실패했습니다.'),
        code: String(err?.code || 'MAPS_NEARBY_CARE_ERROR'),
      });
    }
  });

  // Google Maps Platform Place Photos (New) + Street View Static API Backdrop Proxy
  router.get('/maps/place-backdrop', guardMapsProxy, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const rate = checkRateLimit(`maps:backdrop:${req.ip || 'local'}`, 90);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '장소 배경 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
      });
    }
    try {
      const result = await fetchPlaceBackdropBundle({
        placeId: typeof req.query.placeId === 'string' ? req.query.placeId : '',
        lat: req.query.lat !== undefined ? Number(req.query.lat) : null,
        lng: req.query.lng !== undefined ? Number(req.query.lng) : null,
        query: typeof req.query.query === 'string' ? req.query.query : '',
        languageCode: typeof req.query.languageCode === 'string' ? req.query.languageCode : 'ko',
      });
      res.json(result);
    } catch (err) {
      const status = Number(err?.status) || 502;
      res.status(status).json({
        error: String(err?.message || '장소 배경 정보를 불러오지 못했습니다.'),
        code: String(err?.code || 'MAPS_BACKDROP_ERROR'),
      });
    }
  });

  router.get('/maps/place-photo', guardMapsProxy, async (req, res) => {
    const rate = checkRateLimit(`maps:photo:${req.ip || 'local'}`, 120);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '장소 사진 요청이 너무 많습니다.',
        code: 'RATE_LIMITED',
      });
    }
    try {
      const { buffer, contentType } = await proxyPlacePhotoMedia({
        photoName: typeof req.query.name === 'string' ? req.query.name : '',
        maxWidthPx: req.query.maxWidthPx !== undefined ? Number(req.query.maxWidthPx) : 960,
        maxHeightPx: req.query.maxHeightPx !== undefined ? Number(req.query.maxHeightPx) : 1280,
      });
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buffer);
    } catch (err) {
      const status = Number(err?.status) || 502;
      res.status(status).json({
        error: String(err?.message || '장소 사진을 불러오지 못했습니다.'),
        code: String(err?.code || 'MAPS_PLACE_PHOTO_ERROR'),
      });
    }
  });

  router.get('/maps/streetview', guardMapsProxy, async (req, res) => {
    const rate = checkRateLimit(`maps:sv:${req.ip || 'local'}`, 120);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '거리뷰 요청이 너무 많습니다.',
        code: 'RATE_LIMITED',
      });
    }
    try {
      const { buffer, contentType } = await proxyStreetViewImage({
        panoId: typeof req.query.panoId === 'string' ? req.query.panoId : '',
        heading: req.query.heading !== undefined ? Number(req.query.heading) : 0,
        pitch: req.query.pitch !== undefined ? Number(req.query.pitch) : -4,
        fov: req.query.fov !== undefined ? Number(req.query.fov) : 16,
        width: req.query.width !== undefined ? Number(req.query.width) : 480,
        height: req.query.height !== undefined ? Number(req.query.height) : 640,
      });
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buffer);
    } catch (err) {
      const status = Number(err?.status) || 502;
      res.status(status).json({
        error: String(err?.message || '거리뷰 이미지를 불러오지 못했습니다.'),
        code: String(err?.code || 'MAPS_STREETVIEW_ERROR'),
      });
    }
  });
}

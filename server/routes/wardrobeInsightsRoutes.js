/**
 * server/routes/wardrobeInsightsRoutes.js
 * ---------------------------------------------------------------------------
 * Weather AI styling recommendations and wardrobe CPW analytics endpoints.
 *
 * Extracted from `server/api.js#createApiRouter` (Wave 1) with:
 * - Requester body profile isolation on shared closets (H-05)
 * - Granular RBAC guards `outfit:read` and `stats:read` (M-03)
 * - Null-prototype safe distribution aggregation (M-12)
 * Mounted in-place after `router.use(requireAuth)` with zero reverse imports.
 */

import db, {
  ensureLuxuryStreetSeeds,
  ensureNewSubcategoryMaterialSeeds,
  ensureUnderwearAndSocksSeeds,
} from '../db.js';
import { decryptUserOpenRouterKey } from '../aiCredentialService.js';
import { hasLiveAiProcessingConsent } from '../aiProcessingConsent.js';
import { isWishlistClosetKey } from '../closetService.js';
import {
  curateDailyOutfitsWithDirector,
  getPreviousDayCachedItemIds,
  normalizeTpoCategory,
} from '../dailyOutfitDirectorService.js';
import {
  assembleWeatherRecommendationsResponse,
  buildWeatherRecommendations,
  fetchTomorrowWeather,
  prepareWeatherRecommendationPlan,
} from '../engine.js';
import { averageCostPerWear } from '../../src/shared/costPerWear.js';
import { filterActiveClosetGarments } from '../../src/shared/garmentStatus.js';
import { shiftIsoDate } from '../../src/shared/outfitStylingEngine.js';
import { hasPremiumFeatureAccess } from '../../src/shared/premiumFeatures.js';
import {
  computeDaysUnworn,
  selectSleepingGarments,
} from '../../src/shared/wardrobeSleeperMetrics.js';

async function ensureDemoClosetSeeds(closetOwner) {
  if (closetOwner !== 'sample' && closetOwner !== 'husband' && closetOwner !== 'wife') {
    return;
  }
  await ensureNewSubcategoryMaterialSeeds(closetOwner);
  await ensureLuxuryStreetSeeds(closetOwner);
  await ensureUnderwearAndSocksSeeds(closetOwner);
}

function resolveRequesterStylingProfile(req, query) {
  const { personal_color, skin_tone_hex, gender } = query;
  return {
    ...(req.userRow || {}),
    ...(personal_color ? { personal_color: String(personal_color) } : {}),
    ...(skin_tone_hex ? { skin_tone_hex: String(skin_tone_hex) } : {}),
    ...(gender ? { gender: String(gender) } : {}),
  };
}

function parseWeatherRequestParams(req, authz) {
  const query = req.query || {};
  const closetOwner = authz.primaryCloset;
  const resolvedDayTarget = String(query.day_target || 'today') === 'tomorrow' ? 'tomorrow' : 'today';
  const weatherOnlyFlag = String(query.weather_only || '').trim().toLowerCase();
  const isWeatherOnly = weatherOnlyFlag === '1' || weatherOnlyFlag === 'true';
  const customCoords =
    query.lat !== undefined && query.lon !== undefined
      ? { lat: Number(query.lat), lon: Number(query.lon), label: query.location_label || '현재 위치' }
      : null;

  return {
    query,
    city: String(query.city || 'seoul'),
    scenario: String(query.scenario || 'live'),
    resolvedDayTarget,
    isWeatherOnly,
    closetOwner,
    isSampleCloset: Boolean(req.isSampleDemo || closetOwner === 'sample'),
    isPremiumAccess: Boolean(req.isSampleDemo || hasPremiumFeatureAccess(req.user)),
    isUnauthOrDemoSession: Boolean(req.isSampleDemo || req.user?.isSiteDemo || !req.user),
    tpoCategory: normalizeTpoCategory(query.tpo_category),
    customCoords,
  };
}

async function loadWeatherCooldownHistory(closetOwner, targetDateStr) {
  const cutoffDateStr = targetDateStr ? shiftIsoDate(targetDateStr, -7) : null;
  const recentLogs = cutoffDateStr
    ? await db
        .prepare(
          "SELECT * FROM wear_logs WHERE closet_owner = ? AND status IN ('worn', 'planned') AND worn_date >= ? ORDER BY worn_date DESC, id DESC LIMIT 20"
        )
        .all(closetOwner, cutoffDateStr)
    : await db
        .prepare(
          "SELECT * FROM wear_logs WHERE closet_owner = ? AND status IN ('worn', 'planned') ORDER BY worn_date DESC, id DESC LIMIT 10"
        )
        .all(closetOwner);

  const prevDateStr = targetDateStr ? shiftIsoDate(targetDateStr, -1) : null;
  const hasD1WearLog = Boolean(
    prevDateStr &&
      recentLogs.some((log) => String(log?.worn_date || '').slice(0, 10) === prevDateStr)
  );
  const previousDayCachedIds =
    !hasD1WearLog && prevDateStr
      ? await getPreviousDayCachedItemIds(db, closetOwner, prevDateStr)
      : [];

  return { recentLogs, previousDayCachedIds };
}

async function curateWeatherPlanWithDirector(req, ctx, plan, garments, weather, deps) {
  const hasAiConsent = ctx.isUnauthOrDemoSession
    ? true
    : await hasLiveAiProcessingConsent(db, req.user?.id);
  let hasOpenRouterKey = false;
  if (!ctx.isUnauthOrDemoSession && !hasAiConsent && Number(req.user?.id) > 0) {
    try {
      const cred = await decryptUserOpenRouterKey(db, Number(req.user.id));
      hasOpenRouterKey = Boolean(cred?.apiKey);
    } catch {
      hasOpenRouterKey = false;
    }
  }
  const directorRateBucket = req.user?.id
    ? `director_live:u:${req.user.id}`
    : `director_live:ip:${req.ip || 'local'}`;
  const directorRate =
    hasAiConsent || hasOpenRouterKey
      ? await deps.checkDistributedRateLimit(directorRateBucket, 20, 60_000)
      : null;

  return curateDailyOutfitsWithDirector({
    db,
    userId: req.user?.id ?? null,
    closetOwner: ctx.closetOwner,
    targetDate: plan.targetDateStr,
    dayTarget: ctx.resolvedDayTarget,
    look1Style: plan.look1StyleKey,
    look2Style: plan.look2StyleKey,
    look1Candidates: plan.look1Candidates,
    look2Candidates: plan.look2Candidates,
    weatherCtx: plan.weatherCtx,
    tpoCategory: plan.tpoCategory,
    locationLabel: ctx.query.location_label ? String(ctx.query.location_label) : weather.cityName,
    personalColorKey: plan.personalColorKey,
    personalColorLabel: plan.pcDisplayLabel,
    // The body-shape label is body data: send it only with live AI-processing consent
    // (sample/demo sessions use the fixed sample body and are not gated).
    bodyShapeShort: hasAiConsent ? plan.bodyMetrics?.shapeShortKo || '' : '',
    garments,
    previousDayIds: Array.from(plan.cooldownCtx.hardPreviousDayIds),
    isSampleDemo: ctx.isUnauthOrDemoSession,
    enforceAiConsent: !ctx.isUnauthOrDemoSession,
    allowLiveLlm: Boolean((hasAiConsent || hasOpenRouterKey) && directorRate?.allowed),
  });
}

function buildWeatherStyleOptions(ctx, requesterProfile) {
  return {
    look1Style: ctx.query.look1_style ? String(ctx.query.look1_style) : undefined,
    look2Style: ctx.query.look2_style ? String(ctx.query.look2_style) : undefined,
    closetOwner: ctx.closetOwner,
    tpoCategory: ctx.tpoCategory,
    isPremium: ctx.isPremiumAccess,
    gender: requesterProfile?.gender ? String(requesterProfile.gender) : undefined,
  };
}

const MAX_WEATHER_EXCLUDE_IDS = 200;

/**
 * Parses a comma-separated `exclude_ids` query param into at most 200 unique
 * safe positive integer garment IDs, ignoring invalid entries.
 *
 * @param {unknown} raw
 * @returns {Set<number>}
 */
export function parseExcludeIdsQuery(raw) {
  /** @type {Set<number>} */
  const ids = new Set();
  const rawText = Array.isArray(raw)
    ? raw.filter((v) => typeof v === 'string').join(',')
    : typeof raw === 'string'
      ? raw
      : '';
  if (!rawText) return ids;
  for (const part of rawText.split(',')) {
    const trimmed = part.trim();
    if (!/^\d+$/.test(trimmed)) continue;
    const id = Number(trimmed);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    ids.add(id);
    if (ids.size >= MAX_WEATHER_EXCLUDE_IDS) break;
  }
  return ids;
}

async function loadExcludedGarmentIdsForWeather(ctx) {
  const excludedIds = parseExcludeIdsQuery(ctx.query?.exclude_ids);
  if (ctx.isSampleCloset || ctx.isUnauthOrDemoSession) {
    return { excludedIds, basketIds: null };
  }
  /** @type {Set<number>} */
  const basketIds = new Set();
  try {
    const laundryRows = await db
      .prepare('SELECT garment_id FROM laundry_basket_items WHERE closet_owner = ? AND in_basket = 1')
      .all(ctx.closetOwner);
    for (const row of laundryRows || []) {
      const id = Number(row?.garment_id);
      if (Number.isSafeInteger(id) && id > 0) {
        excludedIds.add(id);
        basketIds.add(id);
      }
    }
  } catch (err) {
    // Only an older database without the table counts as "no basket". After any other failure the
    // basket is unknown, and the caller holds the suggestions back.
    const dbError = /** @type {{ code?: unknown, message?: unknown } | null} */ (err);
    const isMissingTable =
      String(dbError?.code || '') === '42P01' ||
      /no such table/i.test(String(dbError?.message || ''));
    if (!isMissingTable) {
      console.warn('[Weather] Laundry basket could not be read:', String(dbError?.code || 'error'));
      return null;
    }
  }
  return { excludedIds, basketIds };
}

async function buildPopulatedWeatherRecommendations(req, ctx, weather, garments, requesterProfile, baseStyleOptions, deps) {
  const excluded = await loadExcludedGarmentIdsForWeather(ctx);
  if (!excluded) {
    return {
      weather,
      recommendations: [],
      laundryBasketUnavailable: true,
      laundryExcludedCount: 0,
      isClosetEmpty: false,
      isSampleDemo: ctx.isSampleCloset,
      isPremiumAccess: ctx.isPremiumAccess,
    };
  }
  const { excludedIds, basketIds } = excluded;
  const laundryExcludedCount =
    excludedIds.size > 0
      ? garments.filter((g) => g && (!g.status || g.status === 'active') && excludedIds.has(Number(g.id)))
          .length
      : 0;
  const recommendableGarments =
    excludedIds.size > 0
      ? garments.filter((g) => !excludedIds.has(Number(g?.id)))
      : garments;
  const { recentLogs, previousDayCachedIds } = await loadWeatherCooldownHistory(
    ctx.closetOwner,
    weather?.date || null
  );
  const plan = prepareWeatherRecommendationPlan(
    weather,
    recommendableGarments,
    recentLogs,
    requesterProfile,
    {
      ...baseStyleOptions,
      previousDayItemIds: previousDayCachedIds,
      excludeGarmentIds: excludedIds,
    }
  );
  const directorOut = await curateWeatherPlanWithDirector(
    req,
    ctx,
    plan,
    recommendableGarments,
    weather,
    deps
  );
  const result = assembleWeatherRecommendationsResponse(plan, weather, requesterProfile, directorOut);
  const aiSkippedReason = directorOut?.directorMeta?.aiSkippedReason || null;
  return {
    ...result,
    ...(aiSkippedReason ? { aiSkippedReason } : {}),
    laundryExcludedCount,
    // The saved basket of this closet, so a device that still holds an older copy can catch up.
    ...(basketIds
      ? {
          laundryBasketIds: garments
            .map((g) => Number(g?.id))
            .filter((id) => basketIds.has(id))
            .sort((a, b) => a - b),
        }
      : {}),
    isClosetEmpty: false,
    isSampleDemo: ctx.isSampleCloset,
    isPremiumAccess: ctx.isPremiumAccess,
  };
}

async function handleWeatherRecommendations(req, res, deps) {
  const authz = deps.resolveAuthorizedClosets(req, req.query.closet, { mode: 'read' });
  if (!authz.ok) return res.status(authz.status).json({ error: authz.error });

  const ctx = parseWeatherRequestParams(req, authz);
  const weather = await fetchTomorrowWeather(
    ctx.city,
    ctx.scenario,
    ctx.customCoords,
    ctx.resolvedDayTarget
  );
  if (ctx.isWeatherOnly) {
    return res.json({
      weather,
      weatherOnly: true,
      isSampleDemo: ctx.isSampleCloset,
      isPremiumAccess: ctx.isPremiumAccess,
      recommendations: [],
    });
  }

  await ensureDemoClosetSeeds(ctx.closetOwner);
  const garments = (
    await db.prepare('SELECT * FROM garments WHERE closet_owner = ?').all(ctx.closetOwner)
  ).map(deps.parseGarmentRow);
  const requesterProfile = resolveRequesterStylingProfile(req, ctx.query);
  const baseStyleOptions = buildWeatherStyleOptions(ctx, requesterProfile);

  if (garments.length === 0) {
    const emptyResult = buildWeatherRecommendations(weather, [], [], requesterProfile, baseStyleOptions);
    return res.json({
      ...emptyResult,
      laundryExcludedCount: 0,
      isClosetEmpty: true,
      isSampleDemo: ctx.isSampleCloset,
      isPremiumAccess: ctx.isPremiumAccess,
      recommendations: [],
    });
  }

  if (!ctx.isUnauthOrDemoSession) {
    res.setHeader('Cache-Control', 'private, no-store');
  }
  return res.json(
    await buildPopulatedWeatherRecommendations(
      req, ctx, weather, garments, requesterProfile, baseStyleOptions, deps
    )
  );
}

function aggregateWardrobeDistributions(garments) {
  const totalItems = garments.length;
  const categoryDist = Object.create(null);
  const colorDist = Object.create(null);

  for (const g of garments) {
    const catKey = String(g.category || 'unknown');
    const colorKey = String(g.color_name || '기타');
    categoryDist[catKey] = (categoryDist[catKey] || 0) + 1;
    if (!colorDist[colorKey]) {
      colorDist[colorKey] = { count: 0, hex: g.color_hex };
    }
    colorDist[colorKey].count += 1;
  }

  const sortedColors = Object.entries(colorDist)
    .map(([name, info]) => ({
      name,
      count: info.count,
      hex: info.hex,
      sharePct: totalItems > 0 ? Math.round((info.count / totalItems) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const sortedCategories = Object.entries(categoryDist)
    .map(([category, count]) => ({
      category,
      count,
      sharePct: totalItems > 0 ? Math.round((count / totalItems) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  return { categoryDist, sortedCategories, sortedColors };
}

function computeWardrobeRankings(garments) {
  const nowMs = Date.now();
  // 미착용 일수는 마지막 착용일 또는 등록일 기준으로 계산하고 45일 이상만 추립니다.
  const withDaysSinceWorn = garments.map((g) => ({
    ...g,
    daysUnworn: computeDaysUnworn(g, nowMs),
  }));
  const cpwRanking = [...withDaysSinceWorn]
    .filter((g) => typeof g.cpw === 'number' && Number.isFinite(g.cpw) && g.cpw > 0)
    .sort((a, b) => a.cpw - b.cpw);
  const bestValueItems = cpwRanking.filter((g) => g.wear_count > 0).slice(0, 6);
  const sleepingItems = selectSleepingGarments(withDaysSinceWorn, { nowMs, limit: 12 });
  return { cpwRanking, bestValueItems, sleepingItems };
}

function buildAnalyticsPayload(garments, passedChecks) {
  const totalItems = garments.length;
  const totalValue = garments.reduce((acc, g) => acc + (g.price || 0), 0);
  const totalWears = garments.reduce((acc, g) => acc + (g.wear_count || 0), 0);
  const { average: avgCpw } = averageCostPerWear(garments);
  const { cpwRanking, bestValueItems, sleepingItems } = computeWardrobeRankings(garments);
  const { categoryDist, sortedCategories, sortedColors } = aggregateWardrobeDistributions(garments);
  const savedMoney = passedChecks.reduce((acc, c) => acc + (c.price || 0), 0);
  const wornItemsCount = garments.filter((g) => (Number(g.wear_count) || 0) > 0).length;
  const repeatWornItemsCount = garments.filter((g) => (Number(g.wear_count) || 0) >= 3).length;

  return {
    totalItems,
    totalValue,
    totalWears,
    avgCpw,
    wornItemsCount,
    utilizationRate: totalItems > 0 ? Math.round((wornItemsCount / totalItems) * 100) : 0,
    repeatUtilizationRate:
      totalItems > 0 ? Math.round((repeatWornItemsCount / totalItems) * 100) : 0,
    cpwRanking: cpwRanking.slice(0, 20),
    bestValueItems,
    sleepingItems,
    sleepingGarments: sleepingItems,
    categoryDist,
    sortedCategories,
    categoryDistribution: sortedCategories,
    colorDist: sortedColors,
    colorDistribution: sortedColors,
    topColorSharePct: sortedColors[0]?.sharePct || 0,
    topColorName: sortedColors[0]?.name || '-',
    savedMoney,
    passedCount: passedChecks.length,
  };
}

async function handleAnalytics(req, res, deps) {
  const analyticsRate = deps.checkRateLimit(
    `analytics:${req.user?.id || req.ip || 'local'}`,
    deps.limits.MAX_ANALYTICS_READS_PER_WINDOW
  );
  if (!analyticsRate.allowed) {
    return res.status(429).json({
      error: `통계 조회 요청이 너무 많습니다. ${analyticsRate.retryAfterSec}초 후 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: analyticsRate.retryAfterSec,
    });
  }

  const authz = deps.resolveAuthorizedClosets(req, req.query.closet, { mode: 'read' });
  if (!authz.ok) return res.status(authz.status).json({ error: authz.error });

  const realOnlyClosets = authz.closets.filter((c) => !isWishlistClosetKey(c));
  if (realOnlyClosets.length === 0) {
    return res.status(400).json({ error: '통계는 보유 중인 옷장 기준으로만 집계됩니다.' });
  }

  const inSpec = deps.buildClosetInClause(realOnlyClosets, 'closet_owner');
  const garments = filterActiveClosetGarments(
    (
      await db.prepare(`SELECT * FROM garments WHERE ${inSpec.clause}`).all(...inSpec.params)
    ).map(deps.parseGarmentRow)
  );
  // An item that was bought saved nothing, even when it was marked as skipped later.
  const passedChecks = await db
    .prepare(
      `SELECT * FROM shopping_checks WHERE ${inSpec.clause} AND LOWER(TRIM(COALESCE(decision, ''))) IN ('passed', 'skip') AND COALESCE(was_bought, 0) = 0`
    )
    .all(...inSpec.params);

  return res.json(buildAnalyticsPayload(garments, passedChecks));
}

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerWeatherRoutes(router, deps) {
  router.get('/weather/recommendations', deps.requirePermission('outfit:read'), (req, res) =>
    handleWeatherRecommendations(req, res, deps)
  );
}

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerAnalyticsRoutes(router, deps) {
  router.get('/analytics', deps.requirePermission('stats:read'), (req, res) =>
    handleAnalytics(req, res, deps)
  );
}

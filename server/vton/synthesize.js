// VTON synthesis entry point and service status.
// Split out of server/vtonService.js (W3); server/vtonService.js re-exports the public API.

import crypto from 'node:crypto';
import { isAiConsentRequiredError } from '../aiProcessingConsent.js';
import { getServerProfileConfig } from '../db.js';
import { selectOptimalStudioKeyHex } from '../../src/services/weatherPromptBuilder.ts';
import { normalizeHandedness } from '../../src/services/vtonQualityControl.ts';
import { normalizeTopTuckMode } from '../../src/shared/topTuckMode.js';
import {
  resolveGeminiApiKey,
  resolveGeminiModelChain,
  resolveTurnaroundSheetImageSize,
  resolveVertexAiConfig,
  resolveVtonNativeAlphaEnabled,
} from './config.js';
import {
  DEFAULT_GEMINI_VTON_MODEL,
  DEFAULT_ISO_VIEW_ANGLE,
  TURNAROUND_ANGLES,
  VALID_VTON_STYLE_MODES,
  VTON_MODE,
  VTON_STYLE_PRESET,
} from './constants.js';
import {
  buildOwnerVtonCacheKey,
  computeVtonHashes,
  countTotalCacheEntries,
  getCacheEntryAsync,
  registerPendingCacheWrites,
  resolveVtonCacheOwnerPrefix,
  setCacheEntry,
} from './cache.js';
import { sha256Hex } from './utils.js';
import { normalizeVtonProfile } from './profile.js';
import { resolveEquippedVtonSlots } from './slots.js';
import { generateWithGeminiModelChain, isFatalCredentialReason } from './gemini.js';
import { buildBaseModelParts } from './promptParts.js';
import { buildCompositeLookParts } from './compositeLook.js';

/** @type {Map<string, { promise: Promise<object>, directClaims: number, jobClaims: number }>} */
const inFlightSyntheses = new Map();

export function applyCachedQcWarningFields(qcWarning) {
  if (!qcWarning || typeof qcWarning !== 'object') return {};
  return {
    qcStatus: qcWarning.qcStatus,
    qcPassed: Boolean(qcWarning.qcPassed),
    ...(qcWarning.softQcFailure ? { softQcFailure: true } : {}),
    ...(qcWarning.fallbackReason ? { fallbackReason: qcWarning.fallbackReason } : {}),
    ...(qcWarning.fallbackView ? { fallbackView: qcWarning.fallbackView } : {}),
    ...(typeof qcWarning.frontOnlyDegraded === 'boolean'
      ? { frontOnlyDegraded: qcWarning.frontOnlyDegraded }
      : {}),
    ...(Array.isArray(qcWarning.qcReasons) ? { qcReasons: [...qcWarning.qcReasons] } : {}),
    ...(qcWarning.notificationPopup
      ? { notificationPopup: { ...qcWarning.notificationPopup } }
      : {}),
  };
}

function hasNonEmptyValue(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  return true;
}

const RAW_BODY_VALUE_KEYS = Object.freeze([
  'heightCm',
  'height_cm',
  'weightKg',
  'weight_kg',
  'bodyFatPct',
  'body_fat_pct',
  'inbodyType',
  'inbody_type',
  'bodyShape',
  'body_shape',
  'shoulderScale',
  'shoulder_scale',
  'waistScale',
  'waist_scale',
  'hipScale',
  'hip_scale',
  'chestScale',
  'abdomenScale',
  'gluteScale',
  'armMassScale',
  'legMassScale',
  'legLengthScale',
  'muscleDefinition',
  'skinToneHex',
  'skin_tone_hex',
  'personalColor',
  'personal_color',
  'gender',
  'avatarConfigHash',
  'avatar_config_hash',
  'avatarSpec',
  'morph',
]);

function hasExplicitRawBodyValues(rawProfile, params) {
  return RAW_BODY_VALUE_KEYS.some(
    (key) => hasNonEmptyValue(rawProfile?.[key]) || hasNonEmptyValue(params?.[key])
  );
}

function isNonStandardModelProfile(p) {
  return Boolean(
    p.avatarConfigHash ||
      p.bodyFatPct !== null ||
      p.inbodyType !== null ||
      p.heightCm !== 172 ||
      p.weightKg !== 64 ||
      p.bodyShape !== 'standard_balanced' ||
      p.gender !== 'unisex' ||
      p.framePreset !== 'androgynous' ||
      p.archetypePreset !== 'rectangle' ||
      p.dominantHand !== 'right' ||
      p.chestForm !== 'flat' ||
      p.skinToneHex !== '#DFBA9B' ||
      p.personalColor !== 'autumn_warm' ||
      p.shoulderScale !== 1 ||
      p.waistScale !== 1 ||
      p.hipScale !== 1 ||
      p.chestScale !== 1 ||
      p.abdomenScale !== 1 ||
      p.gluteScale !== 1 ||
      p.armMassScale !== 1 ||
      p.legMassScale !== 1 ||
      p.legLengthScale !== 1 ||
      p.muscleDefinition !== 0.3 ||
      p.faceSoftnessBias !== 0 ||
      p.neckThicknessBias !== 0 ||
      p.torsoSoftnessBias !== 0 ||
      p.limbSoftnessBias !== 0 ||
      p.extremityPlumpnessBias !== 0 ||
      p.headShape !== 'oval' ||
      p.eyeShape !== 'almond' ||
      p.eyeSizeScale !== 1 ||
      p.noseWidthScale !== 1 ||
      p.lipFullnessScale !== 1 ||
      p.browStrength !== 1 ||
      p.hairStyle !== 'soft_wavy' ||
      p.hairColorHex !== '#2B211B' ||
      p.facialHair !== 'none'
  );
}

// 얼굴 사진, 체형 값, 비샘플(업로드/인라인/커스텀) 의류가 하나라도 있으면 회원별 캐시 키를 쓴다.
function hasOwnerScopedVtonInput({ params, rawProfile, normalizedProfile, resolvedSlots }) {
  const hasPortraitOrAnchor = Boolean(
    normalizedProfile.portraitHash ||
      normalizedProfile.characterAnchorPart ||
      normalizedProfile.masterAnchorPart ||
      normalizedProfile.secondaryAnchorPart ||
      hasNonEmptyValue(params?.portraitDataUrl) ||
      hasNonEmptyValue(params?.faceDataUrl) ||
      hasNonEmptyValue(rawProfile?.portraitDataUrl) ||
      hasNonEmptyValue(rawProfile?.faceDataUrl) ||
      hasNonEmptyValue(rawProfile?.avatarFaceDataUrl) ||
      hasNonEmptyValue(rawProfile?.avatarSpec?.appearance?.facePhotoUrl) ||
      hasNonEmptyValue(params?.avatarSpec?.appearance?.facePhotoUrl)
  );
  if (hasPortraitOrAnchor) return true;
  if (hasExplicitRawBodyValues(rawProfile, params)) return true;
  if (isNonStandardModelProfile(normalizedProfile)) return true;
  return Object.values(resolvedSlots || {}).some(
    (item) => !String(item?.imageDigest || '').startsWith('seed:')
  );
}

export function getVtonServiceStatus() {
  const apiKey = resolveGeminiApiKey();
  const vertexCfg = resolveVertexAiConfig();
  const modelChain = resolveGeminiModelChain();
  return {
    ok: true,
    mode: VTON_MODE,
    stylePreset: VTON_STYLE_PRESET,
    supportedStyleModes: [...VALID_VTON_STYLE_MODES],
    turnaroundAngles: [...TURNAROUND_ANGLES],
    geminiConfigured: Boolean(apiKey || vertexCfg.enabled),
    vertexConfigured: Boolean(vertexCfg.enabled),
    model: modelChain[0] || DEFAULT_GEMINI_VTON_MODEL,
    nativeAlphaEnabled: resolveVtonNativeAlphaEnabled(),
    sheetImageSize: resolveTurnaroundSheetImageSize(),
    cacheEntries: countTotalCacheEntries(),
  };
}

/**
 * Resolves the exact VTON cache keys and owner-scoping state shared by
 * `synthesizeVtonLook` and pre-quota router lookups so both always address
 * the same cache entries.
 * @param {any} [params]
 */
export async function resolveVtonCacheKeys(params = {}) {
  const rawProfile =
    params.profile ?? params.bodyProfile ?? params.userProfile ?? params;

  // Step 0: Explicitly check server-side profile configuration (`handedness`, default: `'right'`) before rendering!
  const serverProfileConfig = await getServerProfileConfig({
    userId: params.userId ?? null,
    profileKey: params.profileKey ?? rawProfile?.profileKey ?? null,
  });
  const explicitHandednessOverride =
    params.handedness !== undefined && params.handedness !== null && params.handedness !== ''
      ? normalizeHandedness(params.handedness, serverProfileConfig.handedness)
      : null;
  const resolvedHandedness =
    explicitHandednessOverride ??
    (serverProfileConfig.hasStoredRecord
      ? serverProfileConfig.handedness
      : normalizeHandedness(
          rawProfile?.handedness ??
            rawProfile?.dominantHand ??
            params.avatarSpec?.dominantHand ??
            rawProfile?.avatarSpec?.dominantHand,
          serverProfileConfig.handedness
        ));

  const normalizedProfile = normalizeVtonProfile(
    rawProfile,
    params.portraitDataUrl ?? params.faceDataUrl ?? null,
    {
      avatarSpec: params.avatarSpec ?? rawProfile?.avatarSpec ?? null,
      avatarConfigHash: params.avatarConfigHash ?? rawProfile?.avatarConfigHash ?? null,
      dominantHand: resolvedHandedness,
      viewAngleDeg: params.viewAngleDeg ?? rawProfile?.viewAngleDeg ?? DEFAULT_ISO_VIEW_ANGLE,
      styleMode: params.styleMode ?? params.vtonStyle ?? rawProfile?.styleMode ?? null,
      weather: params.weather ?? params.weatherMood ?? rawProfile?.weather ?? null,
      turnaroundSheet: Boolean(
        params.turnaroundSheet ?? rawProfile?.turnaroundSheet ?? false
      ),
      turnaroundLayout:
        params.turnaroundLayout ?? rawProfile?.turnaroundLayout ?? null,
      masterAnchorDataUrl:
        params.masterAnchorDataUrl ?? rawProfile?.masterAnchorDataUrl ?? null,
      secondaryAnchorDataUrl:
        params.secondaryAnchorDataUrl ?? rawProfile?.secondaryAnchorDataUrl ?? null,
      secondaryAnchorAngleDeg:
        params.secondaryAnchorAngleDeg ?? rawProfile?.secondaryAnchorAngleDeg ?? null,
      saggingFit: Boolean(params.saggingFit ?? rawProfile?.saggingFit ?? false),
      topTuckMode: normalizeTopTuckMode(params.topTuckMode ?? rawProfile?.topTuckMode ?? 'auto'),
      qcCorrectionHint: params.qcCorrectionHint ?? null,
    }
  );

  const authContext = {
    authorizedClosets: Array.isArray(params.authorizedClosets)
      ? params.authorizedClosets
      : [],
    isSampleGuest: Boolean(params.isSampleGuest),
    isAuthenticated: params.isAuthenticated,
    handedness: normalizedProfile.dominantHand,
  };

  const resolvedSlots = await resolveEquippedVtonSlots(params, authContext);
  const equippedSlots = Object.keys(resolvedSlots);
  const isBaseOnlyLook = equippedSlots.length === 0;
  const { baseHash, comboHash } = computeVtonHashes(normalizedProfile, resolvedSlots);

  const ownerPrefix = resolveVtonCacheOwnerPrefix(params.userId);
  const isOwnerScoped = hasOwnerScopedVtonInput({
    params,
    rawProfile,
    normalizedProfile,
    resolvedSlots,
  });
  const toCacheKey = (rawKey) => {
    if (!isOwnerScoped) return rawKey;
    if (!ownerPrefix) return null;
    return buildOwnerVtonCacheKey(ownerPrefix, rawKey);
  };
  const comboCacheKey = toCacheKey(isBaseOnlyLook ? `base-${baseHash}` : `combo-${comboHash}`);
  const baseCacheKey = toCacheKey(`base-${baseHash}`);

  return {
    normalizedProfile,
    authContext,
    resolvedSlots,
    equippedSlots,
    isBaseOnlyLook,
    baseHash,
    comboHash,
    ownerPrefix,
    isOwnerScoped,
    toCacheKey,
    comboCacheKey,
    baseCacheKey,
  };
}

/**
 * Main Multimodal Gemini Virtual Try-On synthesis & server cache entry point.
 * Zero procedural fallback: returns `compositeImageUrl: null` with explicit `fallbackReason`
 * if Gemini/Vertex credentials are unconfigured or synthesis fails, allowing the client
 * to preserve the Editorial Flat-Lay Board cleanly.
 */
/**
 * @param {any} [params]
 */
export async function synthesizeVtonLook(params = {}) {
  const rawAssertLiveConsent =
    typeof params.assertLiveConsent === 'function' ? params.assertLiveConsent : null;
  const consentErrors = new Set();
  // 동의 검증에서 던진 오류를 기억해 재시도나 폴백으로 바꾸지 않는다.
  const assertLiveConsent = rawAssertLiveConsent
    ? async () => {
        try {
          await rawAssertLiveConsent();
        } catch (err) {
          consentErrors.add(err);
          throw err;
        }
      }
    : undefined;
  const onProviderCall =
    typeof params.onProviderCall === 'function' ? params.onProviderCall : undefined;

  const {
    normalizedProfile,
    authContext,
    resolvedSlots,
    equippedSlots,
    isBaseOnlyLook,
    baseHash,
    comboHash,
    toCacheKey,
    comboCacheKey,
    baseCacheKey,
  } = await resolveVtonCacheKeys(params);

  const equippedBagSlot =
    Object.values(resolvedSlots).find((item) => Boolean(item?.isBag)) || null;
  const hasEquippedBag = Boolean(equippedBagSlot);
  const hasEquippedOuter = Boolean(resolvedSlots.outer || resolvedSlots.outer_mid);
  const hasEquippedTopMid = Boolean(resolvedSlots.top_mid);
  const bagHasStrap = equippedBagSlot ? equippedBagSlot.hasStrap : null;
  const bagCarryStyle = equippedBagSlot ? equippedBagSlot.bagCarryStyle : null;
  const bagAssetMirrored = Boolean(
    hasEquippedBag && normalizedProfile.dominantHand === 'left' && bagCarryStyle !== 'backpack'
  );

  const includeBaseModel = Boolean(params.includeBaseModel);
  const forceRefresh = Boolean(params.forceRefresh);
  const skipCacheWrite = Boolean(params.skipCacheWrite);
  const deferCacheWrite = Boolean(params.deferCacheWrite);
  const layout = normalizedProfile.turnaroundSheet
    ? normalizedProfile.turnaroundLayout
    : 'single';

  const studioBackdropHex = selectOptimalStudioKeyHex(
    equippedSlots.map((slot) => {
      const item = resolvedSlots[slot];
      return {
        slot,
        category: item?.category ?? null,
        colorHex: item?.colorHex ?? null,
        colorName: item?.colorName ?? null,
        name: item?.name ?? null,
      };
    })
  );

  const buildFallbackResult = (fallbackReason, actualLayout = layout) => ({
    ok: true,
    mode: VTON_MODE,
    stylePreset: normalizedProfile.styleMode,
    styleMode: normalizedProfile.styleMode,
    weatherMood: normalizedProfile.weatherMood.key,
    layout: actualLayout,
    provider: 'flatlay-fallback',
    model: null,
    geminiUsed: false,
    nativeAlpha: false,
    cached: false,
    comboHash,
    baseHash,
    cacheKey: comboCacheKey,
    studioBackdropHex,
    viewAngleDeg: normalizedProfile.viewAngleDeg,
    avatarConfigHash: normalizedProfile.avatarConfigHash,
    handedness: normalizedProfile.dominantHand,
    bagAssetMirrored,
    compositeImageUrl: null,
    baseModelImageUrl: null,
    fallbackReason,
    equippedSlots,
    hasEquippedBag,
    hasEquippedOuter,
    hasEquippedTopMid,
  });

  if (isBaseOnlyLook && !includeBaseModel) {
    return buildFallbackResult('empty_outfit');
  }

  // 1. Server Cache Lookup (L1 RAM -> L2 Local Disk -> L3 GCS Scratch Bucket)
  if (!forceRefresh && comboCacheKey) {
    const cachedCombo = await getCacheEntryAsync(comboCacheKey);
    const cachedBase =
      includeBaseModel && baseCacheKey ? await getCacheEntryAsync(baseCacheKey) : null;

    if (cachedCombo && (!includeBaseModel || cachedBase)) {
      const cachedNativeAlpha = Boolean(cachedCombo.nativeAlpha);
      return {
        ok: true,
        mode: VTON_MODE,
        stylePreset: normalizedProfile.styleMode,
        styleMode: normalizedProfile.styleMode,
        weatherMood: normalizedProfile.weatherMood.key,
        layout,
        provider: 'gemini-vton',
        model: cachedCombo.model,
        geminiUsed: true,
        nativeAlpha: cachedNativeAlpha,
        cached: true,
        cacheCheckLevel: cachedCombo.checkLevel || 'raster',
        comboHash,
        baseHash,
        cacheKey: comboCacheKey,
        studioBackdropHex: cachedNativeAlpha ? null : studioBackdropHex,
        viewAngleDeg: normalizedProfile.viewAngleDeg,
        avatarConfigHash: normalizedProfile.avatarConfigHash,
        handedness: normalizedProfile.dominantHand,
        bagAssetMirrored,
        compositeImageUrl: cachedCombo.dataUrl,
        baseModelImageUrl: includeBaseModel
          ? cachedBase?.dataUrl || null
          : isBaseOnlyLook
            ? cachedCombo.dataUrl
            : null,
        fallbackReason: null,
        equippedSlots,
        hasEquippedBag,
        hasEquippedOuter,
        hasEquippedTopMid,
        bagHasStrap,
        bagCarryStyle,
        ...applyCachedQcWarningFields(cachedCombo.qcWarning),
      };
    }
  }

  // 2. Defense-in-depth: never invoke paid Gemini / Vertex AI synthesis for unauthenticated sample guests
  if (
    authContext.isSampleGuest &&
    !authContext.isAuthenticated &&
    !(process.env.VTON_ALLOW_MOCK_SAMPLE === 'true' && process.env.NODE_ENV !== 'production')
  ) {
    return buildFallbackResult('auth_required_for_vton');
  }

  // 3. Check Gemini / Vertex AI configuration
  const apiKey = resolveGeminiApiKey();
  const vertexCfg = resolveVertexAiConfig();
  if (!apiKey && !vertexCfg.enabled) {
    return buildFallbackResult('gemini_api_key_not_configured');
  }

  const modelChain = resolveGeminiModelChain({
    preferFallbackModel: Boolean(params.preferFallbackModel),
  });
  if (modelChain.length === 0) {
    return buildFallbackResult('gemini_model_not_configured');
  }

  // 3. Coalesce concurrent identical synthesis requests (scoped by key fingerprint, userId, correction hint, and cache write flag)
  const keyFingerprint = apiKey
    ? crypto.createHash('sha256').update(String(apiKey)).digest('hex').slice(0, 8)
    : 'srv';
  const rawFlightUserId =
    params.userId !== undefined && params.userId !== null ? String(params.userId).trim() : '';
  const canCoalesce = !forceRefresh && Boolean(rawFlightUserId) && rawFlightUserId !== '0';
  const hintFingerprint = normalizedProfile.qcCorrectionHint
    ? sha256Hex(normalizedProfile.qcCorrectionHint).slice(0, 12)
    : 'nohint';
  const ownerKind = params.cacheCommitOwner === 'direct' ? 'direct' : 'job';
  const flightKey = canCoalesce
    ? `${rawFlightUserId}:${comboHash}:${layout}:${normalizedProfile.viewAngleDeg}:${includeBaseModel ? 1 : 0}:${skipCacheWrite ? 1 : 0}:${deferCacheWrite ? 1 : 0}:${hintFingerprint}:${keyFingerprint}`
    : '';
  if (canCoalesce && inFlightSyntheses.has(flightKey)) {
    const existingFlight = inFlightSyntheses.get(flightKey);
    if (existingFlight) {
      if (ownerKind === 'direct') existingFlight.directClaims += 1;
      else existingFlight.jobClaims += 1;
      try {
        // 진행 중인 합성에 합류하기 전에도 실시간 동의를 확인한다.
        if (assertLiveConsent) {
          await assertLiveConsent();
        }
      } catch (err) {
        if (ownerKind === 'direct') existingFlight.directClaims = Math.max(0, existingFlight.directClaims - 1);
        else existingFlight.jobClaims = Math.max(0, existingFlight.jobClaims - 1);
        throw err;
      }
      return existingFlight.promise;
    }
  }

  const flight = {
    promise: /** @type {Promise<object>} */ (/** @type {unknown} */ (null)),
    directClaims: ownerKind === 'direct' ? 1 : 0,
    jobClaims: ownerKind === 'job' ? 1 : 0,
  };

  const runTask = (async () => {
    try {
      const existingCombo =
        !forceRefresh && comboCacheKey ? await getCacheEntryAsync(comboCacheKey) : null;
      const existingBase =
        !forceRefresh && includeBaseModel && baseCacheKey
          ? await getCacheEntryAsync(baseCacheKey)
          : null;

      if (isBaseOnlyLook) {
        let baseGen = existingCombo
          ? {
              ok: true,
              model: existingCombo.model,
              dataUrl: existingCombo.dataUrl,
              nativeAlpha: Boolean(existingCombo.nativeAlpha),
              cached: true,
            }
          : await generateWithGeminiModelChain(
              ({ nativeAlpha, lowResBlueprint }) =>
                buildBaseModelParts(normalizedProfile, { nativeAlpha, lowResBlueprint }),
              apiKey,
              modelChain,
              vertexCfg,
              {
                turnaroundSheet: normalizedProfile.turnaroundSheet,
                turnaroundLayout: normalizedProfile.turnaroundLayout,
                assertLiveConsent,
                onProviderCall,
              }
            );
        let finalLayout = layout;
        let finalBaseCacheKey = baseCacheKey;

        if (
          (!baseGen.ok || !baseGen.dataUrl) &&
          normalizedProfile.turnaroundSheet &&
          !isFatalCredentialReason(baseGen.reason)
        ) {
          const singleProfile = { ...normalizedProfile, turnaroundSheet: false };
          const singleHashes = computeVtonHashes(singleProfile, resolvedSlots);
          finalBaseCacheKey = toCacheKey(`base-${singleHashes.baseHash}`);
          const cachedSingle =
            !forceRefresh && finalBaseCacheKey ? await getCacheEntryAsync(finalBaseCacheKey) : null;
          baseGen = cachedSingle
            ? {
                ok: true,
                model: cachedSingle.model,
                dataUrl: cachedSingle.dataUrl,
                nativeAlpha: Boolean(cachedSingle.nativeAlpha),
                cached: true,
              }
            : await generateWithGeminiModelChain(
                ({ nativeAlpha, lowResBlueprint }) =>
                  buildBaseModelParts(singleProfile, { nativeAlpha, lowResBlueprint }),
                apiKey,
                modelChain,
                vertexCfg,
                { turnaroundSheet: false, assertLiveConsent, onProviderCall }
              );
          if (baseGen.ok && baseGen.dataUrl) {
            finalLayout = 'single';
          }
        }

        if (!baseGen.ok || !baseGen.dataUrl) {
          return buildFallbackResult(baseGen.reason || 'gemini_synthesis_failed');
        }

        const baseNativeAlpha = Boolean(baseGen.nativeAlpha);
        const pendingBaseWrites = [];
        if (!baseGen.cached && !skipCacheWrite && finalBaseCacheKey) {
          const baseCacheItem = {
            cacheKey: finalBaseCacheKey,
            kind: 'base',
            model: baseGen.model,
            dataUrl: baseGen.dataUrl,
            nativeAlpha: baseNativeAlpha,
          };
          if (deferCacheWrite) {
            pendingBaseWrites.push(baseCacheItem);
          } else {
            await setCacheEntry(finalBaseCacheKey, baseCacheItem);
          }
        }

        const baseOnlyPayload = {
          ok: true,
          mode: VTON_MODE,
          stylePreset: normalizedProfile.styleMode,
          styleMode: normalizedProfile.styleMode,
          weatherMood: normalizedProfile.weatherMood.key,
          layout: finalLayout,
          provider: 'gemini-vton',
          model: baseGen.model,
          geminiUsed: true,
          nativeAlpha: baseNativeAlpha,
          cached: Boolean(baseGen.cached),
          comboHash,
          baseHash,
          cacheKey: finalBaseCacheKey,
          studioBackdropHex: baseNativeAlpha ? null : studioBackdropHex,
          viewAngleDeg: normalizedProfile.viewAngleDeg,
          avatarConfigHash: normalizedProfile.avatarConfigHash,
          handedness: normalizedProfile.dominantHand,
          bagAssetMirrored,
          compositeImageUrl: baseGen.dataUrl,
          baseModelImageUrl: baseGen.dataUrl,
          fallbackReason: null,
          equippedSlots,
        };
        if (pendingBaseWrites.length > 0) {
          registerPendingCacheWrites(baseOnlyPayload, pendingBaseWrites, {
            directClaims: flight.directClaims,
            jobClaims: flight.jobClaims,
          });
        }
        return baseOnlyPayload;
      }

      const comboPromise = existingCombo
        ? Promise.resolve({
            ok: true,
            model: existingCombo.model,
            dataUrl: existingCombo.dataUrl,
            nativeAlpha: Boolean(existingCombo.nativeAlpha),
            checkLevel: existingCombo.checkLevel || 'raster',
            qcWarning: existingCombo.qcWarning || null,
            fromCache: true,
          })
        : generateWithGeminiModelChain(
            ({ nativeAlpha, lowResBlueprint }) =>
              buildCompositeLookParts(normalizedProfile, resolvedSlots, {
                nativeAlpha,
                lowResBlueprint,
              }),
            apiKey,
            modelChain,
            vertexCfg,
            {
              turnaroundSheet: normalizedProfile.turnaroundSheet,
              turnaroundLayout: normalizedProfile.turnaroundLayout,
              assertLiveConsent,
              onProviderCall,
            }
          );

      const basePromise = !includeBaseModel
        ? Promise.resolve(null)
        : existingBase
          ? Promise.resolve({
              ok: true,
              model: existingBase.model,
              dataUrl: existingBase.dataUrl,
              nativeAlpha: Boolean(existingBase.nativeAlpha),
              fromCache: true,
            })
          : generateWithGeminiModelChain(
              ({ nativeAlpha, lowResBlueprint }) =>
                buildBaseModelParts(normalizedProfile, { nativeAlpha, lowResBlueprint }),
              apiKey,
              modelChain,
              vertexCfg,
              {
                turnaroundSheet: normalizedProfile.turnaroundSheet,
                turnaroundLayout: normalizedProfile.turnaroundLayout,
                assertLiveConsent,
                onProviderCall,
              }
            );

      const [initialComboRes, baseRes] = await Promise.all([comboPromise, basePromise]);
      let comboRes = initialComboRes;
      let finalLayout = layout;
      let finalComboCacheKey = comboCacheKey;

      // Auto-recover from complex 2x2 turnaround grid to clean single-angle portrait if non-auth failure occurred
      if (
        (!comboRes || !comboRes.ok || !comboRes.dataUrl) &&
        normalizedProfile.turnaroundSheet &&
        !isFatalCredentialReason(comboRes?.reason)
      ) {
        const isSafetyBlock = /safety|prohibited|empty_image/i.test(String(comboRes?.reason || ''));
        const singleProfile = {
          ...normalizedProfile,
          turnaroundSheet: false,
          safeCatalogRetry: isSafetyBlock,
        };
        const singleHashes = computeVtonHashes(singleProfile, resolvedSlots);
        const singleKey = toCacheKey(`combo-${singleHashes.comboHash}`);
        const cachedSingle =
          !forceRefresh && singleKey ? await getCacheEntryAsync(singleKey) : null;
        if (cachedSingle) {
          comboRes = {
            ok: true,
            model: cachedSingle.model,
            dataUrl: cachedSingle.dataUrl,
            nativeAlpha: Boolean(cachedSingle.nativeAlpha),
            fromCache: true,
          };
          finalLayout = 'single';
          finalComboCacheKey = singleKey;
        } else {
          const retrySingle = await generateWithGeminiModelChain(
            ({ nativeAlpha }) =>
              buildCompositeLookParts(singleProfile, resolvedSlots, { nativeAlpha }),
            apiKey,
            modelChain,
            vertexCfg,
            { turnaroundSheet: false, assertLiveConsent, onProviderCall }
          );
          if (retrySingle?.ok && retrySingle.dataUrl) {
            comboRes = retrySingle;
            finalLayout = 'single';
            finalComboCacheKey = singleKey;
          }
        }
      }

      // Auto-recover single-angle intimates/lingerie lookbook if Gemini image safety tripped on first pass
      const isUnderwearOnlyResolved =
        Boolean(resolvedSlots.underwear || resolvedSlots.underwear_top) &&
        !resolvedSlots.outer &&
        !resolvedSlots.outer_mid &&
        !resolvedSlots.top &&
        !resolvedSlots.top_mid &&
        !resolvedSlots.bottom &&
        !resolvedSlots.onepiece &&
        !resolvedSlots.dress;
      if (
        (!comboRes || !comboRes.ok || !comboRes.dataUrl) &&
        isUnderwearOnlyResolved &&
        !normalizedProfile.turnaroundSheet &&
        !isFatalCredentialReason(comboRes?.reason) &&
        /safety|prohibited|empty_image/i.test(String(comboRes?.reason || ''))
      ) {
        const safeRetryProfile = { ...normalizedProfile, safeCatalogRetry: true };
        const safeRetryRes = await generateWithGeminiModelChain(
          ({ nativeAlpha }) =>
            buildCompositeLookParts(safeRetryProfile, resolvedSlots, { nativeAlpha }),
          apiKey,
          modelChain,
          vertexCfg,
          { turnaroundSheet: false, assertLiveConsent, onProviderCall }
        );
        if (safeRetryRes?.ok && safeRetryRes.dataUrl) {
          comboRes = safeRetryRes;
        }
      }

      if (!comboRes || !comboRes.ok || !comboRes.dataUrl) {
        return buildFallbackResult(comboRes?.reason || 'gemini_synthesis_failed');
      }

      const comboNativeAlpha = Boolean(comboRes.nativeAlpha);
      const pendingWrites = [];
      if (!comboRes.fromCache && !skipCacheWrite && finalComboCacheKey) {
        const comboCacheItem = {
          cacheKey: finalComboCacheKey,
          kind: 'combo',
          model: comboRes.model,
          dataUrl: comboRes.dataUrl,
          nativeAlpha: comboNativeAlpha,
        };
        if (deferCacheWrite) {
          pendingWrites.push(comboCacheItem);
        } else {
          await setCacheEntry(finalComboCacheKey, comboCacheItem);
        }
      }

      let resolvedBaseUrl = null;
      if (includeBaseModel && baseRes?.ok && baseRes.dataUrl) {
        resolvedBaseUrl = baseRes.dataUrl;
        if (!baseRes.fromCache && !skipCacheWrite && baseCacheKey) {
          const baseCacheItem = {
            cacheKey: baseCacheKey,
            kind: 'base',
            model: baseRes.model,
            dataUrl: baseRes.dataUrl,
            nativeAlpha: Boolean(baseRes.nativeAlpha),
          };
          if (deferCacheWrite) {
            pendingWrites.push(baseCacheItem);
          } else {
            await setCacheEntry(baseCacheKey, baseCacheItem);
          }
        }
      }

      const compositePayload = {
        ok: true,
        mode: VTON_MODE,
        stylePreset: normalizedProfile.styleMode,
        styleMode: normalizedProfile.styleMode,
        weatherMood: normalizedProfile.weatherMood.key,
        layout: finalLayout,
        provider: 'gemini-vton',
        model: comboRes.model,
        geminiUsed: true,
        nativeAlpha: comboNativeAlpha,
        cached: Boolean(comboRes.fromCache && (!includeBaseModel || baseRes?.fromCache)),
        ...(comboRes.fromCache
          ? { cacheCheckLevel: comboRes.checkLevel || 'raster' }
          : {}),
        comboHash,
        baseHash,
        cacheKey: finalComboCacheKey,
        studioBackdropHex: comboNativeAlpha ? null : studioBackdropHex,
        viewAngleDeg: normalizedProfile.viewAngleDeg,
        avatarConfigHash: normalizedProfile.avatarConfigHash,
        handedness: normalizedProfile.dominantHand,
        bagAssetMirrored,
        compositeImageUrl: comboRes.dataUrl,
        baseModelImageUrl: resolvedBaseUrl,
        fallbackReason: null,
        equippedSlots,
        hasEquippedBag,
        hasEquippedOuter,
        hasEquippedTopMid,
        bagHasStrap,
        bagCarryStyle,
        latencyMs: Number(comboRes.latencyMs) || 0,
        ...(comboRes.fromCache ? applyCachedQcWarningFields(comboRes.qcWarning) : {}),
      };
      if (pendingWrites.length > 0) {
        registerPendingCacheWrites(compositePayload, pendingWrites, {
          directClaims: flight.directClaims,
          jobClaims: flight.jobClaims,
        });
      }
      return compositePayload;
    } catch (err) {
      // 동의 거부 오류는 폴백 결과로 바꾸지 않고 그대로 전달한다.
      if (consentErrors.has(err) || isAiConsentRequiredError(err)) {
        throw err;
      }
      return buildFallbackResult('gemini_unexpected_error');
    } finally {
      if (canCoalesce && inFlightSyntheses.get(flightKey)?.promise === runTask) {
        inFlightSyntheses.delete(flightKey);
      }
    }
  })();

  flight.promise = runTask;
  if (canCoalesce) {
    inFlightSyntheses.set(flightKey, flight);
  }
  return runTask;
}

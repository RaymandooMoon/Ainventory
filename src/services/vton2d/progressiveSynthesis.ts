/**
 * vton2d/progressiveSynthesis.ts — Single-shot 8-angle 4x2 VTON orchestrator.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { normalizeTopTuckMode } from '../../shared/topTuckMode.js';
import { isStaticStandaloneWithoutApi } from '../../utils/api.ts';
import { AI_CONSENT_DECLINED_REASON, ensureAiProcessingConsent } from '../aiConsentGate.ts';
import { getCurrentDeviceMemberId } from '../deviceOwner.ts';
import { fetchServerProfileConfig, getCachedServerHandedness } from '../profileConfigService.ts';
import { isBagGarmentItem, normalizeHandedness } from '../vtonQualityControl.ts';
import { resolveEffectiveWeatherFromRaw } from '../weatherPromptBuilder.ts';
import {
  computeCharacterIdentityAnchorKey,
  getStoredCharacterIdentityAnchor,
} from './characterAnchor.ts';
import {
  buildMultimodalSlotsPayload,
  buildVtonRequestAuthHeaders,
  encodeImageUrlToInlineDataUrl,
} from './imagePayload.ts';
import { computeOutfitComboId, normalizeGenderNeutralProfile } from './profile.ts';
import { synthesizeProgressiveSingleShotSheet } from './progressiveSynthesisServer.ts';
import { buildAiVtonCacheKey, readCachedAiVtonSlice } from './sliceCache.ts';
import { TURNAROUND_ANGLES } from './turnaroundAngles.ts';
import type {
  AiVtonSynthesisOutcome,
  AiVtonSynthesisRequest,
  NormalizedVtonProfile,
  ProgressiveVtonCallbacks,
  TurnaroundAngleDeg,
} from './types.ts';
import {
  normalizeViewerMode,
  normalizeVtonStyleMode,
  normalizeWeatherMoodKey,
} from './viewerPreferences.ts';

/**
 * Single-Shot 8-Angle 4x2 Turnaround VTON Orchestrator:
 * - Serves full 8-angle cache hits (L1 memory / L2 IndexedDB) immediately at 0ms.
 * - On cache miss (or partial legacy cache), synthesizes all 8 angles (`0°..315°`) in a single
 *   high-res 4x2 Nano Banana 3 turnaround sheet call — single-front 0° fitting mode is retired.
 */
export async function synthesizeProgressiveMultiAngleVton(
  request: AiVtonSynthesisRequest,
  callbacks?: ProgressiveVtonCallbacks
): Promise<AiVtonSynthesisOutcome> {
  // 피팅 시작 시점의 회원 ID를 고정해 전환 후 저장과 전송을 막는다.
  const expectedOwnerId = getCurrentDeviceMemberId();
  const startedAt = Date.now();
  const mode = normalizeViewerMode(request.legacyMode ?? request.mode);
  const serverProfileConfig = await fetchServerProfileConfig(
    normalizeHandedness(
      request.handedness ??
        request.dominantHand ??
        request.avatarSpec?.dominantHand ??
        request.profile?.dominantHand ??
        getCachedServerHandedness()
    )
  );
  const baseProfile = normalizeGenderNeutralProfile({
    ...request,
    ...(serverProfileConfig.hasStoredRecord
      ? { handedness: serverProfileConfig.handedness }
      : {}),
  });
  const profile = baseProfile;
  const styleMode = normalizeVtonStyleMode(request.styleMode);
  const weatherMood = normalizeWeatherMoodKey(request.weather);
  const effectiveWeather = resolveEffectiveWeatherFromRaw(request.weather);
  const { outfitComboId, equippedSlotKeys, equippedGarments } = computeOutfitComboId(
    request.slots,
    profile.dominantHand,
    { saggingFit: Boolean(request.saggingFit), topTuckMode: normalizeTopTuckMode(request.topTuckMode) }
  );
  const hasEquippedBag = equippedGarments.some(({ slotKey, garment }) =>
    isBagGarmentItem({
      slot: slotKey,
      category: garment.category,
      subcategory: garment.subcategory,
      name: garment.name,
    })
  );
  const bagAssetMirrored = Boolean(hasEquippedBag && profile.dominantHand === 'left');
  const zeroCacheKey = buildAiVtonCacheKey({
    avatarConfigHash: profile.avatarConfigHash,
    outfitComboId,
    styleMode,
    effectiveWeather,
    angleDeg: 0,
  });

  const buildEmptyOutcome = (reason: string): AiVtonSynthesisOutcome => ({
    ok: false,
    fallbackToFlatLay: true,
    reason,
    mode,
    provider: 'flatlay-lookbook',
    styleMode,
    angleDeg: 0,
    weatherMood,
    effectiveWeather,
    avatarConfigHash: profile.avatarConfigHash,
    outfitComboId,
    cacheKey: zeroCacheKey,
    fromCache: false,
    cacheLayer: 'flatlay',
    imageUrl: null,
    angleSlices: {},
    equippedCount: equippedGarments.length,
    equippedSlotKeys,
    profile,
    handedness: profile.dominantHand,
    bagAssetMirrored,
    createdAt: Date.now(),
  });

  if (request.signal?.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) {
    return buildEmptyOutcome('aborted');
  }
  if (equippedGarments.length === 0) return buildEmptyOutcome('empty_outfit');

  const collectedSlices: Partial<Record<TurnaroundAngleDeg, string>> = {};
  const getReadyAnglesList = (): TurnaroundAngleDeg[] =>
    TURNAROUND_ANGLES.filter((a) => Boolean(collectedSlices[a]));

  // Check cache first when not force-refreshing
  if (!request.forceRefresh) {
    const cachedHits = await Promise.all(
      TURNAROUND_ANGLES.map(async (a) => {
        const hit = await readCachedAiVtonSlice({
          avatarConfigHash: profile.avatarConfigHash,
          outfitComboId,
          styleMode,
          effectiveWeather,
          angleDeg: a,
        });
        return [
          a,
          hit?.slice?.imageUrl || null,
          hit?.slice?.sheetImageUrl || null,
          typeof hit?.slice?.bodyEstimated === 'boolean' ? hit.slice.bodyEstimated : undefined,
        ] as const;
      })
    );
    if (request.signal?.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) {
      return buildEmptyOutcome('aborted');
    }
    let cachedSheetImageUrl: string | null = null;
    let cachedBodyEstimated: boolean | undefined = undefined;
    for (const [a, url, sheetUrl, estFlag] of cachedHits) {
      if (url) collectedSlices[a] = url;
      if (sheetUrl && (a === 0 || !cachedSheetImageUrl)) {
        cachedSheetImageUrl = sheetUrl;
      }
      if (typeof estFlag === 'boolean' && (a === 0 || cachedBodyEstimated === undefined)) {
        cachedBodyEstimated = estFlag;
      }
    }
    if (collectedSlices[0]) {
      callbacks?.onAngleReady?.({
        angleDeg: 0,
        imageUrl: collectedSlices[0],
        sheetImageUrl: cachedSheetImageUrl,
        isMasterAnchor: true,
        readyAngles: getReadyAnglesList(),
        elapsedMs: Date.now() - startedAt,
        allSlices: { ...collectedSlices },
        fromCache: true,
        ...(typeof cachedBodyEstimated === 'boolean'
          ? { bodyEstimated: cachedBodyEstimated }
          : {}),
      });
      if (getReadyAnglesList().length === TURNAROUND_ANGLES.length) {
        return {
          ok: true,
          fallbackToFlatLay: false,
          frontOnlyDegraded: false,
          reason: null,
          mode,
          provider: 'gemini-vton',
          styleMode,
          angleDeg: 0,
          weatherMood,
          effectiveWeather,
          avatarConfigHash: profile.avatarConfigHash,
          outfitComboId,
          cacheKey: zeroCacheKey,
          fromCache: true,
          cacheLayer: 'indexeddb',
          imageUrl: collectedSlices[0],
          sheetImageUrl: cachedSheetImageUrl,
          angleSlices: { ...collectedSlices },
          equippedCount: equippedGarments.length,
          equippedSlotKeys,
          ...(typeof cachedBodyEstimated === 'boolean'
            ? { bodyEstimated: cachedBodyEstimated }
            : {}),
          profile,
          handedness: profile.dominantHand,
          bagAssetMirrored,
          createdAt: Date.now(),
        };
      }
    }
  }

  // One-time AI-processing consent before the face photo, body profile and garment photos
  // leave the device for Google Gemini (cache hits above stay on the device).
  if (!isStaticStandaloneWithoutApi() && !(await ensureAiProcessingConsent())) {
    return buildEmptyOutcome(AI_CONSENT_DECLINED_REASON);
  }
  if (request.signal?.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) {
    return buildEmptyOutcome('aborted');
  }

  const [serializedSlots, encodedPortrait] = await Promise.all([
    buildMultimodalSlotsPayload(equippedGarments, profile.dominantHand),
    profile.portraitDataUrl
      ? encodeImageUrlToInlineDataUrl(profile.portraitDataUrl)
      : Promise.resolve(null),
  ]);
  if (request.signal?.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) {
    return buildEmptyOutcome('aborted');
  }

  const effectivePortraitUrl = encodedPortrait || profile.portraitDataUrl || null;
  const effectiveProfile: NormalizedVtonProfile =
    effectivePortraitUrl !== profile.portraitDataUrl
      ? { ...profile, portraitDataUrl: effectivePortraitUrl }
      : profile;

  if (isStaticStandaloneWithoutApi()) {
    return buildEmptyOutcome('gemini_api_key_not_configured');
  }

  const characterAnchorKey =
    styleMode === 'stylized_isometric' && !effectivePortraitUrl
      ? computeCharacterIdentityAnchorKey(effectiveProfile)
      : null;
  const storedCharacterAnchorUrl = characterAnchorKey
    ? getStoredCharacterIdentityAnchor(characterAnchorKey)
    : null;

  const serializedWeatherPayload =
    request.weather && typeof request.weather === 'object'
      ? {
          ...request.weather,
          effectiveWeather: request.weather.effectiveWeather ?? effectiveWeather,
          mood: request.weather.mood ?? weatherMood,
        }
      : { mood: weatherMood, effectiveWeather };

  const garmentLabels = equippedGarments
    .map(({ garment }) => String(garment.name || '').trim())
    .filter(Boolean);
  const slotGarmentIds: Record<string, number | string> = {};
  for (const { slotKey, garment } of equippedGarments) {
    if (garment?.id !== undefined && garment?.id !== null) {
      slotGarmentIds[slotKey] = garment.id;
    }
  }
  const outfitLabel =
    garmentLabels.length > 2
      ? `${garmentLabels.slice(0, 2).join(' · ')} 외 ${garmentLabels.length - 2}`
      : garmentLabels.join(' · ') || '저장된 AI 피팅';

  const reqHeaders = buildVtonRequestAuthHeaders({
    'X-Profile-Key': serverProfileConfig.profileKey,
  });

  // Unified Single-Shot High-Res 8-Angle 4x2 Nano Banana 3 Mode
  // Single-front 0° fitting mode is retired because 2K 4x2 (8 angles) costs nearly the same as 1K 0°.
  return await synthesizeProgressiveSingleShotSheet({
    request,
    callbacks,
    startedAt,
    mode,
    serverProfileConfig,
    profile,
    styleMode,
    weatherMood,
    effectiveWeather,
    equippedGarments,
    equippedSlotKeys,
    outfitComboId,
    hasEquippedBag,
    bagAssetMirrored,
    zeroCacheKey,
    buildEmptyOutcome,
    collectedSlices,
    getReadyAnglesList,
    serializedSlots,
    effectivePortraitUrl,
    effectiveProfile,
    characterAnchorKey,
    storedCharacterAnchorUrl,
    serializedWeatherPayload,
    garmentLabels,
    slotGarmentIds,
    outfitLabel,
    reqHeaders,
    expectedOwnerId,
  });
}

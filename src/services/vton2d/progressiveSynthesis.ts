/**
 * vton2d/progressiveSynthesis.ts — Anchor-first progressive multi-angle VTON orchestrator.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { normalizeTopTuckMode } from '../../shared/topTuckMode.js';
import { apiFetch, isStaticStandaloneWithoutApi } from '../../utils/api.ts';
import { fetchServerProfileConfig, getCachedServerHandedness } from '../profileConfigService.ts';
import { PROGRESSIVE_ANGLE_WAVES, selectSecondaryAnchorAngle } from '../vtonProgressiveState.ts';
import { isBagGarmentItem, logVtonQcFailure, normalizeHandedness } from '../vtonQualityControl.ts';
import {
  resolveEffectiveWeatherFromRaw,
  selectOptimalStudioKeyHex,
} from '../weatherPromptBuilder.ts';
import {
  computeCharacterIdentityAnchorKey,
  getStoredCharacterIdentityAnchor,
  saveCharacterIdentityAnchorFromZeroSlice,
} from './characterAnchor.ts';
import { measureMasterAnchorLandmarksFromDataUrl } from './floorBaseline.ts';
import {
  buildMultimodalSlotsPayload,
  buildVtonRequestAuthHeaders,
  encodeImageUrlToInlineDataUrl,
  extractStudioKeyColorInputs,
} from './imagePayload.ts';
import { computeOutfitComboId, normalizeGenderNeutralProfile } from './profile.ts';
import {
  createProgressiveSingleAngleSynthesizer,
  synthesizeProgressiveSingleShotSheet,
} from './progressiveSynthesisServer.ts';
import {
  buildAiVtonCacheKey,
  markCacheKeyTransparentVerified,
  persistAiVtonSlices,
  readCachedAiVtonSlice,
} from './sliceCache.ts';
import { TURNAROUND_ANGLES } from './turnaroundAngles.ts';
import type {
  AiVtonSynthesisOutcome,
  AiVtonSynthesisRequest,
  CachedAiVtonSlice,
  NormalizedVtonProfile,
  ProgressiveVtonCallbacks,
  TurnaroundAngleDeg,
  VtonNotificationPopup,
} from './types.ts';
import {
  normalizeViewerMode,
  normalizeVtonStyleMode,
  normalizeWeatherMoodKey,
} from './viewerPreferences.ts';

/**
 * Option A — Anchor-First Progressive Multi-Angle VTON Orchestrator:
 * - Stage 1: Synthesizes `0°` Front Master Anchor FIRST (single 3:4 portrait via `gemini-3.1-flash-lite-image`)
 *   and invokes `onAngleReady(0, ...)` immediately so the user sees the front model with minimum First-Look Delay.
 * - Stage 2: Streams remaining angles (`[45, 90]`, then `[135, 225, 180]`) conditioned on the raw `0°` Master Anchor
 *   image + server Vision Orientation/Bag-Side QC, lighting up each angle progressively on the bottom scrollbar.
 */
export async function synthesizeProgressiveMultiAngleVton(
  request: AiVtonSynthesisRequest,
  callbacks?: ProgressiveVtonCallbacks
): Promise<AiVtonSynthesisOutcome> {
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

  if (request.signal?.aborted) return buildEmptyOutcome('aborted');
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
        return [a, hit?.slice?.imageUrl || null, hit?.slice?.sheetImageUrl || null] as const;
      })
    );
    if (request.signal?.aborted) return buildEmptyOutcome('aborted');
    let cachedSheetImageUrl: string | null = null;
    for (const [a, url, sheetUrl] of cachedHits) {
      if (url) collectedSlices[a] = url;
      if (sheetUrl && (a === 0 || !cachedSheetImageUrl)) {
        cachedSheetImageUrl = sheetUrl;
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
          profile,
          handedness: profile.dominantHand,
          bagAssetMirrored,
          createdAt: Date.now(),
        };
      }
    }
  }

  const [serializedSlots, encodedPortrait] = await Promise.all([
    buildMultimodalSlotsPayload(equippedGarments, profile.dominantHand),
    profile.portraitDataUrl
      ? encodeImageUrlToInlineDataUrl(profile.portraitDataUrl)
      : Promise.resolve(null),
  ]);
  if (request.signal?.aborted) return buildEmptyOutcome('aborted');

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

  const PER_ANGLE_FETCH_TIMEOUT_MS = 125_000;

  const synthesizeSingleAngleOnServer = createProgressiveSingleAngleSynthesizer({
    request,
    mode,
    serverProfileConfig,
    styleMode,
    hasEquippedBag,
    serializedSlots,
    effectivePortraitUrl,
    effectiveProfile,
    storedCharacterAnchorUrl,
    serializedWeatherPayload,
    reqHeaders,
    PER_ANGLE_FETCH_TIMEOUT_MS,
  });

  // Single-Shot High-Res 8-Angle 4x2 Nano Banana 2.1 Mode (Premium direct 360° or explicit 360° expansion)
  let fellBackFromPremium360 = false;
  const useSingleShot4x2Sheet = !request.frontOnlyFastMode && request.turnaroundSheet !== false;
  if (useSingleShot4x2Sheet) {
    const sheetOutcome = await synthesizeProgressiveSingleShotSheet({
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
    });
    if (
      sheetOutcome.ok ||
      sheetOutcome.reason !== 'premium_required_360' ||
      !request.allowFrontFallbackOnPremiumDenied
    ) {
      return sheetOutcome;
    }
    fellBackFromPremium360 = true;
  }

  const persistSingleSlice = async (
    targetAngle: TurnaroundAngleDeg,
    imageUrl: string,
    modelName: string
  ): Promise<void> => {
    const entryCacheKey = buildAiVtonCacheKey({
      avatarConfigHash: profile.avatarConfigHash,
      outfitComboId,
      styleMode,
      effectiveWeather,
      angleDeg: targetAngle,
    });
    markCacheKeyTransparentVerified(entryCacheKey);
    await persistAiVtonSlices([
      {
        cacheKey: entryCacheKey,
        avatarConfigHash: profile.avatarConfigHash,
        outfitComboId,
        styleMode,
        angleDeg: targetAngle,
        weatherMood,
        effectiveWeather,
        imageUrl,
        sheetImageUrl: null,
        outfitLabel,
        garmentLabels,
        slotGarmentIds,
        equippedCount: equippedGarments.length,
        model: modelName,
        updatedAt: Date.now(),
      },
    ]);
  };

  // Stage 1: Generate 0° Master Anchor first (unless already cached)
  let rawMasterAnchorUrl: string | null = null;
  let frontFromCache = Boolean(collectedSlices[0]);
  let syncedBagHandedness: 'right' | 'left' | null = null;
  let frontSheetImageUrl: string | null = null;
  let frontDegradedState: {
    fallbackView: string;
    notificationPopup: VtonNotificationPopup;
    qcAttempts: number;
    reason: string;
  } | null = null;
  if (!collectedSlices[0]) {
    const frontRes = await synthesizeSingleAngleOnServer(0, null);
    if (request.signal?.aborted || frontRes.reason === 'aborted') {
      return buildEmptyOutcome('aborted');
    }
    if (!frontRes.cutoutUrl || !frontRes.rawImageUrl) {
      return buildEmptyOutcome(frontRes.reason || 'gemini_synthesis_failed');
    }
    rawMasterAnchorUrl = frontRes.rawImageUrl;
    frontFromCache = frontRes.cached;
    syncedBagHandedness = frontRes.effectiveBagHandedness;
    frontSheetImageUrl = frontRes.sheetImageUrl || null;

    if (frontRes.frontOnlyDegraded) {
      collectedSlices[0] = frontRes.cutoutUrl;
      const qcAttempts = frontRes.qcAttempts || 3;
      const fallbackReason = frontRes.reason || 'qc_front_only_fallback';
      logVtonQcFailure({
        outfitComboId,
        avatarConfigHash: profile.avatarConfigHash,
        attempts: qcAttempts,
        reasons:
          frontRes.qcReasons && frontRes.qcReasons.length > 0
            ? frontRes.qcReasons
            : [fallbackReason],
        failedAngles: frontRes.failedAngles || [],
        frontOnlyFallback: true,
      });
      if (!isStaticStandaloneWithoutApi()) {
        void apiFetch('/vton/qc-failure-log', {
          method: 'POST',
          headers: buildVtonRequestAuthHeaders({
            'Content-Type': 'application/json',
            'X-Profile-Key': serverProfileConfig.profileKey,
          }),
          body: JSON.stringify({
            comboHash: outfitComboId,
            avatarConfigHash: profile.avatarConfigHash,
            attempts: qcAttempts,
            reasons:
              frontRes.qcReasons && frontRes.qcReasons.length > 0
                ? frontRes.qcReasons
                : [fallbackReason],
            failedAngles: frontRes.failedAngles || [],
            equippedSlots: equippedSlotKeys,
            handedness: profile.dominantHand,
            frontOnlyFallback: true,
            provider: 'server-vton-qc',
            model: frontRes.modelName,
          }),
        }).catch(() => {});
      }
      frontDegradedState = {
        fallbackView: frontRes.fallbackView || 'positive-only',
        notificationPopup: frontRes.notificationPopup ?? {
          code: 'QC_FRONT_ONLY_FALLBACK',
          durationMs: 3000,
          messageKo: '일시적인 통신 오류로 정면 모습만 표시됩니다.',
          messageEn: 'Due to a temporary connection issue, only the front view is shown.',
        },
        qcAttempts,
        reason: fallbackReason,
      };
    } else if (frontRes.angleSlices && Object.keys(frontRes.angleSlices).length > 1) {
      const nowTs = Date.now();
      const entriesToPersist: CachedAiVtonSlice[] = [];
      for (const angle of TURNAROUND_ANGLES) {
        const sliceUrl = frontRes.angleSlices[angle];
        if (!sliceUrl) continue;
        const entryCacheKey = buildAiVtonCacheKey({
          avatarConfigHash: profile.avatarConfigHash,
          outfitComboId,
          styleMode,
          effectiveWeather,
          angleDeg: angle,
        });
        markCacheKeyTransparentVerified(entryCacheKey);
        collectedSlices[angle] = sliceUrl;
        entriesToPersist.push({
          cacheKey: entryCacheKey,
          avatarConfigHash: profile.avatarConfigHash,
          outfitComboId,
          styleMode,
          angleDeg: angle,
          weatherMood,
          effectiveWeather,
          imageUrl: sliceUrl,
          sheetImageUrl: angle === 0 ? frontRes.sheetImageUrl || frontRes.rawImageUrl : null,
          outfitLabel,
          garmentLabels,
          slotGarmentIds,
          equippedCount: equippedGarments.length,
          model: frontRes.modelName,
          updatedAt: nowTs,
        });
      }
      if (entriesToPersist.length > 0) {
        await persistAiVtonSlices(entriesToPersist);
      }
    } else {
      collectedSlices[0] = frontRes.cutoutUrl;
      await persistSingleSlice(0, frontRes.cutoutUrl, frontRes.modelName);
    }

    if (characterAnchorKey && collectedSlices[0]) {
      const anchorBackdropHex = selectOptimalStudioKeyHex(
        extractStudioKeyColorInputs(serializedSlots)
      );
      void saveCharacterIdentityAnchorFromZeroSlice({
        anchorKey: characterAnchorKey,
        zeroSliceDataUrl: collectedSlices[0],
        backdropHex: anchorBackdropHex,
      });
    }

    if (!frontDegradedState && collectedSlices[0]) {
      callbacks?.onAngleReady?.({
        angleDeg: 0,
        imageUrl: collectedSlices[0],
        isMasterAnchor: true,
        readyAngles: getReadyAnglesList(),
        elapsedMs: Date.now() - startedAt,
        allSlices: { ...collectedSlices },
        fromCache: frontRes.cached,
        serverLatencyMs: frontRes.latencyMs,
        sheetImageUrl: frontSheetImageUrl,
      });
    }
  } else {
    rawMasterAnchorUrl = collectedSlices[0];
  }

  // Option 1 Fast Front-First Mode (or stale-premium 403 fallback): complete immediately after 0° Front Master Anchor.
  // 360° full turnaround expansion stays strictly on-demand for Free accounts (Premium feature / CBT free upgrade).
  if (request.frontOnlyFastMode || fellBackFromPremium360 || frontDegradedState) {
    const finalZeroUrl = collectedSlices[0] || null;
    if (!finalZeroUrl) {
      return buildEmptyOutcome('gemini_synthesis_failed');
    }
    return {
      ok: true,
      fallbackToFlatLay: false,
      frontOnlyDegraded: Boolean(frontDegradedState),
      ...(frontDegradedState
        ? {
            fallbackView: frontDegradedState.fallbackView,
            notificationPopup: frontDegradedState.notificationPopup,
            qcAttempts: frontDegradedState.qcAttempts,
            reason: frontDegradedState.reason,
          }
        : { reason: null }),
      mode,
      provider: 'gemini-vton',
      styleMode,
      angleDeg: 0,
      weatherMood,
      effectiveWeather,
      avatarConfigHash: profile.avatarConfigHash,
      outfitComboId,
      cacheKey: zeroCacheKey,
      fromCache: frontFromCache,
      cacheLayer: frontFromCache ? 'server' : 'fresh',
      imageUrl: finalZeroUrl,
      sheetImageUrl: frontSheetImageUrl,
      angleSlices: { ...collectedSlices },
      equippedCount: equippedGarments.length,
      equippedSlotKeys,
      profile,
      handedness: profile.dominantHand,
      bagAssetMirrored,
      createdAt: Date.now(),
    };
  }

  // Track raw generated images per angle so downstream sequential waves can condition on
  // both 0° Master Anchor and the closest already-verified side/back anchor (e.g. 180° -> 225°).
  const rawAnchorByAngle: Partial<Record<TurnaroundAngleDeg, string>> = {};
  if (rawMasterAnchorUrl) {
    rawAnchorByAngle[0] = rawMasterAnchorUrl;
  }
  for (const angle of TURNAROUND_ANGLES) {
    if (angle !== 0 && collectedSlices[angle]) {
      rawAnchorByAngle[angle] = collectedSlices[angle];
    }
  }

  // Measure 0° Master Anchor landmarks for Post-Normalization alignment across all non-0° waves
  const masterLandmarks = collectedSlices[0]
    ? await measureMasterAnchorLandmarksFromDataUrl(collectedSlices[0])
    : null;

  const fatalWaveReasons = new Set([
    'gemini_api_key_not_configured',
    'gemini_invalid_api_key',
    'gemini_leaked_key',
    'gemini_billing_required',
    'gemini_http_401',
    'gemini_http_403',
  ]);
  const transientFailedAngles: TurnaroundAngleDeg[] = [];
  let hitFatalCredentialError = false;

  const runAngleTarget = async (
    targetAngle: TurnaroundAngleDeg,
    recordFailureForRescue: boolean
  ): Promise<void> => {
    if (request.signal?.aborted || hitFatalCredentialError) return;
    const readyAngleSet = new Set<number>(getReadyAnglesList());
    const secondaryAngle = selectSecondaryAnchorAngle(targetAngle, readyAngleSet);
    const secondaryImageUrl =
      secondaryAngle !== null
        ? (rawAnchorByAngle[secondaryAngle] ?? collectedSlices[secondaryAngle] ?? null)
        : null;
    const secondaryAnchor =
      secondaryAngle !== null && secondaryImageUrl
        ? { angleDeg: secondaryAngle, imageDataUrl: secondaryImageUrl }
        : null;
    const res = await synthesizeSingleAngleOnServer(
      targetAngle,
      rawMasterAnchorUrl,
      masterLandmarks,
      secondaryAnchor,
      syncedBagHandedness
    );
    if (request.signal?.aborted) return;
    if (res.reason && fatalWaveReasons.has(res.reason)) {
      hitFatalCredentialError = true;
      return;
    }
    if (!res.cutoutUrl) {
      if (recordFailureForRescue) {
        transientFailedAngles.push(targetAngle);
      }
      return;
    }
    collectedSlices[targetAngle] = res.cutoutUrl;
    if (res.rawImageUrl) {
      rawAnchorByAngle[targetAngle] = res.rawImageUrl;
    }
    await persistSingleSlice(targetAngle, res.cutoutUrl, res.modelName);
    if (request.signal?.aborted) return;
    callbacks?.onAngleReady?.({
      angleDeg: targetAngle,
      imageUrl: res.cutoutUrl,
      isMasterAnchor: false,
      readyAngles: getReadyAnglesList(),
      elapsedMs: Date.now() - startedAt,
      allSlices: { ...collectedSlices },
      fromCache: res.cached,
      serverLatencyMs: res.latencyMs,
    });
  };

  // Stage 2 -> 3 -> 4: Front (0°) -> Right ([45°, 90°] -> 135°) -> Back (180°) -> Left ([315°, 270°, 225°])
  for (const wave of PROGRESSIVE_ANGLE_WAVES) {
    if (request.signal?.aborted || hitFatalCredentialError) break;
    const missingInWave = wave.filter((a) => !collectedSlices[a]);
    if (missingInWave.length === 0) continue;

    await Promise.all(missingInWave.map((targetAngle) => runAngleTarget(targetAngle, true)));
  }

  // Single bounded rescue pass for up to 3 transiently failed non-0° angles using newly available anchors
  if (
    !request.signal?.aborted &&
    !hitFatalCredentialError &&
    transientFailedAngles.length > 0
  ) {
    const rescueTargets = transientFailedAngles
      .filter((a) => !collectedSlices[a])
      .slice(0, 3);
    if (rescueTargets.length > 0) {
      await Promise.all(rescueTargets.map((targetAngle) => runAngleTarget(targetAngle, false)));
    }
  }

  if (request.signal?.aborted && !collectedSlices[0]) {
    return buildEmptyOutcome('aborted');
  }

  const finalZeroUrl = collectedSlices[0] || null;
  if (!finalZeroUrl) {
    return buildEmptyOutcome('gemini_synthesis_failed');
  }

  return {
    ok: true,
    fallbackToFlatLay: false,
    frontOnlyDegraded: getReadyAnglesList().length <= 1,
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
    fromCache: frontFromCache,
    cacheLayer: frontFromCache ? 'server' : 'fresh',
    imageUrl: finalZeroUrl,
    angleSlices: { ...collectedSlices },
    equippedCount: equippedGarments.length,
    equippedSlotKeys,
    profile,
    handedness: profile.dominantHand,
    bagAssetMirrored,
    createdAt: Date.now(),
  };
}

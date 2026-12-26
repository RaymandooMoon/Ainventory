/**
 * vton2d/progressiveSynthesisServer.ts — Progressive VTON server calls: per-angle synthesizer and single-shot 4x2 sheet path.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { AI_CONSENT_DECLINED_REASON, AI_CONSENT_REQUIRED_CODE } from '../aiConsentGate.ts';
import { normalizeTopTuckMode } from '../../shared/topTuckMode.js';
import { apiFetch, isStaticStandaloneWithoutApi } from '../../utils/api.ts';
import { extractVtonQuotaFields } from '../../utils/vtonQuotaNotice.ts';
import { ensureTransparentCutout, removeModelBackgroundToPng } from '../cutoutService.ts';
import { getCurrentDeviceMemberId } from '../deviceOwner.ts';
import { logVtonQcFailure, type MasterAnchorLandmarks } from '../vtonQualityControl.ts';
import { selectOptimalStudioKeyHex } from '../weatherPromptBuilder.ts';
import { requestVtonViaAsyncQueue } from './asyncJobQueue.ts';
import { saveCharacterIdentityAnchorFromZeroSlice } from './characterAnchor.ts';
import { normalizeTurnaroundDataUrlsToFloorBaseline } from './floorBaseline.ts';
import { buildVtonRequestAuthHeaders, extractStudioKeyColorInputs } from './imagePayload.ts';
import { sanitizeImageCandidate } from './primitives.ts';
import { sliceTurnaround2x2Sheet } from './sheetSlicer.ts';
import {
  buildAiVtonCacheKey,
  markCacheKeyTransparentVerified,
  persistAiVtonSlices,
} from './sliceCache.ts';
import type {
  ProgressiveSingleAngleContext,
  ProgressiveSingleShotSheetContext,
} from './synthesisContext.ts';
import { TURNAROUND_ANGLES } from './turnaroundAngles.ts';
import type {
  AiVtonSynthesisOutcome,
  CachedAiVtonSlice,
  TurnaroundAngleDeg,
  VtonNotificationPopup,
  VtonServerResponse,
} from './types.ts';

/** Maps thrown VTON request errors to canonical status-capsule / fallback reason codes. */
export function mapVtonRequestErrorReason(
  err: unknown,
  isParentAbort: boolean,
  isLocalTimeoutAbort: boolean
): string {
  if (isParentAbort) return 'aborted';
  const errObj = err as {
    status?: number;
    isTimeout?: boolean;
    isBackendUnavailable?: boolean;
    data?: { code?: string; error?: string };
  } | null;
  const errorCode = String(errObj?.data?.code || errObj?.data?.error || '').trim();
  if (errorCode === AI_CONSENT_REQUIRED_CODE) return AI_CONSENT_DECLINED_REASON;
  if (errObj?.status === 403 && errorCode === 'PREMIUM_REQUIRED_360') {
    return 'premium_required_360';
  }
  if (errObj?.status === 429 && errorCode === 'DAILY_VTON_QUOTA_EXCEEDED') {
    return 'daily_vton_quota_exceeded';
  }
  const isTimeout =
    Boolean(errObj?.isTimeout) ||
    isLocalTimeoutAbort ||
    (err instanceof Error && err.name === 'AbortError');
  if (isTimeout) return 'vton_timeout';
  if (errObj?.isBackendUnavailable) return 'backend_unavailable';
  return 'network_or_runtime_error';
}

/** Builds the per-angle server synthesizer used by the progressive orchestrator. */
export function createProgressiveSingleAngleSynthesizer(ctx: ProgressiveSingleAngleContext) {
  const {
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
  } = ctx;
  return async (
    targetAngle: TurnaroundAngleDeg,
    masterAnchorDataUrl: string | null,
    masterLandmarks?: MasterAnchorLandmarks | null,
    secondaryAnchor?: { angleDeg: TurnaroundAngleDeg; imageDataUrl: string } | null,
    handednessOverride?: 'right' | 'left' | null,
    singleOpts?: { skipVisionQc?: boolean }
  ): Promise<{
    rawImageUrl: string | null;
    cutoutUrl: string | null;
    angleSlices?: Partial<Record<TurnaroundAngleDeg, string>> | null;
    sheetImageUrl?: string | null;
    frontOnlyDegraded?: boolean;
    fallbackView?: string | null;
    notificationPopup?: VtonNotificationPopup | null;
    qcAttempts?: number;
    qcReasons?: string[];
    failedAngles?: number[];
    modelName: string;
    cached: boolean;
    latencyMs: number;
    reason: string | null;
    effectiveBagHandedness: 'right' | 'left' | null;
    quotaRefunded?: boolean;
    quotaRefundSkippedReason?: string | null;
  }> => {
    const angleController = new AbortController();
    const onParentAbort = () => angleController.abort();
    if (request.signal) {
      if (request.signal.aborted) {
        angleController.abort();
      } else {
        request.signal.addEventListener('abort', onParentAbort, { once: true });
      }
    }
    const timeoutId = setTimeout(() => {
      angleController.abort();
    }, PER_ANGLE_FETCH_TIMEOUT_MS);

    const activeAngleHandedness =
      handednessOverride === 'left' || handednessOverride === 'right'
        ? handednessOverride
        : effectiveProfile.dominantHand;

    try {
      const json = await requestVtonViaAsyncQueue(
        {
          mode,
          styleMode,
          viewAngleDeg: targetAngle,
          turnaroundSheet: false,
          ...(singleOpts?.skipVisionQc ? { skipVisionQc: true } : {}),
          weather: serializedWeatherPayload,
          saggingFit: Boolean(request.saggingFit),
          topTuckMode: normalizeTopTuckMode(request.topTuckMode),
          profileKey: serverProfileConfig.profileKey,
          handedness: activeAngleHandedness,
          avatarSpec: effectiveProfile.avatarSpec,
          avatarConfigHash: effectiveProfile.avatarConfigHash,
          portraitDataUrl: effectivePortraitUrl,
          ...(masterAnchorDataUrl ? { masterAnchorDataUrl } : {}),
          ...(secondaryAnchor
            ? {
                secondaryAnchorDataUrl: secondaryAnchor.imageDataUrl,
                secondaryAnchorAngleDeg: secondaryAnchor.angleDeg,
              }
            : {}),
          profile: {
            ...(effectiveProfile.gender === 'male' || effectiveProfile.gender === 'female'
              ? { gender: effectiveProfile.gender }
              : {}),
            dominantHand: activeAngleHandedness,
            handedness: activeAngleHandedness,
            skinToneHex: effectiveProfile.skinToneHex,
            personalColor: effectiveProfile.personalColor,
            heightCm: effectiveProfile.heightCm,
            weightKg: effectiveProfile.weightKg,
            bodyShape: effectiveProfile.bodyShape,
            ...(effectiveProfile.bodyFatPct !== null && effectiveProfile.bodyFatPct !== undefined
              ? { bodyFatPct: effectiveProfile.bodyFatPct }
              : {}),
            ...(effectiveProfile.inbodyType ? { inbodyType: effectiveProfile.inbodyType } : {}),
            shoulderScale: effectiveProfile.shoulderScale,
            waistScale: effectiveProfile.waistScale,
            hipScale: effectiveProfile.hipScale,
            portraitDataUrl: effectivePortraitUrl,
            ...(storedCharacterAnchorUrl
              ? { characterAnchorDataUrl: storedCharacterAnchorUrl }
              : {}),
            avatarSpec: effectiveProfile.avatarSpec,
            avatarConfigHash: effectiveProfile.avatarConfigHash,
            styleMode,
            viewAngleDeg: targetAngle,
            turnaroundSheet: false,
          },
          slots: serializedSlots,
          forceRefresh: Boolean(request.forceRefresh),
        },
        {
          headers: reqHeaders,
          signal: angleController.signal,
          preferAsync: targetAngle === 0,
        }
      );
      const resolvedBagHand: 'right' | 'left' | null =
        json?.effectiveBagHandedness === 'left' || json?.effectiveBagHandedness === 'right'
          ? json.effectiveBagHandedness
          : null;
      const rawUrl = sanitizeImageCandidate(
        json?.compositeImageUrl ?? json?.afterImageUrl ?? null
      );
      if (!rawUrl || json?.geminiUsed === false || json?.angleQcFailed) {
        return {
          rawImageUrl: null,
          cutoutUrl: null,
          modelName: String(json?.model || 'gemini-nano-banana-3'),
          cached: false,
          latencyMs: Number(json?.latencyMs) || 0,
          reason: json?.fallbackReason || 'gemini_synthesis_failed',
          effectiveBagHandedness: resolvedBagHand,
          ...extractVtonQuotaFields(json),
        };
      }
      if (request.signal?.aborted) {
        return {
          rawImageUrl: null,
          cutoutUrl: null,
          modelName: String(json?.model || 'gemini-nano-banana-3'),
          cached: false,
          latencyMs: 0,
          reason: 'aborted',
          effectiveBagHandedness: resolvedBagHand,
        };
      }
      const isDegradedFrontOnly =
        Boolean(json?.frontOnlyDegraded) || json?.fallbackView === 'positive-only';
      const isSheetPayload =
        targetAngle === 0 &&
        !isDegradedFrontOnly &&
        (json?.layout === 'turnaround_4x2' ||
          json?.layout === 'turnaround_3x2' ||
          json?.layout === 'turnaround_2x2');
      const isSingleNativeAlpha = Boolean(json?.nativeAlpha);
      const singleStudioKeyHex = isSingleNativeAlpha
        ? null
        : selectOptimalStudioKeyHex(extractStudioKeyColorInputs(serializedSlots));
      const singleCutoutOpts = isSingleNativeAlpha
        ? { nativeAlpha: true }
        : { studioKeyHex: singleStudioKeyHex };
      if (isSheetPayload) {
        const sliced = await sliceTurnaround2x2Sheet(rawUrl, {
          layout: json.layout,
          hasEquippedBag,
          studioKeyHex: singleStudioKeyHex,
          nativeAlpha: isSingleNativeAlpha,
        });
        if (request.signal?.aborted) {
          return {
            rawImageUrl: null,
            cutoutUrl: null,
            modelName: String(json?.model || 'gemini-nano-banana-3'),
            cached: false,
            latencyMs: 0,
            reason: 'aborted',
            effectiveBagHandedness: resolvedBagHand,
          };
        }
        return {
          rawImageUrl: rawUrl,
          cutoutUrl: sliced[0] || null,
          angleSlices: sliced,
          sheetImageUrl: rawUrl,
          frontOnlyDegraded: false,
          modelName: String(json?.model || 'gemini-nano-banana-3'),
          cached: Boolean(json?.cached),
          latencyMs: Number(json?.latencyMs) || 0,
          reason: null,
          effectiveBagHandedness: resolvedBagHand,
        };
      }
      const cutout = await ensureTransparentCutout(
        await removeModelBackgroundToPng(rawUrl, singleCutoutOpts),
        singleCutoutOpts
      );
      const singleMap: Partial<Record<TurnaroundAngleDeg, string>> = {
        [targetAngle]: cutout,
      };
      await normalizeTurnaroundDataUrlsToFloorBaseline(
        singleMap,
        targetAngle !== 0 ? masterLandmarks : null
      );
      const normalizedCutout = singleMap[targetAngle] || cutout;
      return {
        rawImageUrl: rawUrl,
        cutoutUrl: normalizedCutout,
        sheetImageUrl: rawUrl,
        frontOnlyDegraded: isDegradedFrontOnly,
        fallbackView: json?.fallbackView || null,
        notificationPopup: json?.notificationPopup || null,
        qcAttempts: Number(json?.qcAttempts) || 0,
        qcReasons: Array.isArray(json?.qcReasons) ? json.qcReasons : [],
        failedAngles: Array.isArray(json?.failedAngles) ? json.failedAngles : [],
        modelName: String(json?.model || 'gemini-nano-banana-3'),
        cached: Boolean(json?.cached),
        latencyMs: Number(json?.latencyMs) || 0,
        reason: isDegradedFrontOnly ? json?.fallbackReason || 'qc_front_only_fallback' : null,
        effectiveBagHandedness: resolvedBagHand,
        ...(isDegradedFrontOnly ? extractVtonQuotaFields(json) : {}),
      };
    } catch (err) {
      const isParentAbort = Boolean(request.signal?.aborted);
      return {
        rawImageUrl: null,
        cutoutUrl: null,
        modelName: 'gemini-nano-banana-3',
        cached: false,
        latencyMs: 0,
        reason: mapVtonRequestErrorReason(err, isParentAbort, angleController.signal.aborted),
        effectiveBagHandedness: null,
        ...extractVtonQuotaFields(err),
      };
    } finally {
      clearTimeout(timeoutId);
      if (request.signal) {
        request.signal.removeEventListener('abort', onParentAbort);
      }
    }
  };
}

/** Single-shot high-res 4x2 sheet path of the progressive orchestrator (one paid call, all angles). */
function createAskId(): string {
  const webCrypto = globalThis.crypto;
  if (typeof webCrypto?.randomUUID === 'function') return webCrypto.randomUUID();
  return Array.from(webCrypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function synthesizeProgressiveSingleShotSheet(ctx: ProgressiveSingleShotSheetContext): Promise<AiVtonSynthesisOutcome> {
  const {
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
  } = ctx;
  const ownerIdAtStart = expectedOwnerId ?? getCurrentDeviceMemberId();
  if (getCurrentDeviceMemberId() !== ownerIdAtStart) {
    return buildEmptyOutcome('aborted');
  }
  const sheetController = new AbortController();
  const sheetTimeoutId = setTimeout(() => sheetController.abort(), 135_000);
  const onParentSheetAbort = () => sheetController.abort();
  request.signal?.addEventListener('abort', onParentSheetAbort, { once: true });

  try {
    const targetSheetLayout = request.turnaroundLayout || 'turnaround_4x2';
    callbacks?.onRequestSent?.();
    const json = await apiFetch<VtonServerResponse>('/vton/synthesize', {
      method: 'POST',
      headers: reqHeaders,
      signal: sheetController.signal,
      body: JSON.stringify({
        // Sent again unchanged after a broken connection, so that one ask costs one try.
        askId: createAskId(),
        mode,
        styleMode,
        viewAngleDeg: 0,
        turnaroundSheet: true,
        turnaroundLayout: targetSheetLayout,
        ...(request.skipVisionQc ? { skipVisionQc: true } : {}),
        weather: serializedWeatherPayload,
        saggingFit: Boolean(request.saggingFit),
              topTuckMode: normalizeTopTuckMode(request.topTuckMode),
        ...(request.correctionHint ? { correctionHint: String(request.correctionHint).trim().slice(0, 360) } : {}),
        profileKey: serverProfileConfig.profileKey,
        handedness: effectiveProfile.dominantHand,
        avatarSpec: effectiveProfile.avatarSpec,
        avatarConfigHash: effectiveProfile.avatarConfigHash,
        portraitDataUrl: effectivePortraitUrl,
        profile: {
          ...(effectiveProfile.gender === 'male' || effectiveProfile.gender === 'female'
            ? { gender: effectiveProfile.gender }
            : {}),
          dominantHand: effectiveProfile.dominantHand,
          handedness: effectiveProfile.dominantHand,
          skinToneHex: effectiveProfile.skinToneHex,
          personalColor: effectiveProfile.personalColor,
          heightCm: effectiveProfile.heightCm,
          weightKg: effectiveProfile.weightKg,
          bodyShape: effectiveProfile.bodyShape,
                ...(effectiveProfile.bodyFatPct !== null && effectiveProfile.bodyFatPct !== undefined
                  ? { bodyFatPct: effectiveProfile.bodyFatPct }
                  : {}),
                ...(effectiveProfile.inbodyType ? { inbodyType: effectiveProfile.inbodyType } : {}),
          shoulderScale: effectiveProfile.shoulderScale,
          waistScale: effectiveProfile.waistScale,
          hipScale: effectiveProfile.hipScale,
          portraitDataUrl: effectivePortraitUrl,
          ...(storedCharacterAnchorUrl
            ? { characterAnchorDataUrl: storedCharacterAnchorUrl }
            : {}),
          avatarSpec: effectiveProfile.avatarSpec,
          avatarConfigHash: effectiveProfile.avatarConfigHash,
          styleMode,
          viewAngleDeg: 0,
          turnaroundSheet: true,
          turnaroundLayout: targetSheetLayout,
        },
        slots: serializedSlots,
        forceRefresh: Boolean(request.forceRefresh),
      }),
    });

    if (request.signal?.aborted || getCurrentDeviceMemberId() !== ownerIdAtStart) {
      return buildEmptyOutcome('aborted');
    }

    const rawComposite = sanitizeImageCandidate(
      json?.compositeImageUrl ?? json?.afterImageUrl ?? null
    );
    if (
      !rawComposite ||
      json?.geminiUsed === false ||
      json?.provider === 'flatlay-fallback'
    ) {
      return {
        ...buildEmptyOutcome(json?.fallbackReason || 'gemini_synthesis_failed'),
        ...extractVtonQuotaFields(json),
      };
    }

    const modelName = String(json?.model || 'gemini-nano-banana-3');
    const isSheetNativeAlpha = Boolean(json?.nativeAlpha);
    const resolvedLayout = json?.layout || targetSheetLayout;
    const isSheetPayload =
      resolvedLayout === 'turnaround_4x2' ||
      resolvedLayout === 'turnaround_3x2' ||
      resolvedLayout === 'turnaround_2x2';
    const nowTs = Date.now();
    const entriesToPersist: CachedAiVtonSlice[] = [];

    const sheetStudioKeyHex = isSheetNativeAlpha
      ? null
      : selectOptimalStudioKeyHex(extractStudioKeyColorInputs(serializedSlots));
    if (isSheetPayload && !json?.frontOnlyDegraded && json?.fallbackView !== 'positive-only') {
      const sliced = await sliceTurnaround2x2Sheet(rawComposite, {
        layout: resolvedLayout,
        hasEquippedBag,
        studioKeyHex: sheetStudioKeyHex,
        nativeAlpha: isSheetNativeAlpha,
      });
      if (request.signal?.aborted || getCurrentDeviceMemberId() !== ownerIdAtStart) {
        return buildEmptyOutcome('aborted');
      }

      for (const angle of TURNAROUND_ANGLES) {
        const sliceUrl = sliced[angle];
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
          sheetImageUrl: angle === 0 ? rawComposite : null,
          outfitLabel,
          garmentLabels,
          slotGarmentIds,
          equippedCount: equippedGarments.length,
          model: modelName,
          updatedAt: nowTs,
        });
      }
    } else {
      const fastCutoutOpts = isSheetNativeAlpha
        ? { nativeAlpha: true }
        : { studioKeyHex: sheetStudioKeyHex };
      const zeroCut = await ensureTransparentCutout(
        await removeModelBackgroundToPng(rawComposite, fastCutoutOpts),
        fastCutoutOpts
      );
      if (request.signal?.aborted || getCurrentDeviceMemberId() !== ownerIdAtStart) {
        return buildEmptyOutcome('aborted');
      }
      const zeroMap: Partial<Record<TurnaroundAngleDeg, string>> = { 0: zeroCut };
      await normalizeTurnaroundDataUrlsToFloorBaseline(zeroMap);
      if (request.signal?.aborted || getCurrentDeviceMemberId() !== ownerIdAtStart) {
        return buildEmptyOutcome('aborted');
      }
      const finalZero = zeroMap[0] || zeroCut;
      collectedSlices[0] = finalZero;
      markCacheKeyTransparentVerified(zeroCacheKey);
      entriesToPersist.push({
        cacheKey: zeroCacheKey,
        avatarConfigHash: profile.avatarConfigHash,
        outfitComboId,
        styleMode,
        angleDeg: 0,
        weatherMood,
        effectiveWeather,
        imageUrl: finalZero,
        sheetImageUrl: rawComposite,
        outfitLabel,
        garmentLabels,
        slotGarmentIds,
        equippedCount: equippedGarments.length,
        model: modelName,
        updatedAt: nowTs,
      });
    }

    const isDegradedFrontOnly =
      Boolean(json?.frontOnlyDegraded) ||
      json?.fallbackView === 'positive-only' ||
      getReadyAnglesList().length <= 1;

    if (!isDegradedFrontOnly && entriesToPersist.length > 0) {
      const persistedSlices = await persistAiVtonSlices(entriesToPersist, {
        expectedOwnerId: ownerIdAtStart,
      });
      if (!persistedSlices || getCurrentDeviceMemberId() !== ownerIdAtStart) {
        return buildEmptyOutcome('aborted');
      }
    }

    if (getCurrentDeviceMemberId() !== ownerIdAtStart) {
      return buildEmptyOutcome('aborted');
    }

    const finalZeroUrl = collectedSlices[0] || null;
    if (!finalZeroUrl) {
      return {
        ...buildEmptyOutcome('gemini_synthesis_failed'),
        ...extractVtonQuotaFields(json),
      };
    }

    if (characterAnchorKey) {
      const anchorBackdropHex = selectOptimalStudioKeyHex(
        extractStudioKeyColorInputs(serializedSlots)
      );
      void saveCharacterIdentityAnchorFromZeroSlice({
        anchorKey: characterAnchorKey,
        zeroSliceDataUrl: finalZeroUrl,
        backdropHex: anchorBackdropHex,
        expectedOwnerId: ownerIdAtStart,
      });
    }

    if (isDegradedFrontOnly) {
      logVtonQcFailure({
        outfitComboId,
        avatarConfigHash: profile.avatarConfigHash,
        attempts: Number(json?.qcAttempts) || 3,
        reasons:
          Array.isArray(json?.qcReasons) && json.qcReasons.length > 0
            ? json.qcReasons
            : [json?.fallbackReason || 'qc_front_only_fallback'],
        failedAngles: Array.isArray(json?.failedAngles) ? json.failedAngles : [],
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
            attempts: Number(json?.qcAttempts) || 3,
            reasons:
              Array.isArray(json?.qcReasons) && json.qcReasons.length > 0
                ? json.qcReasons
                : [json?.fallbackReason || 'qc_front_only_fallback'],
            failedAngles: Array.isArray(json?.failedAngles) ? json.failedAngles : [],
            equippedSlots: equippedSlotKeys,
            handedness: profile.dominantHand,
            frontOnlyFallback: true,
            provider: 'server-vton-qc',
            model: modelName,
          }),
        }).catch(() => {});
      }
    } else {
      callbacks?.onAngleReady?.({
        angleDeg: 0,
        imageUrl: finalZeroUrl,
        sheetImageUrl: rawComposite,
        isMasterAnchor: true,
        readyAngles: getReadyAnglesList(),
        elapsedMs: Date.now() - startedAt,
        allSlices: { ...collectedSlices },
        fromCache: Boolean(json?.cached),
        serverLatencyMs: Number(json?.latencyMs) || 0,
      });
    }

    return {
      ok: true,
      fallbackToFlatLay: false,
      frontOnlyDegraded: isDegradedFrontOnly,
      ...(isDegradedFrontOnly
        ? {
            fallbackView: json?.fallbackView || 'positive-only',
            notificationPopup: json?.notificationPopup ?? {
              code: 'QC_FRONT_ONLY_FALLBACK',
              durationMs: 3000,
              messageKo: '일시적인 통신 오류로 정면 모습만 표시됩니다.',
              messageEn: 'Due to a temporary connection issue, only the front view is shown.',
            },
            qcAttempts: Number(json?.qcAttempts) || 3,
            ...extractVtonQuotaFields(json),
          }
        : {}),
      reason: isDegradedFrontOnly ? json?.fallbackReason || 'qc_front_only_fallback' : null,
      mode,
      provider: 'gemini-vton',
      styleMode,
      angleDeg: 0,
      weatherMood,
      effectiveWeather,
      avatarConfigHash: profile.avatarConfigHash,
      outfitComboId,
      cacheKey: zeroCacheKey,
      fromCache: Boolean(json?.cached),
      cacheLayer: json?.cached ? 'server' : 'fresh',
      imageUrl: finalZeroUrl,
      sheetImageUrl: rawComposite,
      angleSlices: { ...collectedSlices },
      equippedCount: equippedGarments.length,
      equippedSlotKeys,
      profile,
      handedness: profile.dominantHand,
      bagAssetMirrored,
      createdAt: Date.now(),
    };
  } catch (err) {
    return {
      ...buildEmptyOutcome(
        mapVtonRequestErrorReason(
          err,
          Boolean(request.signal?.aborted),
          sheetController.signal.aborted
        )
      ),
      ...extractVtonQuotaFields(err),
    };
  } finally {
    clearTimeout(sheetTimeoutId);
    request.signal?.removeEventListener('abort', onParentSheetAbort);
  }
}

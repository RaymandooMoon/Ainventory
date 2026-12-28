/**
 * vton2d/geminiSynthesisRecovery.ts — Gemini flight recovery paths: front-only fallback, per-angle repair and unpassed-QC rescue.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { normalizeTopTuckMode } from '../../shared/topTuckMode.js';
import { apiFetch } from '../../utils/api.ts';
import { ensureTransparentCutout, removeModelBackgroundToPng } from '../cutoutService.ts';
import { logVtonQcFailure } from '../vtonQualityControl.ts';
import { selectOptimalStudioKeyHex } from '../weatherPromptBuilder.ts';
import { normalizeTurnaroundDataUrlsToFloorBaseline } from './floorBaseline.ts';
import { buildVtonRequestAuthHeaders, extractStudioKeyColorInputs } from './imagePayload.ts';
import { sanitizeImageCandidate } from './primitives.ts';
import { buildAiVtonCacheKey } from './sliceCache.ts';
import { inspectCutoutDataUrlIntegrity } from './sliceIntegrity.ts';
import type {
  GeminiAngleRepairContext,
  GeminiFrontOnlyDegradedContext,
  GeminiUnpassedQcContext,
} from './synthesisContext.ts';
import type { AiVtonSynthesisOutcome, TurnaroundAngleDeg, VtonServerResponse } from './types.ts';

/** Front-only (positive-only) degraded server response: cut out, floor-normalize and return the 0° slice. */
export async function buildGeminiFrontOnlyDegradedOutcome(ctx: GeminiFrontOnlyDegradedContext): Promise<AiVtonSynthesisOutcome> {
  const {
    mode,
    styleMode,
    weatherMood,
    effectiveWeather,
    profile,
    equippedGarments,
    equippedSlotKeys,
    outfitComboId,
    bagAssetMirrored,
    now,
    maxQcAttempts,
    json,
    rawComposite,
    studioKeyHex,
    nativeAlpha,
  } = ctx;
  const isNativeAlpha = Boolean(nativeAlpha ?? json?.nativeAlpha);
  const cutoutOpts = isNativeAlpha
    ? { nativeAlpha: true }
    : studioKeyHex
      ? { studioKeyHex }
      : undefined;
  const zeroCut = await ensureTransparentCutout(
    await removeModelBackgroundToPng(rawComposite, cutoutOpts),
    cutoutOpts
  );
  const zeroMap: Partial<Record<TurnaroundAngleDeg, string>> = { 0: zeroCut };
  await normalizeTurnaroundDataUrlsToFloorBaseline(zeroMap);
  const finalZeroUrl = zeroMap[0] || zeroCut;
  const zeroCacheKey = buildAiVtonCacheKey({
    avatarConfigHash: profile.avatarConfigHash,
    outfitComboId,
    styleMode,
    effectiveWeather,
    angleDeg: 0,
  });
  logVtonQcFailure({
    outfitComboId,
    avatarConfigHash: profile.avatarConfigHash,
    attempts: Number(json.qcAttempts) || maxQcAttempts,
    reasons:
      Array.isArray(json.qcReasons) && json.qcReasons.length > 0
        ? json.qcReasons
        : [json.fallbackReason || 'qc_front_only_fallback'],
    failedAngles: Array.isArray(json.failedAngles) ? json.failedAngles : [],
    frontOnlyFallback: true,
  });
  return {
    ok: true,
    fallbackToFlatLay: false,
    frontOnlyDegraded: true,
    fallbackView: json.fallbackView || 'positive-only',
    notificationPopup: json.notificationPopup ?? {
      code: 'QC_FRONT_ONLY_FALLBACK',
      durationMs: 3000,
      messageKo: '일시적인 통신 오류로 정면 모습만 표시됩니다.',
      messageEn: 'Due to a temporary connection issue, only the front view is shown.',
    },
    qcAttempts: Number(json.qcAttempts) || maxQcAttempts,
    reason: json.fallbackReason || 'qc_front_only_fallback',
    mode,
    provider: 'gemini-vton',
    styleMode,
    angleDeg: 0,
    weatherMood,
    effectiveWeather,
    avatarConfigHash: profile.avatarConfigHash,
    outfitComboId,
    cacheKey: zeroCacheKey,
    fromCache: false,
    cacheLayer: 'fresh',
    imageUrl: finalZeroUrl,
    angleSlices: { 0: finalZeroUrl },
    equippedCount: equippedGarments.length,
    equippedSlotKeys,
    bodyEstimated: Boolean(profile.bodyEstimated),
    profile,
    handedness: profile.dominantHand,
    bagAssetMirrored,
    createdAt: now,
  };
}

/** Builds the per-angle repair attempt used when sliced sheet cells fail the integrity check. */
export function createGeminiAngleRepairAttempt(ctx: GeminiAngleRepairContext) {
  const {
    request,
    mode,
    styleMode,
    serverProfileConfig,
    effectiveSignal,
    serializedSlots,
    effectivePortraitUrl,
    effectiveProfile,
    isStaticStandalone,
    storedCharacterAnchorUrl,
    serializedWeatherPayload,
    synthesisSource,
    sliced,
  } = ctx;
  return async (repairAngle: TurnaroundAngleDeg) => {
    try {
      let repairRaw: string | null = null;
      let repairNativeAlpha = false;
      if (synthesisSource === 'gemini' && !isStaticStandalone) {
        const reqHeaders = buildVtonRequestAuthHeaders({
          'X-Profile-Key': serverProfileConfig.profileKey,
        });
        const serverRepair = await apiFetch<VtonServerResponse>('/vton/synthesize', {
          method: 'POST',
          headers: reqHeaders,
          ...(effectiveSignal ? { signal: effectiveSignal } : {}),
          body: JSON.stringify({
            mode,
            styleMode,
            viewAngleDeg: repairAngle,
            turnaroundSheet: false,
            weather: serializedWeatherPayload,
            saggingFit: Boolean(request.saggingFit),
            topTuckMode: normalizeTopTuckMode(request.topTuckMode),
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
              viewAngleDeg: repairAngle,
              turnaroundSheet: false,
            },
            slots: serializedSlots,
            forceRefresh: true,
          }),
        });
        repairRaw = sanitizeImageCandidate(
          serverRepair?.compositeImageUrl ?? serverRepair?.afterImageUrl ?? null
        );
        repairNativeAlpha = Boolean(serverRepair?.nativeAlpha);
      }
      if (repairRaw) {
        const repairCutoutOpts = repairNativeAlpha
          ? { nativeAlpha: true }
          : {
              studioKeyHex: selectOptimalStudioKeyHex(
                extractStudioKeyColorInputs(serializedSlots)
              ),
            };
        const repairCut = await ensureTransparentCutout(
          await removeModelBackgroundToPng(repairRaw, repairCutoutOpts),
          repairCutoutOpts
        );
        const repairCheck = await inspectCutoutDataUrlIntegrity(repairCut);
        if (repairCheck.ok) {
          sliced[repairAngle] = repairCut;
        }
      }
    } catch {
      // ignore single-angle repair failure and fall through to symmetric mirror check
    }
  };
}

/** Resolves the outcome when no attempt passed pixel QC (0° rescue, QC failure log, front-only or flat-lay fallback). */
export async function resolveGeminiUnpassedQcOutcome(ctx: GeminiUnpassedQcContext): Promise<AiVtonSynthesisOutcome> {
  const {
    request,
    mode,
    styleMode,
    angleDeg,
    weatherMood,
    effectiveWeather,
    serverProfileConfig,
    profile,
    equippedGarments,
    equippedSlotKeys,
    outfitComboId,
    bagAssetMirrored,
    cacheKey,
    buildAbortedOutcome,
    effectiveSignal,
    serializedSlots,
    effectivePortraitUrl,
    effectiveProfile,
    isStaticStandalone,
    now,
    isFatalReason,
    maxQcAttempts,
    serializedWeatherPayload,
    lastQcReport,
    lastFailureReason,
    lastModelName,
  } = ctx;
  let {
    bestValidZeroSlice,
  } = ctx;
  // Rescue attempt: if all 3 multi-angle sheet attempts failed QC and even 0° was invalid,
  // synthesize a single dedicated 0° front portrait so we can honor the 3s front-only fallback cleanly.
  if (!bestValidZeroSlice && !isFatalReason(lastFailureReason) && !effectiveSignal?.aborted) {
    try {
      let rescueRaw: string | null = null;
      let rescueNativeAlpha = false;
      if (!isStaticStandalone) {
        const reqHeaders = buildVtonRequestAuthHeaders({
          'X-Profile-Key': serverProfileConfig.profileKey,
        });
        const serverRescue = await apiFetch<VtonServerResponse>('/vton/synthesize', {
          method: 'POST',
          headers: reqHeaders,
          ...(effectiveSignal ? { signal: effectiveSignal } : {}),
          body: JSON.stringify({
            mode,
            styleMode,
            viewAngleDeg: 0,
            turnaroundSheet: false,
            weather: serializedWeatherPayload,
            saggingFit: Boolean(request.saggingFit),
            topTuckMode: normalizeTopTuckMode(request.topTuckMode),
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
              avatarSpec: effectiveProfile.avatarSpec,
              avatarConfigHash: effectiveProfile.avatarConfigHash,
              styleMode,
              viewAngleDeg: 0,
              turnaroundSheet: false,
            },
            slots: serializedSlots,
            forceRefresh: true,
          }),
        });
        rescueRaw = sanitizeImageCandidate(
          serverRescue?.compositeImageUrl ?? serverRescue?.afterImageUrl ?? null
        );
        rescueNativeAlpha = Boolean(serverRescue?.nativeAlpha);
      }
      if (rescueRaw && !effectiveSignal?.aborted) {
        const rescueCutoutOpts = rescueNativeAlpha
          ? { nativeAlpha: true }
          : {
              studioKeyHex: selectOptimalStudioKeyHex(
                extractStudioKeyColorInputs(serializedSlots)
              ),
            };
        const rescueCut = await ensureTransparentCutout(
          await removeModelBackgroundToPng(rescueRaw, rescueCutoutOpts),
          rescueCutoutOpts
        );
        const rescueCheck = await inspectCutoutDataUrlIntegrity(rescueCut);
        if (rescueCheck.ok) {
          const rescueMap: Partial<Record<TurnaroundAngleDeg, string>> = { 0: rescueCut };
          await normalizeTurnaroundDataUrlsToFloorBaseline(rescueMap);
          bestValidZeroSlice = rescueMap[0] || rescueCut;
        }
      }
    } catch {
      // Ignore rescue error and fall back gracefully
    }
  }

  if (effectiveSignal?.aborted) {
    return buildAbortedOutcome();
  }

  if (!isFatalReason(lastFailureReason)) {
    const failureReasons = lastQcReport?.reasons || [lastFailureReason || 'qc_failed'];
    const failedAngles = lastQcReport?.failedAngles || [];
    logVtonQcFailure({
      outfitComboId,
      avatarConfigHash: profile.avatarConfigHash,
      attempts: maxQcAttempts,
      reasons: failureReasons,
      failedAngles,
      frontOnlyFallback: Boolean(bestValidZeroSlice),
    });
    if (!isStaticStandalone) {
      void apiFetch('/vton/qc-failure-log', {
        method: 'POST',
        headers: buildVtonRequestAuthHeaders({
          'Content-Type': 'application/json',
          'X-Profile-Key': serverProfileConfig.profileKey,
        }),
        body: JSON.stringify({
          comboHash: outfitComboId,
          avatarConfigHash: profile.avatarConfigHash,
          attempts: maxQcAttempts,
          reasons: failureReasons,
          failedAngles,
          equippedSlots: equippedSlotKeys,
          handedness: profile.dominantHand,
          frontOnlyFallback: Boolean(bestValidZeroSlice),
          provider: 'client-vton-qc',
          model: lastModelName,
        }),
      }).catch(() => {});
    }
  }

  if (bestValidZeroSlice && !isFatalReason(lastFailureReason)) {
    const zeroCacheKey = buildAiVtonCacheKey({
      avatarConfigHash: profile.avatarConfigHash,
      outfitComboId,
      styleMode,
      effectiveWeather,
      angleDeg: 0,
    });
    return {
      ok: true,
      fallbackToFlatLay: false,
      frontOnlyDegraded: true,
      fallbackView: 'positive-only',
      notificationPopup: {
        code: 'QC_FRONT_ONLY_FALLBACK',
        durationMs: 3000,
        messageKo: '일시적인 통신 오류로 정면 모습만 표시됩니다.',
        messageEn: 'Due to a temporary connection issue, only the front view is shown.',
      },
      qcAttempts: maxQcAttempts,
      reason: 'qc_front_only_fallback',
      mode,
      provider: 'gemini-vton',
      styleMode,
      angleDeg: 0,
      weatherMood,
      effectiveWeather,
      avatarConfigHash: profile.avatarConfigHash,
      outfitComboId,
      cacheKey: zeroCacheKey,
      fromCache: false,
      cacheLayer: 'fresh',
      imageUrl: bestValidZeroSlice,
      angleSlices: { 0: bestValidZeroSlice },
      equippedCount: equippedGarments.length,
      equippedSlotKeys,
      bodyEstimated: Boolean(profile.bodyEstimated),
      profile,
      handedness: profile.dominantHand,
      bagAssetMirrored,
      createdAt: now,
    };
  }

  return {
    ok: false,
    fallbackToFlatLay: true,
    frontOnlyDegraded: false,
    reason: lastFailureReason || 'gemini_api_key_not_configured',
    mode,
    provider: 'flatlay-lookbook',
    styleMode,
    angleDeg,
    weatherMood,
    effectiveWeather,
    avatarConfigHash: profile.avatarConfigHash,
    outfitComboId,
    cacheKey,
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
  };
}

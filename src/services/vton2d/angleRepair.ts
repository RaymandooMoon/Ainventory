/**
 * vton2d/angleRepair.ts — Single-angle VTON repair request.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { normalizeTopTuckMode } from '../../shared/topTuckMode.js';
import { apiFetch } from '../../utils/api.ts';
import { extractVtonQuotaFields, vtonQuotaFieldsOfFailure } from '../../utils/vtonQuotaNotice.ts';
import { ensureTransparentCutout, removeModelBackgroundToPng } from '../cutoutService.ts';
import { getCurrentDeviceMemberId } from '../deviceOwner.ts';
import { fetchServerProfileConfig, getCachedServerHandedness } from '../profileConfigService.ts';
import { normalizeHandedness } from '../vtonQualityControl.ts';
import {
  resolveEffectiveWeatherFromRaw,
  selectOptimalStudioKeyHex,
} from '../weatherPromptBuilder.ts';
import { normalizeTurnaroundDataUrlsToFloorBaseline } from './floorBaseline.ts';
import {
  buildMultimodalSlotsPayload,
  buildVtonRequestAuthHeaders,
  encodeImageUrlToInlineDataUrl,
  extractStudioKeyColorInputs,
} from './imagePayload.ts';
import { sanitizeImageCandidate } from './primitives.ts';
import { computeOutfitComboId, normalizeGenderNeutralProfile } from './profile.ts';
import {
  buildAiVtonCacheKey,
  markCacheKeyTransparentVerified,
  persistAiVtonSlices,
} from './sliceCache.ts';
import type {
  AiVtonSynthesisRequest,
  NormalizedVtonProfile,
  TurnaroundAngleDeg,
  VtonServerResponse,
} from './types.ts';
import {
  normalizeViewerMode,
  normalizeVtonStyleMode,
  normalizeWeatherMoodKey,
} from './viewerPreferences.ts';

/**
 * Fast (~5-8s) single-angle repair anchored to the verified 0° Front Master Anchor.
 * Replaces ONLY `targetAngle` in memory + IndexedDB cache without regenerating the other 7 angles.
 */
export async function repairSingleVtonAngle(
  request: AiVtonSynthesisRequest,
  targetAngle: TurnaroundAngleDeg,
  frontMasterDataUrl: string | null,
  correctionHint = ''
): Promise<{
  ok: boolean;
  angleDeg: TurnaroundAngleDeg;
  imageUrl: string | null;
  model: string | null;
  reason: string | null;
  bodyEstimated?: boolean;
  quotaRefunded?: boolean;
  quotaRefundSkippedReason?: string | null;
  quotaUnknown?: true;
}> {
  // 단일 각도 교정 시작 시점의 회원 ID를 고정한다.
  const expectedOwnerId = getCurrentDeviceMemberId();
  const buildAbortedRepair = () => ({
    ok: false,
    angleDeg: targetAngle,
    imageUrl: null,
    model: null,
    reason: 'aborted',
  });
  if (request.signal?.aborted) {
    return buildAbortedRepair();
  }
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
  if (request.signal?.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) {
    return buildAbortedRepair();
  }
  const profile = normalizeGenderNeutralProfile({
    ...request,
    ...(serverProfileConfig.hasStoredRecord
      ? { handedness: serverProfileConfig.handedness }
      : {}),
  });
  const styleMode = normalizeVtonStyleMode(request.styleMode);
  const weatherMood = normalizeWeatherMoodKey(request.weather);
  const effectiveWeather = resolveEffectiveWeatherFromRaw(request.weather);
  const serializedWeatherPayload =
    request.weather && typeof request.weather === 'object'
      ? {
          ...request.weather,
          effectiveWeather: request.weather.effectiveWeather ?? effectiveWeather,
          mood: request.weather.mood ?? weatherMood,
        }
      : { effectiveWeather, mood: weatherMood };

  const { outfitComboId, equippedGarments } = computeOutfitComboId(
    request.slots,
    profile.dominantHand,
    { saggingFit: Boolean(request.saggingFit), topTuckMode: normalizeTopTuckMode(request.topTuckMode) }
  );
  if (equippedGarments.length === 0) {
    return { ok: false, angleDeg: targetAngle, imageUrl: null, model: null, reason: 'empty_outfit' };
  }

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

  const [serializedSlots, encodedPortrait, encodedAnchor] = await Promise.all([
    buildMultimodalSlotsPayload(equippedGarments, profile.dominantHand),
    profile.portraitDataUrl
      ? encodeImageUrlToInlineDataUrl(profile.portraitDataUrl)
      : Promise.resolve(null),
    targetAngle !== 0 && frontMasterDataUrl
      ? encodeImageUrlToInlineDataUrl(frontMasterDataUrl)
      : Promise.resolve(null),
  ]);
  if (request.signal?.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) {
    return buildAbortedRepair();
  }
  const effectivePortraitUrl = encodedPortrait || profile.portraitDataUrl || null;
  const effectiveProfile: NormalizedVtonProfile =
    effectivePortraitUrl !== profile.portraitDataUrl
      ? { ...profile, portraitDataUrl: effectivePortraitUrl }
      : profile;
  const masterAnchorPayload =
    targetAngle !== 0 ? encodedAnchor || frontMasterDataUrl || null : null;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 55_000);
  const onParentAbort = () => controller.abort();
  request.signal?.addEventListener('abort', onParentAbort, { once: true });
  if (request.signal?.aborted) {
    clearTimeout(timeoutId);
    request.signal?.removeEventListener('abort', onParentAbort);
    return buildAbortedRepair();
  }

  try {
    const json = await apiFetch<VtonServerResponse>('/vton/synthesize', {
      method: 'POST',
      headers: reqHeaders,
      signal: controller.signal,
      body: JSON.stringify({
        mode,
        styleMode,
        viewAngleDeg: targetAngle,
        turnaroundSheet: false,
        angleRepair: true,
        skipVisionQc: true,
        weather: serializedWeatherPayload,
        saggingFit: Boolean(request.saggingFit),
                topTuckMode: normalizeTopTuckMode(request.topTuckMode),
        ...(correctionHint.trim()
          ? { correctionHint: correctionHint.trim().slice(0, 360) }
          : {}),
        ...(masterAnchorPayload ? { masterAnchorDataUrl: masterAnchorPayload } : {}),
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
          viewAngleDeg: targetAngle,
          turnaroundSheet: false,
        },
        slots: serializedSlots,
        forceRefresh: true,
      }),
    });

    if (request.signal?.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) {
      return buildAbortedRepair();
    }

    const rawComposite = sanitizeImageCandidate(
      json?.compositeImageUrl ?? json?.afterImageUrl ?? null
    );
    if (!rawComposite || json?.geminiUsed === false || json?.provider === 'flatlay-fallback') {
      return {
        ok: false,
        angleDeg: targetAngle,
        imageUrl: null,
        model: null,
        reason: json?.fallbackReason || 'gemini_synthesis_failed',
        ...extractVtonQuotaFields(json),
      };
    }

    const isNativeAlpha = Boolean(json?.nativeAlpha);
    const angleStudioKeyHex = isNativeAlpha
      ? null
      : selectOptimalStudioKeyHex(extractStudioKeyColorInputs(serializedSlots));
    const cutoutOpts = isNativeAlpha
      ? { nativeAlpha: true }
      : { studioKeyHex: angleStudioKeyHex };
    const rawCut = await ensureTransparentCutout(
      await removeModelBackgroundToPng(rawComposite, cutoutOpts),
      cutoutOpts
    );
    if (request.signal?.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) {
      return buildAbortedRepair();
    }

    const alignMap: Partial<Record<TurnaroundAngleDeg, string>> = { [targetAngle]: rawCut };
    if (targetAngle !== 0 && frontMasterDataUrl) {
      alignMap[0] = frontMasterDataUrl;
    }
    await normalizeTurnaroundDataUrlsToFloorBaseline(alignMap);
    if (request.signal?.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) {
      return buildAbortedRepair();
    }
    const finalUrl = alignMap[targetAngle] || rawCut;
    const modelName = String(json?.model || 'gemini-nano-banana-3');
    const entryCacheKey = buildAiVtonCacheKey({
      avatarConfigHash: profile.avatarConfigHash,
      outfitComboId,
      styleMode,
      effectiveWeather,
      angleDeg: targetAngle,
    });
    markCacheKeyTransparentVerified(entryCacheKey);
    const persisted = await persistAiVtonSlices(
      [
        {
          cacheKey: entryCacheKey,
          avatarConfigHash: profile.avatarConfigHash,
          outfitComboId,
          styleMode,
          angleDeg: targetAngle,
          weatherMood,
          effectiveWeather,
          imageUrl: finalUrl,
          sheetImageUrl: null,
          outfitLabel,
          garmentLabels,
          slotGarmentIds,
          equippedCount: equippedGarments.length,
          bodyEstimated: Boolean(profile.bodyEstimated),
          model: modelName,
          updatedAt: Date.now(),
        },
      ],
      { expectedOwnerId }
    );
    if (!persisted || getCurrentDeviceMemberId() !== expectedOwnerId) {
      return buildAbortedRepair();
    }

    return {
      ok: true,
      angleDeg: targetAngle,
      imageUrl: finalUrl,
      model: modelName,
      reason: null,
      bodyEstimated: Boolean(profile.bodyEstimated),
    };
  } catch (err) {
    return {
      ok: false,
      angleDeg: targetAngle,
      imageUrl: null,
      model: null,
      reason: err instanceof Error ? err.message : 'repair_failed',
      ...(request.signal?.aborted ? {} : vtonQuotaFieldsOfFailure(err)),
    };
  } finally {
    clearTimeout(timeoutId);
    request.signal?.removeEventListener('abort', onParentAbort);
  }
}

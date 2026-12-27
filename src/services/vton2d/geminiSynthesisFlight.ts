/**
 * vton2d/geminiSynthesisFlight.ts — Single Gemini synthesis flight (server sheet request, slicing, pixel QC, persistence).
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { AI_CONSENT_DECLINED_REASON, isAiConsentRequiredError } from '../aiConsentGate.ts';
import { normalizeTopTuckMode } from '../../shared/topTuckMode.js';
import { apiFetch, isStaticStandaloneWithoutApi } from '../../utils/api.ts';
import { ensureTransparentCutout, removeModelBackgroundToPng } from '../cutoutService.ts';
import { getCurrentDeviceMemberId } from '../deviceOwner.ts';
import {
  evaluateTurnaroundConsistencyQc,
  type TurnaroundConsistencyQcReport,
  type VtonQcSliceMetrics,
} from '../vtonQualityControl.ts';
import { selectOptimalStudioKeyHex } from '../weatherPromptBuilder.ts';
import { flipDataUrlHorizontally } from './artifactScrub.ts';
import {
  computeCharacterIdentityAnchorKey,
  getStoredCharacterIdentityAnchor,
  saveCharacterIdentityAnchorFromZeroSlice,
} from './characterAnchor.ts';
import { normalizeTurnaroundDataUrlsToFloorBaseline } from './floorBaseline.ts';
import {
  buildGeminiFrontOnlyDegradedOutcome,
  createGeminiAngleRepairAttempt,
  resolveGeminiUnpassedQcOutcome,
} from './geminiSynthesisRecovery.ts';
import {
  buildMultimodalSlotsPayload,
  buildVtonRequestAuthHeaders,
  encodeImageUrlToInlineDataUrl,
  extractStudioKeyColorInputs,
} from './imagePayload.ts';
import { sanitizeImageCandidate } from './primitives.ts';
import { sliceTurnaround2x2Sheet } from './sheetSlicer.ts';
import {
  buildAiVtonCacheKey,
  markCacheKeyTransparentVerified,
  persistAiVtonSlices,
} from './sliceCache.ts';
import { inspectCutoutDataUrlIntegrity, inspectDataUrlQcMetrics } from './sliceIntegrity.ts';
import type { GeminiSynthesisFlightContext } from './synthesisContext.ts';
import { TURNAROUND_ANGLES } from './turnaroundAngles.ts';
import type {
  AiVtonSynthesisOutcome,
  CachedAiVtonSlice,
  InFlightAiEntry,
  NormalizedVtonProfile,
  TurnaroundAngleDeg,
  VtonServerResponse,
} from './types.ts';

export const inFlightAiRequests = new Map<string, InFlightAiEntry>();

export function isFatalGeminiSynthesisReason(reason?: string | null): boolean {
  return (
    reason === 'aborted' ||
    reason === 'gemini_api_key_not_configured' ||
    reason === 'gemini_invalid_api_key' ||
    reason === 'gemini_leaked_key' ||
    reason === 'gemini_billing_required' ||
    reason === 'daily_vton_quota_exceeded'
  );
}

export function isDailyVtonQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as {
    status?: unknown;
    data?: { code?: unknown; error?: unknown } | null;
  };
  if (Number(candidate.status) !== 429) return false;
  const code = String(candidate.data?.code || candidate.data?.error || '').trim();
  return code === 'DAILY_VTON_QUOTA_EXCEEDED';
}

/** Runs one de-duplicated Gemini synthesis flight (hoisted verbatim from the former in-function async IIFE). */
export async function runGeminiSynthesisFlight(ctx: GeminiSynthesisFlightContext): Promise<AiVtonSynthesisOutcome> {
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
    hasEquippedBag,
    bagAssetMirrored,
    cacheKey,
    useTurnaroundSheet,
    flightKey,
    buildAbortedOutcome,
    effectiveSignal,
    flightEntry,
    expectedOwnerId,
  } = ctx;
  const ownerIdAtStart = expectedOwnerId ?? getCurrentDeviceMemberId();
  try {
    const [serializedSlots, encodedPortrait] = await Promise.all([
      buildMultimodalSlotsPayload(equippedGarments, profile.dominantHand),
      profile.portraitDataUrl
        ? encodeImageUrlToInlineDataUrl(profile.portraitDataUrl)
        : Promise.resolve(null),
    ]);
    // 전처리 중 회원이 바뀌었으면 서버로 이전 회원 사진을 보내지 않고 중단한다.
    if (getCurrentDeviceMemberId() !== ownerIdAtStart) {
      return buildAbortedOutcome();
    }
    const effectivePortraitUrl = encodedPortrait || profile.portraitDataUrl || null;
    const effectiveProfile: NormalizedVtonProfile =
      effectivePortraitUrl !== profile.portraitDataUrl
        ? { ...profile, portraitDataUrl: effectivePortraitUrl }
        : profile;

    const isStaticStandalone = isStaticStandaloneWithoutApi();

    const characterAnchorKey =
      styleMode === 'stylized_isometric' && !effectivePortraitUrl
        ? computeCharacterIdentityAnchorKey(effectiveProfile)
        : null;
    const storedCharacterAnchorUrl = characterAnchorKey
      ? getStoredCharacterIdentityAnchor(characterAnchorKey)
      : null;

    const now = Date.now();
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

    const isFatalReason = isFatalGeminiSynthesisReason;

    const maxQcAttempts = useTurnaroundSheet ? 1 : 3;
    const serializedWeatherPayload =
      request.weather && typeof request.weather === 'object'
        ? {
            ...request.weather,
            effectiveWeather: request.weather.effectiveWeather ?? effectiveWeather,
            mood: request.weather.mood ?? weatherMood,
          }
        : { mood: weatherMood, effectiveWeather };
    let bestValidZeroSlice: string | null = null;
    let lastQcReport: TurnaroundConsistencyQcReport | null = null;
    let lastFailureReason: string | null = null;
    let lastModelName: string | null = null;

    let passedSlices: Partial<Record<TurnaroundAngleDeg, string>> | null = null;
    let passedEntries: CachedAiVtonSlice[] = [];
    let passedCached = false;

    for (let attempt = 1; attempt <= maxQcAttempts; attempt += 1) {
      if (effectiveSignal?.aborted || getCurrentDeviceMemberId() !== ownerIdAtStart) {
        lastFailureReason = 'aborted';
        break;
      }

      const attemptForceRefresh = Boolean(request.forceRefresh) || attempt > 1;
      let json: VtonServerResponse = {
        ok: false,
        fallbackReason: 'gemini_api_key_not_configured',
        compositeImageUrl: null,
      };
      let rawComposite: string | null = null;
      let synthesisSource: 'gemini' | null = null;

      if (!isStaticStandalone) {
        const reqHeaders = buildVtonRequestAuthHeaders({
          'X-Profile-Key': serverProfileConfig.profileKey,
        });

        try {
          json = await apiFetch<VtonServerResponse>('/vton/synthesize', {
            method: 'POST',
            headers: reqHeaders,
            timeoutMs: 120_000,
            ...(effectiveSignal ? { signal: effectiveSignal } : {}),
            body: JSON.stringify({
              mode,
              styleMode,
              viewAngleDeg: angleDeg,
              turnaroundSheet: useTurnaroundSheet,
              ...(useTurnaroundSheet
                ? { turnaroundLayout: request.turnaroundLayout || 'turnaround_4x2' }
                : {}),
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
                viewAngleDeg: angleDeg,
                turnaroundSheet: useTurnaroundSheet,
              },
              ...(request.masterAnchorDataUrl
                ? { masterAnchorDataUrl: request.masterAnchorDataUrl }
                : {}),
              ...(request.skipVisionQc ? { skipVisionQc: true } : {}),
              slots: serializedSlots,
              forceRefresh: attemptForceRefresh,
            }),
          });
          rawComposite = sanitizeImageCandidate(
            json?.compositeImageUrl ?? json?.afterImageUrl ?? null
          );
          if (
            (rawComposite || json?.panelImages) &&
            json?.geminiUsed !== false &&
            (json?.provider === 'gemini-vton' || Boolean(json?.geminiUsed))
          ) {
            synthesisSource = 'gemini';
          }
        } catch (serverErr) {
          const isServerAbort =
            Boolean(effectiveSignal?.aborted) ||
            (serverErr instanceof Error && serverErr.name === 'AbortError');
          const serverStatus =
            serverErr && typeof serverErr === 'object' && 'status' in serverErr
              ? Number((serverErr as { status?: number }).status)
              : 0;
          const isServerTimeout =
            serverStatus === 408 ||
            serverStatus === 504 ||
            Boolean(
              serverErr &&
                typeof serverErr === 'object' &&
                'isTimeout' in serverErr &&
                (serverErr as { isTimeout?: boolean }).isTimeout
            );
          json = {
            ok: false,
            fallbackReason: isServerAbort
              ? 'aborted'
              : isAiConsentRequiredError(serverErr)
                ? AI_CONSENT_DECLINED_REASON
                : isDailyVtonQuotaExceededError(serverErr)
                  ? 'daily_vton_quota_exceeded'
                  : isServerTimeout
                    ? 'vton_timeout'
                    : serverStatus === 413
                      ? 'payload_too_large'
                      : serverStatus > 0
                        ? `http_${serverStatus}`
                        : 'backend_unavailable',
            compositeImageUrl: null,
          };
          rawComposite = null;
        }
      }

      if (getCurrentDeviceMemberId() !== ownerIdAtStart) {
        return buildAbortedOutcome();
      }

      if (!rawComposite && !json?.panelImages) {
        lastFailureReason = json?.fallbackReason || 'gemini_api_key_not_configured';
        if (isFatalReason(lastFailureReason)) {
          break;
        }
        continue;
      }

      const modelName = String(json.model || 'gemini-nano-banana-3');
      lastModelName = modelName;
      const isNativeAlpha = Boolean(json.nativeAlpha);
      const angleSlices: Partial<Record<TurnaroundAngleDeg, string>> = {};
      const entriesToPersist: CachedAiVtonSlice[] = [];
      const isTurnaroundResponse = json.layout
        ? json.layout === 'turnaround_4x2' ||
          json.layout === 'turnaround_3x2' ||
          json.layout === 'turnaround_2x2'
        : useTurnaroundSheet;

      const flightStudioKeyHex = isNativeAlpha
        ? null
        : selectOptimalStudioKeyHex(extractStudioKeyColorInputs(serializedSlots));
      const flightCutoutOpts = isNativeAlpha
        ? { nativeAlpha: true }
        : { studioKeyHex: flightStudioKeyHex };

      if (
        rawComposite &&
        (json.frontOnlyDegraded || json.fallbackView === 'positive-only')
      ) {
        return await buildGeminiFrontOnlyDegradedOutcome({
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
          studioKeyHex: flightStudioKeyHex,
          nativeAlpha: isNativeAlpha,
        });
      }

      if (json.panelImages && typeof json.panelImages === 'object') {
        for (const a of TURNAROUND_ANGLES) {
          const rawCandidate = sanitizeImageCandidate(json.panelImages[String(a)]);
          if (rawCandidate) {
            const candidate = await ensureTransparentCutout(
              await removeModelBackgroundToPng(rawCandidate, flightCutoutOpts),
              flightCutoutOpts
            );
            const entryCacheKey = buildAiVtonCacheKey({
              avatarConfigHash: profile.avatarConfigHash,
              outfitComboId,
              styleMode,
              effectiveWeather,
              angleDeg: a,
            });
            markCacheKeyTransparentVerified(entryCacheKey);
            angleSlices[a] = candidate;
            entriesToPersist.push({
              cacheKey: entryCacheKey,
              avatarConfigHash: profile.avatarConfigHash,
              outfitComboId,
              styleMode,
              angleDeg: a,
              weatherMood,
              effectiveWeather,
              imageUrl: candidate,
              sheetImageUrl: null,
              outfitLabel,
              garmentLabels,
              slotGarmentIds,
              equippedCount: equippedGarments.length,
              bodyEstimated: Boolean(profile.bodyEstimated),
              model: modelName,
              updatedAt: now,
            });
          }
        }
      } else if (rawComposite && isTurnaroundResponse) {
        const resolvedSheetLayout = json.layout || request.turnaroundLayout || 'turnaround_4x2';
        const sliced = await sliceTurnaround2x2Sheet(rawComposite, {
          layout: resolvedSheetLayout,
          hasEquippedBag,
          studioKeyHex: flightStudioKeyHex,
          nativeAlpha: isNativeAlpha,
        });

        // Cost-safe single-shot 4x2 mode: skip per-angle paid repair fan-out (1 sheet call = 1 charge)
        const badAngles: TurnaroundAngleDeg[] = [];
        if (resolvedSheetLayout !== 'turnaround_4x2') {
          const integrityEntries = await Promise.all(
            TURNAROUND_ANGLES.map(async (a) => {
              const url = sliced[a];
              if (!url) return [a, { ok: false, reason: 'too_small', fgHeightRatio: 0 }] as const;
              const rep = await inspectCutoutDataUrlIntegrity(url);
              return [a, rep] as const;
            })
          );
          for (const [a, rep] of integrityEntries) {
            if (!rep.ok) badAngles.push(a);
          }
        }

        if (badAngles.length > 0 && !effectiveSignal?.aborted) {
          const repairTargets =
            badAngles.length <= 2
              ? badAngles
              : Array.from(new Set<TurnaroundAngleDeg>([angleDeg, 0, ...badAngles])).slice(0, 6);

          const attemptRepairAngle = createGeminiAngleRepairAttempt({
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
          });

          // Bound concurrency to 3 requests at a time and retry up to 2 attempts if still cropped
          for (let i = 0; i < repairTargets.length; i += 3) {
            if (effectiveSignal?.aborted) break;
            await Promise.all(
              repairTargets.slice(i, i + 3).map(async (targetAngle) => {
                if (effectiveSignal?.aborted) return;
                await attemptRepairAngle(targetAngle);
                if (effectiveSignal?.aborted) return;
                const post = sliced[targetAngle]
                  ? await inspectCutoutDataUrlIntegrity(sliced[targetAngle]!)
                  : { ok: false };
                if (!post.ok && !effectiveSignal?.aborted) {
                  await attemptRepairAngle(targetAngle);
                }
              })
            );
          }
        }

        const hasAsymmetricOutfit = equippedSlotKeys.some(
          (sk) =>
            sk === 'accessory' ||
            sk === 'acc_umbrella' ||
            sk === 'umbrella' ||
            sk.endsWith('_left') ||
            sk.endsWith('_right')
        );

        // Last-resort headless/half-body guard ONLY for symmetric outfits (never flip asymmetric bags/umbrellas onto the wrong shoulder!)
        if (!hasAsymmetricOutfit) {
          for (const a of badAngles) {
            const recheck = sliced[a]
              ? await inspectCutoutDataUrlIntegrity(sliced[a]!)
              : { ok: false };
            if (!recheck.ok) {
              const mirrorPartner: Partial<Record<TurnaroundAngleDeg, TurnaroundAngleDeg[]>> = {
                135: [225, 90],
                225: [135, 90],
                180: [135, 225],
              };
              const candidates = mirrorPartner[a] || [];
              for (const partnerAngle of candidates) {
                if (!sliced[partnerAngle]) continue;
                const partnerCheck = await inspectCutoutDataUrlIntegrity(sliced[partnerAngle]!);
                if (partnerCheck.ok) {
                  sliced[a] =
                    partnerAngle === 135 || partnerAngle === 225
                      ? a === 180
                        ? sliced[partnerAngle]!
                        : await flipDataUrlHorizontally(sliced[partnerAngle]!)
                      : await flipDataUrlHorizontally(sliced[partnerAngle]!);
                  break;
                }
              }
            }
          }
        }

        // Pre-normalization QC: catch cropped / thigh-cut / headless raw slices BEFORE floor-baseline rescaling masks fgHeightRatio!
        let preNormQcPassed = true;
        if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
          const rawMetricsByAngle: Partial<Record<number, VtonQcSliceMetrics>> = {};
          await Promise.all(
            TURNAROUND_ANGLES.map(async (a) => {
              const rawUrl = sliced[a];
              if (!rawUrl) return;
              const m = await inspectDataUrlQcMetrics(rawUrl, flightStudioKeyHex);
              if (m) rawMetricsByAngle[a] = m;
            })
          );
          if (Object.keys(rawMetricsByAngle).length > 0) {
            const rawQc = evaluateTurnaroundConsistencyQc(rawMetricsByAngle);
            lastQcReport = rawQc;
            if (rawQc.frontValid && sliced[0]) {
              const zeroMap: Partial<Record<TurnaroundAngleDeg, string>> = { 0: sliced[0] };
              await normalizeTurnaroundDataUrlsToFloorBaseline(zeroMap);
              bestValidZeroSlice = zeroMap[0] || sliced[0];
            }
            preNormQcPassed = rawQc.ok;
          }
        }

        // Re-normalize ALL 6 final slices together after single-angle repairs so every angle
        // shares identical 3:4 aspect canvas dimensions, 0.955 floor baseline, uniform 0.79 height, and dead-center spine X.
        await normalizeTurnaroundDataUrlsToFloorBaseline(sliced);

        for (const a of TURNAROUND_ANGLES) {
          const sliceUrl =
            sliced[a] ||
            (await ensureTransparentCutout(
              await removeModelBackgroundToPng(rawComposite, flightCutoutOpts),
              flightCutoutOpts
            ));
          const entryCacheKey = buildAiVtonCacheKey({
            avatarConfigHash: profile.avatarConfigHash,
            outfitComboId,
            styleMode,
            effectiveWeather,
            angleDeg: a,
          });
          markCacheKeyTransparentVerified(entryCacheKey);
          angleSlices[a] = sliceUrl;
          entriesToPersist.push({
            cacheKey: entryCacheKey,
            avatarConfigHash: profile.avatarConfigHash,
            outfitComboId,
            styleMode,
            angleDeg: a,
            weatherMood,
            effectiveWeather,
            imageUrl: sliceUrl,
            sheetImageUrl: a === 0 ? rawComposite : null,
            outfitLabel,
            garmentLabels,
            slotGarmentIds,
            equippedCount: equippedGarments.length,
            bodyEstimated: Boolean(profile.bodyEstimated),
            model: modelName,
            updatedAt: now,
          });
        }

        if (!preNormQcPassed) {
          lastFailureReason = lastQcReport?.reasons?.[0] || 'qc_failed';
          continue;
        }
      } else if (rawComposite) {
        const cutoutComposite = await ensureTransparentCutout(
          await removeModelBackgroundToPng(rawComposite, flightCutoutOpts),
          flightCutoutOpts
        );
        const singleMap: Partial<Record<TurnaroundAngleDeg, string>> = {
          [angleDeg]: cutoutComposite,
        };
        await normalizeTurnaroundDataUrlsToFloorBaseline(singleMap);
        const normalizedSingle = singleMap[angleDeg] || cutoutComposite;
        markCacheKeyTransparentVerified(cacheKey);
        angleSlices[angleDeg] = normalizedSingle;
        entriesToPersist.push({
          cacheKey,
          avatarConfigHash: profile.avatarConfigHash,
          outfitComboId,
          styleMode,
          angleDeg,
          weatherMood,
          effectiveWeather,
          imageUrl: normalizedSingle,
          sheetImageUrl: rawComposite,
          outfitLabel,
          garmentLabels,
          slotGarmentIds,
          equippedCount: equippedGarments.length,
          bodyEstimated: Boolean(profile.bodyEstimated),
          model: modelName,
          updatedAt: now,
        });
      }

      // Pre-display Pixel QC verification across all generated angles (browser runtime)
      let qcPassed = true;
      if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
        const metricsByAngle: Partial<Record<number, VtonQcSliceMetrics>> = {};
        await Promise.all(
          Object.entries(angleSlices).map(async ([k, url]) => {
            if (!url) return;
            const m = await inspectDataUrlQcMetrics(url, flightStudioKeyHex);
            if (m) {
              metricsByAngle[Number(k)] = m;
            }
          })
        );
        if (Object.keys(metricsByAngle).length > 0) {
          if (isTurnaroundResponse) {
            const qc = evaluateTurnaroundConsistencyQc(metricsByAngle);
            lastQcReport = qc;
            if (qc.frontValid && angleSlices[0]) {
              bestValidZeroSlice = angleSlices[0];
            }
            qcPassed = qc.ok;
          } else {
            const m = metricsByAngle[angleDeg] ?? metricsByAngle[0];
            if (m) {
              const singleOk =
                !m.clippedTop &&
                !m.clippedBottom &&
                !m.halfBody &&
                m.fgHeightRatio >= 0.48 &&
                m.interiorChromaRatio <= 0.045 &&
                (m.garmentCutoutHoleRatio ?? 0) <= 0.0045;
              if (singleOk && (angleSlices[0] || angleSlices[angleDeg])) {
                bestValidZeroSlice = angleSlices[0] || angleSlices[angleDeg] || bestValidZeroSlice;
              }
              qcPassed = singleOk;
            }
          }
        }
      }

      if (qcPassed) {
        passedSlices = angleSlices;
        passedEntries = entriesToPersist;
        passedCached = Boolean(json.cached);
        if (
          characterAnchorKey &&
          angleSlices[0] &&
          synthesisSource === 'gemini'
        ) {
          await saveCharacterIdentityAnchorFromZeroSlice({
            anchorKey: characterAnchorKey,
            zeroSliceDataUrl: angleSlices[0],
            backdropHex: flightStudioKeyHex,
            expectedOwnerId: ownerIdAtStart,
          });
        }
        break;
      }
      lastFailureReason = lastQcReport?.reasons?.[0] || 'qc_failed';
    }

    if (getCurrentDeviceMemberId() !== ownerIdAtStart) {
      return buildAbortedOutcome();
    }

    if (!passedSlices) {
      return await resolveGeminiUnpassedQcOutcome({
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
        bestValidZeroSlice,
        lastQcReport,
        lastFailureReason,
        lastModelName,
      });
    }

    const persistedSlices = await persistAiVtonSlices(passedEntries, {
      expectedOwnerId: ownerIdAtStart,
    });
    if (!persistedSlices || getCurrentDeviceMemberId() !== ownerIdAtStart) {
      return buildAbortedOutcome();
    }

    const finalImg = passedSlices[angleDeg] || passedSlices[0] || null;
    if (!finalImg) {
      return {
        ok: false,
        fallbackToFlatLay: true,
        frontOnlyDegraded: false,
        reason: 'gemini_empty_image_part',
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
        createdAt: now,
      };
    }

    return {
      ok: true,
      fallbackToFlatLay: false,
      frontOnlyDegraded: false,
      reason: null,
      mode,
      provider: 'gemini-vton',
      styleMode,
      angleDeg,
      weatherMood,
      effectiveWeather,
      avatarConfigHash: profile.avatarConfigHash,
      outfitComboId,
      cacheKey,
      fromCache: passedCached,
      cacheLayer: passedCached ? 'server' : 'fresh',
      imageUrl: finalImg,
      sheetImageUrl:
        passedEntries.find((entry) => entry.angleDeg === 0 && entry.sheetImageUrl)
          ?.sheetImageUrl ??
        passedEntries.find((entry) => Boolean(entry.sheetImageUrl))?.sheetImageUrl ??
        null,
      angleSlices: passedSlices,
      equippedCount: equippedGarments.length,
      equippedSlotKeys,
      bodyEstimated: Boolean(profile.bodyEstimated),
      profile,
      handedness: profile.dominantHand,
      bagAssetMirrored,
      createdAt: now,
    };
  } catch (err) {
    const isAbort =
      Boolean(effectiveSignal?.aborted) ||
      (err instanceof Error && err.name === 'AbortError');
    const status =
      err && typeof err === 'object' && 'status' in err
        ? Number((err as { status?: number }).status)
        : 0;
    const reason = isAbort
      ? 'aborted'
      : isDailyVtonQuotaExceededError(err)
        ? 'daily_vton_quota_exceeded'
        : status === 413
          ? 'payload_too_large'
          : status > 0
            ? `http_${status}`
            : 'network_or_runtime_error';
    return {
      ok: false,
      fallbackToFlatLay: true,
      reason,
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
  } finally {
    flightEntry.settled = true;
    if (inFlightAiRequests.get(flightKey) === flightEntry) {
      inFlightAiRequests.delete(flightKey);
    }
  }
}

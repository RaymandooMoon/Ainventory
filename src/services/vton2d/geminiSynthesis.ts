/**
 * vton2d/geminiSynthesis.ts — Gemini multi-angle VTON dispatcher: cache lookup, in-flight dedupe and flight orchestration.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { normalizeTopTuckMode } from '../../shared/topTuckMode.js';
import { type AvatarDominantHand, patchAvatarSpec } from '../avatarSpecStore.ts';
import { getCurrentDeviceMemberId } from '../deviceOwner.ts';
import { fetchServerProfileConfig } from '../profileConfigService.ts';
import {
  evaluateTurnaroundConsistencyQc,
  isBagGarmentItem,
  normalizeHandedness,
  type VtonQcSliceMetrics,
} from '../vtonQualityControl.ts';
import {
  CUTOUT_PIPELINE_VERSION,
  resolveEffectiveWeatherFromRaw,
} from '../weatherPromptBuilder.ts';
import { inFlightAiRequests, runGeminiSynthesisFlight } from './geminiSynthesisFlight.ts';
import { computeOutfitComboId, normalizeGenderNeutralProfile } from './profile.ts';
import { buildAiVtonCacheKey, readCachedAiVtonSlice } from './sliceCache.ts';
import { inspectDataUrlQcMetrics } from './sliceIntegrity.ts';
import {
  DEFAULT_TURNAROUND_ANGLE,
  normalizeTurnaroundAngleDeg,
  TURNAROUND_ANGLES,
} from './turnaroundAngles.ts';
import type {
  AiVtonSynthesisOutcome,
  AiVtonSynthesisRequest,
  InFlightAiEntry,
  TurnaroundAngleDeg,
} from './types.ts';
import {
  normalizeViewerMode,
  normalizeVtonStyleMode,
  normalizeWeatherMoodKey,
} from './viewerPreferences.ts';

/**
 * 100% Server-Side Gemini Multimodal Multi-Angle Virtual Try-On Dispatcher (Weather-Pose + RGBA Cutout v2).
 * - Zero procedural drawing or mathematical 2D mesh warping under ANY circumstance.
 * - Checks L1 Memory + L2 IndexedDB (`CUTOUT_PIPELINE_VERSION + avatarConfigHash + outfitComboId + styleMode + effectiveWeather + angleDeg`) first for 0ms hits.
 * - Requests a Turnaround Studio Sheet (`0°`, `45°`, `90°`, `135°`, `180°`, `225°`) from the server endpoint `/api/vton/synthesize`,
 *   cuts out true RGBA transparency (`removeModelBackgroundToPng` + `applyCornerBfsCutoutOnCanvas`),
 *   slices all angles as `image/png`, and caches them in IndexedDB.
 */
export function injectGarmentDetailPreservationPrompt(prompt: string): string {
  return `${prompt}\n\nCRITICAL DETAIL PRESERVATION: You MUST preserve all small embroidery, logos, brand emblems, and intricate patterns on the garment. Do not smooth out or hallucinate over these details; render them with high fidelity as they appear in the reference image.`;
}

export async function synthesizeGeminiMultiAngleVton(
  request: AiVtonSynthesisRequest
): Promise<AiVtonSynthesisOutcome> {
  // 피팅 요청 시작 시점의 회원 ID를 고정해 전환 후 오염을 막는다.
  const expectedOwnerId = getCurrentDeviceMemberId();
  const mode = normalizeViewerMode(request.legacyMode ?? request.mode);
  const styleMode = normalizeVtonStyleMode(request.styleMode);
  const angleDeg = normalizeTurnaroundAngleDeg(request.viewAngleDeg, DEFAULT_TURNAROUND_ANGLE);
  const weatherMood = normalizeWeatherMoodKey(request.weather);
  const effectiveWeather = resolveEffectiveWeatherFromRaw(request.weather);
  const baseProfile = normalizeGenderNeutralProfile(request);

  // Step 0: Explicitly check server-side profile configuration (`handedness`, default: `'right'`)
  // BEFORE cache lookup, slot serialization, or character rendering!
  const serverProfileConfig = await fetchServerProfileConfig(baseProfile.dominantHand);
  const explicitReqHand = request.handedness ?? request.dominantHand;
  const resolvedHandedness: AvatarDominantHand =
    explicitReqHand !== undefined &&
    explicitReqHand !== null &&
    String(explicitReqHand).trim() !== ''
      ? normalizeHandedness(explicitReqHand, serverProfileConfig.handedness)
      : serverProfileConfig.hasStoredRecord
        ? serverProfileConfig.handedness
        : baseProfile.dominantHand;

  if (
    getCurrentDeviceMemberId() === expectedOwnerId &&
    serverProfileConfig.hasStoredRecord &&
    serverProfileConfig.handedness !== baseProfile.dominantHand &&
    !request.avatarSpec
  ) {
    patchAvatarSpec({ dominantHand: serverProfileConfig.handedness });
  }

  const profile =
    resolvedHandedness !== baseProfile.dominantHand
      ? normalizeGenderNeutralProfile({
          ...request,
          handedness: resolvedHandedness,
          avatarConfigHash: null,
        })
      : baseProfile;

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

  const cacheKey = buildAiVtonCacheKey({
    avatarConfigHash: profile.avatarConfigHash,
    outfitComboId,
    styleMode,
    effectiveWeather,
    angleDeg,
  });

  if (!request.forceRefresh && getCurrentDeviceMemberId() === expectedOwnerId) {
    const cachedHit = await readCachedAiVtonSlice({
      avatarConfigHash: profile.avatarConfigHash,
      outfitComboId,
      styleMode,
      effectiveWeather,
      angleDeg,
    });
    if (cachedHit && getCurrentDeviceMemberId() === expectedOwnerId) {
      const angleSlices: Partial<Record<TurnaroundAngleDeg, string>> = {
        [angleDeg]: cachedHit.slice.imageUrl,
      };
      let cachedSheetImageUrl: string | null = cachedHit.slice.sheetImageUrl || null;
      await Promise.all(
        TURNAROUND_ANGLES.map(async (candidateAngle) => {
          if (candidateAngle === angleDeg) return;
          const other = await readCachedAiVtonSlice({
            avatarConfigHash: profile.avatarConfigHash,
            outfitComboId,
            styleMode,
            effectiveWeather,
            angleDeg: candidateAngle,
          });
          if (other) {
            angleSlices[candidateAngle] = other.slice.imageUrl;
            if (other.slice.sheetImageUrl && (candidateAngle === 0 || !cachedSheetImageUrl)) {
              cachedSheetImageUrl = other.slice.sheetImageUrl;
            }
          }
        })
      );
      let cachedQcValid = true;
      if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
        const cachedMetrics: Partial<Record<number, VtonQcSliceMetrics>> = {};
        await Promise.all(
          Object.entries(angleSlices).map(async ([k, url]) => {
            if (!url) return;
            const m = await inspectDataUrlQcMetrics(url);
            if (m) cachedMetrics[Number(k)] = m;
          })
        );
        if (Object.keys(cachedMetrics).length >= 2) {
          cachedQcValid = evaluateTurnaroundConsistencyQc(cachedMetrics).ok;
        } else if (cachedMetrics[angleDeg]) {
          const cm = cachedMetrics[angleDeg]!;
          cachedQcValid =
            !cm.clippedTop &&
            !cm.clippedBottom &&
            !cm.halfBody &&
            cm.fgHeightRatio >= 0.48 &&
            cm.interiorChromaRatio <= 0.045;
        }
      }
      if (cachedQcValid && getCurrentDeviceMemberId() === expectedOwnerId) {
        return {
          ok: true,
          fallbackToFlatLay: false,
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
          fromCache: true,
          cacheLayer: cachedHit.layer,
          imageUrl: cachedHit.slice.imageUrl,
          sheetImageUrl: cachedSheetImageUrl,
          angleSlices,
          equippedCount: equippedGarments.length,
          equippedSlotKeys,
          ...(typeof cachedHit.slice.bodyEstimated === 'boolean'
            ? { bodyEstimated: cachedHit.slice.bodyEstimated }
            : {}),
          profile,
          handedness: profile.dominantHand,
          bagAssetMirrored,
          createdAt: cachedHit.slice.updatedAt,
        };
      }
    }
  }

  const useTurnaroundSheet = request.turnaroundSheet !== false;
  const flightKey = `${expectedOwnerId}::${CUTOUT_PIPELINE_VERSION}::${profile.avatarConfigHash}::${outfitComboId}::${styleMode}::${effectiveWeather}::${useTurnaroundSheet ? 'sheet' : angleDeg}`;

  const buildAbortedOutcome = (): AiVtonSynthesisOutcome => ({
    ok: false,
    fallbackToFlatLay: true,
    reason: 'aborted',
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
  });

  if (request.signal?.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) {
    return buildAbortedOutcome();
  }

  const awaitEntryWithCallerSignal = (
    entry: InFlightAiEntry,
    callerSignal?: AbortSignal
  ): Promise<AiVtonSynthesisOutcome> => {
    if (!callerSignal) {
      return entry.promise;
    }
    if (callerSignal.aborted) {
      entry.subscriberCount = Math.max(0, entry.subscriberCount - 1);
      if (entry.subscriberCount <= 0 && !entry.settled) {
        entry.controller?.abort();
      }
      return Promise.resolve(buildAbortedOutcome());
    }
    return new Promise<AiVtonSynthesisOutcome>((resolve) => {
      let finished = false;
      const onAbort = () => {
        if (finished) return;
        finished = true;
        entry.subscriberCount = Math.max(0, entry.subscriberCount - 1);
        if (entry.subscriberCount <= 0 && !entry.settled) {
          entry.controller?.abort();
        }
        resolve(buildAbortedOutcome());
      };
      callerSignal.addEventListener('abort', onAbort, { once: true });
      entry.promise
        .then((shared) => {
          if (finished) return;
          finished = true;
          callerSignal.removeEventListener('abort', onAbort);
          resolve(shared);
        })
        .catch(() => {
          if (finished) return;
          finished = true;
          callerSignal.removeEventListener('abort', onAbort);
          resolve(buildAbortedOutcome());
        });
    });
  };

  if (!request.forceRefresh && inFlightAiRequests.has(flightKey)) {
    const existingEntry = inFlightAiRequests.get(flightKey)!;
    if (request.signal?.aborted) {
      return buildAbortedOutcome();
    }
    existingEntry.subscriberCount += 1;
    const shared = await awaitEntryWithCallerSignal(existingEntry, request.signal);
    if (shared.reason === 'aborted' && request.signal?.aborted) {
      return shared;
    }
    const targetImg = shared.angleSlices[angleDeg] || shared.imageUrl;
    return {
      ...shared,
      angleDeg,
      cacheKey,
      imageUrl: targetImg || null,
    };
  }

  const flightController =
    !request.forceRefresh && typeof AbortController !== 'undefined'
      ? new AbortController()
      : null;
  const effectiveSignal = flightController ? flightController.signal : request.signal;
  const flightEntry: InFlightAiEntry = {
    promise: Promise.resolve(buildAbortedOutcome()),
    subscriberCount: 1,
    settled: false,
    controller: flightController,
  };

  const runPromise = runGeminiSynthesisFlight({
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
  });

  flightEntry.promise = runPromise;
  if (!request.forceRefresh && !flightEntry.settled) {
    inFlightAiRequests.set(flightKey, flightEntry);
  }
  return awaitEntryWithCallerSignal(flightEntry, request.signal);
}

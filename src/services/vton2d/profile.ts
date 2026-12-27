/**
 * vton2d/profile.ts — Read-only portrait lookup, gender-neutral profile normalization and outfit combo identity.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import type { GarmentRecord } from '../../contracts/carbonDesignContract.ts';
import {
  getStudioSeedImageForGarment,
  resolveStudioSeedUrl,
} from '../../shared/garmentTaxonomy.js';
import { resolveTopTuckHashToken, type TopTuckMode } from '../../shared/topTuckMode.js';
import {
  bridgeLegacyPropsToAvatarSpec,
  computeAvatarConfigHash,
  sanitizeAvatarSpec,
} from '../avatarSpecStore.ts';
import {
  BODY_MEASUREMENT_LIMITS,
  getConfirmedBodyGender,
  getStoredBodySpec,
  normalizeBodyShape,
} from '../parametricAvatar3D.ts';
import { getConfirmedSkinGender } from '../skinProfileStore.ts';
import {
  findClosestSkinPreset,
  getStoredSkinProfile,
  normalizeSeasonKey,
} from '../skinToneAnalyzer.ts';
import { isBagGarmentItem, normalizeHandedness } from '../vtonQualityControl.ts';
import { normalizeCanonicalAvatarGender } from '../weatherPromptBuilder.ts';
import { clamp, fnvHashHex, sanitizeImageCandidate } from './primitives.ts';
import type {
  GenderNeutralProfileInput,
  NormalizedVtonProfile,
  PortraitLookupSources,
} from './types.ts';

const ORDERED_OUTFIT_SLOTS = [
  'headwear',
  'acc_head',
  'acc_eyes',
  'jwl_ear_left',
  'jwl_ear_right',
  'neckwear',
  'acc_neck',
  'jwl_neck',
  'outer',
  'outer_mid',
  'jwl_brooch',
  'top_mid',
  'top',
  'onepiece',
  'dress',
  'underwear_top',
  'underwear',
  'acc_belt',
  'bottom',
  'acc_wrist_left',
  'acc_wrist_right',
  'jwl_wrist_left',
  'jwl_wrist_right',
  'gloves',
  'acc_hand_left',
  'acc_hand_right',
  'jwl_ring_left',
  'jwl_ring_right',
  'socks',
  'shoes',
  'accessory',
  'acc_umbrella',
] as const;

const READONLY_PORTRAIT_STORAGE_KEYS = [
  'ainventory_user_portrait_v1',
  'ainventory_portrait_data_url',
  'ainventory_skin_profile_v1',
] as const;

export function resolveReadOnlyUserPortrait(
  sources?: PortraitLookupSources | null
): string | null {
  if (sources && typeof sources === 'object') {
    const directCandidates: unknown[] = [
      sources.personReferenceUrl,
      sources.portraitDataUrl,
      sources.skinProfile?.portraitDataUrl,
      sources.skinProfile?.previewDataUrl,
      sources.skinProfile?.photoUrl,
      sources.user?.portraitUrl,
      sources.user?.faceImageUrl,
      sources.user?.avatarUrl,
      sources.user?.photoUrl,
    ];
    for (const candidate of directCandidates) {
      const valid = sanitizeImageCandidate(candidate);
      if (valid) return valid;
    }
  }

  try {
    if (typeof localStorage !== 'undefined') {
      for (const storageKey of READONLY_PORTRAIT_STORAGE_KEYS) {
        try {
          const raw = localStorage.getItem(storageKey);
          if (!raw) continue;
          const direct = sanitizeImageCandidate(raw);
          if (direct) return direct;
          if (raw.startsWith('{')) {
            const parsed = JSON.parse(raw) as Record<string, unknown>;
            const nested =
              sanitizeImageCandidate(parsed.portraitDataUrl) ||
              sanitizeImageCandidate(parsed.previewDataUrl) ||
              sanitizeImageCandidate(parsed.photoUrl) ||
              sanitizeImageCandidate(parsed.dataUrl);
            if (nested) return nested;
          }
        } catch {
          // Ignore malformed storage entry
        }
      }
    }
  } catch {
    // Ignore storage access errors
  }
  return null;
}

export function normalizeGenderNeutralProfile(
  input?: GenderNeutralProfileInput | null
): NormalizedVtonProfile {
  const storedSkin = getStoredSkinProfile();
  const storedBody = getStoredBodySpec();

  const bridged = bridgeLegacyPropsToAvatarSpec({
    skinProfile: input?.skinProfile ?? storedSkin,
    bodySpec: input?.bodySpec ?? storedBody,
    user: input?.user ?? null,
  });

  const baseSpec = input?.avatarSpec ? sanitizeAvatarSpec(input.avatarSpec) : bridged.spec;
  const isSignedInMember = Boolean(input?.user && !input.user.isSampleDemo);
  const accountGender =
    input?.user?.gender === 'male' || input?.user?.gender === 'female'
      ? input.user.gender
      : null;
  const confirmedSkinGender = getConfirmedSkinGender(input?.skinProfile ?? storedSkin);
  const confirmedBodyGender = getConfirmedBodyGender(input?.bodySpec ?? storedBody);
  const explicitFrameGender =
    input?.avatarSpec?.framePreset === 'feminine' ||
    input?.avatarSpec?.framePreset === 'masculine'
      ? input.avatarSpec.framePreset
      : null;
  const rawGenderCandidate = isSignedInMember
    ? (input?.gender ??
      input?.profile?.gender ??
      explicitFrameGender ??
      accountGender ??
      confirmedSkinGender ??
      confirmedBodyGender ??
      (baseSpec.framePreset !== 'androgynous' ? baseSpec.framePreset : null))
    : (input?.gender ??
      input?.profile?.gender ??
      explicitFrameGender ??
      accountGender ??
      input?.bodySpec?.gender ??
      input?.skinProfile?.gender ??
      (baseSpec.framePreset !== 'androgynous' ? baseSpec.framePreset : null));
  const gender = normalizeCanonicalAvatarGender(rawGenderCandidate, baseSpec.framePreset);

  const rawSkinHex =
    input?.skinToneHex ||
    input?.profile?.skinToneHex ||
    input?.skinProfile?.skinToneHex ||
    baseSpec.appearance.skinToneHex ||
    storedSkin.skinToneHex ||
    '#DFBA9B';
  const closestPreset = findClosestSkinPreset(rawSkinHex);
  const personalColor = normalizeSeasonKey(
    input?.personalColor ||
      input?.profile?.personalColor ||
      input?.skinProfile?.personalColor ||
      baseSpec.appearance.personalColor ||
      storedSkin.personalColor ||
      closestPreset.personalColor
  );

  const heightCm = clamp(
    Math.round(
      Number(
        input?.heightCm ??
          input?.profile?.heightCm ??
          input?.bodySpec?.heightCm ??
          baseSpec.anthropometrics.heightCm ??
          input?.user?.heightCm ??
          172
      ) || 172
    ),
    BODY_MEASUREMENT_LIMITS.heightCm.min,
    BODY_MEASUREMENT_LIMITS.heightCm.max
  );
  const weightKg = clamp(
    Math.round(
      Number(
        input?.weightKg ??
          input?.profile?.weightKg ??
          input?.bodySpec?.weightKg ??
          baseSpec.anthropometrics.weightKg ??
          input?.user?.weightKg ??
          64
      ) || 64
    ),
    BODY_MEASUREMENT_LIMITS.weightKg.min,
    BODY_MEASUREMENT_LIMITS.weightKg.max
  );
  const hasPositiveFinite = (v: unknown): boolean =>
    v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) > 0;
  const specAnthro = input?.avatarSpec?.anthropometrics ?? null;
  const bodyEstimated =
    typeof input?.bodyEstimated === 'boolean'
      ? input.bodyEstimated
      : isSignedInMember
        ? specAnthro
          ? Boolean(
              specAnthro.heightEstimated === true ||
                specAnthro.weightEstimated === true ||
                (!hasPositiveFinite(input?.user?.heightCm) &&
                  specAnthro.heightEstimated !== false) ||
                (!hasPositiveFinite(input?.user?.weightKg) &&
                  specAnthro.weightEstimated !== false)
            )
          : input?.bodySpec &&
              (input.bodySpec.heightEstimated !== undefined ||
                input.bodySpec.weightEstimated !== undefined)
            ? Boolean(input.bodySpec.heightEstimated || input.bodySpec.weightEstimated)
            : !hasPositiveFinite(input?.user?.heightCm) ||
              !hasPositiveFinite(input?.user?.weightKg)
        : false;
  const bodyShape = normalizeBodyShape(
    input?.bodyShape ??
      input?.profile?.bodyShape ??
      input?.bodySpec?.bodyShape ??
      input?.user?.bodyShape ??
      baseSpec.archetypePreset
  );
  const rawBodyFatCandidate =
    input?.bodyFatPct ??
    input?.profile?.bodyFatPct ??
    input?.bodySpec?.bodyFatPct ??
    input?.user?.bodyFatPct ??
    null;
  const parsedBodyFat =
    rawBodyFatCandidate !== null &&
    rawBodyFatCandidate !== undefined &&
    Number.isFinite(Number(rawBodyFatCandidate))
      ? Number(clamp(Number(rawBodyFatCandidate), 4, 55).toFixed(1))
      : null;
  const rawInbodyCandidate =
    input?.inbodyType ??
    input?.profile?.inbodyType ??
    input?.bodySpec?.inbodyType ??
    (typeof input?.user?.inbodyType === 'string'
      ? input.user.inbodyType
      : input?.user?.inbodyType?.key) ??
    null;
  const inbodyType =
    typeof rawInbodyCandidate === 'string' && rawInbodyCandidate.trim()
      ? rawInbodyCandidate.trim().toLowerCase()
      : null;

  const shoulderScale = clamp(
    Number(
      input?.shoulderScale ??
        input?.bodySpec?.shoulderScale ??
        baseSpec.anthropometrics.shoulderScale ??
        1
    ) || 1,
    0.75,
    1.35
  );
  const waistScale = clamp(
    Number(
      input?.waistScale ??
        input?.bodySpec?.waistScale ??
        baseSpec.anthropometrics.waistScale ??
        1
    ) || 1,
    0.7,
    1.35
  );
  const hipScale = clamp(
    Number(
      input?.hipScale ??
        input?.bodySpec?.hipScale ??
        baseSpec.anthropometrics.hipScale ??
        1
    ) || 1,
    0.8,
    1.38
  );

  const explicitHandCandidate =
    input?.handedness ??
    input?.dominantHand ??
    input?.profile?.dominantHand ??
    (input?.avatarSpec ? input.avatarSpec.dominantHand : null) ??
    input?.user?.handedness ??
    input?.user?.dominantHand ??
    baseSpec.dominantHand;
  const resolvedDominantHand = normalizeHandedness(explicitHandCandidate, baseSpec.dominantHand);

  const syncedSpec = sanitizeAvatarSpec({
    ...baseSpec,
    dominantHand: resolvedDominantHand,
    anthropometrics: {
      ...baseSpec.anthropometrics,
      heightCm,
      weightKg,
      shoulderScale,
      waistScale,
      hipScale,
    },
    appearance: {
      ...baseSpec.appearance,
      skinToneHex: rawSkinHex,
      personalColor,
    },
  });

  const avatarConfigHash =
    resolvedDominantHand === baseSpec.dominantHand &&
    typeof input?.avatarConfigHash === 'string' &&
    input.avatarConfigHash.trim()
      ? input.avatarConfigHash.trim()
      : computeAvatarConfigHash(syncedSpec);

  const portraitDataUrl =
    resolveReadOnlyUserPortrait(input) || syncedSpec.appearance.facePhotoUrl || null;

  return {
    avatarSpec: syncedSpec,
    avatarConfigHash,
    gender,
    dominantHand: syncedSpec.dominantHand,
    skinToneHex: syncedSpec.appearance.skinToneHex,
    personalColor,
    personalColorLabelKo: closestPreset.labelKo,
    subTypeLabelKo: closestPreset.subTypeLabelKo,
    heightCm,
    weightKg,
    bodyEstimated,
    bodyFatPct: parsedBodyFat,
    inbodyType,
    bodyShape,
    shoulderScale,
    waistScale,
    hipScale,
    portraitDataUrl,
  };
}

// oxlint-disable-next-line typescript/no-explicit-any
export function computeOutfitComboId(
  // oxlint-disable-next-line typescript/no-explicit-any
  slots?: Record<string, any> | null,
  handedness?: unknown,
  options?: { saggingFit?: boolean; topTuckMode?: TopTuckMode } | null
): {
  outfitComboId: string;
  equippedSlotKeys: string[];
  equippedGarments: Array<{ slotKey: string; garment: GarmentRecord }>;
} {
  const equippedGarments: Array<{ slotKey: string; garment: GarmentRecord }> = [];
  if (slots && typeof slots === 'object') {
    const seen = new Set<string>();
    for (const key of ORDERED_OUTFIT_SLOTS) {
      seen.add(key);
      const g = slots[key];
      if (g && typeof g === 'object') {
        equippedGarments.push({ slotKey: key, garment: g as GarmentRecord });
      }
    }
    for (const [key, g] of Object.entries(slots)) {
      if (!seen.has(key) && g && typeof g === 'object') {
        equippedGarments.push({ slotKey: key, garment: g as GarmentRecord });
      }
    }
  }

  if (equippedGarments.length === 0) {
    return {
      outfitComboId: 'outfit_empty',
      equippedSlotKeys: [],
      equippedGarments: [],
    };
  }

  const normalizedHand = normalizeHandedness(handedness, 'right');
  const hasBag = equippedGarments.some(({ slotKey, garment }) =>
    isBagGarmentItem({
      slot: slotKey,
      category: garment.category,
      subcategory: garment.subcategory,
      name: garment.name,
    })
  );

  const hasOuterGarmentLayer = equippedGarments.some(({ slotKey }) =>
    ['outer', 'outer_mid', 'top', 'top_mid', 'bottom', 'onepiece', 'dress'].includes(slotKey)
  );
  const hasUnderwearLayer = equippedGarments.some(
    ({ slotKey }) => slotKey === 'underwear' || slotKey === 'underwear_top'
  );
  const isUnderwearLookbook = hasUnderwearLayer && !hasOuterGarmentLayer;

  const baseSig = equippedGarments
    .map(({ slotKey, garment }) => {
      const resolvedUrl = resolveGarmentCanonicalImageUrl(garment);
      return `${slotKey}:${garment.id ?? ''}:${garment.subcategory ?? ''}:${garment.color_hex ?? ''}:${resolvedUrl}`;
    })
    .join('|');
  const handSig = hasBag && normalizedHand === 'left' ? `${baseSig}|hand:left` : baseSig;
  const sagSig = options?.saggingFit ? `${handSig}|sag:4` : handSig;
  const tuckToken = resolveTopTuckHashToken(options?.topTuckMode, slots, {
    saggingFit: Boolean(options?.saggingFit),
  });
  const tuckSig = tuckToken ? `${sagSig}|tuck:${tuckToken}` : sagSig;
  const rawSig = isUnderwearLookbook ? `${tuckSig}|uwlb:2` : tuckSig;

  return {
    outfitComboId: `outfit_${fnvHashHex(rawSig)}`,
    equippedSlotKeys: equippedGarments.map((entry) => entry.slotKey),
    equippedGarments,
  };
}

export function resolveGarmentCanonicalImageUrl(garment?: Partial<GarmentRecord> | null): string {
  if (!garment) return '';
  const raw = String(garment.image_url || '').trim();
  const cat = garment.category || 'top';
  const sub = garment.subcategory || 'knit';
  if (
    (raw.startsWith('data:image/') && !raw.startsWith('data:image/svg+xml')) ||
    raw.startsWith('blob:') ||
    raw.startsWith('/uploads/')
  ) {
    return raw;
  }
  if (raw.startsWith('/seed/')) {
    return resolveStudioSeedUrl(garment, cat, sub);
  }
  return getStudioSeedImageForGarment(cat, sub);
}

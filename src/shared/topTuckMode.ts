/**
 * Shared Top Tuck-In / Untucked Styling Mode helpers for both client UI/cache keys
 * and server Gemini VTON prompt synthesis.
 *
 * Backward-compatibility invariant:
 * - `'auto'` produces an empty hash token (`''`) so existing cached outfits keep
 *   100% identical `outfitComboId` and server `comboHash` signatures.
 */

export type TopTuckMode = 'auto' | 'tuck_out' | 'tuck_in';

export interface TopTuckOptionMeta {
  readonly key: TopTuckMode;
  readonly labelKo: string;
  readonly labelEn: string;
  readonly shortKo: string;
  readonly shortEn: string;
  readonly descKo: string;
  readonly descEn: string;
}

export interface TopTuckPromptDirectives {
  mode: 'tuck_out' | 'tuck_in';
  globalRule: string;
  angleLock: string;
  topPlacementCue: string;
  bottomPlacementCue: string;
  outerPlacementCue: string;
  packshotTopHint: string;
}

/** The garment fields tuck styling reads; real garments carry many more. */
export interface TuckGarmentLike {
  colorName?: unknown;
  color_name?: unknown;
  subcategory?: unknown;
  category?: unknown;
  garmentDetails?: { tuck_in?: unknown } | null;
  garment_details?: { tuck_in?: unknown } | null;
}

export type TopTuckSlots = Partial<Record<string, TuckGarmentLike | null>>;
export interface TopTuckEligibilityOptions {
  saggingFit?: boolean;
}
export interface TopTuckPromptContext extends TopTuckEligibilityOptions {
  slots?: TopTuckSlots | null;
  topItem?: TuckGarmentLike | null;
  topMidItem?: TuckGarmentLike | null;
  bottomItem?: TuckGarmentLike | null;
  onepieceItem?: TuckGarmentLike | null;
  dressItem?: TuckGarmentLike | null;
}

export const TOP_TUCK_MODES: readonly TopTuckMode[] = Object.freeze(['auto', 'tuck_out', 'tuck_in'] as TopTuckMode[]);

export const TOP_TUCK_OPTIONS: readonly TopTuckOptionMeta[] = Object.freeze([
  Object.freeze({
    key: 'auto',
    labelKo: '자동',
    labelEn: 'Auto',
    shortKo: '자동',
    shortEn: 'Auto',
    descKo: '옷에 어울리게 알아서 입혀요',
    descEn: 'Matches the outfit style automatically',
  }),
  Object.freeze({
    key: 'tuck_out',
    labelKo: '빼입',
    labelEn: 'Untucked',
    shortKo: '빼입',
    shortEn: 'Untucked',
    descKo: '상의 밑단을 바지 밖으로 자연스럽게 빼요',
    descEn: 'Let the hem hang naturally outside',
  }),
  Object.freeze({
    key: 'tuck_in',
    labelKo: '넣입',
    labelEn: 'Tucked in',
    shortKo: '넣입',
    shortEn: 'Tucked in',
    descKo: '상의 밑단을 바지 안에 깔끔하게 넣어요',
    descEn: 'Tuck the hem neatly into the waistband',
  }),
]);

export function normalizeTopTuckMode(raw?: unknown): TopTuckMode {
  const token = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (
    token === 'tuck_out' ||
    token === 'untucked' ||
    token === 'untuck' ||
    token === 'out' ||
    token === 'outside'
  ) {
    return 'tuck_out';
  }
  if (
    token === 'tuck_in' ||
    token === 'tucked' ||
    token === 'tuck' ||
    token === 'in' ||
    token === 'inside'
  ) {
    return 'tuck_in';
  }
  return 'auto';
}

export function getTopTuckOptionMeta(mode?: unknown): TopTuckOptionMeta {
  const normalized = normalizeTopTuckMode(mode);
  return TOP_TUCK_OPTIONS.find((opt) => opt.key === normalized) || TOP_TUCK_OPTIONS[0];
}

export function isTopTuckEligible(
  slots?: TopTuckSlots | null,
  options: TopTuckEligibilityOptions | null = {}
): boolean {
  if (!slots || typeof slots !== 'object') return false;
  if (options?.saggingFit) return false;
  const hasOnepiece = Boolean(slots.onepiece || slots.dress);
  if (hasOnepiece) return false;
  const hasTop = Boolean(slots.top || slots.top_mid);
  const hasBottom = Boolean(slots.bottom);
  return hasTop && hasBottom;
}

export function resolveEffectiveTopTuckMode(
  rawMode?: unknown,
  slots?: TopTuckSlots | null,
  options: TopTuckEligibilityOptions | null = {}
): TopTuckMode {
  if (!isTopTuckEligible(slots, options)) return 'auto';
  return normalizeTopTuckMode(rawMode);
}

/**
 * Returns the deterministic cache signature suffix for `topTuckMode`.
 * Strictly empty string for `'auto'` to preserve 100% cache compatibility.
 */
export function resolveTopTuckHashToken(
  mode?: unknown,
  slots?: TopTuckSlots | null,
  options: TopTuckEligibilityOptions | null = {}
): '' | 'tuck_out' | 'tuck_in' {
  const effective = slots
    ? resolveEffectiveTopTuckMode(mode, slots, options)
    : normalizeTopTuckMode(mode);
  if (effective === 'tuck_out') return 'tuck_out';
  if (effective === 'tuck_in') return 'tuck_in';
  return '';
}

function describeGarmentBrief(item: TuckGarmentLike | null | undefined, fallback: string): string {
  if (!item || typeof item !== 'object') return fallback;
  const color = String(item.colorName ?? item.color_name ?? '').trim();
  const sub = String(item.subcategory ?? item.category ?? '').trim();
  const label = `${color} ${sub}`.trim();
  return label || fallback;
}

/**
 * Builds structured anatomical & per-slot VTON prompt directives for top tuck styling.
 * Returns `null` when `'auto'` has no explicit garment-level hint.
 */
export function buildTopTuckPromptDirectives(
  rawMode?: unknown,
  rawContext: TopTuckPromptContext | null = {}
): TopTuckPromptDirectives | null {
  const context = rawContext || {};
  const slots: TopTuckSlots = context.slots || {
    top: context.topItem || null,
    top_mid: context.topMidItem || null,
    bottom: context.bottomItem || null,
    onepiece: context.onepieceItem || null,
    dress: context.dressItem || null,
  };
  if (!isTopTuckEligible(slots, { saggingFit: Boolean(context.saggingFit) })) {
    return null;
  }

  let effectiveMode = normalizeTopTuckMode(rawMode);
  const topItem = context.topItem || slots.top || slots.top_mid || null;
  const bottomItem = context.bottomItem || slots.bottom || null;

  if (effectiveMode === 'auto') {
    const rawDetailTuck =
      topItem?.garmentDetails?.tuck_in ??
      topItem?.garment_details?.tuck_in ??
      null;
    const inferred = normalizeTopTuckMode(rawDetailTuck);
    if (inferred === 'auto') return null;
    effectiveMode = inferred;
  }

  const topLabel = describeGarmentBrief(topItem, 'shirt/top');
  const bottomLabel = describeGarmentBrief(bottomItem, 'trousers/skirt');

  if (effectiveMode === 'tuck_out') {
    return {
      mode: 'tuck_out',
      globalRule:
        `MANDATORY UNTUCKED TOP STYLING (USER-SELECTED — DO NOT TUCK IN): Wear the ${topLabel} 100% UNTUCKED OUTSIDE over the ${bottomLabel} across ALL views (0° front, 45°/315° quarter, 90°/270° side, and 180° back). Let the entire bottom hem hang freely and naturally OUTSIDE over the trouser/skirt waistband down to upper-hip / mid-hip height (preserving the natural curved shirttail hem or straight hem and side vents), COMPLETELY COVERING the waistband, top button/fly, and any belt from front, side, and back. STRICTLY FORBIDDEN: NEVER tuck the front, sides, or back of the ${topLabel} into the ${bottomLabel}, and NEVER expose the trouser waistband above the hem.`,
      angleLock:
        `UNTUCKED TOP CONTINUITY LOCK: Keep the ${topLabel} 100% UNTUCKED OUTSIDE over the ${bottomLabel} waistband down to upper-hip / mid-hip height matching the 0° front anchor — NEVER tuck the front, sides, or back hem inside the pants/skirt!`,
      topPlacementCue:
        `WORN 100% UNTUCKED OUTSIDE THE BOTTOMS (NEVER TUCKED IN): Drape the entire bottom hem of this ${topLabel} freely OUTSIDE and OVER the ${bottomLabel} waistband down to upper-hip / mid-hip height (natural shirttail or straight hem hanging cleanly over the hips across front, sides, and rear — completely hiding the pant waistband).`,
      bottomPlacementCue:
        `WAISTBAND COVERED BY UNTUCKED TOP: The upper ${bottomLabel} waistband, fly top, and belt area sit cleanly underneath the untucked ${topLabel} hem hanging freely outside down to hip level.`,
      outerPlacementCue:
        `Drape cleanly over the untucked ${topLabel}, letting the inner top hem hang freely outside the ${bottomLabel} waistband without tucking in.`,
      packshotTopHint:
        `Drape this top 100% UNTUCKED OUTSIDE over the ${bottomLabel} waistband down to hip height so the entire hem hangs freely outside (NEVER tucked into the bottoms!).`,
    };
  }

  return {
    mode: 'tuck_in',
    globalRule:
      `MANDATORY TUCKED-IN TOP STYLING (USER-SELECTED — NEATLY TUCKED): Wear the ${topLabel} 100% TUCKED INSIDE the ${bottomLabel} waistband neatly all the way around (0° front, 45°/315° quarter, 90°/270° side, and 180° back). Keep the full ${bottomLabel} waistband, waist seam, and any belt/belt loops cleanly visible around the entire waist with crisp tailored drape and ZERO hanging shirttail outside the waistband.`,
    angleLock:
      `TUCKED-IN TOP CONTINUITY LOCK: Keep the ${topLabel} 100% TUCKED INSIDE the ${bottomLabel} waistband matching the 0° front anchor — keep the full trouser/skirt waistband cleanly visible with ZERO untucked shirttail hanging out!`,
    topPlacementCue:
      `WORN 100% TUCKED INSIDE THE BOTTOMS: Tuck the entire bottom hem of this ${topLabel} neatly INSIDE the ${bottomLabel} waistband around front, sides, and back so the waistband sits cleanly visible.`,
    bottomPlacementCue:
      `WAISTBAND FULLY VISIBLE OVER TUCKED TOP: Keep the full ${bottomLabel} waistband (and belt if equipped) cleanly visible at the natural waist over the neatly tucked-in ${topLabel}.`,
    outerPlacementCue:
      `Drape cleanly over the neatly tucked-in ${topLabel} while keeping the visible ${bottomLabel} waistband line crisp.`,
    packshotTopHint:
      `Tuck the entire bottom hem neatly INSIDE the ${bottomLabel} waistband all the way around so the waistband stays cleanly visible.`,
  };
}

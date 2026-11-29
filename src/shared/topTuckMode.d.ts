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

export const TOP_TUCK_MODES: readonly TopTuckMode[];
export const TOP_TUCK_OPTIONS: readonly TopTuckOptionMeta[];

export function normalizeTopTuckMode(raw?: unknown): TopTuckMode;
export function getTopTuckOptionMeta(mode?: unknown): TopTuckOptionMeta;
export function isTopTuckEligible(
  // oxlint-disable-next-line typescript/no-explicit-any
  slots?: Record<string, any> | null,
  options?: { saggingFit?: boolean } | null
): boolean;
export function resolveEffectiveTopTuckMode(
  rawMode?: unknown,
  // oxlint-disable-next-line typescript/no-explicit-any
  slots?: Record<string, any> | null,
  options?: { saggingFit?: boolean } | null
): TopTuckMode;
export function resolveTopTuckHashToken(
  mode?: unknown,
  // oxlint-disable-next-line typescript/no-explicit-any
  slots?: Record<string, any> | null,
  options?: { saggingFit?: boolean } | null
): '' | 'tuck_out' | 'tuck_in';
export function buildTopTuckPromptDirectives(
  rawMode?: unknown,
  context?: {
    // oxlint-disable-next-line typescript/no-explicit-any
    slots?: Record<string, any> | null;
    // oxlint-disable-next-line typescript/no-explicit-any
    topItem?: Record<string, any> | null;
    // oxlint-disable-next-line typescript/no-explicit-any
    topMidItem?: Record<string, any> | null;
    // oxlint-disable-next-line typescript/no-explicit-any
    bottomItem?: Record<string, any> | null;
    // oxlint-disable-next-line typescript/no-explicit-any
    onepieceItem?: Record<string, any> | null;
    // oxlint-disable-next-line typescript/no-explicit-any
    dressItem?: Record<string, any> | null;
    saggingFit?: boolean;
  } | null
): TopTuckPromptDirectives | null;

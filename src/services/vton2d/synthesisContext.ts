/**
 * vton2d/synthesisContext.ts — Type-only capture contexts for helpers hoisted out of the Gemini / progressive orchestrators.
 * Each interface lists exactly the outer bindings a hoisted closure/block reads, so the helper body stays verbatim.
 */
import type { fetchServerProfileConfig } from '../profileConfigService.ts';
import type { TurnaroundConsistencyQcReport } from '../vtonQualityControl.ts';
import type { EffectiveWeatherMode } from '../weatherPromptBuilder.ts';
import type { buildMultimodalSlotsPayload } from './imagePayload.ts';
import type { computeOutfitComboId } from './profile.ts';
import type { sliceTurnaround2x2Sheet } from './sheetSlicer.ts';
import type {
  AiVtonSynthesisOutcome,
  AiVtonSynthesisRequest,
  CanonicalViewerMode,
  InFlightAiEntry,
  NormalizedVtonProfile,
  ProgressiveVtonCallbacks,
  TurnaroundAngleDeg,
  VtonServerResponse,
  VtonStyleMode,
  WeatherMoodKey,
} from './types.ts';

export type ServerProfileConfig = Awaited<ReturnType<typeof fetchServerProfileConfig>>;
export type OutfitComboSelection = ReturnType<typeof computeOutfitComboId>;
export type SerializedSlotsPayload = Awaited<ReturnType<typeof buildMultimodalSlotsPayload>>;
export type SlicedTurnaroundSheet = Awaited<ReturnType<typeof sliceTurnaround2x2Sheet>>;
export type SerializedWeatherPayload = Record<string, unknown>;

export interface GeminiSynthesisFlightContext {
  request: AiVtonSynthesisRequest;
  mode: CanonicalViewerMode;
  styleMode: VtonStyleMode;
  angleDeg: TurnaroundAngleDeg;
  weatherMood: WeatherMoodKey;
  effectiveWeather: EffectiveWeatherMode;
  serverProfileConfig: ServerProfileConfig;
  profile: NormalizedVtonProfile;
  equippedGarments: OutfitComboSelection['equippedGarments'];
  equippedSlotKeys: OutfitComboSelection['equippedSlotKeys'];
  outfitComboId: OutfitComboSelection['outfitComboId'];
  hasEquippedBag: boolean;
  bagAssetMirrored: boolean;
  cacheKey: string;
  useTurnaroundSheet: boolean;
  flightKey: string;
  buildAbortedOutcome: () => AiVtonSynthesisOutcome;
  effectiveSignal: AbortSignal | undefined;
  flightEntry: InFlightAiEntry;
  expectedOwnerId?: string;
}

export interface GeminiFrontOnlyDegradedContext {
  mode: CanonicalViewerMode;
  styleMode: VtonStyleMode;
  weatherMood: WeatherMoodKey;
  effectiveWeather: EffectiveWeatherMode;
  profile: NormalizedVtonProfile;
  equippedGarments: OutfitComboSelection['equippedGarments'];
  equippedSlotKeys: OutfitComboSelection['equippedSlotKeys'];
  outfitComboId: OutfitComboSelection['outfitComboId'];
  bagAssetMirrored: boolean;
  now: number;
  maxQcAttempts: number;
  json: VtonServerResponse;
  rawComposite: string;
  studioKeyHex?: string | null;
  nativeAlpha?: boolean;
}

export interface GeminiAngleRepairContext {
  request: AiVtonSynthesisRequest;
  mode: CanonicalViewerMode;
  styleMode: VtonStyleMode;
  serverProfileConfig: ServerProfileConfig;
  effectiveSignal: AbortSignal | undefined;
  serializedSlots: SerializedSlotsPayload;
  effectivePortraitUrl: string | null;
  effectiveProfile: NormalizedVtonProfile;
  isStaticStandalone: boolean;
  storedCharacterAnchorUrl: string | null;
  serializedWeatherPayload: SerializedWeatherPayload;
  synthesisSource: 'gemini' | null;
  sliced: SlicedTurnaroundSheet;
}

export interface GeminiUnpassedQcContext {
  request: AiVtonSynthesisRequest;
  mode: CanonicalViewerMode;
  styleMode: VtonStyleMode;
  angleDeg: TurnaroundAngleDeg;
  weatherMood: WeatherMoodKey;
  effectiveWeather: EffectiveWeatherMode;
  serverProfileConfig: ServerProfileConfig;
  profile: NormalizedVtonProfile;
  equippedGarments: OutfitComboSelection['equippedGarments'];
  equippedSlotKeys: OutfitComboSelection['equippedSlotKeys'];
  outfitComboId: OutfitComboSelection['outfitComboId'];
  bagAssetMirrored: boolean;
  cacheKey: string;
  buildAbortedOutcome: () => AiVtonSynthesisOutcome;
  effectiveSignal: AbortSignal | undefined;
  serializedSlots: SerializedSlotsPayload;
  effectivePortraitUrl: string | null;
  effectiveProfile: NormalizedVtonProfile;
  isStaticStandalone: boolean;
  now: number;
  isFatalReason: (reason?: string | null) => boolean;
  maxQcAttempts: number;
  serializedWeatherPayload: SerializedWeatherPayload;
  bestValidZeroSlice: string | null;
  lastQcReport: TurnaroundConsistencyQcReport | null;
  lastFailureReason: string | null;
  lastModelName: string | null;
}

export interface ProgressiveSingleAngleContext {
  request: AiVtonSynthesisRequest;
  mode: CanonicalViewerMode;
  serverProfileConfig: ServerProfileConfig;
  styleMode: VtonStyleMode;
  hasEquippedBag: boolean;
  serializedSlots: SerializedSlotsPayload;
  effectivePortraitUrl: string | null;
  effectiveProfile: NormalizedVtonProfile;
  storedCharacterAnchorUrl: string | null;
  serializedWeatherPayload: SerializedWeatherPayload;
  reqHeaders: Record<string, string>;
  PER_ANGLE_FETCH_TIMEOUT_MS: number;
}

export interface ProgressiveSingleShotSheetContext {
  request: AiVtonSynthesisRequest;
  callbacks: ProgressiveVtonCallbacks | undefined;
  startedAt: number;
  mode: CanonicalViewerMode;
  serverProfileConfig: ServerProfileConfig;
  profile: NormalizedVtonProfile;
  styleMode: VtonStyleMode;
  weatherMood: WeatherMoodKey;
  effectiveWeather: EffectiveWeatherMode;
  equippedGarments: OutfitComboSelection['equippedGarments'];
  equippedSlotKeys: OutfitComboSelection['equippedSlotKeys'];
  outfitComboId: OutfitComboSelection['outfitComboId'];
  hasEquippedBag: boolean;
  bagAssetMirrored: boolean;
  zeroCacheKey: string;
  buildEmptyOutcome: (reason: string) => AiVtonSynthesisOutcome;
  collectedSlices: Partial<Record<TurnaroundAngleDeg, string>>;
  getReadyAnglesList: () => TurnaroundAngleDeg[];
  serializedSlots: SerializedSlotsPayload;
  effectivePortraitUrl: string | null;
  effectiveProfile: NormalizedVtonProfile;
  characterAnchorKey: string | null;
  storedCharacterAnchorUrl: string | null;
  serializedWeatherPayload: SerializedWeatherPayload;
  garmentLabels: string[];
  slotGarmentIds: Record<string, number | string>;
  outfitLabel: string;
  reqHeaders: Record<string, string>;
  expectedOwnerId?: string;
}

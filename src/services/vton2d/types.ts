/**
 * vton2d/types.ts — Public VTON domain types and internal response/in-flight contracts.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import type { TopTuckMode } from '../../shared/topTuckMode.js';
import type { AvatarDominantHand, AvatarSpec } from '../avatarSpecStore.ts';
import type { BodyShapeKey } from '../parametricAvatar3D.ts';
import type { PersonalColorSeasonKey } from '../skinToneAnalyzer.ts';
import type { CanonicalAvatarGender, EffectiveWeatherMode } from '../weatherPromptBuilder.ts';

export type CanonicalViewerMode = '2d-vton';

export type ViewerStageMode = 'flatlay' | 'ai-vton';

export type VtonStyleMode = 'photorealistic' | 'stylized_isometric';

export type TurnaroundAngleDeg = 0 | 45 | 90 | 135 | 180 | 225 | 270 | 315;

export type Turnaround360AngleDeg = 0 | 45 | 90 | 135 | 180 | 225 | 270 | 315;

export interface Turnaround360RenderSpec {
  angleDeg: Turnaround360AngleDeg;
  canonicalSliceAngle: TurnaroundAngleDeg;
  mirrorX: boolean;
  perspectiveYawDeg: number;
  shortKo: string;
  shortEn: string;
  fullKo: string;
  fullEn: string;
}

export type VtonProviderId =
  | 'flatlay-lookbook'
  | 'gemini-fast-preview'
  | 'meanflow-preview'
  | 'gemini-vton';

export type VtonRenderTier = 'flatlay' | 'fast-preview' | 'final-360';

export type VtonCacheLayer = 'memory' | 'indexeddb' | 'server' | 'fresh' | 'flatlay';

export type WeatherMoodKey =
  | 'clear'
  | 'cloudy'
  | 'windy'
  | 'rainy'
  | 'snowy'
  | 'mild'
  | 'heatwave'
  | 'cold'
  | 'coldwave'
  | 'studio_neutral';

export interface NormalizedVtonProfile {
  avatarSpec: AvatarSpec;
  avatarConfigHash: string;
  gender?: CanonicalAvatarGender;
  dominantHand: AvatarDominantHand;
  skinToneHex: string;
  personalColor: PersonalColorSeasonKey;
  personalColorLabelKo: string;
  subTypeLabelKo: string;
  heightCm: number;
  weightKg: number;
  bodyEstimated?: boolean;
  bodyFatPct?: number | null;
  inbodyType?: string | null;
  bodyShape: BodyShapeKey;
  shoulderScale: number;
  waistScale: number;
  hipScale: number;
  portraitDataUrl: string | null;
}

export interface PortraitLookupSources {
  personReferenceUrl?: string | null;
  portraitDataUrl?: string | null;
  // oxlint-disable-next-line typescript/no-explicit-any
  skinProfile?: Record<string, any> | null;
  // oxlint-disable-next-line typescript/no-explicit-any
  user?: Record<string, any> | null;
}

export interface GenderNeutralProfileInput extends PortraitLookupSources {
  profile?: Partial<NormalizedVtonProfile> | null;
  avatarSpec?: AvatarSpec | null;
  avatarConfigHash?: string | null;
  gender?: CanonicalAvatarGender | string | null;
  // oxlint-disable-next-line typescript/no-explicit-any
  bodySpec?: Record<string, any> | null;
  skinToneHex?: string | null;
  personalColor?: string | null;
  heightCm?: number | null;
  weightKg?: number | null;
  bodyEstimated?: boolean;
  bodyFatPct?: number | null;
  inbodyType?: string | null;
  bodyShape?: string | null;
  shoulderScale?: number | null;
  waistScale?: number | null;
  hipScale?: number | null;
  handedness?: AvatarDominantHand | 'right-handed' | 'left-handed' | string | null;
  dominantHand?: AvatarDominantHand | 'right-handed' | 'left-handed' | string | null;
}

export interface AiVtonSynthesisRequest extends GenderNeutralProfileInput {
  // oxlint-disable-next-line typescript/no-explicit-any
  slots?: Record<string, any> | null;
  viewAngleDeg?: number;
  styleMode?: VtonStyleMode;
  // oxlint-disable-next-line typescript/no-explicit-any
  weather?: Record<string, any> | string | null;
  turnaroundSheet?: boolean;
  turnaroundLayout?: 'turnaround_4x2' | 'turnaround_3x2';
  theme?: 'light' | 'dark';
  legacyMode?: unknown;
  mode?: unknown;
  forceRefresh?: boolean;
  masterAnchorDataUrl?: string | null;
  saggingFit?: boolean;
  topTuckMode?: TopTuckMode;
  correctionHint?: string | null;
  skipVisionQc?: boolean;
  signal?: AbortSignal;
}

export interface CachedAiVtonSlice {
  cacheKey: string;
  ownerId?: string;
  avatarConfigHash: string;
  outfitComboId: string;
  styleMode: VtonStyleMode;
  angleDeg: TurnaroundAngleDeg;
  weatherMood: WeatherMoodKey;
  effectiveWeather?: EffectiveWeatherMode;
  imageUrl: string;
  sheetImageUrl?: string | null;
  outfitLabel?: string;
  garmentLabels?: string[];
  slotGarmentIds?: Record<string, number | string>;
  equippedCount?: number;
  bodyEstimated?: boolean;
  model: string;
  updatedAt: number;
}

export interface AiVtonHistoryEntry {
  groupKey: string;
  avatarConfigHash: string;
  outfitComboId: string;
  styleMode: VtonStyleMode;
  effectiveWeather?: EffectiveWeatherMode;
  outfitLabel: string;
  garmentLabels: string[];
  slotGarmentIds?: Record<string, number | string>;
  equippedCount: number;
  bodyEstimated?: boolean;
  thumbnailUrl: string;
  sheetImageUrl?: string | null;
  angleSlices: Partial<Record<TurnaroundAngleDeg, string>>;
  availableAngles: TurnaroundAngleDeg[];
  updatedAt: number;
}

export interface VtonNotificationPopup {
  code: string;
  durationMs: number;
  messageKo: string;
  messageEn: string;
}

export interface AiVtonSynthesisOutcome {
  ok: boolean;
  fallbackToFlatLay: boolean;
  frontOnlyDegraded?: boolean;
  fallbackView?: string;
  notificationPopup?: VtonNotificationPopup | null;
  qcAttempts?: number;
  faceQualityScore?: number;
  reason: string | null;
  mode: CanonicalViewerMode;
  provider: VtonProviderId;
  styleMode: VtonStyleMode;
  angleDeg: TurnaroundAngleDeg;
  weatherMood: WeatherMoodKey;
  effectiveWeather: EffectiveWeatherMode;
  avatarConfigHash: string;
  outfitComboId: string;
  cacheKey: string;
  fromCache: boolean;
  cacheLayer: VtonCacheLayer;
  imageUrl: string | null;
  sheetImageUrl?: string | null;
  angleSlices: Partial<Record<TurnaroundAngleDeg, string>>;
  equippedCount: number;
  equippedSlotKeys: string[];
  bodyEstimated?: boolean;
  profile: NormalizedVtonProfile;
  handedness?: AvatarDominantHand;
  bagAssetMirrored?: boolean;
  quotaRefunded?: boolean;
  quotaRefundSkippedReason?: string | null;
  quotaUnknown?: true;
  createdAt: number;
}

export interface VtonServerResponse {
  ok?: boolean;
  cached?: boolean;
  provider?: string;
  model?: string | null;
  layout?: 'turnaround_4x2' | 'turnaround_3x2' | 'turnaround_2x2' | 'single' | string;
  styleMode?: string;
  weatherMood?: string;
  geminiUsed?: boolean;
  nativeAlpha?: boolean;
  studioBackdropHex?: string | null;
  handedness?: string;
  bagAssetMirrored?: boolean;
  frontOnlyDegraded?: boolean;
  fallbackView?: string;
  qcStatus?: string;
  qcPassed?: boolean;
  qcAttempts?: number;
  qcReasons?: string[];
  failedAngles?: number[];
  notificationPopup?: VtonNotificationPopup | null;
  fallbackReason?: string | null;
  compositeImageUrl?: string | null;
  afterImageUrl?: string | null;
  baseModelImageUrl?: string | null;
  panelImages?: Partial<Record<string, string>>;
  latencyMs?: number;
  angleQcFailed?: boolean;
  effectiveBagHandedness?: 'right' | 'left' | null;
  quotaRefunded?: boolean;
  quotaRefundSkippedReason?: string | null;
  quotaUnknown?: true;
}

export interface InFlightAiEntry {
  promise: Promise<AiVtonSynthesisOutcome>;
  subscriberCount: number;
  settled: boolean;
  controller: AbortController | null;
}

export interface ProgressiveAngleReadyPayload {
  angleDeg: TurnaroundAngleDeg;
  imageUrl: string;
  sheetImageUrl?: string | null;
  isMasterAnchor: boolean;
  readyAngles: TurnaroundAngleDeg[];
  elapsedMs: number;
  allSlices: Partial<Record<TurnaroundAngleDeg, string>>;
  fromCache: boolean;
  bodyEstimated?: boolean;
  serverLatencyMs?: number;
}

export interface ProgressiveVtonCallbacks {
  onAngleReady?: (payload: ProgressiveAngleReadyPayload) => void;
  /** Called once, right before the request that can cost a try leaves the device. */
  onRequestSent?: () => void;
}

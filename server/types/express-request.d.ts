import 'express';
import type { checkAndConsumeAiQuota } from '../aiQuotaService.js';
import type { AvatarSpec } from '../../src/services/avatarSpecStore';

interface AuthUser {
  // users.id is an integer, and the sample guest uses 0.
  id?: number;
  username?: string;
  role?: string;
  roleMeta?: {
    code: string;
    nameKo: string;
    nameEn: string;
    descriptionKo: string;
    descriptionEn: string;
    isSystem: boolean;
  } | null;
  permissions?: string[];
  defaultCloset?: string;
  isSiteDemo?: boolean;
  isSampleDemo?: boolean;
  isPremium?: boolean;
  subscriptionTier?: string;
  subscription_tier?: string;
  ageGroup?: string | null;
  age?: number | null;
  bodyShape?: string | null;
}

interface VtonUserRow {
  id?: number | string;
  username?: string;
  role?: string;
  skin_tone_hex?: string | null;
  personal_color?: string | null;
  height_cm?: number | null;
  weight_kg?: number | null;
  gender?: string | null;
  body_fat_pct?: number | string | null;
  body_shape?: string | null;
  handedness?: string | null;
  subscription_tier?: string | null;
}

interface VtonGarment {
  id?: number | string;
  name?: string;
}

type VtonSlots = Record<string, VtonGarment | null>;

interface VtonWeather {
  mode?: string;
  scenarioKey?: string;
  condition?: string;
  mood?: string;
  tempMin?: number;
  temperatureMin?: number;
  tempMax?: number;
  temperatureMax?: number;
  temp?: number;
  temperature?: number;
  avgTemp?: number;
  feelsLike?: number;
  weatherCode?: number;
  code?: number;
  isSnowy?: boolean;
  isSnowing?: boolean;
  isRainy?: boolean;
  isRaining?: boolean;
  isWindy?: boolean;
  windSpeed?: number;
}

interface VtonSynthesisParams {
  /** 로그인 회원의 AI 처리 동의를 지금 DB에서 다시 확인하고, 없으면 오류를 던진다. */
  assertLiveConsent?: () => Promise<void>;
  mode?: string;
  profile?: {
    skinToneHex?: string;
    personalColor?: string;
    heightCm?: number;
    weightKg?: number;
    gender?: string;
    bodyFatPct?: number;
    bodyShape?: string;
    handedness?: string;
    shoulderScale?: number;
    waistScale?: number;
    hipScale?: number;
    qcCorrectionHint?: string;
    viewAngleDeg?: number;
    avatarConfigHash?: string;
    avatarSpec?: Partial<AvatarSpec>;
  };
  avatarSpec?: Partial<AvatarSpec> | null;
  avatarConfigHash?: string | null;
  viewAngleDeg?: number;
  styleMode?: string | null;
  weather?: string | VtonWeather | null;
  turnaroundSheet?: boolean;
  turnaroundLayout?: string | null;
  portraitDataUrl?: string | null;
  masterAnchorDataUrl?: string | null;
  secondaryAnchorDataUrl?: string | null;
  secondaryAnchorAngleDeg?: number | null;
  skipVisionQc?: boolean;
  skipCacheWrite?: boolean;
  slots?: VtonSlots;
  equipped?: VtonSlots;
  equippedSlots?: VtonSlots;
  outfit?: VtonSlots | VtonGarment[];
  garments?: VtonGarment[];
  items?: VtonGarment[];
  itemIds?: (number | string)[];
  includeBaseModel?: boolean;
  forceRefresh?: boolean;
  userId?: number | string | null;
  profileKey?: string | null;
  handedness?: string;
  saggingFit?: boolean;
  topTuckMode?: string;
  correctionHint?: string;
  authorizedClosets?: string[];
  isSampleGuest?: boolean;
  isAuthenticated?: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser | null;
      userClosetAuth?: {
        personalCloset?: string;
        wishlistCloset?: string | null;
        realClosets?: string[];
        sharedClosets?: string[];
        allReadable?: string[];
        allWritable?: string[];
      } | null;
      isSampleDemo?: boolean;
      isSampleGuest?: boolean;

      // Webhook verification uses bytes in api.js and UTF-8 text in the office router.
      rawBody?: Buffer | string;
      _slashMeta?: {
        commandKind: string;
        decomposedPlan: { agentId: string; role: string; task: string }[] | null;
      };

      vtonAuth?: {
        isAuthenticated: boolean;
        isSampleGuest: boolean;
        userRow: VtonUserRow | null;
        roleCode?: string;
        permissions?: string[];
        authorizedClosets: string[];
      };
      vtonSynthesisParams?: VtonSynthesisParams;
      vtonQuota?: Awaited<ReturnType<typeof checkAndConsumeAiQuota>>;
      vtonQuotaUnitsConsumed?: number;
    }
  }
}

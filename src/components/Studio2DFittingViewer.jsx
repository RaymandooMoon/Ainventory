import { Suspense, lazy, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudDrizzle,
  CloudLightning,
  CloudOff,
  CloudRain,
  CloudSnow,
  CloudSun,
  Download,
  FileText,
  Flame,
  History,
  Image as ImageIcon,
  Layers,
  Lock,
  Map as MapIcon,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  Shirt,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Sun,
  Trash2,
  Wind,
  Wrench,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { CARBON_DOM_CONTRACT } from '../contracts/carbonDesignContract.ts';
import WeatherGlassDecorator from './ui/WeatherGlassDecorator.tsx';
import { hasPremiumFeatureAccess } from '../shared/premiumFeatures.js';
import {
  bridgeLegacyPropsToAvatarSpec,
  computeAvatarConfigHash,
  patchAvatarSpec,
  useAvatarSpec,
} from '../services/avatarSpecStore.ts';
import {
  PROFILE_CONFIG_UPDATED_EVENT,
  fetchServerProfileConfig,
} from '../services/profileConfigService.ts';
import {
  GUEST_DEVICE_OWNER_ID,
  getCurrentDeviceMemberId,
  matchesExpectedDeviceOwner,
} from '../services/deviceOwner.ts';
import {
  buildLookAlbumOutfitLabel,
  buildLookAlbumWeather,
  claimStorageFullNotice,
  filterOpenableLookGarments,
  getLookAlbumKeepCopy,
  isPhoneOrTabletRuntime,
  saveLookFromFinishedFitting,
  shouldAutoSaveLook,
  shouldOfferToKeep,
  shouldShowIosSafariSevenDayNotice,
} from '../services/lookAlbum/lookAlbumKeep.ts';
import {
  buildLookAlbumSettingsKey,
  readLookAlbumOwnerState,
  readLookAlbumSettings,
  subscribeLookAlbumClosed,
  writeLookAlbumSettings,
} from '../services/lookAlbum/lookAlbumStore.ts';
import LookAlbumKeepCard from './lookAlbum/LookAlbumKeepCard.tsx';
import {
  DEFAULT_TURNAROUND_ANGLE,
  TURNAROUND_ANGLES,
  VTON_STYLE_PREF_EVENT,
  angle360ToSignedScrollDeg,
  buildAiVtonCacheKey,
  computeOutfitComboId,
  deleteCachedAiVtonOutfit,
  fetchServerGeminiConfigured,
  getStoredVtonStylePreference,
  isDemoVtonShowcaseActive,
  listCachedAiVtonOutfits,
  loadShowcaseDemoVtonSlices,
  normalizeTurnaround360Angle,
  normalizeViewerMode,
  normalizeVtonStyleMode,
  peekMemoryAiVtonSlice,
  peekShowcaseDemoVtonSlice,
  readCachedAiVtonSlice,
  repairSingleVtonAngle,
  resolve360AngleRenderSpec,
  resolveEffectiveVtonStyleMode,
  resolveFittingBodyEstimated,
  resolveSignedAngleScrollState,
  synthesizeProgressiveMultiAngleVton,
  trackFlatLayComboVisit,
} from '../services/vton2DService.ts';
import {
  AI_CONSENT_DECLINED_REASON,
  clearAiConsentDeclineCooldown,
} from '../services/aiConsentGate.ts';
import {
  ANGLE_SCROLL_TICKS,
  FIRST_LOOK_DELAY_MS,
  computeScrollbarLightingState,
  formatFirstLookCountdownSec,
  mapSignedTickToCanonicalSlice,
  resolveInitialVtonSynthesisStrategy,
  shouldResumeIncompleteTurnaround,
} from '../services/vtonProgressiveState.ts';
import { SUB_SLOT_META_BY_KEY } from '../services/fittingRenderer.ts';
import {
  isStudioKeyActionableReason,
  resolveStudioStatusCapsule,
  shouldShowStudioAngleDock,
} from '../services/studioStatusCapsule.ts';
import {
  isBagGarmentItem,
  normalizeHandedness,
  resolveStageAuraTier,
} from '../services/vtonQualityControl.ts';
import {
  PREVIEW_WEATHER_WORDS,
  getWeatherStageBadgeMeta,
  resolveEffectiveWeatherFromRaw,
} from '../services/weatherPromptBuilder.ts';
import { getStoredLang, localizeGarmentName, tx } from '../utils/i18n.ts';
import { renderFittingExportPng } from '../utils/imageExport.ts';
import { isDemoVtonAccount } from '../utils/api.ts';
import { guardUserPermission, notifyPermissionDenied } from '../utils/accessControl.ts';
import { consumePostLoginReveal } from '../utils/logoTransition.ts';
import { triggerHaptic } from '../utils/nativeBridge.ts';
import {
  DEFAULT_LIGHTING_INTENSITY,
  DEFAULT_LIGHTING_PRESET,
  DEFAULT_STAGE_BACKGROUND_ID,
  clampLightingIntensity,
  getStageBackgroundById,
  normalizeLightingPreset,
  tierToCssSlug,
} from '../utils/stageBackgroundCatalog.ts';
import {
  computeSolarEphemeris,
  resolveStageLightingFrame,
} from '../utils/stageLightingEngine.ts';
import { resolveOutdoorSkyPhase } from '../utils/outdoorCelestialSky.ts';
import {
  formatWeatherCapsuleDateTime,
  readExplicitClientTodOverride,
} from '../utils/tomorrowPromptPolicy.ts';
import {
  getCurrentWeatherSurfaceState,
  resolveStudioWeatherSurface,
  subscribeWeatherSurface,
} from '../utils/weatherSurfaceTheme.ts';
import {
  snapToNearest45Deg,
  stepTurnaroundInertia,
  wrapSignedAngleDeg,
} from '../utils/turnaroundPhysics.ts';
import { computeVtonStageProgress } from '../utils/vtonStageProgress.ts';
import { vtonQuotaNotice } from '../utils/vtonQuotaNotice.ts';
import { STYLING_DENSITY_OPTIONS } from '../services/stylingPreferenceStore.ts';
import { buildOutfitRationaleNote } from '../utils/outfitRationaleEngine.ts';
import { isIosSafariRuntime } from '../utils/iosSafariCompat.ts';
import {
  WEATHER_LONG_PRESS_MOVE_CANCEL_PX,
  WEATHER_LONG_PRESS_MS,
  hasSeenWeatherIslandHint,
  markWeatherIslandHintSeen,
} from './weather/weatherIslandLayout.ts';
import {
  scheduleAfterFirstPaint,
  staggeredImagePreload,
} from '../utils/resourcePriority.ts';
import {
  getTopTuckOptionMeta,
  isTopTuckEligible,
  normalizeTopTuckMode,
  resolveEffectiveTopTuckMode,
} from '../shared/topTuckMode.js';
import { getDayMeanTemp, getKnownStudioTemps } from './studio/outfitStudioFormatters.ts';
import EditorialFlatLayBoard from './EditorialFlatLayBoard.jsx';
import FittingAtelierBackdrop from './FittingAtelierBackdrop.tsx';
import FittingStyleOptionsModal from './FittingStyleOptionsModal.jsx';
import StageGroundDeck from './FittingWeatherGroundDeck.tsx';
import StageParallaxForegroundPlane from './StageParallaxForegroundPlane.tsx';
import StageStreetViewMapSheet from './StageStreetViewMapSheet.tsx';
import StudioGarmentImage from './StudioGarmentImage.jsx';
import WeatherCanvasOverlay from './WeatherCanvasOverlay.tsx';
import AiPictureNotice from './common/AiPictureNotice.tsx';
import { useModalA11y } from '../hooks/useModalA11y.ts';
import { useStageParallaxRig } from '../hooks/useStageParallaxRig.ts';
import { useStageRoom } from '../hooks/useStageRoom.ts';
import { useStageStill } from '../utils/webglCapabilities.ts';
import { getStageParallaxSpec } from '../utils/stageParallaxCatalog.ts';
import { resolveAppStageWeather, shouldRenderWeatherOverlay } from '../utils/weatherCanvasPolicy.ts';
import {
  isRainLikeWeather,
  publishActiveWeatherGlassState,
  resolveWeatherGlassPreset,
} from '../utils/weatherSimulationEngine.ts';
import '../styles/atelierTokens.css';
import './Studio2DFittingViewer.css';
import './weather/WeatherDynamicIsland.css';

const StudioThreeStageLayer = lazy(() => import('./three/StudioThreeStageLayer.tsx'));
const StageWeatherLayer = lazy(() => import('../stageWeather/StageWeatherLayer.tsx'));

const STAGE_POPOVER_MIN_HEIGHT_PX = 120;

// 말풍선은 단추 위로 열려요. 스테이지가 낮으면 위가 잘리므로 남은 높이까지만 키우고 안에서 스크롤해요.
// 남은 높이가 너무 작으면 모자란 만큼 아래로 내려요. 열려 있는 동안 크기나 단추 위치가 바뀌면 다시 재요.
/** @param {HTMLElement | null} popover */
function fitPopoverToStage(popover) {
  const stage = popover?.closest('.studio-2d-vton-viewer');
  const anchor = popover?.offsetParent;
  if (!popover || !stage || !anchor) return undefined;
  const fit = () => {
    const popoverGap = 8;
    const room = Math.floor(anchor.getBoundingClientRect().top - popoverGap - stage.getBoundingClientRect().top - 8);
    const height = Math.max(STAGE_POPOVER_MIN_HEIGHT_PX, room);
    popover.style.setProperty('--stage-popover-room', `${height}px`);
    popover.style.setProperty('translate', `0 ${height - room}px`);
  };
  fit();
  const observer = new ResizeObserver(fit);
  // 상태 캡슐이나 각도 막대가 나타나면 크기는 그대로인 채 단추 줄만 위로 옮겨가요.
  const moveObserver = new MutationObserver(fit);
  for (let node = anchor; node && node !== stage.parentElement; node = node.parentElement) {
    observer.observe(node);
    moveObserver.observe(node, { attributes: true });
  }
  stage.addEventListener('transitionend', fit);
  return () => {
    observer.disconnect();
    moveObserver.disconnect();
    stage.removeEventListener('transitionend', fit);
  };
}

const AUTOGEN_STORAGE_KEY = 'ainventory_vton_autogen_v1';

function readStoredAutoGenEnabled() {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(AUTOGEN_STORAGE_KEY) === '1';
    }
  } catch {
    // Ignore storage errors
  }
  return false;
}

function writeStoredAutoGenEnabled(enabled) {
  try {
    if (typeof localStorage !== 'undefined') {
      if (enabled) {
        localStorage.setItem(AUTOGEN_STORAGE_KEY, '1');
      } else {
        localStorage.removeItem(AUTOGEN_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

function preloadImageUrls(urls, activeUrl = null) {
  if (typeof Image === 'undefined' || !Array.isArray(urls) || urls.length === 0) return;
  const resolvedActive =
    typeof activeUrl === 'string' && activeUrl.length > 0
      ? activeUrl
      : urls.length === 1
        ? urls[0]
        : null;
  staggeredImagePreload(urls, { activeUrl: resolvedActive, delayMs: 85 });
}

const ORDERED_SLOT_KEYS = [
  'acc_head',
  'headwear',
  'acc_eyes',
  'jwl_ear_left',
  'jwl_ear_right',
  'acc_neck',
  'neckwear',
  'jwl_neck',
  'jwl_brooch',
  'outer',
  'outer_mid',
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
  'acc_hand_left',
  'acc_hand_right',
  'jwl_ring_left',
  'jwl_ring_right',
  'socks',
  'shoes',
  'accessory',
  'acc_umbrella',
];

const ASYMMETRIC_ITEM_SLOT_KEYS = [
  'accessory',
  'acc_umbrella',
  'acc_hand_left',
  'acc_hand_right',
  'acc_wrist_left',
  'acc_wrist_right',
  'jwl_ear_left',
  'jwl_ear_right',
  'jwl_wrist_left',
  'jwl_wrist_right',
  'jwl_ring_left',
  'jwl_ring_right',
];
void ASYMMETRIC_ITEM_SLOT_KEYS;

const WEATHER_CAPSULE_SHORT_LABELS = {
  rain: { ko: '비', en: 'Rain' },
  sunshower: { ko: '여우비', en: 'Sunshower' },
  thunderstorm: { ko: '천둥번개', en: 'Thunder' },
  dry_lightning: { ko: '마른 번개', en: 'Dry Bolt' },
  mud_rain: { ko: '황사비', en: 'Mud Rain' },
  sleet: { ko: '진눈깨비', en: 'Sleet' },
  snow: { ko: '눈', en: 'Snow' },
  coldwave: { ko: '한파', en: 'Coldwave' },
  heatwave: { ko: '폭염', en: 'Heatwave' },
  wind: { ko: '강풍', en: 'Windy' },
  typhoon: { ko: '태풍', en: 'Typhoon' },
  earthquake: { ko: '지진', en: 'Earthquake' },
  cloudy: { ko: '흐림', en: 'Cloudy' },
  clear: { ko: '맑음', en: 'Clear' },
  mild: { ko: '포근', en: 'Mild' },
};

function renderWeatherCapsuleIcon(effectiveWeather, scenarioKey, weatherReading) {
  if (weatherReading === 'pending') return <Minus size={15} />;
  if (weatherReading === 'unavailable') return <CloudOff size={15} />;
  if (effectiveWeather === 'sunshower') return <CloudSun size={15} />;
  if (effectiveWeather === 'thunderstorm') return <CloudLightning size={15} />;
  if (effectiveWeather === 'dry_lightning') return <Zap size={15} />;
  if (effectiveWeather === 'mud_rain') return <CloudDrizzle size={15} />;
  if (effectiveWeather === 'sleet') return <CloudSnow size={15} />;
  if (effectiveWeather === 'typhoon') return <Wind size={15} />;
  if (effectiveWeather === 'earthquake') return <Activity size={15} />;
  if (effectiveWeather === 'rain') return <CloudRain size={15} />;
  if (effectiveWeather === 'snow' || effectiveWeather === 'coldwave') {
    return <Snowflake size={15} />;
  }
  if (effectiveWeather === 'heatwave') return <Flame size={15} />;
  if (effectiveWeather === 'wind') return <Wind size={15} />;
  if (effectiveWeather === 'cloudy') return <Cloud size={15} />;
  if (scenarioKey === 'crisp_autumn') return <Sun size={15} />;
  return <CloudSun size={15} />;
}

function getLocalDayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isKeyActionableReason(reason) {
  return isStudioKeyActionableReason(reason);
}

/**
 * High-Fashion Outfits Central Viewer:
 * ① Default Primary Mode: `AI Try-On ('ai-vton')` — Gemini Multimodal Image Generation VTON
 *    - Style (`캐릭터 시뮬레이션` vs `실사 모델`) & Gemini API Key are configured in Profile.
 *    - Defaults to `캐릭터 시뮬레이션 ('stylized_isometric')` whenever no portrait photo is registered.
 *    - Starts at `0°` (Front) at the center of a smooth `[-180°..0°..+180°]` bottom angle scrollbar
 *      with Back (`180°`) at both ends, synced two-way with horizontal stage swipes.
 * ② Unfolded Flat-Lay Lookbook (`'flatlay'`): Tapping the character unfolds all equipped items at once.
 */
const Studio2DFittingViewer = memo(function Studio2DFittingViewer(/** @type {Record<string, any>} */ {
  slots,
  renderResult,
  theme = 'light',
  skinProfile,
  bodySpec,
  user = null,
  avatarSpec = null,
  avatarConfigHash = null,
  viewAngleDeg: controlledViewAngleDeg,
  onViewAngleChange,
  weather,
  dayTarget = 'today',
  scenarioKey = 'live',
  weatherLookNonce = 0,
  stageFooter = null,
  locationLabel,
  onOpenWeatherPopup,
  weatherPopupOpen = false,
  recommendations = [],
  activeRecId = null,
  activeLookIdx = 0,
  lookStyleConfig: _legacyLookStyleConfig = null,
  selectedVariantByLook = null,
  isActiveVariantCustomEdited = false,
  onApplyRecommendation: _legacyApplyRecommendation,
  onSelectLookVariant,
  onAiLookGenerated,
  activeSlotKey,
  onSelectSlot,
  onUnequipSlot,
  onRestoreHistorySlots,
  onQuickSelectPreset: _legacyQuickSelectPreset,
  onOpenSkinToneModal: _legacyOpenSkinToneModal,
  onOpenBodyModal: _legacyOpenBodyModal,
  stageBackgroundId = DEFAULT_STAGE_BACKGROUND_ID,
  lightingPreset = DEFAULT_LIGHTING_PRESET,
  lightingIntensity = DEFAULT_LIGHTING_INTENSITY,
  placeBackdrop = null,
  onUpdatePlaceBackdropBlur,
  placeMapAdjusterOpen = false,
  onTogglePlaceMapAdjuster,
  onClosePlaceMapAdjuster,
  onSelectPlaceMapSpot,
  onChangePlaceBackdropHeading,
  onResetPlaceMapSpot,
  onOpenBackgroundPicker,
  onRequestPremiumFeature,
  onOpenMobileDrawer,
  onOpenAddGarment,
  mobileDrawerOpen = false,
  lang,
  saggingFit = false,
  topTuckMode = 'auto',
  onTopTuckModeChange,
  forceRefresh = false,
  forceRefreshNonce = 0,
  mode,
  viewMode,
  renderMode,
  legacyMode,
  // Legacy 3D props accepted & normalized defensively:
  cameraPreset: _legacyCameraPreset,
  presetNonce: _legacyPresetNonce,
  onUserOrbit: _legacyOnUserOrbit,
  gender: _legacyGender,
  stylingPref = null,
  onUpdateStylingPref,
  selectedPlace = null,
  outfitSaveBar = null,
  isProvisionalInitialSlots = false,
  isDemoShowcaseOutfitEquipped = true,
  isSharedCloset = false,
  openableClosetKeys = null,
  onLookAlbumNotice = /** @type {((message: string) => void) | undefined} */ (undefined),
}) {
  void _legacyQuickSelectPreset;
  void _legacyOpenBodyModal;
  void _legacyCameraPreset;
  void _legacyPresetNonce;
  void _legacyOnUserOrbit;
  void _legacyGender;
  void _legacyLookStyleConfig;
  void _legacyApplyRecommendation;
  void onUpdatePlaceBackdropBlur;

  const rawLegacyMode = legacyMode ?? mode ?? viewMode ?? renderMode;
  const viewerMode = normalizeViewerMode(rawLegacyMode);
  const resolvedTheme = theme === 'dark' ? 'dark' : 'light';
  const resolvedLang = lang === 'en' || lang === 'ko' ? lang : getStoredLang();
  const isEn = resolvedLang === 'en';

  const { spec: storeAvatarSpec, avatarConfigHash: storeAvatarHash } = useAvatarSpec();
  const bridgedAvatar = useMemo(() => {
    void storeAvatarSpec;
    void storeAvatarHash;
    return bridgeLegacyPropsToAvatarSpec({
      skinProfile,
      bodySpec,
      user,
      personReferenceUrl:
        skinProfile?.portraitDataUrl || storeAvatarSpec?.appearance?.facePhotoUrl || null,
    });
  }, [storeAvatarSpec, storeAvatarHash, skinProfile, bodySpec, user]);

  const resolvedAvatarSpec = avatarSpec || bridgedAvatar.spec;
  const resolvedAvatarHash = useMemo(() => {
    if (avatarConfigHash) return avatarConfigHash;
    if (avatarSpec) return computeAvatarConfigHash(avatarSpec);
    return bridgedAvatar.avatarConfigHash;
  }, [avatarConfigHash, avatarSpec, bridgedAvatar.avatarConfigHash]);

  // Default 0° Front View + 8-step 360° swipe rotation ring + signed [-180..0..+180] scrollbar
  const [internalViewAngleDeg, setInternalViewAngleDeg] = useState(DEFAULT_TURNAROUND_ANGLE);
  const viewAngleDeg =
    controlledViewAngleDeg !== undefined
      ? normalizeTurnaround360Angle(controlledViewAngleDeg, DEFAULT_TURNAROUND_ANGLE)
      : internalViewAngleDeg;

  const [angleScrollDeg, setAngleScrollDeg] = useState(() =>
    angle360ToSignedScrollDeg(viewAngleDeg, 0)
  );
  const [scrollResidualYawDeg, setScrollResidualYawDeg] = useState(0);
  const [angularVelocityDegPerSec, setAngularVelocityDegPerSec] = useState(0);
  const [isScrubbingScroll, setIsScrubbingScroll] = useState(false);
  const isScrubbingScrollRef = useRef(false);
  const isInertiaActiveRef = useRef(false);
  const angleScrollRef = useRef(angleScrollDeg);
  const lastScrollSampleRef = useRef({ deg: angleScrollDeg, ts: 0 });
  const inertiaRafRef = useRef(null);

  const viewAngleRef = useRef(viewAngleDeg);
  useEffect(() => {
    viewAngleRef.current = viewAngleDeg;
    if (!isScrubbingScrollRef.current && !isInertiaActiveRef.current) {
      setAngleScrollDeg((prev) => {
        const next = angle360ToSignedScrollDeg(viewAngleDeg, prev);
        angleScrollRef.current = next;
        return next;
      });
      setScrollResidualYawDeg(0);
    }
  }, [viewAngleDeg]);

  const angleSpec = useMemo(
    () => resolve360AngleRenderSpec(viewAngleDeg),
    [viewAngleDeg]
  );
  const canonicalSliceAngle = angleSpec.canonicalSliceAngle;

  const spinTimersRef = useRef([]);
  const swipeBadgeTimerRef = useRef(null);
  const [swipeHudBadgeVisible, setSwipeHudBadgeVisible] = useState(false);

  const clearSpinTimers = useCallback(() => {
    for (const id of spinTimersRef.current) {
      clearTimeout(id);
    }
    spinTimersRef.current = [];
    if (inertiaRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(inertiaRafRef.current);
      inertiaRafRef.current = null;
    }
    isInertiaActiveRef.current = false;
    setAngularVelocityDegPerSec(0);
  }, []);

  useEffect(() => clearSpinTimers, [clearSpinTimers]);

  const flashSwipeAngleBadge = useCallback(() => {
    setSwipeHudBadgeVisible(true);
    if (swipeBadgeTimerRef.current) {
      clearTimeout(swipeBadgeTimerRef.current);
    }
    swipeBadgeTimerRef.current = setTimeout(() => {
      setSwipeHudBadgeVisible(false);
    }, 1350);
  }, []);

  const commitAngleDeg = useCallback(
    (nextRawAngle) => {
      const normalized = normalizeTurnaround360Angle(
        nextRawAngle,
        DEFAULT_TURNAROUND_ANGLE
      );
      viewAngleRef.current = normalized;
      setInternalViewAngleDeg(normalized);
      onViewAngleChange?.(normalized);
    },
    [onViewAngleChange]
  );

  const expanding360Ref = useRef(false);
  const latestReadyTurnaroundCountRef = useRef(0);
  const latestResolvedAiUrlRef = useRef(null);
  const latestIsDemoAccountRef = useRef(false);
  const triggerExpand360Ref = useRef(null);

  const handleSwipeRotate = useCallback(
    ({ stepSign, fastFlick, velocityPxPerMs, startOffsetDeg = 0 }) => {
      clearSpinTimers();
      isScrubbingScrollRef.current = false;
      setIsScrubbingScroll(false);
      const sign = stepSign >= 0 ? 1 : -1;
      const startAngle = viewAngleRef.current;

      // Legacy single-angle cache fallback: swiping upgrades directly to full 8-angle 360° without paywall
      if (
        latestReadyTurnaroundCountRef.current <= 1 &&
        !latestIsDemoAccountRef.current &&
        Boolean(latestResolvedAiUrlRef.current)
      ) {
        angleScrollRef.current = 0;
        setAngleScrollDeg(0);
        setScrollResidualYawDeg(0);
        commitAngleDeg(0);
        triggerExpand360Ref.current?.(fastFlick ? 180 : sign * 90);
        return;
      }

      flashSwipeAngleBadge();

      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (reducedMotion || typeof requestAnimationFrame !== 'function') {
        setScrollResidualYawDeg(0);
        setAngularVelocityDegPerSec(0);
        commitAngleDeg(fastFlick ? startAngle + 180 : startAngle + sign * 45);
        triggerHaptic('selection');
        return;
      }

      const safeSpeed = Number.isFinite(velocityPxPerMs) ? Math.abs(velocityPxPerMs) : 0.45;
      const safeStartOffset = Number.isFinite(startOffsetDeg) ? startOffsetDeg : 0;
      const baseContinuous = angleScrollRef.current;
      const startContinuous = fastFlick ? baseContinuous : baseContinuous + safeStartOffset;
      const nextStepAngle360 = normalizeTurnaround360Angle(
        startAngle + sign * 45,
        DEFAULT_TURNAROUND_ANGLE
      );
      const currentMod360 = ((baseContinuous % 360) + 360) % 360;
      const forwardDelta = ((nextStepAngle360 - currentMod360) * sign + 360) % 360;
      const signedStepDelta =
        forwardDelta === 0 ? 45 : forwardDelta > 180 ? forwardDelta - 360 : forwardDelta;

      let physicsState = fastFlick
        ? {
            angleDeg: startContinuous,
            velocityDegPerSec: Math.min(1080, Math.max(660, safeSpeed * 660)) * sign,
            targetDetentDeg: null,
          }
        : {
            angleDeg: startContinuous,
            velocityDegPerSec: Math.min(440, Math.max(240, safeSpeed * 420)) * sign,
            targetDetentDeg: baseContinuous + sign * signedStepDelta,
          };

      // Immediately advance one 45° step on normal swipe so tap/swipe feedback feels zero-latency
      // and consecutive swipes never drop or flicker backward while the scrollbar glides to detent.
      if (!fastFlick) {
        commitAngleDeg(nextStepAngle360);
        triggerHaptic('selection');
      }

      isInertiaActiveRef.current = true;
      let lastCommitted360 = viewAngleRef.current;
      let lastTs = typeof performance !== 'undefined' ? performance.now() : Date.now();

      const stepFrame = (nowTs) => {
        const dtSec = Math.min(0.05, Math.max(0.004, (nowTs - lastTs) / 1000));
        lastTs = nowTs;

        const next = stepTurnaroundInertia(physicsState, {
          dtSec,
          reducedMotion: false,
        });
        physicsState = {
          angleDeg: next.angleDeg,
          velocityDegPerSec: next.velocityDegPerSec,
          targetDetentDeg: next.targetDetentDeg,
        };

        const wrappedScroll = wrapSignedAngleDeg(next.angleDeg);
        angleScrollRef.current = wrappedScroll;
        setAngleScrollDeg(wrappedScroll);
        setScrollResidualYawDeg(next.residualYawDeg);
        setAngularVelocityDegPerSec(next.velocityDegPerSec);

        if (fastFlick && next.snappedAngle360 !== lastCommitted360) {
          lastCommitted360 = next.snappedAngle360;
          commitAngleDeg(next.snappedAngle360);
          triggerHaptic('selection');
        }

        if (next.settled) {
          inertiaRafRef.current = null;
          isInertiaActiveRef.current = false;
          setScrollResidualYawDeg(0);
          setAngularVelocityDegPerSec(0);
          return;
        }
        inertiaRafRef.current = requestAnimationFrame(stepFrame);
      };

      inertiaRafRef.current = requestAnimationFrame(stepFrame);
    },
    [clearSpinTimers, commitAngleDeg, flashSwipeAngleBadge]
  );

  const handleAngleScrollChange = useCallback(
    (e) => {
      clearSpinTimers();
      const rawVal = Number(e.target.value);
      const nextScroll = resolveSignedAngleScrollState(rawVal);
      const nowTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const prevSample = lastScrollSampleRef.current;
      const dtSec = prevSample.ts > 0 ? Math.max(0.008, (nowTs - prevSample.ts) / 1000) : 0.016;
      const instVel =
        prevSample.ts > 0 && nowTs - prevSample.ts < 140
          ? (nextScroll.clampedScrollDeg - prevSample.deg) / dtSec
          : 0;
      lastScrollSampleRef.current = { deg: nextScroll.clampedScrollDeg, ts: nowTs };

      isScrubbingScrollRef.current = true;
      setIsScrubbingScroll(true);
      angleScrollRef.current = nextScroll.clampedScrollDeg;
      setAngleScrollDeg(nextScroll.clampedScrollDeg);
      setScrollResidualYawDeg(nextScroll.residualYawDeg);
      setAngularVelocityDegPerSec(instVel);
      if (viewAngleRef.current !== nextScroll.angle360) {
        commitAngleDeg(nextScroll.angle360);
        triggerHaptic('selection');
      }
      flashSwipeAngleBadge();
    },
    [clearSpinTimers, commitAngleDeg, flashSwipeAngleBadge]
  );

  const handleAngleScrollRelease = useCallback(() => {
    isScrubbingScrollRef.current = false;
    setIsScrubbingScroll(false);
    setAngularVelocityDegPerSec(0);
    const curScroll = angleScrollRef.current;

    // Legacy single-angle cache fallback: dragging away from 0° upgrades directly to full 8-angle 360° without paywall
    if (
      Math.abs(curScroll) >= 24 &&
      latestReadyTurnaroundCountRef.current <= 1 &&
      !latestIsDemoAccountRef.current &&
      Boolean(latestResolvedAiUrlRef.current)
    ) {
      angleScrollRef.current = 0;
      setAngleScrollDeg(0);
      setScrollResidualYawDeg(0);
      commitAngleDeg(0);
      triggerExpand360Ref.current?.(curScroll);
      return;
    }

    if (Math.abs(curScroll) >= 158) {
      const snappedEnd = curScroll < 0 ? -180 : 180;
      angleScrollRef.current = snappedEnd;
      setAngleScrollDeg(snappedEnd);
      setScrollResidualYawDeg(0);
      return;
    }

    // Gently settle intermediate scrub releases onto the nearest 45° canonical detent so the resting
    // frame always locks crisp & razor-sharp onto a native AI render without residual morph blur.
    const targetDetent = snapToNearest45Deg(curScroll);
    if (Math.abs(targetDetent - curScroll) < 0.4) {
      setScrollResidualYawDeg(0);
      return;
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion || typeof requestAnimationFrame !== 'function') {
      const wrapped = wrapSignedAngleDeg(targetDetent);
      angleScrollRef.current = wrapped;
      setAngleScrollDeg(wrapped);
      setScrollResidualYawDeg(0);
      return;
    }

    clearSpinTimers();
    let physicsState = {
      angleDeg: curScroll,
      velocityDegPerSec: 0,
      targetDetentDeg: targetDetent,
    };
    isInertiaActiveRef.current = true;
    let lastTs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const settleFrame = (nowTs) => {
      const dtSec = Math.min(0.05, Math.max(0.004, (nowTs - lastTs) / 1000));
      lastTs = nowTs;
      const next = stepTurnaroundInertia(physicsState, {
        dtSec,
        reducedMotion: false,
      });
      physicsState = {
        angleDeg: next.angleDeg,
        velocityDegPerSec: next.velocityDegPerSec,
        targetDetentDeg: next.targetDetentDeg,
      };
      const wrapped = wrapSignedAngleDeg(next.angleDeg);
      angleScrollRef.current = wrapped;
      setAngleScrollDeg(wrapped);
      setScrollResidualYawDeg(next.residualYawDeg);
      if (next.settled) {
        inertiaRafRef.current = null;
        isInertiaActiveRef.current = false;
        setScrollResidualYawDeg(0);
        setAngularVelocityDegPerSec(0);
        return;
      }
      inertiaRafRef.current = requestAnimationFrame(settleFrame);
    };

    inertiaRafRef.current = requestAnimationFrame(settleFrame);
  }, [clearSpinTimers, commitAngleDeg]);

  const handleJumpAngleScroll = useCallback(
    (targetSignedDeg) => {
      if (
        Math.abs(targetSignedDeg) >= 20 &&
        latestReadyTurnaroundCountRef.current <= 1 &&
        !latestIsDemoAccountRef.current &&
        Boolean(latestResolvedAiUrlRef.current)
      ) {
        triggerExpand360Ref.current?.(targetSignedDeg);
        return;
      }
      clearSpinTimers();
      isScrubbingScrollRef.current = false;
      setIsScrubbingScroll(false);
      const nextScroll = resolveSignedAngleScrollState(targetSignedDeg);
      angleScrollRef.current = nextScroll.clampedScrollDeg;
      setAngleScrollDeg(nextScroll.clampedScrollDeg);
      setScrollResidualYawDeg(0);
      setAngularVelocityDegPerSec(0);
      commitAngleDeg(nextScroll.angle360);
      triggerHaptic('selection');
      flashSwipeAngleBadge();
    },
    [clearSpinTimers, commitAngleDeg, flashSwipeAngleBadge]
  );

  const activeFacePhotoUrl =
    skinProfile?.portraitDataUrl ||
    resolvedAvatarSpec?.appearance?.facePhotoUrl ||
    null;
  const hasFacePhoto = Boolean(activeFacePhotoUrl);

  const isDemoAccount = useMemo(() => isDemoVtonAccount(user), [user]);

  const initialPostLoginRevealRef = useRef(null);
  if (initialPostLoginRevealRef.current === null) {
    initialPostLoginRevealRef.current = consumePostLoginReveal();
  }
  const [stageMode, setStageMode] = useState(() =>
    initialPostLoginRevealRef.current && !isDemoAccount ? 'flatlay' : 'ai-vton'
  );
  const [postLoginRevealActive, setPostLoginRevealActive] = useState(() =>
    Boolean(initialPostLoginRevealRef.current && !isDemoAccount)
  );
  const [postLoginProgress, setPostLoginProgress] = useState(0);
  const postLoginRevealActiveRef = useRef(postLoginRevealActive);
  postLoginRevealActiveRef.current = postLoginRevealActive;
  const [frontOnlyDegraded, setFrontOnlyDegraded] = useState(false);
  const [frontOnlyToastVisible, setFrontOnlyToastVisible] = useState(false);
  const [frontOnlyPopupInfo, setFrontOnlyPopupInfo] = useState(null);
  const [frontOnlyQuotaPayload, setFrontOnlyQuotaPayload] = useState(null);
  const frontOnlyToastTimerRef = useRef(null);
  const clearFrontOnlyFallbackState = useCallback(() => {
    if (frontOnlyToastTimerRef.current) {
      clearTimeout(frontOnlyToastTimerRef.current);
      frontOnlyToastTimerRef.current = null;
    }
    setFrontOnlyDegraded(false);
    setFrontOnlyToastVisible(false);
    setFrontOnlyPopupInfo(null);
    setFrontOnlyQuotaPayload(null);
  }, []);
  const [storedStylePref, setStoredStylePref] = useState(() =>
    getStoredVtonStylePreference()
  );
  const [historyOverrideStyle, setHistoryOverrideStyle] = useState(null);

  const styleMode =
    historyOverrideStyle ||
    resolveEffectiveVtonStyleMode({
      preferredStyle: storedStylePref,
      hasFacePhoto,
    });

  const [aiState, setAiState] = useState(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [progressiveBgAnglesLoading, setProgressiveBgAnglesLoading] = useState(false);
  const [readyTurnaroundCount, setReadyTurnaroundCount] = useState(0);
  const [vtonProgressElapsedMs, setVtonProgressElapsedMs] = useState(0);
  const vtonPhaseStartedAtRef = useRef(0);
  const [firstLookCountdownActive, setFirstLookCountdownActive] = useState(false);
  const [firstLookRemainingMs, setFirstLookRemainingMs] = useState(FIRST_LOOK_DELAY_MS);
  const [justLitAngles, setJustLitAngles] = useState([]);
  const [statusToast, setStatusToast] = useState(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [fixModalOpen, setFixModalOpen] = useState(false);
  const [styleOptionsModalOpen, setStyleOptionsModalOpen] = useState(false);
  const [styleModalContext, setStyleModalContext] = useState('generate');
  const [localTopTuckMode, setLocalTopTuckMode] = useState(() => normalizeTopTuckMode(topTuckMode));
  const [fixPresetKeys, setFixPresetKeys] = useState(['coat_length']);
  const [fixCustomNote, setFixCustomNote] = useState('');
  const [isRepairingAngle, setIsRepairingAngle] = useState(false);
  const [fixFeedbackMsg, setFixFeedbackMsg] = useState('');
  const pendingCorrectionHintRef = useRef(
    /** @type {{ key: string, value: string } | null} */ (null)
  );

  const firstLookDeadlineRef = useRef(0);
  const firstLookTimerRef = useRef(null);
  const firstLookPreGenActiveRef = useRef(false);
  const userCanceledPreGenRef = useRef(false);
  const justLitTimersRef = useRef([]);

  const clearFirstLookCountdown = useCallback(() => {
    if (firstLookTimerRef.current) {
      clearInterval(firstLookTimerRef.current);
      firstLookTimerRef.current = null;
    }
    firstLookDeadlineRef.current = 0;
    firstLookPreGenActiveRef.current = false;
    setFirstLookCountdownActive(false);
    setFirstLookRemainingMs(0);
  }, []);

  const startFirstLookCountdown = useCallback(
    (durationMs = FIRST_LOOK_DELAY_MS) => {
      if (firstLookTimerRef.current) {
        clearInterval(firstLookTimerRef.current);
        firstLookTimerRef.current = null;
      }
      const clampedMs = Math.max(1000, Number(durationMs) || FIRST_LOOK_DELAY_MS);
      let remainingMs = clampedMs;
      let lastTickAt = Date.now();
      firstLookDeadlineRef.current = lastTickAt + clampedMs;
      firstLookPreGenActiveRef.current = true;
      setFirstLookRemainingMs(clampedMs);
      setFirstLookCountdownActive(true);
      firstLookTimerRef.current = setInterval(() => {
        const now = Date.now();
        // Cap per-tick step so a single main-thread hitch cannot skip the visible 5→4→3→2→1 countdown
        // while keeping total wall-clock duration true to FIRST_LOOK_DELAY_MS on slower CPUs/SwiftShader.
        const elapsed = Math.min(850, Math.max(50, now - lastTickAt));
        lastTickAt = now;
        remainingMs = Math.max(0, remainingMs - elapsed);
        firstLookDeadlineRef.current = now + remainingMs;
        setFirstLookRemainingMs(remainingMs);
        if (remainingMs <= 0) {
          if (firstLookTimerRef.current) {
            clearInterval(firstLookTimerRef.current);
            firstLookTimerRef.current = null;
          }
          firstLookPreGenActiveRef.current = false;
          setFirstLookCountdownActive(false);
        }
      }, 100);
    },
    []
  );

  const flashJustLitAngle = useCallback((angleDeg) => {
    const normalized = Number(angleDeg);
    if (!Number.isFinite(normalized)) return;
    setJustLitAngles((prev) => (prev.includes(normalized) ? prev : [...prev, normalized]));
    const tid = setTimeout(() => {
      setJustLitAngles((prev) => prev.filter((a) => a !== normalized));
    }, 1500);
    justLitTimersRef.current.push(tid);
  }, []);

  useEffect(() => {
    return () => {
      if (firstLookTimerRef.current) {
        clearInterval(firstLookTimerRef.current);
        firstLookTimerRef.current = null;
      }
      for (const tid of justLitTimersRef.current) {
        clearTimeout(tid);
      }
      justLitTimersRef.current = [];
    };
  }, []);

  const sampleFlatLayOnly = isDemoAccount && !isDemoShowcaseOutfitEquipped;
  const [demoShowcaseRequested, setDemoShowcaseEnabled] = useState(
    () => isDemoVtonShowcaseActive() || isDemoAccount
  );
  const [demoShowcaseOutfitId, setDemoShowcaseOutfitId] = useState(
    /** @type {string | null} */ (null)
  );
  const [sampleSlicesVersion, setSampleSlicesVersion] = useState(0);
  const sampleModeComboRef = useRef(/** @type {string | null | undefined} */ (undefined));
  const [hasServerConfiguredKey, setHasServerConfiguredKey] = useState(false);
  const hasServerConfiguredKeyRef = useRef(false);
  hasServerConfiguredKeyRef.current = hasServerConfiguredKey;

  useEffect(() => {
    if (!isDemoAccount) return;
    setDemoShowcaseEnabled(true);
    setPostLoginRevealActive(false);
    setStageMode('ai-vton');
  }, [isDemoAccount, sampleFlatLayOnly]);

  // Smart Credit-Saver & Persistent History Gallery state
  const [autoGenEnabled, setAutoGenEnabled] = useState(() => readStoredAutoGenEnabled());
  const [stagedNeedsApply, setStagedNeedsApply] = useState(false);
  const [historyItems, setHistoryItems] = useState([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [densityMenuOpen, setDensityMenuOpen] = useState(false);
  const [rationaleOpen, setRationaleOpen] = useState(false);
  const [originalModalOpen, setOriginalModalOpen] = useState(false);
  const [originalModalZoomed, setOriginalModalZoomed] = useState(false);
  const [originalImgDims, setOriginalImgDims] = useState(null);
  const [pinnedHistoryItem, setPinnedHistoryItem] = useState(null);
  const [dayKey, setDayKey] = useState(() => getLocalDayKey());
  const [clockNow, setClockNow] = useState(() => new Date());
  const currentAlbumOwnerId = getCurrentDeviceMemberId();
  const [lookAlbumKeepMode, setLookAlbumKeepMode] = useState(() =>
    readLookAlbumSettings(currentAlbumOwnerId).keep
  );
  const [finishedFittingForAlbum, setFinishedFittingForAlbum] = useState(null);
  const [savingLookAlbum, setSavingLookAlbum] = useState(false);
  const [closedAlbumOwnerId, setClosedAlbumOwnerId] = useState('');
  const [lookAlbumOfferSlotEl, setLookAlbumOfferSlotEl] = useState(
    /** @type {HTMLElement | null} */ (null)
  );
  const [firstGuideVisible, setFirstGuideVisible] = useState(() =>
    typeof document !== 'undefined'
      ? Boolean(document.querySelector('.hig-native-shell[data-first-guide-visible="true"]'))
      : false
  );
  const handledAlbumFittingKeysRef = useRef(new Set());
  const lastFinishedFittingNonceRef = useRef(0);
  const prevAlbumOwnerRef = useRef(currentAlbumOwnerId);

  useEffect(() => {
    if (prevAlbumOwnerRef.current !== currentAlbumOwnerId) {
      prevAlbumOwnerRef.current = currentAlbumOwnerId;
      setLookAlbumKeepMode(readLookAlbumSettings(currentAlbumOwnerId).keep);
      setFinishedFittingForAlbum(null);
      setClosedAlbumOwnerId('');
    }
  }, [currentAlbumOwnerId]);

  useEffect(() => {
    if (
      !currentAlbumOwnerId ||
      currentAlbumOwnerId === GUEST_DEVICE_OWNER_ID
    ) {
      return undefined;
    }
    let cancelled = false;
    // An answer read before the closing must not open the album again.
    let closedWhileReading = false;
    void readLookAlbumOwnerState(currentAlbumOwnerId).then((ownerState) => {
      if (cancelled || closedWhileReading || !ownerState) return;
      if (ownerState.closed) {
        setClosedAlbumOwnerId(currentAlbumOwnerId);
        setFinishedFittingForAlbum(null);
      } else {
        setClosedAlbumOwnerId((prev) => (prev === currentAlbumOwnerId ? '' : prev));
      }
    });
    const unsubscribe = subscribeLookAlbumClosed(currentAlbumOwnerId, () => {
      closedWhileReading = true;
      setClosedAlbumOwnerId(currentAlbumOwnerId);
      setFinishedFittingForAlbum(null);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [currentAlbumOwnerId]);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !currentAlbumOwnerId ||
      currentAlbumOwnerId === GUEST_DEVICE_OWNER_ID
    ) {
      return undefined;
    }
    const settingsKey = buildLookAlbumSettingsKey(currentAlbumOwnerId);
    const onStorage = (ev) => {
      if (ev && ev.key !== null && ev.key !== settingsKey) return;
      setLookAlbumKeepMode(readLookAlbumSettings(currentAlbumOwnerId).keep);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [currentAlbumOwnerId]);

  useEffect(() => {
    const syncClock = () => setClockNow(new Date());
    const id = setInterval(syncClock, 30000);
    return () => clearInterval(id);
  }, []);

  const zoom = 1;
  const pan = useMemo(() => ({ x: 0, y: 0 }), []);
  const [threeStageAvailable, setThreeStageAvailable] = useState(false);
  // True until WebGL says no: the 2D overlay must not flash up while the weather layer loads.
  const [stageWeatherAvailable, setStageWeatherAvailable] = useState(true);
  const viewerContainerRef = useRef(null);
  const [threeStageMountReady, setThreeStageMountReady] = useState(false);
  const [embedVisible, setEmbedVisible] = useState(() =>
    typeof window !== 'undefined' ? window.__AINVTRY_EMBED_VISIBLE__ !== false : true
  );

  useEffect(() => {
    return scheduleAfterFirstPaint(() => {
      setThreeStageMountReady(true);
    });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onEmbedVisibility = (event) => {
      const visible = event?.detail?.visible !== false;
      setEmbedVisible(visible);
      if (!visible && isIosSafariRuntime()) {
        setThreeStageAvailable(false);
      }
    };
    window.addEventListener('ainvtry:embed-visibility', onEmbedVisibility);
    return () => window.removeEventListener('ainvtry:embed-visibility', onEmbedVisibility);
  }, []);
  const [floorPlacement, setFloorPlacement] = useState(() => ({
    effectiveBaseScale: 1,
    soleTransformOrigin: '50% 95.5%',
    soleStageTopPct: 85.5,
    renderedContentW: null,
    renderedContentH: null,
    topRatio: null,
    bottomRatio: null,
  }));
  const handleFloorPlacementChange = useCallback((next) => {
    if (!next || typeof next !== 'object') return;
    setFloorPlacement((prev) => {
      if (
        prev.effectiveBaseScale === next.effectiveBaseScale &&
        prev.soleTransformOrigin === next.soleTransformOrigin &&
        prev.soleStageTopPct === next.soleStageTopPct &&
        prev.renderedContentW === next.renderedContentW &&
        prev.renderedContentH === next.renderedContentH &&
        prev.topRatio === next.topRatio &&
        prev.bottomRatio === next.bottomRatio
      ) {
        return prev;
      }
      return next;
    });
  }, []);
  const [compareActive, setCompareActive] = useState(false);
  const [compareSplitPct, setCompareSplitPct] = useState(50);
  const [activeHudTouchId, setActiveHudTouchId] = useState(null);
  const [isAngleInteracting, setIsAngleInteracting] = useState(false);

  const wornSlotsDockRef = useRef(null);
  const [wornDockOverflow, setWornDockOverflow] = useState({
    canScrollUp: false,
    canScrollDown: false,
  });

  const syncWornDockOverflow = useCallback(() => {
    const el = wornSlotsDockRef.current;
    if (!el) {
      setWornDockOverflow((prev) =>
        prev.canScrollUp || prev.canScrollDown
          ? { canScrollUp: false, canScrollDown: false }
          : prev
      );
      return;
    }
    const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
    const hasVerticalOverflow = maxScrollTop > 4;
    const nextUp = hasVerticalOverflow && el.scrollTop > 4;
    const nextDown = hasVerticalOverflow && el.scrollTop < maxScrollTop - 4;
    setWornDockOverflow((prev) =>
      prev.canScrollUp === nextUp && prev.canScrollDown === nextDown
        ? prev
        : { canScrollUp: nextUp, canScrollDown: nextDown }
    );
  }, []);

  const handleWornDockJumpTop = useCallback((e) => {
    e.stopPropagation();
    const el = wornSlotsDockRef.current;
    if (!el) return;
    triggerHaptic('selection');
    el.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleWornDockJumpBottom = useCallback((e) => {
    e.stopPropagation();
    const el = wornSlotsDockRef.current;
    if (!el) return;
    triggerHaptic('selection');
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, []);

  const handleHudTouchStart = useCallback((touchId) => {
    setActiveHudTouchId(touchId);
    triggerHaptic('selection');
  }, []);

  const handleHudTouchEnd = useCallback(() => {
    setActiveHudTouchId(null);
  }, []);

  const [showWeatherHint, setShowWeatherHint] = useState(() => !hasSeenWeatherIslandHint());
  const [weatherHintBlocked, setWeatherHintBlocked] = useState(
    () => typeof document !== 'undefined' && Boolean(document.querySelector('[data-store-free-draw-bubble="true"]'))
  );
  const weatherHintBlockedRef = useRef(weatherHintBlocked);
  const weatherCapsuleElRef = useRef(null);
  const weatherHintElRef = useRef(null);
  const weatherHoldTimerRef = useRef(0);
  const weatherHoldStartRef = useRef(null);
  const weatherHoldPointerIdRef = useRef(null);
  const weatherHoldFiredAtRef = useRef(0);
  const weatherHoldCancelledByMoveRef = useRef(false);

  const setWeatherCapsulePressVisual = useCallback((el, active) => {
    const node = el ?? weatherCapsuleElRef.current;
    if (!node) return;
    node.classList.toggle('is-long-pressing', active);
    node.classList.toggle('is-interacting', active);
    node.setAttribute('data-weather-press-state', active ? 'holding' : 'idle');
  }, []);

  const clearWeatherHoldTimer = useCallback(() => {
    if (weatherHoldTimerRef.current) {
      window.clearTimeout(weatherHoldTimerRef.current);
      weatherHoldTimerRef.current = 0;
    }
    weatherHoldStartRef.current = null;
    weatherHoldPointerIdRef.current = null;
    setWeatherCapsulePressVisual(null, false);
  }, [setWeatherCapsulePressVisual]);

  useEffect(() => {
    if (!weatherPopupOpen) {
      weatherHoldFiredAtRef.current = 0;
      weatherHoldCancelledByMoveRef.current = false;
    }
  }, [weatherPopupOpen]);

  useEffect(() => {
    weatherHintBlockedRef.current = weatherHintBlocked;
  }, [weatherHintBlocked]);


  useEffect(() => {
    return () => {
      if (weatherHoldTimerRef.current) {
        window.clearTimeout(weatherHoldTimerRef.current);
      }
    };
  }, []);

  const expandWeatherIslandFromElement = useCallback(
    (el, trigger) => {
      markWeatherIslandHintSeen();
      setShowWeatherHint(false);
      setHistoryOpen(false);
      const r = el?.getBoundingClientRect?.();
      const unscaledW = el?.offsetWidth || r?.width || 0;
      const unscaledH = el?.offsetHeight || r?.height || 0;
      const anchor =
        r && unscaledW > 0 && unscaledH > 0
          ? {
              top: r.top + r.height * 0.5 - unscaledH * 0.5,
              left: r.left + r.width * 0.5 - unscaledW * 0.5,
              width: unscaledW,
              height: unscaledH,
            }
          : null;
      onOpenWeatherPopup?.(anchor, trigger);
    },
    [onOpenWeatherPopup]
  );

  const handleWeatherCapsulePointerDown = useCallback(
    (e) => {
      e.stopPropagation();
      if (weatherPopupOpen) return;
      if (e.isPrimary === false) return;
      if (typeof e.button === 'number' && e.button !== 0) return;
      const targetEl = e.currentTarget;
      weatherCapsuleElRef.current = targetEl;
      weatherHoldFiredAtRef.current = 0;
      weatherHoldCancelledByMoveRef.current = false;
      weatherHoldPointerIdRef.current = e.pointerId ?? null;
      weatherHoldStartRef.current = { x: e.clientX, y: e.clientY };
      setWeatherCapsulePressVisual(targetEl, true);
      triggerHaptic('selection');
      if (weatherHoldTimerRef.current) window.clearTimeout(weatherHoldTimerRef.current);
      weatherHoldTimerRef.current = window.setTimeout(() => {
        weatherHoldTimerRef.current = 0;
        weatherHoldStartRef.current = null;
        weatherHoldPointerIdRef.current = null;
        weatherHoldFiredAtRef.current = Date.now();
        setWeatherCapsulePressVisual(targetEl, false);
        triggerHaptic('medium');
        expandWeatherIslandFromElement(targetEl, 'long-press');
      }, WEATHER_LONG_PRESS_MS);
    },
    [weatherPopupOpen, setWeatherCapsulePressVisual, expandWeatherIslandFromElement]
  );

  const handleWeatherCapsulePointerMove = useCallback(
    (e) => {
      const origin = weatherHoldStartRef.current;
      if (!origin) return;
      if (
        weatherHoldPointerIdRef.current !== null &&
        e.pointerId !== undefined &&
        e.pointerId !== weatherHoldPointerIdRef.current
      ) {
        return;
      }
      if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > WEATHER_LONG_PRESS_MOVE_CANCEL_PX) {
        weatherHoldCancelledByMoveRef.current = true;
        clearWeatherHoldTimer();
      }
    },
    [clearWeatherHoldTimer]
  );

  const handleWeatherCapsulePointerEnd = useCallback(
    (e) => {
      if (
        weatherHoldPointerIdRef.current !== null &&
        e?.pointerId !== undefined &&
        e.pointerId !== weatherHoldPointerIdRef.current
      ) {
        return;
      }
      clearWeatherHoldTimer();
    },
    [clearWeatherHoldTimer]
  );

  const handleWeatherCapsuleClick = useCallback(
    (e) => {
      e.stopPropagation();
      clearWeatherHoldTimer();
      const cancelledByDrag = e.detail > 0 && weatherHoldCancelledByMoveRef.current;
      weatherHoldCancelledByMoveRef.current = false;
      const firedRecently =
        e.detail > 0 &&
        weatherHoldFiredAtRef.current > 0 &&
        Date.now() - weatherHoldFiredAtRef.current < 600;
      weatherHoldFiredAtRef.current = 0;
      if (cancelledByDrag || firedRecently) return;
      expandWeatherIslandFromElement(e.currentTarget, 'tap');
    },
    [clearWeatherHoldTimer, expandWeatherIslandFromElement]
  );

  const abortControllerRef = useRef(null);
  const toastTimerRef = useRef(null);
  const hasInitialAutoRunRef = useRef(false);
  const userApprovedGenRef = useRef(/** @type {{ key: string, value: boolean } | null} */ (null));
  const forceBypassCacheRef = useRef(/** @type {{ key: string, value: boolean } | null} */ (null));
  const pendingStyleApproveRef = useRef(false);
  const pendingHandednessApproveRef = useRef(/** @type {string | null} */ (null));
  // The outfit, scene, style and hand that a style or hand change asked a new picture for. The body record arrives a
  // moment later and restarts the run, which must not lose the ask. It is used up when the request goes out, so that
  // one ask never becomes two paid requests.
  const approvedLookRef = useRef(/** @type {string | null} */ (null));
  const isShowingPinnedHistoryRef = useRef(false);
  const manualDemoRef = useRef(false);
  const configBlockedRef = useRef(false);
  const restoringFromHistoryRef = useRef(false);
  const clearScopedGenFlags = useCallback(() => {
    forceBypassCacheRef.current = null;
    userApprovedGenRef.current = null;
    pendingCorrectionHintRef.current = null;
  }, []);

  const refreshHistoryList = useCallback(() => {
    const expectedOwnerId = getCurrentDeviceMemberId();
    listCachedAiVtonOutfits(120)
      .then((items) => {
        if (getCurrentDeviceMemberId() !== expectedOwnerId) return;
        setHistoryItems(items);
      })
      .catch(() => {
        // Ignore IndexedDB enumeration errors
      });
  }, []);

  useEffect(() => {
    let midnightTimerId = null;

    const scheduleNextMidnight = () => {
      if (midnightTimerId) {
        clearTimeout(midnightTimerId);
      }
      const now = new Date();
      const nextMidnightMs = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        0,
        0,
        50
      ).getTime();
      const waitMs = Math.max(250, nextMidnightMs - Date.now());
      midnightTimerId = setTimeout(() => {
        setDayKey(getLocalDayKey());
        scheduleNextMidnight();
      }, waitMs);
    };

    const handleVisibilityOrFocus = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        const currentKey = getLocalDayKey();
        setDayKey((prev) => (prev === currentKey ? prev : currentKey));
      }
    };

    scheduleNextMidnight();
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    return () => {
      if (midnightTimerId) {
        clearTimeout(midnightTimerId);
      }
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, []);

  const localDayStartMs = useMemo(() => {
    void dayKey;
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }, [dayKey]);

  const todayHistoryItems = useMemo(
    () => historyItems.filter((it) => (it.updatedAt || 0) >= localDayStartMs),
    [historyItems, localDayStartMs]
  );

  const dailyHistoryBadgeCount = Math.min(99, todayHistoryItems.length);

  useEffect(() => {
    refreshHistoryList();
    if (isDemoAccount) {
      setHasServerConfiguredKey(false);
      return undefined;
    }
    let mounted = true;
    fetchServerGeminiConfigured()
      .then((configured) => {
        if (mounted) {
          setHasServerConfiguredKey(Boolean(configured));
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [refreshHistoryList, isDemoAccount]);

  // Sync VTON style preference changes from Profile modal
  useEffect(() => {
    const handleStylePrefUpdated = () => {
      const nextPref = getStoredVtonStylePreference();
      setStoredStylePref(nextPref);
      setHistoryOverrideStyle(null);
      setPinnedHistoryItem(null);
      clearFrontOnlyFallbackState();
      clearScopedGenFlags();
      pendingStyleApproveRef.current = true;
      if (!isDemoAccount) {
        sampleModeComboRef.current = null;
        manualDemoRef.current = false;
        setDemoShowcaseEnabled(false);
        setDemoShowcaseOutfitId(null);
        setAiState((prev) => (prev?.isSample ? null : prev));
      }
      setStageMode('ai-vton');
    };
    window.addEventListener(VTON_STYLE_PREF_EVENT, handleStylePrefUpdated);
    return () => window.removeEventListener(VTON_STYLE_PREF_EVENT, handleStylePrefUpdated);
  }, [clearFrontOnlyFallbackState, clearScopedGenFlags, isDemoAccount]);

  // Sync server-side profile configuration (`handedness`) updates immediately into VTON pipeline
  useEffect(() => {
    const handleProfileConfigUpdated = (ev) => {
      const detail = ev?.detail;
      const nextHand = normalizeHandedness(detail?.handedness, 'right');
      if (resolvedAvatarSpec?.dominantHand === nextHand) {
        return;
      }
      scenarioVtonSnapshotsRef.current = {};
      completedProgressiveKeysRef.current.clear();
      setScenarioSnapEpoch((n) => n + 1);
      patchAvatarSpec({ dominantHand: nextHand });
      setPinnedHistoryItem(null);
      clearFrontOnlyFallbackState();
      clearScopedGenFlags();
      pendingHandednessApproveRef.current = nextHand;
      if (!isDemoAccount) {
        sampleModeComboRef.current = null;
        manualDemoRef.current = false;
        setDemoShowcaseEnabled(false);
        setDemoShowcaseOutfitId(null);
        setAiState((prev) => (prev?.isSample ? null : prev));
      }
      setStageMode('ai-vton');
      setRetryNonce((n) => n + 1);
    };
    window.addEventListener(PROFILE_CONFIG_UPDATED_EVENT, handleProfileConfigUpdated);
    return () =>
      window.removeEventListener(PROFILE_CONFIG_UPDATED_EVENT, handleProfileConfigUpdated);
  }, [resolvedAvatarSpec?.dominantHand, clearFrontOnlyFallbackState, clearScopedGenFlags, isDemoAccount]);

  // Dismiss open `기록`, `Look 1/2`, `밀도`, `스타일 노트` popover, bottom Google Map adjuster, `원본 보기`, or `교정` modal cleanly on Escape key
  useEffect(() => {
    if (
      !historyOpen &&
      !densityMenuOpen &&
      !rationaleOpen &&
      !originalModalOpen &&
      !fixModalOpen &&
      !styleOptionsModalOpen &&
      !placeMapAdjusterOpen
    ) {
      return undefined;
    }
    const handleKeyDown = (ev) => {
      if (ev.key !== 'Escape' || ev.defaultPrevented) return;
      if (styleOptionsModalOpen) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
        setStyleOptionsModalOpen(false);
        return;
      }
      if (fixModalOpen) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
        setFixModalOpen(false);
        return;
      }
      if (originalModalOpen) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
        setOriginalModalOpen(false);
        setOriginalModalZoomed(false);
        return;
      }
      if (
        typeof document !== 'undefined' &&
        document.querySelector(
          '.hig-modal-backdrop, [role="dialog"][aria-modal="true"], #profile-studio-sheet:not([hidden]), #weather-recommend-panel'
        )
      ) {
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation?.();
      if (placeMapAdjusterOpen) {
        onClosePlaceMapAdjuster?.();
      }
      setHistoryOpen(false);
      setDensityMenuOpen(false);
      setRationaleOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    historyOpen,
    densityMenuOpen,
    rationaleOpen,
    originalModalOpen,
    fixModalOpen,
    styleOptionsModalOpen,
    placeMapAdjusterOpen,
    onClosePlaceMapAdjuster,
  ]);

  const showToast = useCallback((reason, quotaPayload = null) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setStatusToast({ reason, quotaPayload, ts: Date.now() });
    if (!isKeyActionableReason(reason)) {
      toastTimerRef.current = setTimeout(() => {
        setStatusToast(null);
      }, 10000);
    }
  }, []);

  useEffect(() => {
    return () => {
      clearSpinTimers();
      if (swipeBadgeTimerRef.current) {
        clearTimeout(swipeBadgeTimerRef.current);
      }
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      if (frontOnlyToastTimerRef.current) {
        clearTimeout(frontOnlyToastTimerRef.current);
      }
      abortControllerRef.current?.abort();
    };
  }, [clearSpinTimers]);

  const layers = useMemo(() => {
    if (slots && typeof slots === 'object') {
      const seen = new Set();
      const list = [];
      for (const slotKey of ORDERED_SLOT_KEYS) {
        seen.add(slotKey);
        const garment = slots[slotKey];
        if (garment) {
          list.push({ slotKey, garment });
        }
      }
      for (const [slotKey, garment] of Object.entries(slots)) {
        if (!seen.has(slotKey) && garment) {
          list.push({ slotKey, garment });
        }
      }
      return list;
    }
    return Array.isArray(renderResult?.layers) ? renderResult.layers : [];
  }, [slots, renderResult]);

  const equippedCount = layers.length;
  const effectiveCompareActive = compareActive && equippedCount > 0;

  const resolvedBgItem = useMemo(
    () => getStageBackgroundById(stageBackgroundId),
    [stageBackgroundId]
  );
  const isStageOutdoor = Boolean(resolvedBgItem.isOutdoor);
  const auraTier = useMemo(
    () => resolveStageAuraTier(resolvedBgItem?.tier || resolvedBgItem?.id),
    [resolvedBgItem]
  );

  const weatherReading = weather?.reading;
  const isWeatherUnknown = weatherReading === 'pending' || weatherReading === 'unavailable';
  const effectiveWeather = useMemo(
    () => (isWeatherUnknown ? 'clear' : resolveEffectiveWeatherFromRaw(weather)),
    [isWeatherUnknown, weather]
  );
  const stageEffectiveWeather =
    isStageOutdoor && !isWeatherUnknown ? resolveAppStageWeather(effectiveWeather) : 'clear';

  useEffect(() => {
    if (isWeatherUnknown) return;
    publishActiveWeatherGlassState({
      glassPreset: resolveWeatherGlassPreset(effectiveWeather, scenarioKey),
      effectiveWeather,
      scenarioKey,
      isDark: resolvedTheme === 'dark',
      isOutdoor: isStageOutdoor,
    });
  }, [isWeatherUnknown, effectiveWeather, scenarioKey, resolvedTheme, isStageOutdoor]);

  const vtonWeather = useMemo(() => {
    if (
      isStageOutdoor ||
      !isRainLikeWeather(effectiveWeather) ||
      !weather ||
      typeof weather !== 'object'
    ) {
      return weather;
    }
    return {
      ...weather,
      effectiveWeather: 'cloudy',
      mode: 'cloudy',
      selectedMode: 'cloudy',
      liveCondition: 'cloudy',
      condition: 'cloudy',
      conditionKo: '흐림',
      label: '흐림',
      mood: 'cloudy',
      weatherCode: 3,
      code: 3,
      precipProb: 0,
      isRainy: false,
      isRaining: false,
    };
  }, [isStageOutdoor, effectiveWeather, weather]);

  const vtonEffectiveWeather = useMemo(
    () => resolveEffectiveWeatherFromRaw(vtonWeather),
    [vtonWeather]
  );

  const vtonSlots = useMemo(() => {
    if (isStageOutdoor || !slots || !slots.acc_umbrella) return slots;
    const { acc_umbrella: _omitted, ...rest } = slots;
    return rest;
  }, [isStageOutdoor, slots]);

  const weatherBadgeMeta = useMemo(
    () => getWeatherStageBadgeMeta(weather, resolvedLang),
    [weather, resolvedLang]
  );

  const activeHandedness = normalizeHandedness(resolvedAvatarSpec?.dominantHand, 'right');
  const equippedBagEntry = useMemo(() => {
    if (!vtonSlots || typeof vtonSlots !== 'object') return null;
    for (const [slotKey, item] of Object.entries(vtonSlots)) {
      if (
        item &&
        typeof item === 'object' &&
        isBagGarmentItem({
          slot: slotKey,
          category: item.category,
          subcategory: item.subcategory,
          name: item.name,
        })
      ) {
        return { slotKey, garment: item };
      }
    }
    return null;
  }, [vtonSlots]);
  const hasEquippedBag = Boolean(equippedBagEntry);

  const controlledTopTuckMode = onTopTuckModeChange
    ? normalizeTopTuckMode(topTuckMode)
    : localTopTuckMode;
  const topTuckEligible = useMemo(
    () => isTopTuckEligible(vtonSlots, { saggingFit: Boolean(saggingFit) }),
    [vtonSlots, saggingFit]
  );
  const effectiveTopTuckMode = useMemo(
    () =>
      resolveEffectiveTopTuckMode(controlledTopTuckMode, vtonSlots, {
        saggingFit: Boolean(saggingFit),
      }),
    [controlledTopTuckMode, vtonSlots, saggingFit]
  );

  const normalizedScenarioKey = scenarioKey || 'live';
  const { outfitComboId } = useMemo(
    () =>
      computeOutfitComboId(vtonSlots, activeHandedness, {
        saggingFit: Boolean(saggingFit),
        topTuckMode: effectiveTopTuckMode,
      }),
    [vtonSlots, activeHandedness, saggingFit, effectiveTopTuckMode]
  );
  // With a bag on, the outfit id also names the hand that carries it. This one names the clothes alone.
  const { outfitComboId: clothesOnlyComboId } = useMemo(
    () =>
      computeOutfitComboId(vtonSlots, 'right', {
        saggingFit: Boolean(saggingFit),
        topTuckMode: effectiveTopTuckMode,
      }),
    [vtonSlots, saggingFit, effectiveTopTuckMode]
  );
  const scenarioVtonKey = `${normalizedScenarioKey}|${isStageOutdoor ? 'outdoor' : 'indoor'}|${outfitComboId}|${styleMode}|${resolvedAvatarHash}|${vtonEffectiveWeather}`;
  const demoShowcaseEnabled = isDemoAccount
    ? isDemoShowcaseOutfitEquipped
    : demoShowcaseRequested &&
      (demoShowcaseOutfitId === null || demoShowcaseOutfitId === outfitComboId);
  const prevScenarioVtonKeyRef = useRef(scenarioVtonKey);
  const prevStyleModeRef = useRef(styleMode);

  const activeProgressPhaseKey = isRepairingAngle
    ? `repair:${canonicalSliceAngle}`
    : aiLoading
      ? `front:${scenarioVtonKey}`
      : progressiveBgAnglesLoading
        ? `turnaround:${scenarioVtonKey}:${readyTurnaroundCount}`
        : '';

  useEffect(() => {
    if (!activeProgressPhaseKey) {
      vtonPhaseStartedAtRef.current = 0;
      setVtonProgressElapsedMs(0);
      return undefined;
    }
    const startedAt = Date.now();
    vtonPhaseStartedAtRef.current = startedAt;
    setVtonProgressElapsedMs(0);
    const id = setInterval(() => {
      setVtonProgressElapsedMs(Math.max(0, Date.now() - vtonPhaseStartedAtRef.current));
    }, 250);
    return () => clearInterval(id);
  }, [activeProgressPhaseKey]);

  const scenarioVtonSnapshotsRef = useRef({});
  const completedProgressiveKeysRef = useRef(new Set());
  const [scenarioSnapEpoch, setScenarioSnapEpoch] = useState(0);

  const recordScenarioVtonSnapshot = useCallback(
    (targetKey, angleDeg, imageUrl, angleSlicesMap = null, meta = null) => {
      if (!targetKey || (!imageUrl && !angleSlicesMap)) return;
      const prev = scenarioVtonSnapshotsRef.current[targetKey] || { angleSlices: {} };
      const nextSlices = {
        ...prev.angleSlices,
        ...(angleSlicesMap || {}),
      };
      if (imageUrl && angleDeg !== undefined && angleDeg !== null) {
        nextSlices[angleDeg] = imageUrl;
      }
      scenarioVtonSnapshotsRef.current[targetKey] = {
        imageUrl: imageUrl || prev.imageUrl || nextSlices[0] || null,
        sheetImageUrl: meta?.sheetImageUrl ?? prev.sheetImageUrl ?? null,
        angleSlices: nextSlices,
        frontOnlyDegraded: Boolean(meta?.frontOnlyDegraded),
        notificationPopup: meta?.frontOnlyDegraded ? meta.notificationPopup || null : null,
        ...(typeof meta?.bodyEstimated === 'boolean' &&
        (angleDeg === 0 || typeof prev.bodyEstimated !== 'boolean')
          ? { bodyEstimated: meta.bodyEstimated }
          : typeof prev.bodyEstimated === 'boolean'
            ? { bodyEstimated: prev.bodyEstimated }
            : {}),
      };
      setScenarioSnapEpoch((n) => n + 1);
    },
    []
  );

  const prevFacePhotoRef = useRef(activeFacePhotoUrl);
  const pendingFacePhotoApproveRef = useRef(null);
  const prevEffectiveWeatherRef = useRef(vtonEffectiveWeather);
  const pendingWeatherApproveRef = useRef(null);
  // The look that a change of weather, stage or clothes led to: its missing pictures wait for the button.
  const lastSeenVtonKeyRef = useRef(null);
  const waitsForPressKeyRef = useRef(null);
  const prevScenarioKeyRef = useRef(normalizedScenarioKey);
  const pendingScenarioApproveRef = useRef(null);
  const pendingScenarioSlotHydrationRef = useRef(false);
  const pendingScenarioHydrationUntilRef = useRef(0);
  const prevWeatherLookNonceRef = useRef(weatherLookNonce);
  const prevRefreshNonceRef = useRef(forceRefreshNonce);
  const prevOutfitComboRef = useRef(outfitComboId);
  const prevClothesOnlyComboRef = useRef(clothesOnlyComboId);
  const keepFlatLayOpenOnNextComboRef = useRef(false);

  const cancelInitialBackgroundPreGenToStaged = useCallback(() => {
    if (!firstLookPreGenActiveRef.current) return false;
    abortControllerRef.current?.abort();
    approvedLookRef.current = null;
    clearFirstLookCountdown();
    userCanceledPreGenRef.current = true;
    hasInitialAutoRunRef.current = true;
    setAiLoading(false);
    setProgressiveBgAnglesLoading(false);
    setStagedNeedsApply(true);
    setStatusToast(null);
    setStageMode('ai-vton');
    return true;
  }, [clearFirstLookCountdown]);

  // Manual garment changes in the wardrobe unpin history, abort initial countdown pre-gen, and return to primary stage flow
  useEffect(() => {
    // The clothes of a weather choice can come after the time window on a slow connection.
    const weatherLookArrived = prevWeatherLookNonceRef.current !== weatherLookNonce;
    prevWeatherLookNonceRef.current = weatherLookNonce;
    if (prevOutfitComboRef.current !== outfitComboId) {
      prevOutfitComboRef.current = outfitComboId;
      clearScopedGenFlags();
      if (prevClothesOnlyComboRef.current !== clothesOnlyComboId) {
        prevClothesOnlyComboRef.current = clothesOnlyComboId;
        // Other clothes end the ask for a new picture. The other hand carrying the same bag is that ask itself.
        pendingStyleApproveRef.current = false;
        pendingHandednessApproveRef.current = null;
        approvedLookRef.current = null;
      }
      if (!isDemoAccount) {
        manualDemoRef.current = false;
        setDemoShowcaseOutfitId(null);
        if (isDemoVtonShowcaseActive()) {
          // The page itself was opened as a sample: it goes on with the outfit that the weather picks a moment later.
          sampleModeComboRef.current = undefined;
        } else {
          sampleModeComboRef.current = null;
          setDemoShowcaseEnabled(false);
        }
        setAiState((prev) => (prev?.isSample ? null : prev));
      }
      clearFrontOnlyFallbackState();
      const shouldKeepFlatLay = keepFlatLayOpenOnNextComboRef.current;
      keepFlatLayOpenOnNextComboRef.current = false;
      if (restoringFromHistoryRef.current) {
        restoringFromHistoryRef.current = false;
      } else {
        setPinnedHistoryItem(null);
        setHistoryOverrideStyle(null);
        const isScenarioHydration =
          pendingScenarioSlotHydrationRef.current &&
          (weatherLookArrived || Date.now() <= pendingScenarioHydrationUntilRef.current);
        if (isScenarioHydration) {
          pendingScenarioSlotHydrationRef.current = false;
          pendingScenarioApproveRef.current = normalizedScenarioKey;
        } else if (firstLookPreGenActiveRef.current) {
          cancelInitialBackgroundPreGenToStaged();
        }
        if (!postLoginRevealActiveRef.current && !shouldKeepFlatLay) {
          setStageMode('ai-vton');
        }
      }
    }
    if (weatherLookArrived) pendingScenarioSlotHydrationRef.current = false;
  }, [
    outfitComboId,
    weatherLookNonce,
    clothesOnlyComboId,
    normalizedScenarioKey,
    isDemoAccount,
    clearScopedGenFlags,
    clearFrontOnlyFallbackState,
    cancelInitialBackgroundPreGenToStaged,
  ]);

  const currentAiCacheKey = useMemo(
    () =>
      `${buildAiVtonCacheKey({
        avatarConfigHash: resolvedAvatarHash,
        outfitComboId,
        styleMode,
        effectiveWeather: vtonEffectiveWeather,
        angleDeg: canonicalSliceAngle,
      })}|sc:${normalizedScenarioKey}|${isStageOutdoor ? 'outdoor' : 'indoor'}`,
    [
      resolvedAvatarHash,
      outfitComboId,
      styleMode,
      vtonEffectiveWeather,
      canonicalSliceAngle,
      normalizedScenarioKey,
      isStageOutdoor,
    ]
  );

  const scenarioSnapSliceUrl = useMemo(() => {
    void scenarioSnapEpoch;
    if (forceRefresh) return null;
    const entry = scenarioVtonSnapshotsRef.current[scenarioVtonKey];
    if (!entry) return null;
    return (
      entry.angleSlices?.[canonicalSliceAngle] ||
      (canonicalSliceAngle === 0 ? entry.imageUrl : null) ||
      null
    );
  }, [scenarioVtonKey, canonicalSliceAngle, forceRefresh, scenarioSnapEpoch]);

  const historyCount = historyItems.length;
  const memorySlice = useMemo(() => {
    void historyCount;
    if (forceRefresh) return null;
    return peekMemoryAiVtonSlice({
      avatarConfigHash: resolvedAvatarHash,
      outfitComboId,
      styleMode,
      effectiveWeather: vtonEffectiveWeather,
      angleDeg: canonicalSliceAngle,
    });
  }, [
    resolvedAvatarHash,
    outfitComboId,
    styleMode,
    vtonEffectiveWeather,
    canonicalSliceAngle,
    forceRefresh,
    historyCount,
  ]);

  const demoSliceUrl = useMemo(() => {
    void sampleSlicesVersion;
    return demoShowcaseEnabled && equippedCount > 0
      ? peekShowcaseDemoVtonSlice(styleMode, canonicalSliceAngle, {
          handedness: activeHandedness,
          hasEquippedBag,
          bagGarment: equippedBagEntry?.garment || null,
        })
      : null;
  }, [
    sampleSlicesVersion,
    demoShowcaseEnabled,
    equippedCount,
    styleMode,
    canonicalSliceAngle,
    activeHandedness,
    hasEquippedBag,
    equippedBagEntry,
  ]);

  const fallbackSameComboMemorySlice = useMemo(() => {
    void historyCount;
    void scenarioSnapEpoch;
    if (forceRefresh) return null;
    const angularDist = (a, b) => {
      const diff = Math.abs(a - b) % 360;
      return diff > 180 ? 360 - diff : diff;
    };
    const fallbackOrder = TURNAROUND_ANGLES.filter((deg) => deg !== canonicalSliceAngle).sort(
      (a, b) => angularDist(a, canonicalSliceAngle) - angularDist(b, canonicalSliceAngle)
    );
    const snapEntry = scenarioVtonSnapshotsRef.current[scenarioVtonKey];
    if (snapEntry?.angleSlices) {
      for (const deg of fallbackOrder) {
        if (snapEntry.angleSlices[deg]) {
          return {
            imageUrl: snapEntry.angleSlices[deg],
            ...(typeof snapEntry.bodyEstimated === 'boolean'
              ? { bodyEstimated: snapEntry.bodyEstimated }
              : {}),
          };
        }
      }
    }
    for (const deg of fallbackOrder) {
      const hit = peekMemoryAiVtonSlice({
        avatarConfigHash: resolvedAvatarHash,
        outfitComboId,
        styleMode,
        effectiveWeather: vtonEffectiveWeather,
        angleDeg: deg,
      });
      if (hit?.imageUrl) return hit;
    }
    return null;
  }, [
    resolvedAvatarHash,
    outfitComboId,
    styleMode,
    vtonEffectiveWeather,
    canonicalSliceAngle,
    forceRefresh,
    historyCount,
    scenarioVtonKey,
    scenarioSnapEpoch,
  ]);

  const flatLayCached = useMemo(
    () =>
      trackFlatLayComboVisit(
        `flatlay::${resolvedAvatarHash}::${outfitComboId}::${effectiveWeather}::${normalizedScenarioKey}::${viewAngleDeg}`
      ),
    [resolvedAvatarHash, outfitComboId, effectiveWeather, normalizedScenarioKey, viewAngleDeg]
  );

  const initialVtonStrategy = useMemo(
    () =>
      resolveInitialVtonSynthesisStrategy({
        user,
        isDemoAccount,
        demoShowcaseEnabled,
      }),
    [user, isDemoAccount, demoShowcaseEnabled]
  );

  const latestInputsRef = useRef({
    slots: vtonSlots,
    skinProfile,
    bodySpec,
    user,
    initialVtonStrategy,
    avatarSpec,
    resolvedAvatarSpec,
    resolvedAvatarHash,
    hasEquippedBag,
    equippedBagGarment: equippedBagEntry?.garment || null,
    canonicalSliceAngle,
    styleMode,
    weather: vtonWeather,
    rawWeather: weather,
    effectiveWeather: vtonEffectiveWeather,
    isSharedCloset: Boolean(isSharedCloset),
    openableClosetKeys,
    normalizedScenarioKey,
    isStageOutdoor,
    scenarioVtonKey,
    resolvedTheme,
    rawLegacyMode,
    saggingFit: Boolean(saggingFit),
    topTuckEligible,
    topTuckMode: effectiveTopTuckMode,
    forceRefresh,
    resolvedLang,
    onAiLookGenerated,
  });

  useEffect(() => {
    latestInputsRef.current = {
      slots: vtonSlots,
      skinProfile,
      bodySpec,
      user,
      initialVtonStrategy,
      avatarSpec,
      resolvedAvatarSpec,
      resolvedAvatarHash,
      hasEquippedBag,
      equippedBagGarment: equippedBagEntry?.garment || null,
      canonicalSliceAngle,
      styleMode,
      weather: vtonWeather,
      rawWeather: weather,
      effectiveWeather: vtonEffectiveWeather,
      isSharedCloset: Boolean(isSharedCloset),
      openableClosetKeys,
      normalizedScenarioKey,
      isStageOutdoor,
      scenarioVtonKey,
      resolvedTheme,
      rawLegacyMode,
      saggingFit: Boolean(saggingFit),
      topTuckEligible,
      topTuckMode: effectiveTopTuckMode,
      forceRefresh,
      resolvedLang,
      onAiLookGenerated,
    };
  });

  const isVtonPipelineActive = stageMode === 'ai-vton' || postLoginRevealActive;

  // Smart Credit-Saver Gemini Multimodal VTON Pipeline (V4 Hole-Aware Cutout + Full-Body Floor Lock)
  useEffect(() => {
    abortControllerRef.current?.abort();

    const scenarioKeyChanged = prevScenarioVtonKeyRef.current !== scenarioVtonKey;
    if (scenarioKeyChanged) {
      prevScenarioVtonKeyRef.current = scenarioVtonKey;
      clearScopedGenFlags();
    }
    const currentLookKey = `${normalizedScenarioKey}|${isStageOutdoor}|${outfitComboId}|${styleMode}|${activeHandedness}|${vtonEffectiveWeather}`;
    const styleModeChanged = prevStyleModeRef.current !== styleMode;
    if (styleModeChanged) {
      prevStyleModeRef.current = styleMode;
    }
    if (pendingStyleApproveRef.current && styleModeChanged) {
      approvedLookRef.current = currentLookKey;
    }
    if (pendingStyleApproveRef.current && (styleModeChanged || scenarioKeyChanged)) {
      pendingStyleApproveRef.current = false;
    }
    if (pendingHandednessApproveRef.current && pendingHandednessApproveRef.current === activeHandedness) {
      approvedLookRef.current = currentLookKey;
      pendingHandednessApproveRef.current = null;
    }
    if (approvedLookRef.current !== currentLookKey) approvedLookRef.current = null;
    const lookJustApproved = approvedLookRef.current !== null;
    const ownedBypassRef =
      forceBypassCacheRef.current?.key === scenarioVtonKey ? forceBypassCacheRef.current : null;
    const ownedApprovedRef =
      userApprovedGenRef.current?.key === scenarioVtonKey ? userApprovedGenRef.current : null;
    const ownedHintRef =
      pendingCorrectionHintRef.current?.key === scenarioVtonKey
        ? pendingCorrectionHintRef.current
        : null;
    const clearIfOwned = () => {
      if (ownedBypassRef && forceBypassCacheRef.current === ownedBypassRef) {
        forceBypassCacheRef.current = null;
      }
      if (ownedApprovedRef && userApprovedGenRef.current === ownedApprovedRef) {
        userApprovedGenRef.current = null;
      }
      if (ownedHintRef && pendingCorrectionHintRef.current === ownedHintRef) {
        pendingCorrectionHintRef.current = null;
      }
    };

    const finishAsk = () => {
      clearIfOwned();
      if (approvedLookRef.current === currentLookKey) approvedLookRef.current = null;
    };

    if (demoShowcaseEnabled && !isDemoAccount && sampleModeComboRef.current === undefined) {
      sampleModeComboRef.current = outfitComboId;
    }
    const demoShowcaseActiveForRun = isDemoAccount
      ? isDemoShowcaseOutfitEquipped
      : demoShowcaseEnabled && sampleModeComboRef.current === outfitComboId;

    if (prevFacePhotoRef.current !== activeFacePhotoUrl) {
      prevFacePhotoRef.current = activeFacePhotoUrl;
      pendingFacePhotoApproveRef.current = activeFacePhotoUrl || null;
      setHistoryOverrideStyle(null);
      if (activeFacePhotoUrl) {
        configBlockedRef.current = false;
        setPinnedHistoryItem(null);
      }
    }
    const facePhotoJustApplied = Boolean(
      activeFacePhotoUrl && pendingFacePhotoApproveRef.current === activeFacePhotoUrl
    );

    if (prevEffectiveWeatherRef.current !== vtonEffectiveWeather) {
      prevEffectiveWeatherRef.current = vtonEffectiveWeather;
      pendingWeatherApproveRef.current = vtonEffectiveWeather;
      pendingScenarioSlotHydrationRef.current = true;
      pendingScenarioHydrationUntilRef.current = Date.now() + 2500;
      setPinnedHistoryItem(null);
    }
    if (prevScenarioKeyRef.current !== normalizedScenarioKey) {
      prevScenarioKeyRef.current = normalizedScenarioKey;
      pendingScenarioApproveRef.current = normalizedScenarioKey;
      pendingScenarioSlotHydrationRef.current = true;
      pendingScenarioHydrationUntilRef.current = Date.now() + 2500;
      setPinnedHistoryItem(null);
    }
    const weatherTabJustChanged = Boolean(
      pendingWeatherApproveRef.current === vtonEffectiveWeather ||
        pendingScenarioApproveRef.current === normalizedScenarioKey
    );

    // 샘플 사진과 옷이 다르면 저장된 피팅을 조회하거나 새 사진을 생성하지 않는다.
    if (sampleFlatLayOnly && equippedCount > 0) {
      clearFirstLookCountdown();
      setAiState(null);
      setAiLoading(false);
      setProgressiveBgAnglesLoading(false);
      setPinnedHistoryItem(null);
      setHistoryOpen(false);
      setStagedNeedsApply(true);
      return undefined;
    }

    if (!isVtonPipelineActive || equippedCount === 0) {
      if (equippedCount === 0) {
        abortControllerRef.current?.abort();
        clearFirstLookCountdown();
        setAiState(null);
        if (!isDemoAccount && !isDemoVtonShowcaseActive()) {
          sampleModeComboRef.current = null;
          setDemoShowcaseEnabled(false);
          setDemoShowcaseOutfitId(null);
        }
        setPinnedHistoryItem(null);
        setStageMode('flatlay');
      }
      setAiLoading(false);
      setProgressiveBgAnglesLoading(false);
      setStagedNeedsApply(false);
      return undefined;
    }

    if (
      !facePhotoJustApplied &&
      !weatherTabJustChanged &&
      pinnedHistoryItem &&
      (pinnedHistoryItem.outfitComboId !== outfitComboId ||
        pinnedHistoryItem.avatarConfigHash !== resolvedAvatarHash ||
        pinnedHistoryItem.styleMode !== styleMode ||
        (pinnedHistoryItem.effectiveWeather &&
          pinnedHistoryItem.effectiveWeather !== vtonEffectiveWeather))
    ) {
      setAiLoading(false);
      setProgressiveBgAnglesLoading(false);
      setStagedNeedsApply(false);
      return undefined;
    }

    const snap = latestInputsRef.current;
    const isForceBypass = Boolean(snap.forceRefresh || (ownedBypassRef && ownedBypassRef.value));
    if (isForceBypass) {
      delete scenarioVtonSnapshotsRef.current[scenarioVtonKey];
      completedProgressiveKeysRef.current.delete(scenarioVtonKey);
    }
    // A weather change is not a request for a new picture.
    const isUserApproved = Boolean(
      isForceBypass ||
        (ownedApprovedRef && ownedApprovedRef.value) ||
        lookJustApproved ||
        facePhotoJustApplied
    );
    const lookKeyChanged =
      lastSeenVtonKeyRef.current !== null && lastSeenVtonKeyRef.current !== scenarioVtonKey;
    lastSeenVtonKeyRef.current = scenarioVtonKey;
    if (isUserApproved) {
      waitsForPressKeyRef.current = null;
    } else if (weatherTabJustChanged || lookKeyChanged) {
      waitsForPressKeyRef.current = scenarioVtonKey;
    }

    if (
      isProvisionalInitialSlots &&
      !isDemoAccount &&
      !demoShowcaseActiveForRun &&
      !isUserApproved &&
      !manualDemoRef.current
    ) {
      setAiLoading(false);
      setProgressiveBgAnglesLoading(false);
      setStagedNeedsApply(false);
      return undefined;
    }

    const alreadyCompletedRun =
      !isForceBypass && completedProgressiveKeysRef.current.has(scenarioVtonKey);
    let resumingIncompleteCache = false;

    const scenarioEntry = !isForceBypass ? scenarioVtonSnapshotsRef.current[scenarioVtonKey] : null;
    const scenarioExactUrl =
      scenarioEntry?.angleSlices?.[snap.canonicalSliceAngle] ||
      scenarioEntry?.angleSlices?.[0] ||
      null;

    if (scenarioExactUrl) {
      const needsRemainingAngles = shouldResumeIncompleteTurnaround({
        cachedSlices: scenarioEntry?.angleSlices,
        frontOnlyDegraded: Boolean(scenarioEntry?.frontOnlyDegraded),
        alreadyExhaustedRun: alreadyCompletedRun,
        demoShowcaseEnabled: demoShowcaseActiveForRun,
        allowBackgroundResume: false,
      });
      finishAsk();
      pendingFacePhotoApproveRef.current = null;
      pendingWeatherApproveRef.current = null;
      pendingScenarioApproveRef.current = null;
      hasInitialAutoRunRef.current = true;
      clearFirstLookCountdown();
      setStagedNeedsApply(false);
      setProgressiveBgAnglesLoading(needsRemainingAngles);
      if (scenarioEntry?.frontOnlyDegraded) {
        setFrontOnlyDegraded(true);
        if (scenarioEntry.notificationPopup) {
          setFrontOnlyPopupInfo(scenarioEntry.notificationPopup);
        }
      } else {
        clearFrontOnlyFallbackState();
      }
      setAiState({
        cacheKey: `${buildAiVtonCacheKey({
          avatarConfigHash: snap.resolvedAvatarHash,
          outfitComboId,
          styleMode: snap.styleMode,
          effectiveWeather: snap.effectiveWeather,
          angleDeg: scenarioEntry?.angleSlices?.[snap.canonicalSliceAngle]
            ? snap.canonicalSliceAngle
            : 0,
        })}|sc:${snap.normalizedScenarioKey}|${snap.isStageOutdoor ? 'outdoor' : 'indoor'}`,
        imageUrl: scenarioExactUrl,
        fromCache: true,
        provider: 'gemini-vton',
        ...(typeof scenarioEntry?.bodyEstimated === 'boolean'
          ? { bodyEstimated: scenarioEntry.bodyEstimated }
          : {}),
      });
      setStatusToast(null);
      setAiLoading(false);
      if (!needsRemainingAngles) {
        return undefined;
      }
      resumingIncompleteCache = true;
    }

    const syncHit =
      !isForceBypass && !resumingIncompleteCache
        ? peekMemoryAiVtonSlice({
            avatarConfigHash: snap.resolvedAvatarHash,
            outfitComboId,
            styleMode: snap.styleMode,
            effectiveWeather: snap.effectiveWeather,
            angleDeg: snap.canonicalSliceAngle,
          }) ||
          peekMemoryAiVtonSlice({
            avatarConfigHash: snap.resolvedAvatarHash,
            outfitComboId,
            styleMode: snap.styleMode,
            effectiveWeather: snap.effectiveWeather,
            angleDeg: 0,
          })
        : null;

    if (syncHit) {
      const siblingMap = {};
      let foundSheetUrl = syncHit.sheetImageUrl || null;
      for (const deg of TURNAROUND_ANGLES) {
        const mem = peekMemoryAiVtonSlice({
          avatarConfigHash: snap.resolvedAvatarHash,
          outfitComboId,
          styleMode: snap.styleMode,
          effectiveWeather: snap.effectiveWeather,
          angleDeg: deg,
        });
        if (mem?.imageUrl) {
          siblingMap[deg] = mem.imageUrl;
        }
        if (mem?.sheetImageUrl && (deg === 0 || !foundSheetUrl)) {
          foundSheetUrl = mem.sheetImageUrl;
        }
      }
      const needsRemainingAngles = shouldResumeIncompleteTurnaround({
        cachedSlices: siblingMap,
        alreadyExhaustedRun: alreadyCompletedRun,
        demoShowcaseEnabled: demoShowcaseActiveForRun,
        allowBackgroundResume: false,
      });
      recordScenarioVtonSnapshot(
        scenarioVtonKey,
        siblingMap[snap.canonicalSliceAngle] ? snap.canonicalSliceAngle : 0,
        syncHit.imageUrl,
        siblingMap,
        {
          ...(foundSheetUrl ? { sheetImageUrl: foundSheetUrl } : {}),
          ...(typeof syncHit.bodyEstimated === 'boolean'
            ? { bodyEstimated: syncHit.bodyEstimated }
            : {}),
        }
      );
      finishAsk();
      pendingFacePhotoApproveRef.current = null;
      pendingWeatherApproveRef.current = null;
      pendingScenarioApproveRef.current = null;
      hasInitialAutoRunRef.current = true;
      clearFirstLookCountdown();
      setStagedNeedsApply(false);
      setProgressiveBgAnglesLoading(needsRemainingAngles);
      clearFrontOnlyFallbackState();
      setAiState({
        cacheKey: `${buildAiVtonCacheKey({
          avatarConfigHash: snap.resolvedAvatarHash,
          outfitComboId,
          styleMode: snap.styleMode,
          effectiveWeather: snap.effectiveWeather,
          angleDeg: siblingMap[snap.canonicalSliceAngle] ? snap.canonicalSliceAngle : 0,
        })}|sc:${snap.normalizedScenarioKey}|${snap.isStageOutdoor ? 'outdoor' : 'indoor'}`,
        imageUrl: syncHit.imageUrl,
        fromCache: true,
        provider: 'gemini-vton',
        ...(typeof syncHit.bodyEstimated === 'boolean'
          ? { bodyEstimated: syncHit.bodyEstimated }
          : {}),
      });
      setStatusToast(null);
      setAiLoading(false);
      if (!needsRemainingAngles) {
        return undefined;
      }
      resumingIncompleteCache = true;
    }

    if (demoShowcaseActiveForRun && !isForceBypass) {
      const activeDemoStyle = normalizeVtonStyleMode(snap.styleMode);
      const snapHandedness = normalizeHandedness(
        snap.resolvedAvatarSpec?.dominantHand,
        'right'
      );
      const cachedDemoUrl = peekShowcaseDemoVtonSlice(
        activeDemoStyle,
        snap.canonicalSliceAngle,
        {
          handedness: snapHandedness,
          hasEquippedBag: snap.hasEquippedBag,
          bagGarment: snap.equippedBagGarment || null,
        }
      );
      if (cachedDemoUrl) {
        finishAsk();
        pendingFacePhotoApproveRef.current = null;
        pendingWeatherApproveRef.current = null;
        pendingScenarioApproveRef.current = null;
        hasInitialAutoRunRef.current = true;
        clearFirstLookCountdown();
        setStagedNeedsApply(false);
        setProgressiveBgAnglesLoading(false);
        clearFrontOnlyFallbackState();
        setAiState({
          cacheKey: `${buildAiVtonCacheKey({
            avatarConfigHash: snap.resolvedAvatarHash,
            outfitComboId,
            styleMode: snap.styleMode,
            effectiveWeather: snap.effectiveWeather,
            angleDeg: snap.canonicalSliceAngle,
          })}|sc:${snap.normalizedScenarioKey}|${snap.isStageOutdoor ? 'outdoor' : 'indoor'}`,
          imageUrl: cachedDemoUrl,
          fromCache: true,
          isSample: true,
          bodyEstimated: false,
          provider: 'gemini-vton',
        });
        setStatusToast(null);
        setAiLoading(false);
        return undefined;
      }
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const isDirectDemoClick = manualDemoRef.current;
    manualDemoRef.current = false;
    let delayTimerId = null;

    const runPipeline = async () => {
      // 파이프라인 시작 시점의 회원 ID를 고정해 전환 후 상태 오염을 막는다.
      const expectedOwnerId = getCurrentDeviceMemberId();
      if (!isForceBypass && !resumingIncompleteCache) {
        const idbHit =
          (await readCachedAiVtonSlice({
            avatarConfigHash: snap.resolvedAvatarHash,
            outfitComboId,
            styleMode: snap.styleMode,
            effectiveWeather: snap.effectiveWeather,
            angleDeg: snap.canonicalSliceAngle,
          })) ||
          (await readCachedAiVtonSlice({
            avatarConfigHash: snap.resolvedAvatarHash,
            outfitComboId,
            styleMode: snap.styleMode,
            effectiveWeather: snap.effectiveWeather,
            angleDeg: 0,
          }));
        if (controller.signal.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) return;

        if (idbHit) {
          const hitAngle = idbHit.slice.angleDeg ?? 0;
          const siblingAngles = TURNAROUND_ANGLES.filter((deg) => deg !== hitAngle);
          const siblingHits = await Promise.all(
            siblingAngles.map((deg) =>
              readCachedAiVtonSlice({
                avatarConfigHash: snap.resolvedAvatarHash,
                outfitComboId,
                styleMode: snap.styleMode,
                effectiveWeather: snap.effectiveWeather,
                angleDeg: deg,
              })
            )
          );
          if (controller.signal.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) return;

          const siblingMap = {
            [hitAngle]: idbHit.slice.imageUrl,
          };
          let foundSheetUrl = idbHit.slice.sheetImageUrl || null;
          siblingHits.forEach((h, idx) => {
            if (h?.slice?.imageUrl) {
              siblingMap[siblingAngles[idx]] = h.slice.imageUrl;
            }
            if (h?.slice?.sheetImageUrl && (siblingAngles[idx] === 0 || !foundSheetUrl)) {
              foundSheetUrl = h.slice.sheetImageUrl;
            }
          });
          const existingSnap = scenarioVtonSnapshotsRef.current[scenarioVtonKey];
          recordScenarioVtonSnapshot(
            scenarioVtonKey,
            hitAngle,
            idbHit.slice.imageUrl,
            siblingMap,
            {
              ...(existingSnap?.frontOnlyDegraded
                ? {
                    frontOnlyDegraded: true,
                    notificationPopup: existingSnap.notificationPopup || null,
                  }
                : {}),
              ...(foundSheetUrl ? { sheetImageUrl: foundSheetUrl } : {}),
              ...(typeof idbHit.slice.bodyEstimated === 'boolean'
                ? { bodyEstimated: idbHit.slice.bodyEstimated }
                : {}),
            }
          );
          preloadImageUrls(Object.values(siblingMap));

          const needsRemainingAngles = shouldResumeIncompleteTurnaround({
            cachedSlices: siblingMap,
            frontOnlyDegraded: Boolean(existingSnap?.frontOnlyDegraded),
            alreadyExhaustedRun: alreadyCompletedRun,
            demoShowcaseEnabled: demoShowcaseActiveForRun,
            allowBackgroundResume: false,
          });

          finishAsk();
          pendingFacePhotoApproveRef.current = null;
          pendingWeatherApproveRef.current = null;
          pendingScenarioApproveRef.current = null;
          hasInitialAutoRunRef.current = true;
          clearFirstLookCountdown();
          setStagedNeedsApply(false);
          setProgressiveBgAnglesLoading(needsRemainingAngles);
          clearFrontOnlyFallbackState();
          setAiState({
            cacheKey: `${buildAiVtonCacheKey({
              avatarConfigHash: snap.resolvedAvatarHash,
              outfitComboId,
              styleMode: snap.styleMode,
              effectiveWeather: snap.effectiveWeather,
              angleDeg: hitAngle,
            })}|sc:${snap.normalizedScenarioKey}|${snap.isStageOutdoor ? 'outdoor' : 'indoor'}`,
            imageUrl: idbHit.slice.imageUrl,
            fromCache: true,
            provider: 'gemini-vton',
            ...(typeof idbHit.slice.bodyEstimated === 'boolean'
              ? { bodyEstimated: idbHit.slice.bodyEstimated }
              : {}),
          });
          setStatusToast(null);
          setAiLoading(false);
          if (!needsRemainingAngles) {
            return;
          }
          resumingIncompleteCache = true;
        }
      }

      const hasSiblingComboSlice = TURNAROUND_ANGLES.some(
        (deg) =>
          Boolean(
            scenarioVtonSnapshotsRef.current[scenarioVtonKey]?.angleSlices?.[deg]
          ) ||
          Boolean(
            peekMemoryAiVtonSlice({
              avatarConfigHash: snap.resolvedAvatarHash,
              outfitComboId,
              styleMode: snap.styleMode,
              effectiveWeather: snap.effectiveWeather,
              angleDeg: deg,
            })
          )
      );

      if (
        !resumingIncompleteCache &&
        !isUserApproved &&
        !isDirectDemoClick &&
        (!hasSiblingComboSlice || waitsForPressKeyRef.current === scenarioVtonKey) &&
        ((hasInitialAutoRunRef.current && !firstLookPreGenActiveRef.current) ||
          userCanceledPreGenRef.current) &&
        !autoGenEnabled &&
        !demoShowcaseActiveForRun
      ) {
        pendingWeatherApproveRef.current = null;
        pendingScenarioApproveRef.current = null;
        clearFirstLookCountdown();
        setAiLoading(false);
        setProgressiveBgAnglesLoading(false);
        setStagedNeedsApply(true);
        setStatusToast(null);
        return;
      }

      if (
        configBlockedRef.current &&
        !demoShowcaseActiveForRun &&
        !isForceBypass &&
        !facePhotoJustApplied &&
        !isDirectDemoClick
      ) {
        pendingWeatherApproveRef.current = null;
        pendingScenarioApproveRef.current = null;
        clearFirstLookCountdown();
        setAiLoading(false);
        setProgressiveBgAnglesLoading(false);
        return;
      }

      const isExplicitUserTrigger = Boolean(
        isForceBypass ||
          (ownedApprovedRef && ownedApprovedRef.value) ||
          lookJustApproved ||
          facePhotoJustApplied
      );
      const isInitialRecommendedPreGen = Boolean(
        (!hasInitialAutoRunRef.current || firstLookPreGenActiveRef.current) &&
          !userCanceledPreGenRef.current &&
          !isExplicitUserTrigger &&
          !isDirectDemoClick &&
          !demoShowcaseActiveForRun &&
          !autoGenEnabled &&
          !postLoginRevealActiveRef.current
      );

      const delayMs =
        isInitialRecommendedPreGen ||
        isDirectDemoClick ||
        isForceBypass ||
        demoShowcaseActiveForRun
          ? 0
          : weatherTabJustChanged
            ? 210
            : facePhotoJustApplied
              ? 90
              : lookJustApproved
                ? 240
                : isUserApproved
                  ? 30
                  : autoGenEnabled && hasInitialAutoRunRef.current
                    ? 850
                    : 110;

      if (delayMs > 0) {
        await new Promise((resolve) => {
          delayTimerId = setTimeout(resolve, delayMs);
        });
      }
      if (controller.signal.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) return;

      hasInitialAutoRunRef.current = true;
      setStagedNeedsApply(false);
      const liveSnap = latestInputsRef.current;

      const applyShowcaseDemoSlices = () => {
        // Explicitly check server-side profile configuration (`handedness`, default `'right'`) before rendering showcase character
        const activeStyle = normalizeVtonStyleMode(liveSnap.styleMode);
        const fallbackHand = normalizeHandedness(
          liveSnap.resolvedAvatarSpec?.dominantHand,
          'right'
        );
        const resolveHandednessPromise = isDemoAccount
          ? Promise.resolve({ handedness: fallbackHand, hasStoredRecord: false })
          : fetchServerProfileConfig(fallbackHand);
        resolveHandednessPromise
          .then((serverCfg) => {
            if (controller.signal.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) {
              return null;
            }
            const resolvedHand = serverCfg.hasStoredRecord
              ? serverCfg.handedness
              : fallbackHand;
            if (
              serverCfg.hasStoredRecord &&
              resolvedHand !== liveSnap.resolvedAvatarSpec?.dominantHand &&
              !liveSnap.avatarSpec
            ) {
              patchAvatarSpec({ dominantHand: resolvedHand });
            }
            const liveSlots = liveSnap.slots || {};
            let liveBagGarment = null;
            for (const [slotKey, item] of Object.entries(liveSlots)) {
              if (
                item &&
                typeof item === 'object' &&
                isBagGarmentItem({
                  slot: slotKey,
                  category: item.category,
                  subcategory: item.subcategory,
                  name: item.name,
                })
              ) {
                liveBagGarment = item;
                break;
              }
            }
            return loadShowcaseDemoVtonSlices(activeStyle, {
              handedness: resolvedHand,
              hasEquippedBag: Boolean(liveBagGarment),
              bagGarment: liveBagGarment,
            });
          })
          .then((slices) => {
            if (controller.signal.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) return;
            finishAsk();
            pendingFacePhotoApproveRef.current = null;
            pendingWeatherApproveRef.current = null;
            pendingScenarioApproveRef.current = null;
            clearFirstLookCountdown();
            setAiLoading(false);
            setProgressiveBgAnglesLoading(false);
            const targetUrl =
              slices?.[liveSnap.canonicalSliceAngle] ||
              slices?.[0] ||
              slices?.[45] ||
              null;
            if (slices) {
              preloadImageUrls(Object.values(slices), targetUrl);
            }
            if (targetUrl) {
              clearFrontOnlyFallbackState();
              setSampleSlicesVersion((n) => n + 1);
              configBlockedRef.current = false;
              setAiState({
                cacheKey: `${buildAiVtonCacheKey({
                  avatarConfigHash: liveSnap.resolvedAvatarHash,
                  outfitComboId,
                  styleMode: liveSnap.styleMode,
                  effectiveWeather: liveSnap.effectiveWeather,
                  angleDeg: liveSnap.canonicalSliceAngle,
                })}|sc:${liveSnap.normalizedScenarioKey}|${liveSnap.isStageOutdoor ? 'outdoor' : 'indoor'}`,
                imageUrl: targetUrl,
                fromCache: true,
                isSample: true,
                bodyEstimated: false,
                provider: 'gemini-vton',
              });
              setStatusToast(null);
              return;
            }
            showToast('gemini_unavailable');
          })
          .catch(() => {
            if (controller.signal.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) return;
            finishAsk();
            pendingFacePhotoApproveRef.current = null;
            pendingWeatherApproveRef.current = null;
            pendingScenarioApproveRef.current = null;
            clearFirstLookCountdown();
            setAiLoading(false);
            setProgressiveBgAnglesLoading(false);
          });
      };

      if (resumingIncompleteCache) {
        clearFirstLookCountdown();
        setAiLoading(false);
        setProgressiveBgAnglesLoading(true);
      } else {
        if (isInitialRecommendedPreGen) {
          if (!firstLookPreGenActiveRef.current) {
            startFirstLookCountdown(FIRST_LOOK_DELAY_MS);
          }
        } else if (isExplicitUserTrigger || !firstLookPreGenActiveRef.current) {
          clearFirstLookCountdown();
        }
        setAiLoading(true);
        setProgressiveBgAnglesLoading(false);
      }

      if (isInitialRecommendedPreGen) {
        // Yield briefly so the Flat-Lay + reverse-countdown banner commits & paints before garment rasterization
        await new Promise((resolve) => {
          delayTimerId = setTimeout(resolve, 48);
        });
        if (controller.signal.aborted) return;
      }

      if (
        demoShowcaseActiveForRun &&
        (isDemoAccount || isDirectDemoClick || !hasServerConfiguredKeyRef.current)
      ) {
        applyShowcaseDemoSlices();
        return;
      }

      if (!isDemoAccount && demoShowcaseActiveForRun) {
        sampleModeComboRef.current = null;
        setDemoShowcaseEnabled(false);
        setDemoShowcaseOutfitId(null);
      }

      const zeroCacheKeyForCombo = `${buildAiVtonCacheKey({
        avatarConfigHash: liveSnap.resolvedAvatarHash,
        outfitComboId,
        styleMode: liveSnap.styleMode,
        effectiveWeather: liveSnap.effectiveWeather,
        angleDeg: 0,
      })}|sc:${liveSnap.normalizedScenarioKey}|${liveSnap.isStageOutdoor ? 'outdoor' : 'indoor'}`;

      try {
        const synthStrategy =
          liveSnap.initialVtonStrategy ||
          resolveInitialVtonSynthesisStrategy({
            user: liveSnap.user,
            isDemoAccount,
            demoShowcaseEnabled: false,
          });
        const outcome = await synthesizeProgressiveMultiAngleVton(
          {
            slots: liveSnap.slots,
            skinProfile: liveSnap.skinProfile,
            bodySpec: liveSnap.bodySpec,
            user: liveSnap.user,
            ...(isDemoAccount ? { bodyEstimated: false } : {}),
            avatarSpec: liveSnap.resolvedAvatarSpec,
            avatarConfigHash: liveSnap.resolvedAvatarHash,
            viewAngleDeg: 0,
            styleMode: liveSnap.styleMode,
            weather: liveSnap.weather,
            turnaroundSheet: synthStrategy.turnaroundSheet,
            turnaroundLayout: synthStrategy.turnaroundLayout,
            theme: liveSnap.resolvedTheme,
            legacyMode: liveSnap.rawLegacyMode,
            saggingFit: Boolean(liveSnap.saggingFit),
            topTuckMode: normalizeTopTuckMode(liveSnap.topTuckMode),
            correctionHint: ownedHintRef?.value || null,
            forceRefresh: isForceBypass,
            signal: controller.signal,
          },
          {
            // Profile, consent and garment photos are read first; a restart before this point keeps the ask.
            onRequestSent: () => {
              if (approvedLookRef.current === currentLookKey) approvedLookRef.current = null;
            },
            onAngleReady: (payload) => {
              if (controller.signal.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) {
                return;
              }
              preloadImageUrls(
                payload.allSlices ? Object.values(payload.allSlices) : [payload.imageUrl],
                payload.imageUrl
              );
              recordScenarioVtonSnapshot(
                liveSnap.scenarioVtonKey,
                payload.angleDeg,
                payload.imageUrl,
                payload.allSlices || null,
                {
                  frontOnlyDegraded: false,
                  notificationPopup: null,
                  sheetImageUrl: payload.sheetImageUrl || null,
                  ...(typeof payload.bodyEstimated === 'boolean'
                    ? { bodyEstimated: payload.bodyEstimated }
                    : {}),
                }
              );
              flashJustLitAngle(payload.angleDeg);
              const readyLen = Array.isArray(payload.readyAngles) ? payload.readyAngles.length : 1;
              setReadyTurnaroundCount(readyLen);
              const stillStreaming = false;
              setProgressiveBgAnglesLoading(stillStreaming);

              if (payload.isMasterAnchor) {
                setAiLoading(false);
                configBlockedRef.current = false;
                setStagedNeedsApply(false);
                clearFrontOnlyFallbackState();
                setAiState({
                  cacheKey: zeroCacheKeyForCombo,
                  imageUrl: payload.imageUrl,
                  fromCache: payload.fromCache,
                  provider: 'gemini-vton',
                  ...(typeof payload.bodyEstimated === 'boolean'
                    ? { bodyEstimated: payload.bodyEstimated }
                    : {}),
                });
                setStatusToast(null);
                refreshHistoryList();
                liveSnap.onAiLookGenerated?.({
                  imageUrl: payload.imageUrl,
                  styleMode: liveSnap.styleMode,
                  fromCache: Boolean(payload.fromCache),
                  slots: liveSnap.slots,
                });
              }
            },
          }
        );
        if (controller.signal.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) {
          clearIfOwned();
          return;
        }
        finishAsk();
        pendingFacePhotoApproveRef.current = null;
        pendingWeatherApproveRef.current = null;
        pendingScenarioApproveRef.current = null;
        setProgressiveBgAnglesLoading(false);
        const readySliceCount = Math.max(
          1,
          Object.keys(outcome.angleSlices || {}).length || (outcome.imageUrl ? 1 : 0)
        );
        setReadyTurnaroundCount(readySliceCount);

        if (outcome.ok && outcome.imageUrl) {
          completedProgressiveKeysRef.current.add(liveSnap.scenarioVtonKey);
          if (outcome.angleSlices) {
            preloadImageUrls(Object.values(outcome.angleSlices));
          }
          const isFrontOnly = Boolean(outcome.frontOnlyDegraded);
          recordScenarioVtonSnapshot(
            liveSnap.scenarioVtonKey,
            0,
            outcome.imageUrl,
            outcome.angleSlices || null,
            {
              frontOnlyDegraded: isFrontOnly,
              notificationPopup: isFrontOnly ? outcome.notificationPopup || null : null,
              sheetImageUrl: outcome.sheetImageUrl || null,
              ...(typeof outcome.bodyEstimated === 'boolean'
                ? { bodyEstimated: outcome.bodyEstimated }
                : {}),
            }
          );
          setAiLoading(false);
          configBlockedRef.current = false;
          setStagedNeedsApply(false);
          setFrontOnlyDegraded(isFrontOnly);
          if (frontOnlyToastTimerRef.current) {
            clearTimeout(frontOnlyToastTimerRef.current);
            frontOnlyToastTimerRef.current = null;
          }
          if (isFrontOnly) {
            const toastDurationMs = Math.max(
              1500,
              Math.min(8000, Number(outcome.notificationPopup?.durationMs) || 3000)
            );
            setFrontOnlyPopupInfo(outcome.notificationPopup || null);
            setFrontOnlyQuotaPayload(isDemoAccount ? null : outcome);
            commitAngleDeg(0);
            setFrontOnlyToastVisible(true);
            frontOnlyToastTimerRef.current = setTimeout(() => {
              frontOnlyToastTimerRef.current = null;
              setFrontOnlyToastVisible(false);
            }, toastDurationMs);
          } else {
            setFrontOnlyPopupInfo(null);
            setFrontOnlyQuotaPayload(null);
            setFrontOnlyToastVisible(false);
          }
          setAiState({
            cacheKey: zeroCacheKeyForCombo,
            imageUrl: outcome.imageUrl,
            fromCache: outcome.fromCache,
            provider: 'gemini-vton',
            ...(typeof outcome.bodyEstimated === 'boolean'
              ? { bodyEstimated: outcome.bodyEstimated }
              : {}),
          });
          setStatusToast(null);
          refreshHistoryList();
          if (
            !isDemoAccount &&
            !demoShowcaseActiveForRun &&
            !outcome.fromCache &&
            !isFrontOnly
          ) {
            const frontUrl =
              outcome.angleSlices?.[0] ||
              (outcome.angleDeg === 0 ? outcome.imageUrl : null);
            if (frontUrl && matchesExpectedDeviceOwner(expectedOwnerId)) {
              lastFinishedFittingNonceRef.current += 1;
              const fittingDayKey = getLocalDayKey();
              const keptGarments = filterOpenableLookGarments(
                Object.values(liveSnap.slots || {}).filter(Boolean),
                {
                  currentUserId: expectedOwnerId,
                  isSharedCloset: Boolean(liveSnap.isSharedCloset),
                  openableClosetKeys: liveSnap.openableClosetKeys,
                }
              );
              const hasPosNum = (v) =>
                v !== null &&
                v !== undefined &&
                v !== '' &&
                Number.isFinite(Number(v)) &&
                Number(v) > 0;
              const presentEstimated =
                Boolean(liveSnap.user && !liveSnap.user.isSampleDemo && !isDemoAccount) &&
                (!hasPosNum(liveSnap.user.heightCm) || !hasPosNum(liveSnap.user.weightKg));
              setFinishedFittingForAlbum({
                fittingKey: `${expectedOwnerId}:${fittingDayKey}:${liveSnap.scenarioVtonKey}:${lastFinishedFittingNonceRef.current}`,
                ownerId: expectedOwnerId,
                dayKey: fittingDayKey,
                scenarioVtonKey: liveSnap.scenarioVtonKey,
                outfitComboId,
                styleMode: liveSnap.styleMode,
                avatarConfigHash: liveSnap.resolvedAvatarHash,
                frontImageUrl: frontUrl,
                garments: keptGarments,
                outfitLabel: buildLookAlbumOutfitLabel(keptGarments),
                weather: buildLookAlbumWeather(liveSnap.rawWeather, liveSnap.effectiveWeather),
                bodyEstimated: resolveFittingBodyEstimated({
                  pictureAvatarConfigHash: liveSnap.resolvedAvatarHash,
                  presentAvatarConfigHash: liveSnap.resolvedAvatarHash,
                  presentBodyEstimated: presentEstimated,
                  storedBodyEstimated: outcome.bodyEstimated,
                }),
                isSample: false,
                isDemo: false,
                isArchivedPicture: false,
                isFrontOnlyFailure: false,
              });
            }
          }
          return;
        } else {
          setAiLoading(false);
        }

        if (demoShowcaseActiveForRun && outcome.reason !== 'aborted') {
          applyShowcaseDemoSlices();
          return;
        }

        clearFirstLookCountdown();
        setAiLoading(false);
        if (outcome.reason !== 'aborted') {
          // "Not now" on the AI consent modal also stops automatic re-runs until the user taps again.
          if (
            isKeyActionableReason(outcome.reason) ||
            outcome.reason === AI_CONSENT_DECLINED_REASON
          ) {
            configBlockedRef.current = true;
          }
          showToast(outcome.reason || 'gemini_unavailable', isDemoAccount ? null : outcome);
        }
      } catch (err) {
        if (controller.signal.aborted || getCurrentDeviceMemberId() !== expectedOwnerId) {
          clearIfOwned();
          return;
        }
        finishAsk();
        clearFirstLookCountdown();
        setProgressiveBgAnglesLoading(false);
        if (demoShowcaseActiveForRun) {
          applyShowcaseDemoSlices();
          return;
        }
        setAiLoading(false);
        showToast('network_or_runtime_error', isDemoAccount ? null : err);
      }
    };

    void runPipeline();

    return () => {
      if (delayTimerId) {
        clearTimeout(delayTimerId);
      }
      controller.abort();
      clearIfOwned();
    };
  }, [
    isVtonPipelineActive,
    sampleFlatLayOnly,
    isStageOutdoor,
    scenarioVtonKey,
    normalizedScenarioKey,
    outfitComboId,
    resolvedAvatarHash,
    activeHandedness,
    activeFacePhotoUrl,
    vtonEffectiveWeather,
    styleMode,
    equippedCount,
    retryNonce,
    demoShowcaseEnabled,
    isDemoAccount,
    isDemoShowcaseOutfitEquipped,
    isProvisionalInitialSlots,
    autoGenEnabled,
    pinnedHistoryItem,
    clearScopedGenFlags,
    clearFirstLookCountdown,
    startFirstLookCountdown,
    flashJustLitAngle,
    clearFrontOnlyFallbackState,
    commitAngleDeg,
    recordScenarioVtonSnapshot,
    refreshHistoryList,
    showToast,
  ]);

  const showSampleFlatLayNotice = useCallback(() => {
    if (sampleFlatLayOnly) showToast('sample_first_outfit_only');
    return sampleFlatLayOnly;
  }, [sampleFlatLayOnly, showToast]);

  const handleEnableDemoShowcase = useCallback(
    (e) => {
      e?.stopPropagation?.();
      if (showSampleFlatLayNotice()) return;
      if (equippedCount === 0) {
        showToast('empty_outfit');
        return;
      }
      configBlockedRef.current = false;
      sampleModeComboRef.current = outfitComboId;
      manualDemoRef.current = true;
      clearFrontOnlyFallbackState();
      setPinnedHistoryItem(null);
      setStagedNeedsApply(false);
      setDemoShowcaseOutfitId(outfitComboId);
      setDemoShowcaseEnabled(true);
      setStatusToast(null);
      setStageMode('ai-vton');
      setRetryNonce((n) => n + 1);
    },
    [equippedCount, outfitComboId, clearFrontOnlyFallbackState, showToast, showSampleFlatLayNotice]
  );

  const runApprovedStagedSynthesis = useCallback(
    ({ forceBypass = false } = {}) => {
      if (showSampleFlatLayNotice()) return;
      if (!guardUserPermission(user, 'btn:outfits:ai_vton')) {
        return;
      }
      if (equippedCount === 0) {
        showToast('empty_outfit');
        return;
      }
      clearAiConsentDeclineCooldown();
      if (!isDemoAccount) {
        sampleModeComboRef.current = null;
        manualDemoRef.current = false;
        setDemoShowcaseEnabled(false);
        setDemoShowcaseOutfitId(null);
        setAiState((prev) => (prev?.isSample ? null : prev));
      }
      if (forceBypass) {
        delete scenarioVtonSnapshotsRef.current[scenarioVtonKey];
        completedProgressiveKeysRef.current.delete(scenarioVtonKey);
      }
      configBlockedRef.current = false;
      clearFirstLookCountdown();
      userCanceledPreGenRef.current = false;
      clearFrontOnlyFallbackState();
      setPinnedHistoryItem(null);
      setStagedNeedsApply(false);
      setStatusToast(null);
      userApprovedGenRef.current = { key: scenarioVtonKey, value: true };
      forceBypassCacheRef.current = forceBypass ? { key: scenarioVtonKey, value: true } : null;
      pendingCorrectionHintRef.current = null;
      setStageMode('ai-vton');
      setRetryNonce((n) => n + 1);
    },
    [
      user,
      equippedCount,
      isDemoAccount,
      scenarioVtonKey,
      clearFirstLookCountdown,
      clearFrontOnlyFallbackState,
      showToast,
      showSampleFlatLayNotice,
    ]
  );

  const handleApproveStagedSynthesis = useCallback(
    (e) => {
      e?.stopPropagation?.();
      if (showSampleFlatLayNotice()) return;
      if (!guardUserPermission(user, 'btn:outfits:ai_vton')) {
        return;
      }
      if (equippedCount === 0) {
        showToast('empty_outfit');
        return;
      }
      if (topTuckEligible) {
        triggerHaptic('selection');
        setHistoryOpen(false);
        setDensityMenuOpen(false);
        setRationaleOpen(false);
        setStyleModalContext('generate');
        setStyleOptionsModalOpen(true);
        return;
      }
      runApprovedStagedSynthesis({ forceBypass: false });
    },
    [
      user,
      equippedCount,
      topTuckEligible,
      runApprovedStagedSynthesis,
      showToast,
      showSampleFlatLayNotice,
    ]
  );

  const resolvedAiImageUrlRef = useRef(null);

  const handleOpenStyleOptionsModal = useCallback(
    (e) => {
      e?.stopPropagation?.();
      if (showSampleFlatLayNotice()) return;
      if (!guardUserPermission(user, 'btn:outfits:ai_vton')) {
        return;
      }
      if (equippedCount === 0) {
        showToast('empty_outfit');
        return;
      }
      triggerHaptic('selection');
      setHistoryOpen(false);
      setDensityMenuOpen(false);
      setRationaleOpen(false);
      setStyleModalContext(resolvedAiImageUrlRef.current ? 'restyle' : 'generate');
      setStyleOptionsModalOpen(true);
    },
    [user, equippedCount, showToast, showSampleFlatLayNotice]
  );

  const handleConfirmStyleOptions = useCallback(
    (chosenMode) => {
      const normalizedNext = normalizeTopTuckMode(chosenMode);
      const isSameModeRestyle =
        styleModalContext === 'restyle' && normalizedNext === effectiveTopTuckMode;
      setStyleOptionsModalOpen(false);
      setLocalTopTuckMode(normalizedNext);
      onTopTuckModeChange?.(normalizedNext);
      latestInputsRef.current = {
        ...latestInputsRef.current,
        topTuckMode: normalizedNext,
      };
      runApprovedStagedSynthesis({ forceBypass: isSameModeRestyle });
    },
    [styleModalContext, effectiveTopTuckMode, onTopTuckModeChange, runApprovedStagedSynthesis]
  );

  const handleRetryAiSynthesis = useCallback(
    /** @param {{ stopPropagation?: () => void }} [e] */ (e) => {
      e?.stopPropagation?.();
      if (showSampleFlatLayNotice()) return;
      if (!guardUserPermission(user, 'btn:outfits:ai_vton')) {
        return;
      }
      if (equippedCount === 0) {
        showToast('empty_outfit');
        return;
      }
      clearAiConsentDeclineCooldown();
      delete scenarioVtonSnapshotsRef.current[scenarioVtonKey];
      completedProgressiveKeysRef.current.delete(scenarioVtonKey);
      configBlockedRef.current = false;
      clearFirstLookCountdown();
      userCanceledPreGenRef.current = false;
      clearFrontOnlyFallbackState();
      setPinnedHistoryItem(null);
      setStagedNeedsApply(false);
      if (isDemoAccount) {
        manualDemoRef.current = true;
        setDemoShowcaseEnabled(true);
      } else {
        sampleModeComboRef.current = null;
        manualDemoRef.current = false;
        setDemoShowcaseEnabled(false);
        setDemoShowcaseOutfitId(null);
        setAiState((prev) => (prev?.isSample ? null : prev));
        userApprovedGenRef.current = { key: scenarioVtonKey, value: true };
        forceBypassCacheRef.current = { key: scenarioVtonKey, value: true };
      }
      setStatusToast(null);
      setStageMode('ai-vton');
      setRetryNonce((n) => n + 1);
    },
    [
      user,
      equippedCount,
      isDemoAccount,
      scenarioVtonKey,
      clearFirstLookCountdown,
      clearFrontOnlyFallbackState,
      showToast,
      showSampleFlatLayNotice,
    ]
  );

  const buildCombinedFixDirective = useCallback(() => {
    const presetDirectives = {
      coat_length:
        'Keep the outermost coat silhouette, full hem length, and hood/collar color 100% identical to 0° Direct Front across all 8 angles — NEVER shrink a long coat into a short bomber jacket on side or rear views.',
      angle_turn:
        'Strictly match the exact requested camera angle and head/shoulder rotation — keep 135° Back-Right clearly turned 45° diagonally away to the right, completely distinct from 180° symmetrical straight back.',
      bag_strap:
        'Preserve exact crossbody/shoulder bag side and strap diagonal path consistently from 0° Front across every angle.',
      sagging_fit:
        'Enforce authentic v3 low-hip hip-hop sagging fit: full normal-length boxy top with dead-flat straight hem at wrist/hip-bone level (NEVER cropped at stomach/ribs, NEVER rolled), bright contrast elastic underwear waistband + tall 10-14cm boxer trunk exposed from wrist down to knuckle level (NEVER dye a white waistband grey!), baggy oversized pants waistband pulled low to knuckle/upper-thigh height with extreme deep drop-crotch hanging below the fingertips near mid-thigh and heavy stacked folds over the footwear.',
      face_body:
        'Maintain exact user face likeness, hairstyle, and height/body proportions consistently across every view.',
      logo_detail:
        'Preserve ALL brand logos, wordmarks, emblems, embroidery, and graphic prints from the reference garment photo sharply in their exact position, scale, and color — NEVER erase, blur, or omit garment logos or lettering.',
    };
    const parts = fixPresetKeys.map((k) => presetDirectives[k]).filter(Boolean);
    const note = fixCustomNote.trim();
    if (note) parts.push(`User note: ${note}`);
    return parts.join(' ').slice(0, 360);
  }, [fixPresetKeys, fixCustomNote]);

  const handleOpenFixModal = useCallback(
    (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      setOriginalModalOpen(false);
      setOriginalModalZoomed(false);
      if (isShowingPinnedHistoryRef.current) return;
      if (showSampleFlatLayNotice()) return;
      // 샘플 계정에서는 이미지 재생성 창 대신 회원가입 안내를 표시합니다.
      if (!guardUserPermission(user, 'btn:outfits:ai_vton')) {
        return;
      }
      if (isDemoAccount) {
        notifyPermissionDenied({
          permissionCode: 'btn:outfits:ai_vton',
          username: user?.username || null,
        });
        return;
      }
      setFixFeedbackMsg('');
      setFixModalOpen(true);
    },
    [isDemoAccount, showSampleFlatLayNotice, user]
  );

  const handleToggleFixPreset = useCallback((key) => {
    setFixPresetKeys((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  }, []);

  const handleRegenerateAllWithFix = useCallback(
    (e) => {
      e?.stopPropagation?.();
      if (isShowingPinnedHistoryRef.current) return;
      if (showSampleFlatLayNotice()) return;
      if (!guardUserPermission(user, 'btn:outfits:ai_vton') || equippedCount === 0) return;
      const hint = buildCombinedFixDirective();
      pendingCorrectionHintRef.current = hint ? { key: scenarioVtonKey, value: hint } : null;
      setFixModalOpen(false);
      handleRetryAiSynthesis(e);
    },
    [
      buildCombinedFixDirective,
      handleRetryAiSynthesis,
      scenarioVtonKey,
      showSampleFlatLayNotice,
      user,
      equippedCount,
    ]
  );

  const handleRepairCurrentAngle = useCallback(
    async (e) => {
      e?.stopPropagation?.();
      if (isShowingPinnedHistoryRef.current) return;
      if (!guardUserPermission(user, 'btn:outfits:ai_vton')) return;
      if (isDemoAccount || isRepairingAngle || equippedCount === 0) return;
      const expectedOwnerId = getCurrentDeviceMemberId();
      const targetAngle = canonicalSliceAngle;
      const cacheParams = {
        avatarConfigHash: resolvedAvatarHash,
        outfitComboId,
        styleMode,
        effectiveWeather: vtonEffectiveWeather,
      };
      const frontAnchorUrl =
        scenarioVtonSnapshotsRef.current[scenarioVtonKey]?.angleSlices?.[0] ||
        peekMemoryAiVtonSlice({ ...cacheParams, angleDeg: 0 })?.imageUrl ||
        null;

      setIsRepairingAngle(true);
      setFixFeedbackMsg(
        isEn
          ? `Repairing ${targetAngle}° angle from 0° front anchor...`
          : `정면(0°) 기준으로 ${targetAngle}° 각도만 빠르게 교정 중...`
      );
      try {
        const res = await repairSingleVtonAngle(
          {
            slots: vtonSlots,
            skinProfile,
            bodySpec,
            user,
            ...(isDemoAccount ? { bodyEstimated: false } : {}),
            avatarSpec: resolvedAvatarSpec,
            avatarConfigHash: resolvedAvatarHash,
            styleMode,
            weather: vtonWeather,
            theme: resolvedTheme,
            saggingFit: Boolean(saggingFit),
            topTuckMode: effectiveTopTuckMode,
          },
          targetAngle,
          frontAnchorUrl,
          buildCombinedFixDirective()
        );
        if (getCurrentDeviceMemberId() !== expectedOwnerId) return;
        if (res.ok && res.imageUrl) {
          preloadImageUrls([res.imageUrl]);
          recordScenarioVtonSnapshot(scenarioVtonKey, targetAngle, res.imageUrl, null, {
            frontOnlyDegraded: false,
            notificationPopup: null,
            ...(typeof res.bodyEstimated === 'boolean'
              ? { bodyEstimated: res.bodyEstimated }
              : {}),
          });
          flashJustLitAngle(targetAngle);
          setAiState((prev) => ({
            cacheKey: `${buildAiVtonCacheKey({
              ...cacheParams,
              angleDeg: targetAngle,
            })}|sc:${normalizedScenarioKey}|${isStageOutdoor ? 'outdoor' : 'indoor'}`,
            imageUrl: res.imageUrl,
            fromCache: false,
            provider: prev?.provider || 'gemini-vton',
            ...(typeof res.bodyEstimated === 'boolean'
              ? { bodyEstimated: res.bodyEstimated }
              : {}),
          }));
          setFixModalOpen(false);
          setFixFeedbackMsg('');
        } else {
          const quotaNote = vtonQuotaNotice(res, isEn ? 'en' : 'ko');
          const baseRepairFailMsg = isEn
            ? 'Single-angle repair failed. Try regenerating all 8 angles.'
            : '단일 각도 교정에 실패했습니다. 전체 8각도 재생성을 시도해 주세요.';
          setFixFeedbackMsg(quotaNote ? `${baseRepairFailMsg} ${quotaNote}` : baseRepairFailMsg);
        }
      } catch (err) {
        if (getCurrentDeviceMemberId() !== expectedOwnerId) return;
        const quotaNote = vtonQuotaNotice(err, isEn ? 'en' : 'ko');
        const baseRepairErrMsg = isEn
          ? 'Repair request failed. Please try again.'
          : '교정 요청 중 오류가 발생했습니다. 다시 시도해 주세요.';
        setFixFeedbackMsg(quotaNote ? `${baseRepairErrMsg} ${quotaNote}` : baseRepairErrMsg);
      } finally {
        setIsRepairingAngle(false);
      }
    },
    [
      isDemoAccount,
      isRepairingAngle,
      equippedCount,
      canonicalSliceAngle,
      scenarioVtonKey,
      resolvedAvatarHash,
      outfitComboId,
      styleMode,
      vtonEffectiveWeather,
      normalizedScenarioKey,
      isStageOutdoor,
      isEn,
      vtonSlots,
      skinProfile,
      bodySpec,
      user,
      resolvedAvatarSpec,
      vtonWeather,
      resolvedTheme,
      saggingFit,
      effectiveTopTuckMode,
      buildCombinedFixDirective,
      recordScenarioVtonSnapshot,
      flashJustLitAngle,
    ]
  );

  useEffect(() => {
    if (forceRefreshNonce > 0 && forceRefreshNonce !== prevRefreshNonceRef.current) {
      prevRefreshNonceRef.current = forceRefreshNonce;
      handleRetryAiSynthesis();
    }
  }, [forceRefreshNonce, handleRetryAiSynthesis]);

  const handleToggleAutoGen = useCallback((e) => {
    e?.stopPropagation?.();
    setAutoGenEnabled((prev) => {
      const next = !prev;
      writeStoredAutoGenEnabled(next);
      return next;
    });
  }, []);

  const handleToggleHistoryPopover = useCallback(
    (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      setDensityMenuOpen(false);
      setRationaleOpen(false);
      setHistoryOpen((prev) => {
        const next = !prev;
        if (next) {
          refreshHistoryList();
        }
        return next;
      });
    },
    [refreshHistoryList]
  );

  const handleSelectHistoryItem = useCallback(
    (item) => {
      abortControllerRef.current?.abort();
      clearScopedGenFlags();
      approvedLookRef.current = null;
      setFixModalOpen(false);
      if (!isDemoAccount) {
        sampleModeComboRef.current = null;
        manualDemoRef.current = false;
        setDemoShowcaseEnabled(false);
        setDemoShowcaseOutfitId(null);
        setAiState((prev) => (prev?.isSample ? null : prev));
      }
      setAiLoading(false);
      setStatusToast(null);
      setStagedNeedsApply(false);
      clearFrontOnlyFallbackState();
      setHistoryOverrideStyle(normalizeVtonStyleMode(item.styleMode));
      setStageMode('ai-vton');

      if (item.angleSlices) {
        preloadImageUrls(Object.values(item.angleSlices));
      }

      // Restore equipped wardrobe slots when garment IDs are recorded on this history entry
      let restoredLiveCombo = false;
      if (
        item.slotGarmentIds &&
        Object.keys(item.slotGarmentIds).length > 0 &&
        onRestoreHistorySlots
      ) {
        restoringFromHistoryRef.current = true;
        restoredLiveCombo = Boolean(onRestoreHistorySlots(item.slotGarmentIds));
        if (!restoredLiveCombo) {
          restoringFromHistoryRef.current = false;
        }
      }

      const matchesLiveState =
        (item.outfitComboId === outfitComboId || restoredLiveCombo) &&
        item.avatarConfigHash === resolvedAvatarHash &&
        (!item.effectiveWeather || item.effectiveWeather === vtonEffectiveWeather);

      if (matchesLiveState) {
        setPinnedHistoryItem(null);
      } else {
        setPinnedHistoryItem(item);
      }
      setHistoryOpen(false);
    },
    [
      outfitComboId,
      resolvedAvatarHash,
      vtonEffectiveWeather,
      isDemoAccount,
      clearScopedGenFlags,
      clearFrontOnlyFallbackState,
      onRestoreHistorySlots,
    ]
  );

  const handleDeleteHistoryItem = useCallback(
    (e, item) => {
      e?.stopPropagation?.();
      void deleteCachedAiVtonOutfit({
        avatarConfigHash: item.avatarConfigHash,
        outfitComboId: item.outfitComboId,
        styleMode: item.styleMode,
        effectiveWeather: item.effectiveWeather || null,
      }).then(() => {
        setPinnedHistoryItem((prev) =>
          prev?.groupKey === item.groupKey ? null : prev
        );
        refreshHistoryList();
      });
    },
    [refreshHistoryList]
  );

  const handleTapCharacter = useCallback(() => {
    if (equippedCount === 0) return;
    setCompareActive(false);
    setHistoryOpen(false);
    setStageMode('flatlay');
  }, [equippedCount]);

  const handleFlatLayUnequipSlot = useCallback(
    (slotKey) => {
      if (!onUnequipSlot || !slotKey) return;
      if (stageMode === 'flatlay') {
        keepFlatLayOpenOnNextComboRef.current = true;
      }
      triggerHaptic('selection');
      onUnequipSlot(slotKey);
    },
    [onUnequipSlot, stageMode]
  );

  const handleCloseFlatLay = useCallback(() => {
    setStageMode('ai-vton');
    if (canonicalSliceAngle !== 0) {
      const snapEntry = scenarioVtonSnapshotsRef.current[scenarioVtonKey];
      const hasCurrentSlice = Boolean(
        snapEntry?.angleSlices?.[canonicalSliceAngle] ||
          peekMemoryAiVtonSlice({
            avatarConfigHash: resolvedAvatarHash,
            outfitComboId,
            styleMode,
            effectiveWeather: vtonEffectiveWeather,
            angleDeg: canonicalSliceAngle,
          })?.imageUrl
      );
      if (!hasCurrentSlice) {
        commitAngleDeg(0);
      }
    }
  }, [
    canonicalSliceAngle,
    scenarioVtonKey,
    resolvedAvatarHash,
    outfitComboId,
    styleMode,
    vtonEffectiveWeather,
    commitAngleDeg,
  ]);

  const isRainy = isStageOutdoor && !isWeatherUnknown && effectiveWeather === 'rain';
  const isWindy =
    isStageOutdoor &&
    !isWeatherUnknown &&
    (effectiveWeather === 'wind' || effectiveWeather === 'coldwave');

  const hasPinnedHistoryOverride = Boolean(
    pinnedHistoryItem &&
      (pinnedHistoryItem.outfitComboId !== outfitComboId ||
        pinnedHistoryItem.avatarConfigHash !== resolvedAvatarHash ||
        pinnedHistoryItem.styleMode !== styleMode ||
        (pinnedHistoryItem.effectiveWeather &&
          pinnedHistoryItem.effectiveWeather !== vtonEffectiveWeather))
  );

  const isShowingPinnedHistory = Boolean(
    !isDemoAccount && stageMode === 'ai-vton' && hasPinnedHistoryOverride
  );
  isShowingPinnedHistoryRef.current = isShowingPinnedHistory;

  const pinnedHistorySliceUrl = useMemo(() => {
    if (!hasPinnedHistoryOverride || !pinnedHistoryItem) return null;
    const direct = pinnedHistoryItem.angleSlices?.[canonicalSliceAngle];
    if (direct) return direct;
    // Legacy 4-angle history fallback: prefer lateral 90°/45° over 180° straight back when viewing 135°/225°
    if (canonicalSliceAngle === 135 || canonicalSliceAngle === 225) {
      return (
        pinnedHistoryItem.angleSlices?.[90] ||
        pinnedHistoryItem.angleSlices?.[45] ||
        pinnedHistoryItem.thumbnailUrl ||
        null
      );
    }
    return (
      pinnedHistoryItem.angleSlices?.[0] ||
      pinnedHistoryItem.angleSlices?.[45] ||
      pinnedHistoryItem.thumbnailUrl ||
      null
    );
  }, [hasPinnedHistoryOverride, pinnedHistoryItem, canonicalSliceAngle]);

  const pinnedHistoryForceMirrorX = Boolean(
    !isDemoAccount &&
      stageMode === 'ai-vton' &&
      hasPinnedHistoryOverride &&
      pinnedHistoryItem &&
      canonicalSliceAngle === 225 &&
      !pinnedHistoryItem.angleSlices?.[225] &&
      (pinnedHistoryItem.angleSlices?.[90] || pinnedHistoryItem.angleSlices?.[45])
  );

  const availableAiImageUrl =
    !sampleFlatLayOnly && equippedCount > 0
      ? (isDemoAccount && demoSliceUrl) ||
        (isDemoAccount ? null : pinnedHistorySliceUrl) ||
        scenarioSnapSliceUrl ||
        memorySlice?.imageUrl ||
        (aiState?.cacheKey === currentAiCacheKey && (!aiState.isSample || demoShowcaseEnabled)
          ? aiState.imageUrl
          : null) ||
        demoSliceUrl ||
        fallbackSameComboMemorySlice?.imageUrl ||
        null
      : null;

  const isHoldingForFirstLookCountdown = Boolean(
    firstLookCountdownActive && firstLookRemainingMs > 0
  );
  const resolvedAiImageUrl =
    equippedCount > 0 && stageMode === 'ai-vton' && !isHoldingForFirstLookCountdown
      ? availableAiImageUrl
      : null;

  useEffect(() => {
    resolvedAiImageUrlRef.current = resolvedAiImageUrl;
  }, [resolvedAiImageUrl]);

  const resolvedOriginalSheetUrl = useMemo(() => {
    if (sampleFlatLayOnly) return null;
    void scenarioSnapEpoch;
    void historyCount;
    if (isShowingPinnedHistory && pinnedHistoryItem) {
      return pinnedHistoryItem.sheetImageUrl || null;
    }
    const snapEntry = scenarioVtonSnapshotsRef.current[scenarioVtonKey];
    if (snapEntry?.sheetImageUrl) {
      return snapEntry.sheetImageUrl;
    }
    if (!forceRefresh) {
      const zeroMem = peekMemoryAiVtonSlice({
        avatarConfigHash: resolvedAvatarHash,
        outfitComboId,
        styleMode,
        effectiveWeather: vtonEffectiveWeather,
        angleDeg: 0,
      });
      if (zeroMem?.sheetImageUrl) return zeroMem.sheetImageUrl;
      if (memorySlice?.sheetImageUrl) return memorySlice.sheetImageUrl;
      const matchingHistory = historyItems.find(
        (it) =>
          it.outfitComboId === outfitComboId &&
          it.avatarConfigHash === resolvedAvatarHash &&
          it.styleMode === styleMode &&
          (!it.effectiveWeather || it.effectiveWeather === vtonEffectiveWeather) &&
          Boolean(it.sheetImageUrl)
      );
      if (matchingHistory?.sheetImageUrl) return matchingHistory.sheetImageUrl;
    }
    return null;
  }, [
    sampleFlatLayOnly,
    scenarioSnapEpoch,
    historyCount,
    isShowingPinnedHistory,
    pinnedHistoryItem,
    scenarioVtonKey,
    forceRefresh,
    resolvedAvatarHash,
    outfitComboId,
    styleMode,
    vtonEffectiveWeather,
    memorySlice,
    historyItems,
  ]);

  const originalModalImageUrl = resolvedOriginalSheetUrl || resolvedAiImageUrl || null;
  const hasRawOriginalSheet = Boolean(resolvedOriginalSheetUrl);
  const canReturnToCharacter =
    equippedCount > 0 &&
    !resolvedAiImageUrl &&
    Boolean(availableAiImageUrl) &&
    !isHoldingForFirstLookCountdown;
  const isShowingSampleModel = Boolean(
    demoShowcaseEnabled &&
      stageMode === 'ai-vton' &&
      equippedCount > 0 &&
      !isShowingPinnedHistory &&
      !canReturnToCharacter &&
      !postLoginRevealActive
  );
  const pinnedFixDisabledReason = tx(
    resolvedLang,
    '지금 입은 옷에서만 고칠 수 있어요',
    'You can only fix the outfit you are wearing now'
  );

  const weatherHintEligible =
    !weatherPopupOpen &&
    showWeatherHint &&
    stageMode !== 'flatlay' &&
    !canReturnToCharacter &&
    !isHoldingForFirstLookCountdown &&
    !aiLoading &&
    !progressiveBgAnglesLoading &&
    !isRepairingAngle;
  const weatherHintVisible = weatherHintEligible && !weatherHintBlocked;

  useEffect(() => {
    if (!weatherHintVisible || typeof window === 'undefined') return undefined;
    const dismissHint = () => setShowWeatherHint(false);
    const hideId = window.setTimeout(dismissHint, 6000);
    window.addEventListener('pointerdown', dismissHint, { once: true, capture: true });
    return () => {
      window.clearTimeout(hideId);
      window.removeEventListener('pointerdown', dismissHint, { capture: true });
    };
  }, [weatherHintVisible]);

  useLayoutEffect(() => {
    if (!weatherHintEligible || typeof document === 'undefined' || typeof window === 'undefined') {
      weatherHintBlockedRef.current = false;
      setWeatherHintBlocked(false);
      return undefined;
    }

    const setBlocked = (next) => {
      if (weatherHintBlockedRef.current === next) return;
      weatherHintBlockedRef.current = next;
      setWeatherHintBlocked(next);
    };

    const checkHintCollision = () => {
      if (
        document.querySelector('[data-store-free-draw-bubble="true"]') ||
        document.querySelector('[data-flatlay-save-bar="true"]')
      ) {
        setBlocked(true);
        return;
      }
      const hintEl = weatherHintElRef.current;
      if (!hintEl) return;
      const hr = hintEl.getBoundingClientRect();
      if (hr.width <= 0 || hr.height <= 0) return;
      const controls = document.querySelectorAll(
        '#studio-25d-canvas button, #studio-25d-canvas input, #studio-25d-canvas select, #studio-25d-canvas textarea, #studio-25d-canvas a[href], #studio-25d-canvas [role="button"], #hig-top-bar button'
      );
      for (const el of controls) {
        if (el === weatherCapsuleElRef.current || !(el instanceof HTMLElement)) continue;
        const st = window.getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || Number.parseFloat(st.opacity || '1') <= 0.02) {
          continue;
        }
        const cr = el.getBoundingClientRect();
        if (cr.width <= 0 || cr.height <= 0) continue;
        if (
          Math.min(hr.right, cr.right) - Math.max(hr.left, cr.left) > 1 &&
          Math.min(hr.bottom, cr.bottom) - Math.max(hr.top, cr.top) > 1
        ) {
          setBlocked(true);
          return;
        }
      }
      setBlocked(false);
    };

    let rafId = 0;
    const scheduleCheck = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        checkHintCollision();
      });
    };

    checkHintCollision();
    scheduleCheck();

    const screenEl = document.querySelector('.hig-outfits-screen') || document.body;
    const stageEl = document.getElementById('studio-25d-canvas');
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(scheduleCheck) : null;
    if (ro) {
      if (stageEl) ro.observe(stageEl);
      if (weatherHintElRef.current) ro.observe(weatherHintElRef.current);
    }
    const mo =
      typeof MutationObserver === 'function'
        ? new MutationObserver((records) => {
            const hintNode = weatherHintElRef.current;
            if (hintNode && records.every((r) => r.target === hintNode || hintNode.contains(r.target))) {
              return;
            }
            scheduleCheck();
          })
        : null;
    if (mo && screenEl) {
      mo.observe(screenEl, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          'data-store-free-draw-bubble',
          'data-stage-view',
          'data-angle-dock-visible',
          'data-has-status-capsule',
          'data-has-top-banner',
          'data-lookbook-overlay',
        ],
      });
    }
    stageEl?.addEventListener('transitionend', scheduleCheck);
    window.addEventListener('resize', scheduleCheck, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      mo?.disconnect();
      stageEl?.removeEventListener('transitionend', scheduleCheck);
      window.removeEventListener('resize', scheduleCheck);
    };
  }, [weatherHintEligible]);

  const showOriginalImageLink = Boolean(
    resolvedAiImageUrl && stageMode === 'ai-vton' && !canReturnToCharacter && !postLoginRevealActive
  );
  // Follows the picture itself, not the full-view button, which hides during the first guide.
  const showAiPictureNotice = Boolean(resolvedAiImageUrl && stageMode === 'ai-vton');
  const effectiveOriginalModalOpen = Boolean(originalModalOpen && originalModalImageUrl);

  const expand360TurnaroundNow = useCallback(
    async (targetSignedDeg = 180) => {
      if (isDemoAccount || expanding360Ref.current) return;
      const expectedOwnerId = getCurrentDeviceMemberId();
      const liveSnap = latestInputsRef.current;
      if (!liveSnap || !liveSnap.slots || Object.values(liveSnap.slots).filter(Boolean).length === 0) {
        return;
      }
      expanding360Ref.current = true;
      setProgressiveBgAnglesLoading(true);
      setStatusToast({ reason: 'generating_360', ts: Date.now() });
      const controller = new AbortController();
      try {
        const outcome = await synthesizeProgressiveMultiAngleVton(
          {
            slots: liveSnap.slots,
            skinProfile: liveSnap.skinProfile,
            bodySpec: liveSnap.bodySpec,
            user: liveSnap.user,
            ...(isDemoAccount ? { bodyEstimated: false } : {}),
            avatarSpec: liveSnap.resolvedAvatarSpec,
            avatarConfigHash: liveSnap.resolvedAvatarHash,
            viewAngleDeg: 0,
            styleMode: liveSnap.styleMode,
            weather: liveSnap.weather,
            turnaroundSheet: true,
            turnaroundLayout: 'turnaround_4x2',
            theme: liveSnap.resolvedTheme,
            legacyMode: liveSnap.rawLegacyMode,
            saggingFit: Boolean(liveSnap.saggingFit),
            topTuckMode: normalizeTopTuckMode(liveSnap.topTuckMode),
            forceRefresh: false,
            signal: controller.signal,
          },
          {
            onAngleReady: (payload) => {
              if (!payload?.imageUrl || getCurrentDeviceMemberId() !== expectedOwnerId) return;
              preloadImageUrls([payload.imageUrl]);
              recordScenarioVtonSnapshot(
                liveSnap.scenarioVtonKey,
                payload.angleDeg,
                payload.imageUrl,
                payload.allSlices || null,
                {
                  frontOnlyDegraded: false,
                  notificationPopup: null,
                  sheetImageUrl: payload.sheetImageUrl || null,
                  ...(typeof payload.bodyEstimated === 'boolean'
                    ? { bodyEstimated: payload.bodyEstimated }
                    : {}),
                }
              );
              flashJustLitAngle(payload.angleDeg);
              const readyLen = Array.isArray(payload.readyAngles) ? payload.readyAngles.length : 1;
              setReadyTurnaroundCount(readyLen);
            },
          }
        );

        if (getCurrentDeviceMemberId() !== expectedOwnerId) return;
        if (outcome.ok && outcome.angleSlices && Object.keys(outcome.angleSlices).length > 1) {
          preloadImageUrls(Object.values(outcome.angleSlices));
          recordScenarioVtonSnapshot(
            liveSnap.scenarioVtonKey,
            0,
            outcome.imageUrl || latestResolvedAiUrlRef.current,
            outcome.angleSlices,
            {
              frontOnlyDegraded: false,
              notificationPopup: null,
              sheetImageUrl: outcome.sheetImageUrl || null,
              ...(typeof outcome.bodyEstimated === 'boolean'
                ? { bodyEstimated: outcome.bodyEstimated }
                : {}),
            }
          );
          setReadyTurnaroundCount(TURNAROUND_ANGLES.length);
          latestReadyTurnaroundCountRef.current = TURNAROUND_ANGLES.length;
          setStatusToast(null);
          if (Math.abs(targetSignedDeg) >= 20) {
            const nextScroll = resolveSignedAngleScrollState(targetSignedDeg);
            angleScrollRef.current = nextScroll.clampedScrollDeg;
            setAngleScrollDeg(nextScroll.clampedScrollDeg);
            setScrollResidualYawDeg(0);
            commitAngleDeg(nextScroll.angle360);
            flashSwipeAngleBadge();
          }
        } else if (outcome.reason !== 'aborted') {
          const surfaceReasons = new Set([
            'daily_vton_quota_exceeded',
            'vton_timeout',
            'backend_unavailable',
          ]);
          showToast(
            outcome.reason && surfaceReasons.has(outcome.reason)
              ? outcome.reason
              : 'turnaround_360_failed',
            outcome
          );
        }
      } catch (err) {
        if (getCurrentDeviceMemberId() !== expectedOwnerId) return;
        showToast('turnaround_360_failed', err);
      } finally {
        expanding360Ref.current = false;
        setProgressiveBgAnglesLoading(false);
      }
    },
    [
      isDemoAccount,
      commitAngleDeg,
      flashJustLitAngle,
      flashSwipeAngleBadge,
      recordScenarioVtonSnapshot,
      showToast,
    ]
  );

  const trigger360OrPrompt = useCallback(
    (targetSignedDeg = 180) => {
      if (expanding360Ref.current) {
        setStatusToast({ reason: 'generating_360', ts: Date.now() });
        return;
      }
      void expand360TurnaroundNow(targetSignedDeg);
    },
    [expand360TurnaroundNow]
  );

  const handleOpenOriginalImage = useCallback(
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      triggerHaptic('selection');
      const openModal = () => {
        setHistoryOpen(false);
        setDensityMenuOpen(false);
        setRationaleOpen(false);
        setOriginalModalZoomed(false);
        setOriginalModalOpen(true);
      };
      if (onRequestPremiumFeature) {
        onRequestPremiumFeature('original_hd', openModal);
        return;
      }
      openModal();
    },
    [onRequestPremiumFeature]
  );

  const handleCloseOriginalModal = useCallback((e) => {
    e?.stopPropagation?.();
    setOriginalModalOpen(false);
    setOriginalModalZoomed(false);
  }, []);

  const originalModalRef = useRef(null);
  const fixModalRef = useRef(null);
  useModalA11y({
    open: effectiveOriginalModalOpen,
    containerRef: originalModalRef,
    onClose: () => handleCloseOriginalModal(undefined),
  });
  useModalA11y({
    open: fixModalOpen,
    containerRef: fixModalRef,
    onClose: () => setFixModalOpen(false),
  });

  const handleDownloadOriginalImage = useCallback(
    async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!originalModalImageUrl || isShowingSampleModel || typeof document === 'undefined') return;
      try {
        const blob = await renderFittingExportPng(originalModalImageUrl);
        if (!blob) return;
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = `invtry-nanobanana-original-${Date.now()}.png`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
      } catch {
        // Ignore download failure on restricted environments
      }
    },
    [originalModalImageUrl, isShowingSampleModel]
  );

  const showStageBgPickerBtn = Boolean(stageMode !== 'flatlay' && !canReturnToCharacter);

  const readyCanonicalAngles = useMemo(() => {
    if (sampleFlatLayOnly) return [];
    void scenarioSnapEpoch;
    void historyCount;
    const set = new Set();
    if (isShowingPinnedHistory && pinnedHistoryItem?.angleSlices) {
      for (const deg of TURNAROUND_ANGLES) {
        if (pinnedHistoryItem.angleSlices[deg]) set.add(deg);
      }
      return Array.from(set);
    }
    if (demoShowcaseEnabled && demoSliceUrl) {
      return [...TURNAROUND_ANGLES];
    }
    const snapEntry = scenarioVtonSnapshotsRef.current[scenarioVtonKey];
    if (snapEntry?.angleSlices) {
      for (const deg of TURNAROUND_ANGLES) {
        if (snapEntry.angleSlices[deg]) set.add(deg);
      }
    }
    if (!forceRefresh) {
      for (const deg of TURNAROUND_ANGLES) {
        if (
          !set.has(deg) &&
          peekMemoryAiVtonSlice({
            avatarConfigHash: resolvedAvatarHash,
            outfitComboId,
            styleMode,
            effectiveWeather: vtonEffectiveWeather,
            angleDeg: deg,
          })?.imageUrl
        ) {
          set.add(deg);
        }
      }
    }
    return Array.from(set);
  }, [
    sampleFlatLayOnly,
    scenarioSnapEpoch,
    historyCount,
    isShowingPinnedHistory,
    pinnedHistoryItem,
    demoShowcaseEnabled,
    demoSliceUrl,
    scenarioVtonKey,
    forceRefresh,
    resolvedAvatarHash,
    outfitComboId,
    styleMode,
    vtonEffectiveWeather,
  ]);

  useEffect(() => {
    latestReadyTurnaroundCountRef.current = readyCanonicalAngles.length;
    latestResolvedAiUrlRef.current = resolvedAiImageUrl || null;
    latestIsDemoAccountRef.current = Boolean(isDemoAccount);
    triggerExpand360Ref.current = trigger360OrPrompt;
  }, [readyCanonicalAngles.length, resolvedAiImageUrl, isDemoAccount, trigger360OrPrompt]);

  const scrollbarLighting = useMemo(
    () => computeScrollbarLightingState(readyCanonicalAngles),
    [readyCanonicalAngles]
  );

  const resolvedAngleSlices = useMemo(() => {
    if (sampleFlatLayOnly) return {};
    void scenarioSnapEpoch;
    void historyCount;
    const map = {};
    if (isShowingPinnedHistory && pinnedHistoryItem?.angleSlices) {
      for (const deg of TURNAROUND_ANGLES) {
        const u = pinnedHistoryItem.angleSlices[deg];
        if (u) map[deg] = u;
      }
      return map;
    }
    if (demoShowcaseEnabled && demoSliceUrl) {
      for (const deg of TURNAROUND_ANGLES) {
        const u = peekShowcaseDemoVtonSlice(styleMode, deg, {
          handedness: activeHandedness,
          hasEquippedBag,
          bagGarment: equippedBagEntry?.garment || null,
        });
        if (u) map[deg] = u;
      }
      if (Object.keys(map).length > 0) return map;
    }
    const snapEntry = scenarioVtonSnapshotsRef.current[scenarioVtonKey];
    if (snapEntry?.angleSlices) {
      for (const deg of TURNAROUND_ANGLES) {
        const u = snapEntry.angleSlices[deg];
        if (u) map[deg] = u;
      }
    }
    if (!forceRefresh) {
      for (const deg of TURNAROUND_ANGLES) {
        if (!map[deg]) {
          const memUrl = peekMemoryAiVtonSlice({
            avatarConfigHash: resolvedAvatarHash,
            outfitComboId,
            styleMode,
            effectiveWeather: vtonEffectiveWeather,
            angleDeg: deg,
          })?.imageUrl;
          if (memUrl) map[deg] = memUrl;
        }
      }
    }
    if (resolvedAiImageUrl && !map[canonicalSliceAngle]) {
      map[canonicalSliceAngle] = resolvedAiImageUrl;
    }
    return map;
  }, [
    sampleFlatLayOnly,
    scenarioSnapEpoch,
    historyCount,
    isShowingPinnedHistory,
    pinnedHistoryItem,
    demoShowcaseEnabled,
    demoSliceUrl,
    styleMode,
    activeHandedness,
    hasEquippedBag,
    equippedBagEntry,
    scenarioVtonKey,
    forceRefresh,
    resolvedAvatarHash,
    outfitComboId,
    vtonEffectiveWeather,
    resolvedAiImageUrl,
    canonicalSliceAngle,
  ]);

  const handleSelectFlatLaySlot = useCallback(
    (slotKey) => {
      if (firstLookPreGenActiveRef.current) {
        cancelInitialBackgroundPreGenToStaged();
      }
      onSelectSlot?.(slotKey);
    },
    [cancelInitialBackgroundPreGenToStaged, onSelectSlot]
  );

  const handleUserInteractFlatLay = useCallback(() => {
    setPostLoginRevealActive(false);
  }, []);

  useEffect(() => {
    if (!postLoginRevealActive) return undefined;
    setPostLoginProgress(0);
    const startTs = Date.now();
    const DURATION_MS = 2600;
    const intervalId = setInterval(() => {
      const pct = Math.min(100, ((Date.now() - startTs) / DURATION_MS) * 100);
      setPostLoginProgress(pct);
    }, 50);
    return () => clearInterval(intervalId);
  }, [postLoginRevealActive]);

  // After the short post-login lookbook intro (2.6s) the render is usually still running.
  // Hand the wait over to the live stage progress pill instead of leaving a full intro bar on screen.
  const postLoginIntroDone = postLoginRevealActive && postLoginProgress >= 100;
  const showStageVtonProgress = !postLoginRevealActive || postLoginIntroDone;

  useEffect(() => {
    if (!postLoginRevealActive || postLoginProgress < 100 || aiLoading) return;
    setStageMode('ai-vton');
    setPostLoginRevealActive(false);
  }, [postLoginRevealActive, postLoginProgress, aiLoading]);

  useEffect(() => {
    if (!canReturnToCharacter) return undefined;
    const handleEscLookbook = (ev) => {
      if (ev.key !== 'Escape') return;
      if (ev.defaultPrevented || weatherPopupOpen || historyOpen) return;
      if (
        typeof document !== 'undefined' &&
        document.querySelector(
          '.hig-modal-backdrop, [role="dialog"][aria-modal="true"], #profile-studio-sheet:not([hidden]), #weather-recommend-panel'
        )
      ) {
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      setStageMode('ai-vton');
    };
    window.addEventListener('keydown', handleEscLookbook);
    return () => window.removeEventListener('keydown', handleEscLookbook);
  }, [canReturnToCharacter, weatherPopupOpen, historyOpen]);

  const activeProvider =
    stageMode === 'ai-vton' && resolvedAiImageUrl ? 'gemini-vton' : 'flatlay-lookbook';

  const isCachedHit =
    stageMode === 'ai-vton' && resolvedAiImageUrl
      ? Boolean(
          isShowingPinnedHistory ||
            scenarioSnapSliceUrl ||
            memorySlice ||
            fallbackSameComboMemorySlice ||
            aiState?.fromCache ||
            demoSliceUrl
        )
      : flatLayCached;

  const resolvedLocationLabel = useMemo(() => {
    if (typeof locationLabel === 'string' && locationLabel.trim()) {
      return locationLabel.trim();
    }
    if (typeof weather?.cityName === 'string' && weather.cityName.trim()) {
      return weather.cityName.trim();
    }
    return isEn ? 'Seoul' : '서울';
  }, [locationLabel, weather?.cityName, isEn]);

  const compactIslandLocationLabel = useMemo(() => {
    const raw = String(resolvedLocationLabel || '').trim();
    if (!raw) return isEn ? 'Seoul' : '서울';
    if (/^서울/.test(raw)) return '서울';
    if (/^Seoul/i.test(raw)) return 'Seoul';
    const firstPart = raw.split(/\s*·\s*/)[0].trim();
    const firstToken = firstPart.split(/\s+/)[0].trim();
    return firstToken.length > 7 ? `${firstToken.slice(0, 6)}…` : firstToken;
  }, [resolvedLocationLabel, isEn]);

  const stageLookRecommendations = useMemo(
    () => (Array.isArray(recommendations) ? recommendations.slice(0, 2) : []),
    [recommendations]
  );

  const resolvedActiveStageLookIdx = useMemo(() => {
    const found = stageLookRecommendations.findIndex((r) => r.id === activeRecId);
    if (found >= 0) return found;
    return activeLookIdx === 1 && stageLookRecommendations[1] ? 1 : 0;
  }, [stageLookRecommendations, activeRecId, activeLookIdx]);

  const isStagePremiumUser = useMemo(() => hasPremiumFeatureAccess(user), [user]);
  const activeStageRec = stageLookRecommendations[resolvedActiveStageLookIdx] || null;
  const activeStageVariantIdx = isStagePremiumUser
    ? selectedVariantByLook?.[resolvedActiveStageLookIdx] ?? 0
    : 0;

  const capsuleTempC = useMemo(() => {
    if (isWeatherUnknown) return null;
    const knownTemps = getKnownStudioTemps(weather);
    if (
      scenarioKey === 'live' &&
      weather?.dayTarget !== 'tomorrow' &&
      knownTemps.current !== null
    ) {
      return knownTemps.current;
    }
    const dayMean = getDayMeanTemp(weather);
    if (dayMean !== null) return dayMean;
    if (scenarioKey === 'live') return null;
    if (effectiveWeather === 'coldwave') return -7;
    if (effectiveWeather === 'snow') return -1;
    if (effectiveWeather === 'sleet') return 1;
    if (effectiveWeather === 'heatwave') return 31;
    if (effectiveWeather === 'sunshower') return 20;
    if (effectiveWeather === 'thunderstorm') return 16;
    if (effectiveWeather === 'dry_lightning') return 22;
    if (effectiveWeather === 'mud_rain') return 15;
    if (effectiveWeather === 'typhoon') return 20;
    if (effectiveWeather === 'earthquake') return 17;
    if (effectiveWeather === 'rain') return 11;
    if (scenarioKey === 'warm_spring') return 19;
    return null;
  }, [isWeatherUnknown, weather, effectiveWeather, scenarioKey]);

  const capsuleStatusWord = useMemo(() => {
    if (weatherReading === 'pending') {
      return isEn ? 'Loading weather' : '날씨 불러오는 중';
    }
    if (weatherReading === 'unavailable') {
      return isEn ? 'Weather unavailable' : '날씨를 읽지 못했어요';
    }
    if (typeof scenarioKey === 'string' && Object.hasOwn(PREVIEW_WEATHER_WORDS, scenarioKey)) {
      const previewWord = PREVIEW_WEATHER_WORDS[scenarioKey];
      return isEn ? previewWord.en : previewWord.ko;
    }
    if (scenarioKey === 'warm_spring') {
      return isEn ? WEATHER_CAPSULE_SHORT_LABELS.mild.en : WEATHER_CAPSULE_SHORT_LABELS.mild.ko;
    }
    const pair =
      WEATHER_CAPSULE_SHORT_LABELS[effectiveWeather] || WEATHER_CAPSULE_SHORT_LABELS.clear;
    return isEn ? pair.en : pair.ko;
  }, [weatherReading, effectiveWeather, scenarioKey, isEn]);

  const hasConfiguredGeminiKey = hasServerConfiguredKey;
  void hasConfiguredGeminiKey;

  const showAngleDock =
    !frontOnlyDegraded &&
    shouldShowStudioAngleDock({
      stageMode,
      hasAiImage: Boolean(resolvedAiImageUrl),
      aiLoading: Boolean(aiLoading || isHoldingForFirstLookCountdown),
      demoShowcaseActive: Boolean(demoShowcaseEnabled),
    });

  const statusCapsuleSpec = useMemo(
    () => (statusToast ? resolveStudioStatusCapsule(statusToast.reason, resolvedLang) : null),
    [statusToast, resolvedLang]
  );

  const centerAngleReadout = useMemo(() => {
    if (viewAngleDeg === 0 && Math.abs(angleScrollDeg) <= 12) {
      return isEn ? '0° Front' : '0° 정면';
    }
    if (viewAngleDeg === 180) {
      return isEn ? '180° Back' : '180° 뒷모습';
    }
    return isEn ? angleSpec.shortEn : angleSpec.shortKo;
  }, [viewAngleDeg, angleScrollDeg, angleSpec.shortEn, angleSpec.shortKo, isEn]);

  const hasStatusCapsuleVisible = Boolean(
    !effectiveCompareActive &&
      !historyOpen &&
      statusCapsuleSpec &&
      statusToast &&
      (equippedCount > 0 || statusToast.reason === 'empty_outfit')
  );

  const hasStagedBarVisible = Boolean(
    !effectiveCompareActive &&
      !historyOpen &&
      !statusToast &&
      !postLoginRevealActive &&
      stageMode === 'ai-vton' &&
      equippedCount > 0 &&
      stagedNeedsApply &&
      !aiLoading &&
      // Another angle of the same look stays on screen, with the button to make the missing one.
      (!resolvedAiImageUrl ||
        (!isShowingPinnedHistory && resolvedAiImageUrl === fallbackSameComboMemorySlice?.imageUrl))
  );

  const hasPinnedBannerVisible = Boolean(
    isShowingPinnedHistory && !effectiveCompareActive && !historyOpen
  );

  const lookAlbumCopy = useMemo(
    () =>
      getLookAlbumKeepCopy({
        lang: resolvedLang,
        isComputer: !isPhoneOrTabletRuntime(),
        showSafariNotice: shouldShowIosSafariSevenDayNotice(),
      }),
    [resolvedLang]
  );

  const isMemberForLookAlbum = Boolean(
    user &&
      Number(user.id) > 0 &&
      !user.isSampleDemo &&
      !isDemoAccount &&
      currentAlbumOwnerId &&
      currentAlbumOwnerId !== GUEST_DEVICE_OWNER_ID
  );

  const activeFinishedForAlbum =
    finishedFittingForAlbum &&
    finishedFittingForAlbum.ownerId === currentAlbumOwnerId &&
    finishedFittingForAlbum.scenarioVtonKey === scenarioVtonKey
      ? finishedFittingForAlbum
      : null;

  const lookAlbumEligibility = {
    ownerId: currentAlbumOwnerId,
    isMember: isMemberForLookAlbum && closedAlbumOwnerId !== currentAlbumOwnerId,
    isSample: Boolean(isShowingSampleModel || activeFinishedForAlbum?.isSample),
    isDemo: Boolean(isDemoAccount || demoShowcaseEnabled || activeFinishedForAlbum?.isDemo),
    isArchivedPicture: Boolean(isShowingPinnedHistory || activeFinishedForAlbum?.isArchivedPicture),
    isFrontOnlyFailure: Boolean(frontOnlyDegraded || activeFinishedForAlbum?.isFrontOnlyFailure),
    isFrontPictureOnScreen: Boolean(
      stageMode === 'ai-vton' &&
        !canReturnToCharacter &&
        canonicalSliceAngle === 0 &&
        resolvedAiImageUrl
    ),
    isFittingFinished: Boolean(activeFinishedForAlbum),
    hasFrontPictureUrl: Boolean(activeFinishedForAlbum?.frontImageUrl),
    stageMode,
    fittingKey: activeFinishedForAlbum?.fittingKey || '',
    alreadyHandledKeys: handledAlbumFittingKeysRef.current,
    keepSetting: lookAlbumKeepMode,
  };

  const canAutoSaveAlbumLook = shouldAutoSaveLook(lookAlbumEligibility);

  const notifyLookAlbumFullOnce = useCallback(
    (ownerId) => {
      if (claimStorageFullNotice(ownerId)) {
        onLookAlbumNotice?.(lookAlbumCopy.storageFull);
      }
    },
    [onLookAlbumNotice, lookAlbumCopy.storageFull]
  );

  useEffect(() => {
    if (!canAutoSaveAlbumLook || !activeFinishedForAlbum) return;
    const target = activeFinishedForAlbum;
    if (closedAlbumOwnerId === target.ownerId || !matchesExpectedDeviceOwner(target.ownerId)) {
      return;
    }
    const latestKeep = readLookAlbumSettings(target.ownerId).keep;
    if (latestKeep !== 'on') {
      setLookAlbumKeepMode(latestKeep);
      return;
    }
    handledAlbumFittingKeysRef.current.add(target.fittingKey);
    setFinishedFittingForAlbum((prev) =>
      prev?.fittingKey === target.fittingKey ? null : prev
    );
    void saveLookFromFinishedFitting(target).then((res) => {
      if (res.ok === false && res.reason === 'full') {
        notifyLookAlbumFullOnce(target.ownerId);
      }
    });
  }, [canAutoSaveAlbumLook, activeFinishedForAlbum, closedAlbumOwnerId, notifyLookAlbumFullOnce]);

  const showLookAlbumKeepCard = Boolean(
    lookAlbumOfferSlotEl &&
      !firstGuideVisible &&
      shouldOfferToKeep(lookAlbumEligibility) &&
      !effectiveCompareActive &&
      !historyOpen &&
      !densityMenuOpen &&
      !rationaleOpen &&
      !weatherPopupOpen &&
      !fixModalOpen &&
      !styleOptionsModalOpen &&
      !effectiveOriginalModalOpen &&
      !placeMapAdjusterOpen &&
      !hasStatusCapsuleVisible
  );

  const handleKeepLookConfirm = useCallback(() => {
    if (!activeFinishedForAlbum || savingLookAlbum) return;
    const target = activeFinishedForAlbum;
    if (closedAlbumOwnerId === target.ownerId) return;
    handledAlbumFittingKeysRef.current.add(target.fittingKey);
    writeLookAlbumSettings(target.ownerId, { keep: 'on' });
    setLookAlbumKeepMode('on');
    setSavingLookAlbum(true);
    setFinishedFittingForAlbum((prev) =>
      prev?.fittingKey === target.fittingKey ? null : prev
    );
    void saveLookFromFinishedFitting(target)
      .then((res) => {
        if (res.ok === false && res.reason === 'full') {
          notifyLookAlbumFullOnce(target.ownerId);
        }
      })
      .finally(() => {
        setSavingLookAlbum(false);
      });
  }, [activeFinishedForAlbum, closedAlbumOwnerId, savingLookAlbum, notifyLookAlbumFullOnce]);

  const handleKeepLookSkip = useCallback(() => {
    if (!activeFinishedForAlbum) return;
    const targetKey = activeFinishedForAlbum.fittingKey;
    handledAlbumFittingKeysRef.current.add(targetKey);
    setFinishedFittingForAlbum((prev) => (prev?.fittingKey === targetKey ? null : prev));
  }, [activeFinishedForAlbum]);

  const handleKeepLookNeverAsk = useCallback(() => {
    if (!activeFinishedForAlbum) return;
    const target = activeFinishedForAlbum;
    handledAlbumFittingKeysRef.current.add(target.fittingKey);
    writeLookAlbumSettings(target.ownerId, { keep: 'off' });
    setLookAlbumKeepMode('off');
    setFinishedFittingForAlbum((prev) =>
      prev?.fittingKey === target.fittingKey ? null : prev
    );
  }, [activeFinishedForAlbum]);

  const isAccountBodyEstimated = Boolean(
    user &&
      !user.isSampleDemo &&
      !isDemoAccount &&
      (!(
        user.heightCm !== null &&
        user.heightCm !== undefined &&
        user.heightCm !== '' &&
        Number.isFinite(Number(user.heightCm)) &&
        Number(user.heightCm) > 0
      ) ||
        !(
          user.weightKg !== null &&
          user.weightKg !== undefined &&
          user.weightKg !== '' &&
          Number.isFinite(Number(user.weightKg)) &&
          Number(user.weightKg) > 0
        ))
  );

  // A fitting for the present figure follows the profile's current bodyEstimated flag;
  // an archived fitting for another figure keeps the flag stored with that picture.
  const activePictureBodyEstimated = useMemo(() => {
    void scenarioSnapEpoch;
    if (isShowingSampleModel || isDemoAccount) return false;
    if (isShowingPinnedHistory && pinnedHistoryItem) {
      return resolveFittingBodyEstimated({
        pictureAvatarConfigHash: pinnedHistoryItem.avatarConfigHash,
        presentAvatarConfigHash: resolvedAvatarHash,
        presentBodyEstimated: isAccountBodyEstimated,
        storedBodyEstimated: pinnedHistoryItem.bodyEstimated,
      });
    }
    /** @type {boolean | undefined} */
    let storedBodyEstimated;
    const snapEntry = scenarioVtonSnapshotsRef.current[scenarioVtonKey];
    if (typeof snapEntry?.bodyEstimated === 'boolean') {
      storedBodyEstimated = snapEntry.bodyEstimated;
    } else if (typeof memorySlice?.bodyEstimated === 'boolean') {
      storedBodyEstimated = memorySlice.bodyEstimated;
    } else if (typeof fallbackSameComboMemorySlice?.bodyEstimated === 'boolean') {
      storedBodyEstimated = fallbackSameComboMemorySlice.bodyEstimated;
    } else if (
      aiState &&
      aiState.cacheKey === currentAiCacheKey &&
      typeof aiState.bodyEstimated === 'boolean'
    ) {
      storedBodyEstimated = aiState.bodyEstimated;
    } else {
      const matchingHistory = historyItems.find(
        (it) =>
          it.outfitComboId === outfitComboId &&
          it.avatarConfigHash === resolvedAvatarHash &&
          it.styleMode === styleMode &&
          (!it.effectiveWeather || it.effectiveWeather === vtonEffectiveWeather)
      );
      if (typeof matchingHistory?.bodyEstimated === 'boolean') {
        storedBodyEstimated = matchingHistory.bodyEstimated;
      }
    }
    return resolveFittingBodyEstimated({
      pictureAvatarConfigHash: resolvedAvatarHash,
      presentAvatarConfigHash: resolvedAvatarHash,
      presentBodyEstimated: isAccountBodyEstimated,
      storedBodyEstimated,
    });
  }, [
    isShowingSampleModel,
    isDemoAccount,
    isShowingPinnedHistory,
    pinnedHistoryItem,
    isAccountBodyEstimated,
    scenarioVtonKey,
    scenarioSnapEpoch,
    memorySlice,
    fallbackSameComboMemorySlice,
    aiState,
    currentAiCacheKey,
    historyItems,
    outfitComboId,
    resolvedAvatarHash,
    styleMode,
    vtonEffectiveWeather,
  ]);

  const showEstimatedSizeBanner = Boolean(
    !isShowingSampleModel &&
      !isDemoAccount &&
      !hasPinnedBannerVisible &&
      !effectiveCompareActive &&
      !historyOpen &&
      (resolvedAiImageUrl
        ? activePictureBodyEstimated === true
        : isAccountBodyEstimated)
  );

  const [sharedSurface, setWeatherSurface] = useState(() => getCurrentWeatherSurfaceState());
  useEffect(() => subscribeWeatherSurface(setWeatherSurface), []);

  const clockNowMs = clockNow instanceof Date ? clockNow.getTime() : Date.now();
  const weatherSurface = useMemo(
    () => resolveStudioWeatherSurface(weather, sharedSurface, clockNowMs),
    [weather, sharedSurface, clockNowMs]
  );
  // A missing weather reading can still carry a location for astronomical lighting.
  const solarPlace = useMemo(
    () => ({ latitude: weather?.latitude, longitude: weather?.longitude, timezone: weather?.timezone }),
    [weather?.latitude, weather?.longitude, weather?.timezone]
  );
  const baseSolar = useMemo(
    () =>
      computeSolarEphemeris({
        timestampMs: clockNowMs,
        ...solarPlace,
        sunriseIso: weather?.sunrise,
        sunsetIso: weather?.sunset,
      }),
    [clockNowMs, solarPlace, weather?.sunrise, weather?.sunset]
  );

  const timeOfDay = useMemo(
    () =>
      resolveOutdoorSkyPhase({
        explicitTodOverride: readExplicitClientTodOverride(),
        scenarioKey,
        weatherSurface,
        solar: baseSolar,
        clockNowMs,
      }),
    [scenarioKey, weatherSurface, baseSolar, clockNowMs]
  );

  const weatherCapsuleDateTimeLabel = useMemo(
    () =>
      formatWeatherCapsuleDateTime(
        clockNow,
        dayTarget === 'tomorrow' ? 'tomorrow' : 'today',
        resolvedLang === 'en' ? 'en' : 'ko',
        weather?.timezone
      ),
    [clockNow, dayTarget, resolvedLang, weather?.timezone]
  );

  const normalizedLightingPreset = normalizeLightingPreset(lightingPreset);
  const clampedLightingIntensity = clampLightingIntensity(lightingIntensity);

  const stageLightingFrame = useMemo(
    () =>
      resolveStageLightingFrame({
        backgroundId: resolvedBgItem.id,
        isOutdoor: isStageOutdoor,
        weather: isWeatherUnknown
          ? {
              ...solarPlace,
              effectiveWeather: 'clear',
              scenarioKey: 'live',
            }
          : {
              ...(weather || {}),
              effectiveWeather,
              scenarioKey,
            },
        timestampMs: clockNowMs,
        lightingPreset: normalizedLightingPreset,
        lightingIntensity: clampedLightingIntensity,
        theme: resolvedTheme,
        todOverride: isStageOutdoor ? timeOfDay : null,
      }),
    [
      resolvedBgItem.id,
      isStageOutdoor,
      isWeatherUnknown,
      solarPlace,
      weather,
      effectiveWeather,
      scenarioKey,
      clockNowMs,
      normalizedLightingPreset,
      clampedLightingIntensity,
      resolvedTheme,
      timeOfDay,
    ]
  );

  const viewerRootRef = useRef(null);
  useLayoutEffect(() => {
    const root = /** @type {HTMLElement | null} */ (viewerRootRef.current);
    const parent = root?.parentElement ?? null;
    if (!root || !parent) {
      setLookAlbumOfferSlotEl(null);
      return undefined;
    }
    const syncSlot = () => {
      const sibling = root.nextElementSibling;
      const next =
        sibling instanceof HTMLElement &&
        sibling.getAttribute('data-look-album-offer-slot') === 'true'
          ? sibling
          : null;
      setLookAlbumOfferSlotEl((prev) => (prev === next ? prev : next));
    };
    const shell = root.closest('.hig-native-shell');
    const syncGuide = () => {
      const nextVisible = shell?.getAttribute('data-first-guide-visible') === 'true';
      setFirstGuideVisible((prev) => (prev === nextVisible ? prev : nextVisible));
    };
    syncSlot();
    syncGuide();
    if (typeof MutationObserver !== 'function') {
      return undefined;
    }
    const slotObserver = new MutationObserver(syncSlot);
    slotObserver.observe(parent, { childList: true });
    let guideObserver = null;
    if (shell) {
      guideObserver = new MutationObserver(syncGuide);
      guideObserver.observe(shell, {
        attributes: true,
        attributeFilter: ['data-first-guide-visible'],
      });
    }
    return () => {
      slotObserver.disconnect();
      guideObserver?.disconnect();
    };
  }, []);
  useEffect(() => {
    const el = viewerRootRef.current;
    if (!el) return;
    el.style.setProperty('--stage-char-rim-shadow', stageLightingFrame.characterRimDropShadow);
    el.style.setProperty(
      '--stage-char-ambient-brightness',
      stageLightingFrame.characterAmbientBrightness.toFixed(3)
    );
    const hexStr = String(stageLightingFrame.fixtureHex || '#FFE5B4')
      .replace('#', '')
      .trim();
    const fullHex =
      hexStr.length === 3
        ? hexStr
            .split('')
            .map((c) => c + c)
            .join('')
        : hexStr;
    const r = Number.parseInt(fullHex.slice(0, 2), 16);
    const g = Number.parseInt(fullHex.slice(2, 4), 16);
    const b = Number.parseInt(fullHex.slice(4, 6), 16);
    const lampRgb =
      Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)
        ? `${r}, ${g}, ${b}`
        : '255, 229, 180';
    const lampPower = Math.max(
      0,
      Math.min(1, Number(stageLightingFrame.intensityPct ?? 50) / 100)
    );
    el.style.setProperty('--stage-slider-lamp-power', lampPower.toFixed(3));
    el.style.setProperty('--stage-slider-lamp-rgb', lampRgb);
  }, [
    stageLightingFrame.characterRimDropShadow,
    stageLightingFrame.characterAmbientBrightness,
    stageLightingFrame.intensityPct,
    stageLightingFrame.fixtureHex,
  ]);

  useEffect(() => {
    const el = wornSlotsDockRef.current;
    if (!el || equippedCount === 0) {
      setWornDockOverflow((prev) =>
        prev.canScrollUp || prev.canScrollDown
          ? { canScrollUp: false, canScrollDown: false }
          : prev
      );
      return undefined;
    }
    syncWornDockOverflow();
    const rafId =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(syncWornDockOverflow)
        : null;
    el.addEventListener('scroll', syncWornDockOverflow, { passive: true });
    let ro = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(syncWornDockOverflow);
      ro.observe(el);
    }
    window.addEventListener('resize', syncWornDockOverflow);
    return () => {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      el.removeEventListener('scroll', syncWornDockOverflow);
      ro?.disconnect();
      window.removeEventListener('resize', syncWornDockOverflow);
    };
  }, [equippedCount, showAngleDock, stageMode, syncWornDockOverflow]);

  const stageParallaxSpec = useMemo(
    () => getStageParallaxSpec(resolvedBgItem?.id),
    [resolvedBgItem?.id]
  );
  const [backdropParallaxReady, setBackdropParallaxReady] = useState(false);
  const stageParallaxEnabled = Boolean(
    stageParallaxSpec && !placeBackdrop?.active && embedVisible
  );
  const stageStill = useStageStill(embedVisible);
  useStageRoom(viewerRootRef);
  useStageParallaxRig({
    containerRef: viewerRootRef,
    enabled: stageParallaxEnabled && backdropParallaxReady && !stageStill,
    angleScrollDeg,
    paused: !embedVisible,
    still: stageStill,
  });

  return (
    <div
      ref={(el) => { viewerRootRef.current = el; viewerContainerRef.current = el; }}
      id={CARBON_DOM_CONTRACT.studio25dCanvasId}
      className={`studio-25d-canvas studio-2d-vton-viewer is-weather-${stageEffectiveWeather} ${isStageOutdoor ? `is-tod-${timeOfDay} is-outdoor-sky` : 'is-indoor-ivory'} ${isRainy ? 'is-weather-rain' : ''} ${isWindy ? 'is-weather-wind' : ''}`.trim()}
      data-stage-still={stageStill ? 'true' : undefined}
      data-fitting-mode={viewerMode}
      data-stage-mode={stageMode}
      data-stage-view={resolvedAiImageUrl ? 'ai-vton' : 'flatlay'}
      data-has-ai-picture-notice={showAiPictureNotice ? 'true' : 'false'}
      data-angle-dock-visible={showAngleDock ? 'true' : 'false'}
      data-has-status-capsule={hasStatusCapsuleVisible ? 'true' : 'false'}
      data-has-staged-bar={hasStagedBarVisible ? 'true' : 'false'}
      data-has-top-banner={
        isHoldingForFirstLookCountdown ||
        aiLoading ||
        hasPinnedBannerVisible ||
        isShowingSampleModel ||
        showEstimatedSizeBanner
          ? 'true'
          : 'false'
      }
      data-first-look-countdown={isHoldingForFirstLookCountdown ? 'true' : 'false'}
      data-has-bg-picker={showStageBgPickerBtn ? 'true' : 'false'}
      data-has-add-garment={onOpenAddGarment ? 'true' : 'false'}
      data-stage-bg-id={resolvedBgItem.id}
      data-stage-bg-tier={resolvedBgItem.tier}
      data-stage-outdoor={isStageOutdoor ? 'true' : 'false'}
      data-stage-lighting={isStageOutdoor ? 'outdoor-sky' : 'indoor-ivory'}
      data-optical-regime={stageLightingFrame.opticalRegime}
      data-lighting-preset={stageLightingFrame.preset}
      data-lighting-intensity={String(stageLightingFrame.intensityPct)}
      data-post-sunset={stageLightingFrame.solar.isPostSunset ? 'true' : 'false'}
      data-lookbook-overlay={canReturnToCharacter ? 'true' : undefined}
      data-post-login-reveal={postLoginRevealActive ? 'true' : undefined}
      data-front-only-degraded={frontOnlyDegraded ? 'true' : undefined}
      data-stage-theme={resolvedTheme}
      data-effective-weather={effectiveWeather}
      data-weather-scenario={scenarioKey}
      data-day-target={dayTarget}
      data-time-of-day={timeOfDay}
      data-vton-style={styleMode}
      data-equipped-count={equippedCount}
      data-vton-provider={activeProvider}
      data-vton-cached={isCachedHit ? 'true' : 'false'}
      data-vton-loading={
        (aiLoading || isHoldingForFirstLookCountdown) && !postLoginRevealActive
          ? 'true'
          : 'false'
      }
      data-vton-bg-angles-loading={progressiveBgAnglesLoading ? 'true' : 'false'}
      data-view-angle={viewAngleDeg}
      data-angle-scroll={angleScrollDeg}
      data-avatar-hash={resolvedAvatarHash}
      data-vton-handedness={activeHandedness}
      data-vton-bag-mirrored={hasEquippedBag && activeHandedness === 'left' ? 'true' : 'false'}
    >
      <div className="studio-vton-stage-viewport">
      {/* Stage Base (z-0..2): Architectural Room Stage Backdrop + Time-of-Day Sky */}
      <div aria-hidden="true" className="studio-25d-keylight" />
      <div aria-hidden="true" className="studio-25d-cyclorama-floor" />
      <FittingAtelierBackdrop
        effectiveWeather={isWeatherUnknown ? 'clear' : effectiveWeather}
        scenarioKey={scenarioKey}
        theme={resolvedTheme}
        timeOfDay={timeOfDay}
        backgroundId={resolvedBgItem.id}
        isOutdoor={isStageOutdoor}
        weather={isWeatherUnknown ? solarPlace : weather}
        weatherSurface={weatherSurface}
        clockNowMs={clockNowMs}
        lightingPreset={normalizedLightingPreset}
        lightingIntensity={clampedLightingIntensity}
        placeBackdrop={placeBackdrop}
        onParallaxActiveChange={setBackdropParallaxReady}
        heightCm={
          bodySpec?.heightCm ??
          resolvedAvatarSpec?.body?.heightCm ??
          user?.heightCm ??
          172
        }
      />

      {/* Layer 1A (z-10): Feathered Cyclorama Floor Deck + Wet Mirror Reflection (Contact AO delegated to Three.js) */}
      <StageGroundDeck
        effectiveWeather={stageEffectiveWeather}
        scenarioKey={scenarioKey}
        theme={resolvedTheme}
        modelImageUrl={resolvedAiImageUrl}
        stageMode={stageMode}
        equippedCount={equippedCount}
        mirrorX={angleSpec.mirrorX || pinnedHistoryForceMirrorX}
        zoom={zoom}
        idealBaseScale={floorPlacement.effectiveBaseScale}
        soleTransformOrigin={floorPlacement.soleTransformOrigin}
        soleStageTopPct={floorPlacement.soleStageTopPct}
        renderedContentW={floorPlacement.renderedContentW}
        renderedContentH={floorPlacement.renderedContentH}
        pan={pan}
        compareActive={effectiveCompareActive}
        compareSplitPct={compareSplitPct}
        hasArchitecturalBackdrop={true}
        isOutdoor={isStageOutdoor}
        suppressContactShadow={threeStageAvailable}
      />

      {/* Layer 1B (z-12): Hybrid Three.js Spatial Lighting, Single GLSL Silhouette Cast Shadow + Contact AO & Volumetric Weather (Lazy-loaded after first paint) */}
      {threeStageMountReady &&
        (embedVisible || !isIosSafariRuntime()) &&
        Boolean(resolvedAiImageUrl) &&
        stageMode === 'ai-vton' &&
        !canReturnToCharacter && (
          <Suspense fallback={null}>
            <StudioThreeStageLayer
              isOutdoor={isStageOutdoor}
              weatherMode={stageEffectiveWeather}
              suppressWeatherEffects={isWeatherUnknown}
              timeOfDay={timeOfDay}
              auraTier={resolvedBgItem?.tier || auraTier}
              theme={resolvedTheme}
              angleScrollDeg={angleScrollDeg}
              paused={!embedVisible}
              hasCharacter={true}
              stageBackgroundId={resolvedBgItem.id}
              weather={isWeatherUnknown ? solarPlace : weather}
              clockNowMs={clockNowMs}
              lightingPreset={normalizedLightingPreset}
              lightingIntensity={clampedLightingIntensity}
              modelImageUrl={resolvedAiImageUrl}
              soleStageTopPct={floorPlacement.soleStageTopPct}
              topRatio={floorPlacement.topRatio}
              bottomRatio={floorPlacement.bottomRatio}
              heightCm={
                bodySpec?.heightCm ??
                resolvedAvatarSpec?.body?.heightCm ??
                user?.heightCm ??
                172
              }
              mirrorX={angleSpec.mirrorX || pinnedHistoryForceMirrorX}
              stageStill={stageStill}
              onWebGlAvailabilityChange={setThreeStageAvailable}
            />
          </Suspense>
        )}

      {/* Layer 1C (z-13 behind, z-22 in front of the figure): stage weather, loaded after first paint */}
      {threeStageMountReady &&
        isStageOutdoor &&
        !isWeatherUnknown &&
        (embedVisible || !isIosSafariRuntime()) && (
          <Suspense fallback={null}>
            <StageWeatherLayer
              weatherMode={stageEffectiveWeather}
              weather={weather}
              weatherSurface={weatherSurface}
              isOutdoor={isStageOutdoor}
              backgroundId={resolvedBgItem.id}
              hasPlaceBackdrop={Boolean(placeBackdrop?.active)}
              timeOfDay={timeOfDay}
              theme={resolvedTheme}
              soleStageTopPct={floorPlacement.soleStageTopPct}
              modelImageUrl={resolvedAiImageUrl}
              mirrorX={angleSpec.mirrorX || pinnedHistoryForceMirrorX}
              showFigure={
                Boolean(resolvedAiImageUrl) && stageMode === 'ai-vton' && !canReturnToCharacter
              }
              paused={!embedVisible}
              still={stageStill}
              layoutKey={`${backdropParallaxReady}|${floorPlacement.renderedContentW}|${floorPlacement.renderedContentH}|${placeBackdrop?.imageUrl || ''}|${stageLightingFrame.backdropBrightness}`}
              onAvailabilityChange={setStageWeatherAvailable}
            />
          </Suspense>
        )}

      {/* Top Status Pill:
          1) Initial recommended flat-lay First-Look reverse countdown (auto pre-gen notice; touch any garment to cancel)
          2) Active 0° front synthesis status
          3) Subtle progressive side/back readiness indicator once 0° front is revealed */}
      {isHoldingForFirstLookCountdown && !postLoginRevealActive ? (
        <>
          <div aria-hidden="true" className="studio-vton-progress-track">
            <div
              className="studio-vton-progress-fill is-countdown"
              style={{
                width: `${Math.max(
                  0,
                  Math.min(100, (firstLookRemainingMs / FIRST_LOOK_DELAY_MS) * 100)
                )}%`,
              }}
            />
          </div>
          <div
            className="studio-vton-step-status is-first-look-countdown tabular-nums"
            data-vton-first-look-pill="true"
            data-first-look-remaining-ms={firstLookRemainingMs}
            role="status"
            aria-live="polite"
          >
            <span className="studio-vton-step-label">
              {isEn
                ? "We'll generate this look unless you change items"
                : '옷을 변경하지 않으면 이 코디로 모델을 생성해 드려요'}
            </span>
            <span
              className="studio-vton-countdown-badge tabular-nums"
              data-first-look-countdown-sec="true"
            >
              {formatFirstLookCountdownSec(firstLookRemainingMs, resolvedLang)}
            </span>
          </div>
        </>
      ) : (() => {
        const vtonProgress = computeVtonStageProgress({
          aiLoading: Boolean(aiLoading && showStageVtonProgress),
          progressiveBgAnglesLoading: Boolean(progressiveBgAnglesLoading && showStageVtonProgress),
          isRepairingAngle: Boolean(isRepairingAngle && showStageVtonProgress),
          singleShot360: initialVtonStrategy.singleShot360,
          readyAnglesCount: readyTurnaroundCount,
          totalAnglesCount: TURNAROUND_ANGLES.length,
          elapsedMs: vtonProgressElapsedMs,
          activeAngleDeg: canonicalSliceAngle,
          equippedCount,
          lang: resolvedLang,
        });
        if (!vtonProgress.visible) return null;
        return (
          <>
            <div aria-hidden="true" className="studio-vton-progress-track">
              <div
                className="studio-vton-progress-fill is-determinate"
                style={{ width: `${vtonProgress.progressPct}%` }}
              />
            </div>
            <div
              className={`studio-vton-step-status is-with-bar tabular-nums ${
                vtonProgress.phase === 'turnaround_streaming' ? 'is-bg-angles' : ''
              }`.trim()}
              data-vton-loading-steps="true"
              data-vton-progress-phase={vtonProgress.phase}
              data-vton-progress-pct={vtonProgress.progressPct}
              data-vton-progress-slow={vtonProgress.isSlow ? 'true' : undefined}
              role="status"
              aria-live="polite"
            >
              <div className="studio-vton-step-top-row">
                <span className="studio-vton-step-badge">{vtonProgress.badge}</span>
                <span className="studio-vton-step-label">{vtonProgress.label}</span>
                <span className="studio-vton-step-pct tabular-nums">
                  {vtonProgress.progressPct}%
                </span>
              </div>
              <div
                className="studio-vton-pill-bar-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={vtonProgress.progressPct}
                aria-label={vtonProgress.label}
              >
                <div
                  className="studio-vton-pill-bar-fill"
                  style={{ width: `${vtonProgress.progressPct}%` }}
                />
              </div>
              {vtonProgress.hint ? (
                <span className="studio-vton-step-hint tabular-nums" data-vton-progress-hint="true">
                  {vtonProgress.hint}
                </span>
              ) : null}
            </div>
          </>
        );
      })()}

      {/* Layer 4 (z-55+): 3-Zone Dynamic Top HUD — Left [BG + Icon Controls] | Center [Dynamic Island Weather] | Right [Look 1/2 + 1·2·3 + Wardrobe] */}
      <div
        className={`studio-stage-top-hud ${weatherPopupOpen ? 'is-weather-island-open' : ''}`.trim()}
      >
        <div className="studio-hud-left-slot">
          {showStageBgPickerBtn && (
            <button
              type="button"
              data-stage-bg-picker-btn="true"
              data-stage-bg-tier={resolvedBgItem.tier}
              className={`studio-stage-bg-picker-btn tabular-nums is-tier-${tierToCssSlug(resolvedBgItem.tier)} ${
                activeHudTouchId === 'bg-picker' ? 'is-interacting' : ''
              }`.trim()}
              aria-label={
                placeBackdrop?.active
                  ? isEn
                    ? `Google Maps backdrop (${placeBackdrop.placeName || 'Place'} · Blur ${placeBackdrop.blurPx}px)`
                    : `실제 장소 배경 (${placeBackdrop.placeName || '장소'} · 블러 ${placeBackdrop.blurPx}px)`
                  : isEn
                    ? `Select stage background (${resolvedBgItem.tier} · ${resolvedBgItem.nameEn})`
                    : `배경 선택 (${resolvedBgItem.tier}등급 · ${resolvedBgItem.nameKo})`
              }
              title={
                placeBackdrop?.active
                  ? isEn
                    ? `Google Maps Backdrop · ${placeBackdrop.placeName || 'Place'} (Blur ${placeBackdrop.blurPx}px)`
                    : `실제 장소 배경 · ${placeBackdrop.placeName || '장소'} (블러 ${placeBackdrop.blurPx}px)`
                  : isEn
                    ? `Stage Backdrop: ${resolvedBgItem.tier} · ${resolvedBgItem.nameEn}`
                    : `배경 선택 · ${resolvedBgItem.tier}등급 ${resolvedBgItem.nameKo}`
              }
              onPointerDown={(e) => {
                e.stopPropagation();
                handleHudTouchStart('bg-picker');
              }}
              onPointerUp={handleHudTouchEnd}
              onPointerCancel={handleHudTouchEnd}
              onPointerLeave={handleHudTouchEnd}
              onClick={(e) => {
                e.stopPropagation();
                setHistoryOpen(false);
                setDensityMenuOpen(false);
                setRationaleOpen(false);
                onOpenBackgroundPicker?.();
              }}
            >
              <span className="studio-vton-history-icon-wrap">
                {placeBackdrop?.active ? (
                  <MapIcon size={16} strokeWidth={2.05} aria-hidden="true" />
                ) : (
                  <Layers size={15} strokeWidth={2.05} aria-hidden="true" />
                )}
              </span>
            </button>
          )}

          {hasStagedBarVisible && (
            <div
              className="studio-vton-staged-bar is-top-icon-bar"
              data-vton-staged-bar="true"
              role="region"
              aria-label={isEn ? 'AI Try-On generation controls' : 'AI 피팅 생성 제어'}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                data-vton-generate-btn="true"
                className={`studio-vton-generate-cta-btn is-icon-only ${
                  activeHudTouchId === 'staged-gen' ? 'is-interacting' : ''
                }`.trim()}
                aria-label={isEn ? 'Generate AI Try-On' : '이 코디 AI 피팅 생성'}
                title={isEn ? 'Generate AI Try-On' : '이 코디 AI 피팅 생성'}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  handleHudTouchStart('staged-gen');
                }}
                onPointerUp={handleHudTouchEnd}
                onPointerCancel={handleHudTouchEnd}
                onPointerLeave={handleHudTouchEnd}
                onClick={handleApproveStagedSynthesis}
              >
                <Sparkles size={13} strokeWidth={2.15} aria-hidden="true" />
              </button>
              {topTuckEligible && (() => {
                const stagedTuckMeta = getTopTuckOptionMeta(effectiveTopTuckMode);
                const stagedTuckLabel =
                  effectiveTopTuckMode === 'auto'
                    ? isEn
                      ? 'Tuck'
                      : '넣입·빼입'
                    : isEn
                      ? stagedTuckMeta.shortEn
                      : stagedTuckMeta.shortKo;
                return (
                  <button
                    type="button"
                    data-vton-staged-tuck-btn="true"
                    aria-haspopup="dialog"
                    aria-expanded={styleOptionsModalOpen}
                    aria-label={
                      isEn
                        ? `${stagedTuckLabel} · Choose top hem styling`
                        : `${stagedTuckLabel} · 상의 연출 선택`
                    }
                    title={
                      isEn
                        ? `${stagedTuckLabel} · Choose top hem styling`
                        : `${stagedTuckLabel} · 상의 연출 선택`
                    }
                    className={`studio-vton-autogen-btn is-icon-only ${
                      effectiveTopTuckMode !== 'auto' ? 'is-active' : ''
                    } ${activeHudTouchId === 'staged-tuck' ? 'is-interacting' : ''}`.trim()}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      handleHudTouchStart('staged-tuck');
                    }}
                    onPointerUp={handleHudTouchEnd}
                    onPointerCancel={handleHudTouchEnd}
                    onPointerLeave={handleHudTouchEnd}
                    onClick={handleOpenStyleOptionsModal}
                  >
                    <Shirt size={12} strokeWidth={2.1} aria-hidden="true" />
                  </button>
                );
              })()}
              <button
                type="button"
                data-vton-autogen-toggle="true"
                aria-pressed={autoGenEnabled}
                aria-label={
                  isEn
                    ? `Auto Try-On ${autoGenEnabled ? 'ON' : 'OFF'}`
                    : `자동 입히기 ${autoGenEnabled ? '켬' : '끔'}`
                }
                title={
                  isEn
                    ? `Auto Try-On ${autoGenEnabled ? 'ON' : 'OFF'} · Toggle automatic AI fitting`
                    : `자동 입히기 ${autoGenEnabled ? '켬' : '끔'} · 옷 변경 시 자동 AI 피팅`
                }
                className={`studio-vton-autogen-btn is-icon-only ${autoGenEnabled ? 'is-active' : ''} ${
                  activeHudTouchId === 'staged-autogen' ? 'is-interacting' : ''
                }`.trim()}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  handleHudTouchStart('staged-autogen');
                }}
                onPointerUp={handleHudTouchEnd}
                onPointerCancel={handleHudTouchEnd}
                onPointerLeave={handleHudTouchEnd}
                onClick={handleToggleAutoGen}
              >
                <Zap size={12} strokeWidth={2.1} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        <div className="atelier-stage-brand-cluster">
          <button
            ref={weatherCapsuleElRef}
            type="button"
            className={`atelier-weather-capsule is-top-center is-dynamic-island tabular-nums ${
              weatherPopupOpen ? 'is-open' : ''
            }`.trim()}
            data-atelier-weather-capsule="true"
            data-weather-glass="true"
            data-weather-glass-radius="999"
            data-weather-stage-badge={isWeatherUnknown ? weatherReading : effectiveWeather}
            data-weather-island-expanded={weatherPopupOpen ? 'true' : 'false'}
            data-weather-press-state="idle"
            aria-haspopup="dialog"
            aria-expanded={Boolean(weatherPopupOpen)}
            aria-controls={CARBON_DOM_CONTRACT.weatherRecommendPanelId}
            aria-label={
              isWeatherUnknown
                ? isEn
                  ? `${resolvedLocationLabel} –, ${capsuleStatusWord}. Hold or tap to open weather and outfit settings`
                  : `${resolvedLocationLabel} –, ${capsuleStatusWord}. 꾹 누르거나 탭해 날씨와 코디 설정 열기`
                : isEn
                  ? `${resolvedLocationLabel} ${capsuleTempC !== null ? `${capsuleTempC}°C` : '–'}, ${weatherBadgeMeta.weatherLabel}. Hold or tap to open weather and outfit settings`
                  : `${resolvedLocationLabel} ${capsuleTempC !== null ? `${capsuleTempC}°C` : '–'}, ${weatherBadgeMeta.weatherLabel}. 꾹 누르거나 탭해 날씨와 코디 설정 열기`
            }
            title={
              isEn
                ? 'Hold or tap to expand weather & look settings'
                : '꾹 누르거나 탭해 날씨와 코디 설정 펼치기'
            }
            onPointerDown={handleWeatherCapsulePointerDown}
            onPointerMove={handleWeatherCapsulePointerMove}
            onPointerUp={handleWeatherCapsulePointerEnd}
            onPointerCancel={handleWeatherCapsulePointerEnd}
            onPointerLeave={handleWeatherCapsulePointerEnd}
            onContextMenu={(e) => e.preventDefault()}
            onClick={handleWeatherCapsuleClick}
          >
            <WeatherGlassDecorator compact hideParticles />
            <span className="atelier-weather-capsule-icon" aria-hidden="true">
              {renderWeatherCapsuleIcon(effectiveWeather, scenarioKey, weatherReading)}
            </span>
            <strong className="atelier-weather-capsule-temp">
              <span className="atelier-weather-capsule-place">{compactIslandLocationLabel}</span>
              <span className="atelier-weather-capsule-sep" aria-hidden="true"> · </span>
              <span className="atelier-weather-capsule-deg">
                {!isWeatherUnknown && capsuleTempC !== null ? `${capsuleTempC}°C` : '–'}
              </span>
            </strong>
            {isWeatherUnknown && (
              <span
                className={`atelier-weather-capsule-status${weatherReading === 'unavailable' ? ' is-unavailable' : ''}`}
              >
                {capsuleStatusWord}
              </span>
            )}
            <span className="atelier-weather-capsule-action-cue" aria-hidden="true">
              <SlidersHorizontal size={10} strokeWidth={2.2} />
              <ChevronDown
                size={10}
                className={`atelier-weather-capsule-chevron ${weatherPopupOpen ? 'is-open' : ''}`}
              />
            </span>
            <span className="sr-only" data-weather-capsule-datetime="true">
              {isWeatherUnknown
                ? capsuleStatusWord
                : `${weatherCapsuleDateTimeLabel} · ${weatherBadgeMeta.tempText} · ${capsuleStatusWord}`}
            </span>
          </button>
          {weatherHintEligible && (
              <div
                ref={weatherHintElRef}
                className="atelier-weather-capsule-hint"
                data-weather-discover-hint={weatherHintBlocked ? 'false' : 'true'}
                aria-hidden="true"
                style={weatherHintBlocked ? { visibility: 'hidden', pointerEvents: 'none' } : undefined}
              >
                <span className="atelier-weather-capsule-hint-dot" />
                <span>
                  {isEn
                    ? 'Hold or tap for weather & looks'
                    : '꾹 누르거나 탭해 날씨와 코디 열기'}
                </span>
              </div>
            )}
        </div>

        <div className="studio-vton-hud-right">
          {stageLookRecommendations.length > 0 && onSelectLookVariant && (
            <div
              className="studio-stage-look-switcher tabular-nums"
              data-stage-look-switcher="true"
              role="group"
              aria-label={
                isEn
                  ? 'Switch AI Look and options 1, 2, 3'
                  : 'AI 코디 Look 전환 및 1·2·3 해설'
              }
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Desktop / Foldable (>= 600px): explicit Look 1 & Look 2 tabs */}
              <div className="studio-stage-look-tabs-pair">
                {stageLookRecommendations.map((rec, lIdx) => {
                  const isLookActive = resolvedActiveStageLookIdx === lIdx;
                  return (
                    <button
                      key={rec.id || `stage-look-${lIdx}`}
                      type="button"
                      className={`studio-stage-look-tab-btn ${isLookActive ? 'is-active' : ''}`}
                      data-stage-look-tab={String(lIdx + 1)}
                      aria-pressed={isLookActive}
                      aria-label={`Look ${lIdx + 1}`}
                      title={`Look ${lIdx + 1}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        const nextVarIdx = isStagePremiumUser
                          ? selectedVariantByLook?.[lIdx] ?? 0
                          : 0;
                        onSelectLookVariant(lIdx, nextVarIdx, { openExplanation: false });
                      }}
                    >
                      L{lIdx + 1}
                    </button>
                  );
                })}
              </div>

              {/* Compact Mobile (< 600px): 1-tap L1 <-> L2 toggle so center Dynamic Island stays dead-center */}
              {stageLookRecommendations.length > 1 ? (
                <button
                  type="button"
                  className="studio-stage-look-toggle-btn"
                  data-stage-look-toggle="true"
                  aria-label={
                    isEn
                      ? `Look ${resolvedActiveStageLookIdx + 1} · Tap to switch to Look ${resolvedActiveStageLookIdx === 0 ? 2 : 1}`
                      : `Look ${resolvedActiveStageLookIdx + 1} · 탭해서 Look ${resolvedActiveStageLookIdx === 0 ? 2 : 1}로 전환`
                  }
                  title={`Look ${resolvedActiveStageLookIdx + 1} ↔ Look ${resolvedActiveStageLookIdx === 0 ? 2 : 1}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    const nextLookIdx = resolvedActiveStageLookIdx === 0 ? 1 : 0;
                    const nextVarIdx = isStagePremiumUser
                      ? selectedVariantByLook?.[nextLookIdx] ?? 0
                      : 0;
                    onSelectLookVariant(nextLookIdx, nextVarIdx, { openExplanation: false });
                  }}
                >
                  L{resolvedActiveStageLookIdx + 1}
                </button>
              ) : (
                <span className="studio-stage-look-toggle-btn is-static">L1</span>
              )}

              <span className="studio-stage-look-divider" aria-hidden="true" />

              {[0, 1, 2].map((vIdx) => {
                const isVariantLocked = vIdx > 0 && !isStagePremiumUser;
                const isVariantUnavailable =
                  !isVariantLocked &&
                  vIdx > 0 &&
                  activeStageRec?.variants?.[vIdx]?.available === false;
                const isVariantSelected = !isVariantLocked && activeStageVariantIdx === vIdx;
                const isVariantEdited = isVariantSelected && isActiveVariantCustomEdited;
                return (
                  <button
                    key={`stage-var-${vIdx}`}
                    type="button"
                    className={`studio-stage-variant-btn ${isVariantSelected ? 'is-active' : ''} ${
                      isVariantLocked ? 'is-locked' : ''
                    } ${isVariantUnavailable ? 'is-unavailable' : ''} ${
                      isVariantEdited ? 'is-edited' : ''
                    }`.trim()}
                    data-stage-look-variant-btn={String(vIdx + 1)}
                    data-look-variant-locked={isVariantLocked ? 'true' : 'false'}
                    data-variant-edited={isVariantEdited ? 'true' : 'false'}
                    aria-pressed={isVariantSelected}
                    aria-label={
                      isVariantLocked
                        ? isEn
                          ? `Look ${resolvedActiveStageLookIdx + 1} option ${vIdx + 1} (Upgrade to Premium)`
                          : `Look ${resolvedActiveStageLookIdx + 1}의 ${vIdx + 1}번 코디 (프리미엄 업그레이드)`
                        : isVariantEdited
                          ? isEn
                            ? `View notes for your edited outfit (based on #${vIdx + 1})`
                            : `직접 편집한 코디 이유 보기 (${vIdx + 1}번 기반)`
                          : isEn
                            ? `Apply Look ${resolvedActiveStageLookIdx + 1} option ${vIdx + 1} and view notes`
                            : `Look ${resolvedActiveStageLookIdx + 1}의 ${vIdx + 1}번 코디 적용 및 이유 보기`
                    }
                    title={
                      isVariantLocked
                        ? isEn
                          ? `Option ${vIdx + 1} · Premium`
                          : `${vIdx + 1}번 코디 · 프리미엄`
                        : isVariantEdited
                          ? isEn
                            ? `Edited (#${vIdx + 1}) · Tap for notes & restore`
                            : `직접 편집됨 (${vIdx + 1}번) · 눌러서 해설 보기`
                          : isEn
                            ? `Option ${vIdx + 1} · Tap for outfit notes`
                            : `${vIdx + 1}번 코디 · 눌러서 해설 보기`
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectLookVariant(resolvedActiveStageLookIdx, vIdx, {
                        openExplanation: true,
                      });
                    }}
                  >
                    <span>{vIdx + 1}</span>
                    {isVariantLocked && (
                      <Lock
                        size={7}
                        strokeWidth={2.5}
                        className="studio-stage-variant-lock"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {onOpenMobileDrawer && (
            <button
              type="button"
              data-mobile-wardrobe-trigger="true"
              aria-haspopup="dialog"
              aria-expanded={Boolean(mobileDrawerOpen)}
              aria-controls="outfit-mobile-wardrobe-sheet"
              aria-label={isEn ? 'Open Wardrobe Drawer' : '옷장 서랍 열기'}
              title={isEn ? 'Open Wardrobe Drawer' : '옷장 서랍 열기'}
              className={`studio-top-wardrobe-drawer-btn ${
                mobileDrawerOpen ? 'is-active' : ''
              } ${activeHudTouchId === 'mobile-drawer-hud' ? 'is-interacting' : ''}`.trim()}
              onPointerDown={(e) => {
                e.stopPropagation();
                handleHudTouchStart('mobile-drawer-hud');
              }}
              onPointerUp={handleHudTouchEnd}
              onPointerCancel={handleHudTouchEnd}
              onPointerLeave={handleHudTouchEnd}
              onClick={(e) => {
                e.stopPropagation();
                setHistoryOpen(false);
                setDensityMenuOpen(false);
                setRationaleOpen(false);
                onOpenMobileDrawer?.();
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="3" width="18" height="18" rx="3" />
                <line x1="12" y1="3" x2="12" y2="21" />
                <line x1="8.5" y1="10.5" x2="8.5" y2="13.5" />
                <line x1="15.5" y1="10.5" x2="15.5" y2="13.5" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Upper-Left Vertical Icon Stack: Original -> Map Spot Adjuster -> Fix -> Top Tuck Style */}
      {(showOriginalImageLink ||
        (placeBackdrop?.active && typeof onTogglePlaceMapAdjuster === 'function') ||
        (topTuckEligible &&
          !postLoginRevealActive &&
          !hasStagedBarVisible &&
          !hasPinnedBannerVisible)) && (
        <div
          className="studio-top-left-vton-utility-stack"
          data-top-left-vton-utility="true"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {showOriginalImageLink && (
            <a
              href="#vton-original-image"
              role="button"
              data-vton-original-link="true"
              data-has-raw-sheet={hasRawOriginalSheet ? 'true' : 'false'}
              aria-haspopup="dialog"
              aria-expanded={effectiveOriginalModalOpen}
              aria-label={
                isEn
                  ? 'View Nano Banana original generated image'
                  : '원본 이미지 보기'
              }
              title={
                hasRawOriginalSheet
                  ? isEn
                    ? 'View original 8-angle turnaround sheet'
                    : '원본 시트 보기'
                  : isEn
                    ? 'View original image'
                    : '원본 보기'
              }
              className={`studio-vton-original-link ${
                activeHudTouchId === 'original-link' ? 'is-interacting' : ''
              }`.trim()}
              onPointerDown={(e) => {
                e.stopPropagation();
                handleHudTouchStart('original-link');
              }}
              onPointerUp={handleHudTouchEnd}
              onPointerCancel={handleHudTouchEnd}
              onPointerLeave={handleHudTouchEnd}
              onClick={handleOpenOriginalImage}
            >
              <ImageIcon size={16} strokeWidth={2.05} aria-hidden="true" />
            </a>
          )}

          {placeBackdrop?.active && typeof onTogglePlaceMapAdjuster === 'function' && (
            <button
              type="button"
              className={`studio-stage-map-toggle-btn ${
                placeMapAdjusterOpen ? 'is-active' : ''
              }`.trim()}
              data-stage-map-adjuster-toggle="true"
              aria-pressed={placeMapAdjusterOpen}
              aria-label={
                isEn ? 'Adjust standing location on Google Map' : '구글 맵 위치 조절'
              }
              title={
                isEn
                  ? 'Adjust standing location on Google Map'
                  : '위치 조절'
              }
              onClick={(e) => {
                e.stopPropagation();
                triggerHaptic('selection');
                onTogglePlaceMapAdjuster();
              }}
            >
              <MapPin size={16} strokeWidth={2.1} aria-hidden="true" />
            </button>
          )}

          {showOriginalImageLink && (
            <button
              type="button"
              data-vton-fix-trigger="true"
              aria-haspopup="dialog"
              aria-expanded={fixModalOpen}
              aria-describedby={isShowingPinnedHistory ? 'studio-vton-fix-disabled-reason' : undefined}
              aria-label={
                isShowingPinnedHistory
                  ? pinnedFixDisabledReason
                  : isEn
                    ? 'Fix generated fitting image'
                    : '생성 이미지 교정'
              }
              title={
                isShowingPinnedHistory
                  ? pinnedFixDisabledReason
                  : isEn
                    ? 'Fix generated fitting image'
                    : '이미지 교정'
              }
              className={`studio-vton-original-link studio-vton-fix-btn ${
                isRepairingAngle ? 'is-busy' : ''
              }`.trim()}
              disabled={aiLoading || isRepairingAngle || isShowingPinnedHistory}
              onClick={handleOpenFixModal}
            >
              <Wrench size={15} strokeWidth={2.05} aria-hidden="true" />
            </button>
          )}

          {topTuckEligible &&
            !postLoginRevealActive &&
            !hasStagedBarVisible &&
            !hasPinnedBannerVisible && (() => {
            const activeTuckMeta = getTopTuckOptionMeta(effectiveTopTuckMode);
            const visibleChipText =
              effectiveTopTuckMode === 'auto'
                ? isEn
                  ? 'Tuck'
                  : '넣입·빼입'
                : isEn
                  ? activeTuckMeta.shortEn
                  : activeTuckMeta.shortKo;
            const tuckLabel = isEn
              ? `${visibleChipText} · Top hem styling (Current: ${activeTuckMeta.labelEn})`
              : `${visibleChipText} · 상의 연출 설정 (현재: ${activeTuckMeta.labelKo})`;
            return (
              <button
                type="button"
                data-vton-style-options-trigger="true"
                data-top-tuck-mode={effectiveTopTuckMode}
                aria-haspopup="dialog"
                aria-expanded={styleOptionsModalOpen}
                aria-label={tuckLabel}
                title={tuckLabel}
                className={`studio-vton-original-link studio-vton-style-options-btn ${
                  effectiveTopTuckMode !== 'auto' ? 'is-active' : ''
                }`.trim()}
                disabled={aiLoading || isRepairingAngle}
                onClick={handleOpenStyleOptionsModal}
              >
                <Shirt size={14} strokeWidth={2.05} aria-hidden="true" />
                <span className="studio-vton-style-options-label">{visibleChipText}</span>
                {effectiveTopTuckMode !== 'auto' && (
                  <span className="studio-vton-style-options-dot" aria-hidden="true" />
                )}
              </button>
            );
          })()}
        </div>
      )}

      {/* Transient Non-Interactive 360° Swipe Angle Feedback Pill (fades out automatically) */}
      {swipeHudBadgeVisible && (
        <div
          className="studio-swipe-angle-feedback tabular-nums"
          data-swipe-angle-feedback={viewAngleDeg}
          aria-hidden="true"
        >
          <span>{isEn ? angleSpec.fullEn : angleSpec.fullKo}</span>
        </div>
      )}

      {/* Layer 1 (z-10 Floor Contact Shadow) + Layer 2 (z-20 RGBA Transparent Model / Unfolded Flat-Lay Board) */}
      <EditorialFlatLayBoard
        slots={slots}
        layers={layers}
        activeSlotKey={activeSlotKey}
        onSelectSlot={handleSelectFlatLaySlot}
        onUnequipSlot={onUnequipSlot ? handleFlatLayUnequipSlot : undefined}
        stageMode={stageMode}
        styleMode={styleMode}
        aiImageUrl={resolvedAiImageUrl}
        aiLoading={(aiLoading || isHoldingForFirstLookCountdown) && !postLoginRevealActive}
        effectiveWeather={effectiveWeather}
        theme={resolvedTheme}
        skinToneHex={
          skinProfile?.skinToneHex ||
          resolvedAvatarSpec?.appearance?.skinToneHex ||
          '#DFBA9B'
        }
        personalColor={
          skinProfile?.personalColor ||
          resolvedAvatarSpec?.appearance?.personalColor ||
          'autumn_warm'
        }
        skinProfile={skinProfile}
        bodySpec={bodySpec}
        user={user}
        avatarSpec={resolvedAvatarSpec}
        avatarConfigHash={resolvedAvatarHash}
        personReferenceUrl={activeFacePhotoUrl}
        viewAngleDeg={viewAngleDeg}
        angleSlices={resolvedAngleSlices}
        continuousAngleDeg={angleScrollDeg}
        isAngleScrubbing={isScrubbingScroll}
        scrollResidualYawDeg={scrollResidualYawDeg}
        forceMirrorX={pinnedHistoryForceMirrorX}
        onSwipeRotate={frontOnlyDegraded ? undefined : handleSwipeRotate}
        onTapCharacter={handleTapCharacter}
        onCloseFlatLay={handleCloseFlatLay}
        canReturnToCharacter={canReturnToCharacter}
        compareActive={effectiveCompareActive}
        compareSplitPct={compareSplitPct}
        onCompareSplitChange={setCompareSplitPct}
        zoom={1}
        pan={pan}
        onFloorPlacementChange={handleFloorPlacementChange}
        threeStageAvailable={threeStageAvailable}
        stageLightingFrame={stageLightingFrame}
        auraTier={auraTier}
        angularVelocityDegPerSec={angularVelocityDegPerSec}
        postLoginRevealActive={postLoginRevealActive}
        postLoginProgress={postLoginProgress}
        onUserInteractFlatLay={handleUserInteractFlatLay}
        saggingFit={Boolean(saggingFit)}
        stageStill={stageStill}
        pictureBodyEstimated={activePictureBodyEstimated}
        legacyMode={viewerMode}
        lang={resolvedLang}
        outfitSaveBar={outfitSaveBar}
      />

      {/* Layer 2B (z-24): S / S+ Nano Banana 3 Z-Sandwiched Foreground Framing Plane (strictly above avatar, below HUD) */}
      {stageParallaxSpec?.tierLevel === '4-plane-cinema' && (
        <StageParallaxForegroundPlane
          backgroundId={resolvedBgItem.id}
          heightCm={
            bodySpec?.heightCm ??
            resolvedAvatarSpec?.body?.heightCm ??
            user?.heightCm ??
            172
          }
          isOutdoor={isStageOutdoor}
          isNeonScene={Boolean(stageLightingFrame.isNeonScene || resolvedBgItem.lightingRig?.isNeonScene)}
          theme={resolvedTheme}
          timeOfDay={timeOfDay}
          active={Boolean(
            stageParallaxEnabled &&
              backdropParallaxReady &&
              stageMode === 'ai-vton' &&
              !canReturnToCharacter &&
              !effectiveCompareActive
          )}
          backdropBrightness={stageLightingFrame.backdropBrightness}
          backdropSaturate={stageLightingFrame.backdropSaturate}
          backdropTintRgba={stageLightingFrame.backdropTintRgba}
        />
      )}

      {/* Layer 3 (z-30): 2D foreground weather overlay — only when the WebGL weather layer cannot draw */}
      {shouldRenderWeatherOverlay({ canReturnToCharacter: Boolean(canReturnToCharacter), stageWeatherAvailable }) && (
        <WeatherCanvasOverlay
          weather={stageEffectiveWeather}
          isDark={resolvedTheme === 'dark'}
          timeOfDay={timeOfDay}
          umbrellaCollisionEnabled={Boolean(slots?.acc_umbrella)}
          isIndoorStage={!isStageOutdoor}
          stageStill={stageStill}
        />
      )}

      {/* Click-outside dismiss scrim for open stage HUD popovers */}
      {(historyOpen || densityMenuOpen || rationaleOpen) && (
        <div
          aria-hidden="true"
          data-vton-popover-backdrop="true"
          className="studio-popover-dismiss-scrim"
          onClick={(e) => {
            e.stopPropagation();
            setHistoryOpen(false);
            setDensityMenuOpen(false);
            setRationaleOpen(false);
          }}
        />
      )}

      {/* Pinned History Banner when viewing a past generated outfit different from current wardrobe slots */}
      {hasPinnedBannerVisible && (
          <div
            className="studio-vton-pinned-banner"
            data-vton-pinned-banner="true"
            onClick={(e) => e.stopPropagation()}
          >
            <History size={12} />
            <span className="studio-vton-pinned-label">
              {isEn
                ? `Saved fit: ${pinnedHistoryItem.outfitLabel}`
                : `보관함 피팅: ${pinnedHistoryItem.outfitLabel}`}
            </span>
            {activePictureBodyEstimated === true && (
              <span
                className="studio-vton-pinned-label"
                data-vton-pinned-estimated="true"
              >
                {tx(resolvedLang, '추정', 'estimated')}
              </span>
            )}
            <span
              id="studio-vton-fix-disabled-reason"
              className="studio-vton-pinned-label"
              data-vton-fix-disabled-reason="true"
            >
              {pinnedFixDisabledReason}
            </span>
            <button
              type="button"
              data-vton-unpin-btn="true"
              className="studio-vton-toast-action"
              onClick={(e) => {
                e.stopPropagation();
                setPinnedHistoryItem(null);
                setHistoryOverrideStyle(null);
              }}
            >
              <span>{isEn ? 'Current Outfit' : '현재 코디 보기'}</span>
            </button>
          </div>
        )}

      {isShowingSampleModel &&
        !hasPinnedBannerVisible &&
        !effectiveCompareActive &&
        !historyOpen && (
          <div
            className="studio-vton-pinned-banner"
            data-vton-sample-banner="true"
            role="status"
            aria-live="polite"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="studio-vton-pinned-label">
              {tx(
                resolvedLang,
                '샘플 모델 사진이에요. 내 옷이 아니에요.',
                'This is a sample model photo. It is not your clothes.'
              )}
            </span>
          </div>
        )}

      {showEstimatedSizeBanner && (
          <button
            type="button"
            className="studio-vton-pinned-banner"
            data-vton-estimated-size-banner="true"
            style={{ appearance: 'none', cursor: 'pointer', font: 'inherit', textAlign: 'center' }}
            title={tx(resolvedLang, '체형 설정 열기', 'Open size settings')}
            onClick={(e) => {
              e.stopPropagation();
              if (typeof _legacyOpenBodyModal === 'function') {
                _legacyOpenBodyModal();
              } else {
                _legacyOpenSkinToneModal?.('body');
              }
            }}
          >
            <span
              className="studio-vton-pinned-label"
              style={{ maxWidth: 'min(260px, calc(100vw - 56px))' }}
            >
              {tx(
                resolvedLang,
                '평균 키와 몸무게로 그린 추정 그림이에요',
                'Drawn with average height and weight (estimated)'
              )}
            </span>
          </button>
        )}

      {/* Slim Studio Status Capsule (bottom HUD rail) — calm, single-line, one primary inline action.
          Replaces the former red-dot alert box so AI model fitting reads as a studio feature. */}
      {!effectiveCompareActive &&
        !historyOpen &&
        statusCapsuleSpec &&
        (equippedCount > 0 || statusToast.reason === 'empty_outfit') && (
          <div
            className={`studio-vton-status-toast studio-status-capsule ${showAngleDock ? 'is-above-angle-dock' : ''}`}
            data-vton-status-toast="true"
            data-studio-status-capsule="true"
            data-toast-reason={statusToast.reason}
            title={statusToast.reason}
            role="status"
            aria-live="polite"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            <span className="studio-status-capsule-dot" aria-hidden="true" />
            <span className="studio-vton-toast-text">
              {(() => {
                const quotaNote = isDemoAccount
                  ? ''
                  : vtonQuotaNotice(statusToast.quotaPayload, resolvedLang);
                return quotaNote
                  ? `${statusCapsuleSpec.message} ${quotaNote}`
                  : statusCapsuleSpec.message;
              })()}
            </span>
            {statusCapsuleSpec.action === 'activate' && (
              <button
                type="button"
                data-vton-open-key-btn="true"
                className="studio-status-capsule-cta"
                onClick={handleRetryAiSynthesis}
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>{isEn ? 'Try again' : '다시 입혀보기'}</span>
              </button>
            )}
            {statusCapsuleSpec.action === 'retry' && (
              <button
                type="button"
                data-vton-retry-btn="true"
                className="studio-status-capsule-cta"
                onClick={handleRetryAiSynthesis}
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>{statusCapsuleSpec.actionLabel}</span>
              </button>
            )}
            {statusCapsuleSpec.offerSample && (
              <button
                type="button"
                data-vton-demo-btn="true"
                className="studio-status-capsule-quiet"
                aria-label={isEn ? 'Preview a sample AI model fitting' : '샘플 AI 모델 피팅 미리 보기'}
                onClick={handleEnableDemoShowcase}
              >
                <span>{isEn ? 'Sample' : '샘플로 보기'}</span>
              </button>
            )}
            <button
              type="button"
              data-vton-dismiss-toast="true"
              className="studio-vton-toast-dismiss"
              aria-label={isEn ? 'Dismiss notice' : '안내 닫기'}
              onClick={(e) => {
                e.stopPropagation();
                setStatusToast(null);
              }}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}

      {/* Persistent IndexedDB AI Fitting History Drawer / Popover (Top-Right anchored, 0ms / 0-credit reuse) */}
      {!sampleFlatLayOnly && historyOpen && (
        <div
          className="studio-vton-history-popover"
          data-vton-history-popover="true"
          role="dialog"
          aria-modal="false"
          aria-label={isEn ? 'Saved AI Try-On history' : '이전 AI 피팅 기록 보관함'}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="studio-vton-key-popover-head">
            <span className="studio-vton-key-popover-title">
              {isEn
                ? `Saved AI Fittings (${historyItems.length})`
                : `이전 AI 피팅 기록 (${historyItems.length})`}
            </span>
            <div className="studio-vton-history-head-actions">
              <button
                type="button"
                data-vton-autogen-toggle="true"
                aria-pressed={autoGenEnabled}
                className={`studio-vton-autogen-btn ${autoGenEnabled ? 'is-active' : ''}`}
                onClick={handleToggleAutoGen}
              >
                <Zap size={10} />
                <span>
                  {isEn
                    ? `Auto ${autoGenEnabled ? 'ON' : 'OFF'}`
                    : `자동 입히기 ${autoGenEnabled ? '켬' : '끔'}`}
                </span>
              </button>
              <button
                type="button"
                data-vton-close-history-btn="true"
                className="studio-vton-key-close"
                aria-label={isEn ? 'Close saved fittings' : '보관함 닫기'}
                onClick={(e) => {
                  e.stopPropagation();
                  setHistoryOpen(false);
                }}
              >
                <X size={13} />
              </button>
            </div>
          </div>
          <p className="studio-vton-key-popover-desc">
            {isEn
              ? 'Select any previously generated look to restore it across 360° angles instantly without extra generation.'
              : '생성했던 코디 기록을 클릭하면 추가 생성 없이 360° 전 각도를 즉시 불러옵니다.'}
          </p>

          {historyItems.length === 0 ? (
            <div className="studio-vton-history-empty" data-vton-history-empty="true">
              {isEn
                ? 'No saved AI fittings yet. Generated outfits will appear here automatically.'
                : '아직 저장된 AI 피팅 기록이 없습니다. 코디를 AI 피팅으로 생성하면 이곳에 자동 기록됩니다.'}
            </div>
          ) : (
            <>
              <AiPictureNotice lang={resolvedLang} className="studio-vton-history-notice" />
              <div className="studio-vton-history-list">
              {historyItems.map((item) => {
                const isActiveCard = isShowingPinnedHistory
                  ? pinnedHistoryItem?.groupKey === item.groupKey
                  : item.outfitComboId === outfitComboId &&
                    item.avatarConfigHash === resolvedAvatarHash &&
                    item.styleMode === styleMode &&
                    Boolean(resolvedAiImageUrl);
                const thumbSrc =
                  item.angleSlices?.[canonicalSliceAngle] ||
                  item.angleSlices?.[0] ||
                  item.angleSlices?.[45] ||
                  item.thumbnailUrl;
                return (
                  <div
                    key={item.groupKey}
                    role="button"
                    tabIndex={0}
                    data-vton-history-card={item.outfitComboId}
                    className={`studio-vton-history-card ${isActiveCard ? 'is-active' : ''}`}
                    onClick={() => handleSelectHistoryItem(item)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectHistoryItem(item);
                      }
                    }}
                  >
                    <img
                      src={thumbSrc}
                      alt={item.outfitLabel}
                      className="studio-vton-history-thumb"
                      loading="lazy"
                    />
                    <div className="studio-vton-history-meta">
                      <span className="studio-vton-history-title">
                        {item.outfitLabel}
                      </span>
                      <span className="studio-vton-history-sub">
                        <span>
                          {item.styleMode === 'stylized_isometric'
                            ? isEn
                              ? 'Character Sim'
                              : '캐릭터 시뮬레이션'
                            : isEn
                              ? 'Photo Model'
                              : '실사 모델'}
                        </span>
                        <span>·</span>
                        <span>{isEn ? '360° Swipe' : '360° 회전'}</span>
                        <span>·</span>
                        <span>{isEn ? 'Saved' : '보관됨'}</span>
                        {!isDemoAccount &&
                          resolveFittingBodyEstimated({
                            pictureAvatarConfigHash: item.avatarConfigHash,
                            presentAvatarConfigHash: resolvedAvatarHash,
                            presentBodyEstimated: isAccountBodyEstimated,
                            storedBodyEstimated: item.bodyEstimated,
                          }) && (
                            <>
                              <span>·</span>
                              <span data-vton-history-estimated="true">
                                {tx(resolvedLang, '추정', 'estimated')}
                              </span>
                            </>
                          )}
                      </span>
                    </div>
                    <button
                      type="button"
                      data-vton-history-delete={item.outfitComboId}
                      className="studio-vton-history-del-btn"
                      aria-label={
                        isEn
                          ? `Delete ${item.outfitLabel}`
                          : `${item.outfitLabel} 보관함에서 삭제`
                      }
                      onClick={(e) => handleDeleteHistoryItem(e, item)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                );
              })}
              </div>
            </>
          )}
        </div>
      )}

      {/* Right Vertically Scrollable Worn-Slot Chips Dock with Responsive Top/Bottom Jump Arrows */}
      {equippedCount > 0 && (
        <div
          className="studio-worn-slots-dock-shell"
          data-worn-slots-shell="true"
          data-can-scroll-up={wornDockOverflow.canScrollUp ? 'true' : 'false'}
          data-can-scroll-down={wornDockOverflow.canScrollDown ? 'true' : 'false'}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {wornDockOverflow.canScrollUp && (
            <button
              type="button"
              className="studio-worn-dock-jump-btn is-up"
              data-worn-dock-jump="top"
              aria-label={isEn ? 'Scroll equipped items to top' : '착용 아이템 맨 위로 이동'}
              title={isEn ? 'Scroll to top' : '맨 위로 이동'}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={handleWornDockJumpTop}
            >
              <ChevronUp size={13} strokeWidth={2.5} aria-hidden="true" />
            </button>
          )}
          <div
            ref={wornSlotsDockRef}
            className="studio-worn-slots-dock"
            data-worn-slots-dock="true"
            aria-label={isEn ? 'Equipped garments' : '착용 아이템'}
            onPointerDown={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {layers.map((layer) => {
              const isSelectedSlot = activeSlotKey === layer.slotKey;
              const displayGarmentName =
                isEn && layer.garment.name_en
                  ? layer.garment.name_en
                  : localizeGarmentName(layer.garment.name, resolvedLang);
              const subMeta = SUB_SLOT_META_BY_KEY[layer.slotKey];
              const slotSide = layer.slotKey.endsWith('_left')
                ? 'left'
                : layer.slotKey.endsWith('_right')
                  ? 'right'
                  : null;
              const sideBadge = slotSide === 'left' ? 'L' : slotSide === 'right' ? 'R' : null;
              const slotFullTitle = subMeta
                ? `${isEn ? subMeta.labelEn : subMeta.labelKo}: ${displayGarmentName}`
                : displayGarmentName;
              return (
                <div
                  key={`${layer.slotKey}-${layer.garment.id}`}
                  role="button"
                  tabIndex={0}
                  aria-label={slotFullTitle}
                  aria-pressed={isSelectedSlot}
                  data-studio-slot={layer.slotKey}
                  data-slot-side={slotSide || undefined}
                  className={`studio-worn-slot-chip ${isSelectedSlot ? 'is-focused' : ''} ${
                    activeHudTouchId === `slot-${layer.slotKey}` ? 'is-interacting' : ''
                  }`.trim()}
                  title={slotFullTitle}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    handleHudTouchStart(`slot-${layer.slotKey}`);
                  }}
                  onPointerUp={handleHudTouchEnd}
                  onPointerCancel={handleHudTouchEnd}
                  onPointerLeave={handleHudTouchEnd}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectSlot?.(layer.slotKey);
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      onSelectSlot?.(layer.slotKey);
                    }
                  }}
                >
                  <StudioGarmentImage
                    item={layer.garment}
                    alt={displayGarmentName}
                    eager
                    allowStorePhoto={Boolean(
                      layer.garment.image_url &&
                        (layer.garment.image_url.startsWith('data:') ||
                          layer.garment.image_url.startsWith('/uploads/') ||
                          layer.garment.image_url.startsWith('blob:'))
                    )}
                    style={{ width: '100%', height: '100%' }}
                  />
                  {sideBadge && (
                    <span
                      className="studio-worn-slot-side-tag"
                      data-slot-side={sideBadge}
                      aria-hidden="true"
                    >
                      {sideBadge}
                    </span>
                  )}
                  <button
                    type="button"
                    className="studio-worn-slot-remove"
                    aria-label={
                      isEn
                        ? `Remove ${displayGarmentName}`
                        : `${layer.garment.name} 착장 해제`
                    }
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      triggerHaptic('selection');
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      pendingScenarioSlotHydrationRef.current = false;
                      pendingScenarioHydrationUntilRef.current = 0;
                      onUnequipSlot?.(layer.slotKey);
                    }}
                  >
                    <X size={10} strokeWidth={2.6} />
                  </button>
                </div>
              );
            })}
          </div>
          {wornDockOverflow.canScrollDown && (
            <button
              type="button"
              className="studio-worn-dock-jump-btn is-down"
              data-worn-dock-jump="bottom"
              aria-label={isEn ? 'Scroll equipped items to bottom' : '착용 아이템 맨 아래로 이동'}
              title={isEn ? 'Scroll to bottom' : '맨 아래로 이동'}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={handleWornDockJumpBottom}
            >
              <ChevronDown size={13} strokeWidth={2.5} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Bottom-Left HUD Stack: [Density & Style Note Stage Buttons] + [AI Fitting History] */}
      <div
        className="studio-bottom-left-hud-stack"
        data-bottom-left-hud="true"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {stylingPref && onUpdateStylingPref && (() => {
          const activeDensityMeta =
            STYLING_DENSITY_OPTIONS.find((opt) => opt.key === stylingPref.density) ||
            STYLING_DENSITY_OPTIONS[1];
          const rationaleNote = buildOutfitRationaleNote({
            slots,
            weather,
            selectedPlace,
            stylingPref,
            skinProfile,
            lang: resolvedLang,
          });
          return (
            <div className="studio-stage-inline-pill-stack">
              {/* In-Stage Styling Density + Bag/Acc Button & Popover */}
              <div className="studio-stage-popover-anchor">
                <button
                  type="button"
                  data-studio-density-trigger="true"
                  aria-haspopup="dialog"
                  aria-expanded={densityMenuOpen}
                  aria-label={
                    isEn
                      ? `Styling Density (${activeDensityMeta.labelEn})`
                      : `착장 밀도 (${activeDensityMeta.labelKo})`
                  }
                  title={
                    isEn
                      ? `Styling Density: ${activeDensityMeta.labelEn}`
                      : `착장 밀도: ${activeDensityMeta.labelKo}`
                  }
                  className={`studio-stage-hud-chip-btn ${densityMenuOpen ? 'is-open' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerHaptic('selection');
                    setHistoryOpen(false);
                    setRationaleOpen(false);
                    setDensityMenuOpen((prev) => !prev);
                  }}
                >
                  <SlidersHorizontal size={16} strokeWidth={2.05} aria-hidden="true" />
                </button>

                {densityMenuOpen && (
                  <div
                    ref={fitPopoverToStage}
                    className="studio-stage-glass-popover is-density-popover"
                    data-studio-density-bar="true"
                    role="dialog"
                    aria-label={isEn ? 'Styling Density & Extras' : '착장 밀도 및 소품 설정'}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <div className="studio-stage-popover-head">
                      <strong>{isEn ? 'Styling Density' : '착장 밀도'}</strong>
                      <button
                        type="button"
                        className="studio-stage-popover-close"
                        aria-label={isEn ? 'Close' : '닫기'}
                        onClick={() => setDensityMenuOpen(false)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <div
                      className="studio-stage-density-seg"
                      role="group"
                      aria-label={isEn ? 'Styling Density' : '착장 밀도 선택'}
                    >
                      {STYLING_DENSITY_OPTIONS.map((opt) => {
                        const active = stylingPref.density === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            aria-pressed={active}
                            className={`studio-stage-density-opt ${active ? 'is-active' : ''}`}
                            onClick={() => {
                              triggerHaptic('selection');
                              onUpdateStylingPref({ density: opt.key });
                            }}
                          >
                            {isEn ? opt.labelEn : opt.labelKo}
                          </button>
                        );
                      })}
                    </div>
                    <div className="studio-stage-density-extras">
                      <button
                        type="button"
                        aria-pressed={Boolean(stylingPref.includeBag)}
                        className={`studio-stage-extra-toggle ${
                          stylingPref.includeBag ? 'is-active' : ''
                        }`}
                        onClick={() => {
                          triggerHaptic('selection');
                          onUpdateStylingPref({ includeBag: !stylingPref.includeBag });
                        }}
                      >
                        {isEn ? 'Bag' : '가방'}
                      </button>
                      <button
                        type="button"
                        aria-pressed={Boolean(stylingPref.includeAccessory)}
                        className={`studio-stage-extra-toggle ${
                          stylingPref.includeAccessory ? 'is-active' : ''
                        }`}
                        onClick={() => {
                          triggerHaptic('selection');
                          onUpdateStylingPref({
                            includeAccessory: !stylingPref.includeAccessory,
                          });
                        }}
                      >
                        {isEn ? 'Accessory' : '액세서리'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* In-Stage Style Note ("스타일 노트") Button & Popover */}
              {rationaleNote.equippedCount > 0 && (
                <div className="studio-stage-popover-anchor">
                  <button
                    type="button"
                    data-studio-rationale-trigger="true"
                    aria-haspopup="dialog"
                    aria-expanded={rationaleOpen}
                    aria-label={isEn ? 'Style Note' : '스타일 노트'}
                    title={isEn ? 'Style Note' : '스타일 노트'}
                    className={`studio-stage-hud-chip-btn ${rationaleOpen ? 'is-open' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHaptic('selection');
                      setHistoryOpen(false);
                      setDensityMenuOpen(false);
                      setRationaleOpen((prev) => !prev);
                    }}
                  >
                    <FileText size={16} strokeWidth={2.05} aria-hidden="true" />
                  </button>

                  {rationaleOpen && (
                    <div
                      ref={fitPopoverToStage}
                      className="studio-stage-glass-popover is-rationale-popover"
                      data-outfit-rationale-card="true"
                      role="dialog"
                      aria-label={isEn ? 'Outfit Style Note' : '코디 스타일링 노트'}
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <div className="studio-stage-popover-head">
                        <strong>{isEn ? 'Style Note' : '스타일 노트'}</strong>
                        <button
                          type="button"
                          className="studio-stage-popover-close"
                          aria-label={isEn ? 'Close' : '닫기'}
                          onClick={() => setRationaleOpen(false)}
                        >
                          <X size={13} />
                        </button>
                      </div>
                      <p className="studio-stage-rationale-headline tabular-nums">
                        {rationaleNote.headline}
                      </p>
                      <div className="studio-stage-rationale-list">
                        {rationaleNote.items.map((item) => (
                          <div key={item.key} className="studio-stage-rationale-row">
                            <span className="studio-stage-rationale-label">{item.label}</span>
                            <span className="studio-stage-rationale-summary tabular-nums">
                              {item.summary}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}
        <button
          type="button"
          data-vton-history-btn="true"
          disabled={sampleFlatLayOnly}
          aria-haspopup="dialog"
          aria-expanded={historyOpen}
          aria-label={
            isEn
              ? `Saved AI Try-On outfits (today ${dailyHistoryBadgeCount})`
              : `오늘 생성한 AI 피팅 불러오기 (오늘 ${dailyHistoryBadgeCount})`
          }
          title={
            isEn
              ? `Today's AI Try-Ons: ${dailyHistoryBadgeCount} · Reuse saved outfits instantly without extra generation`
              : `오늘 생성한 AI 피팅 ${dailyHistoryBadgeCount}건 · 추가 생성 없이 즉시 불러오기`
          }
          className={`studio-vton-history-pill-btn is-bottom-left-docked tabular-nums ${
            historyOpen ? 'is-active' : ''
          } ${activeHudTouchId === 'history-btn' ? 'is-interacting' : ''}`.trim()}
          onPointerDown={(e) => {
            e.stopPropagation();
            handleHudTouchStart('history-btn');
          }}
          onPointerUp={handleHudTouchEnd}
          onPointerCancel={handleHudTouchEnd}
          onPointerLeave={handleHudTouchEnd}
          onClick={handleToggleHistoryPopover}
        >
          <span className="studio-vton-history-icon-wrap">
            <History size={15} strokeWidth={2.1} aria-hidden="true" />
            <sup
              className="studio-vton-history-sup tabular-nums"
              data-vton-history-count={dailyHistoryBadgeCount}
            >
              {dailyHistoryBadgeCount}
            </sup>
          </span>
        </button>
      </div>

      {/* Bottom-Right Quick Add Clothing (+) Button — mirrors bottom-left HUD above angle dock */}
      {typeof onOpenAddGarment === 'function' && !placeMapAdjusterOpen && (
        <button
          type="button"
          data-studio-add-garment-btn="true"
          className={`studio-bottom-right-add-btn ${
            activeHudTouchId === 'add-garment' ? 'is-interacting' : ''
          }`.trim()}
          aria-label={isEn ? 'Add new item' : '새 옷 추가'}
          title={isEn ? 'Add new item' : '새 옷 추가'}
          onPointerDown={(e) => {
            e.stopPropagation();
            handleHudTouchStart('add-garment');
          }}
          onPointerUp={handleHudTouchEnd}
          onPointerCancel={handleHudTouchEnd}
          onPointerLeave={handleHudTouchEnd}
          onClick={(e) => {
            e.stopPropagation();
            setHistoryOpen(false);
            setDensityMenuOpen(false);
            setRationaleOpen(false);
            onOpenAddGarment();
          }}
        >
          <Plus size={19} strokeWidth={2.35} aria-hidden="true" />
        </button>
      )}

      {/* 3s Auto-Dismiss Toast for Front-Only Degraded Multi-Angle Fallback */}
      {frontOnlyToastVisible && (
        <div
          className="studio-front-only-toast"
          data-vton-front-only-toast="true"
          role="status"
          aria-live="polite"
        >
          <span>
            {(() => {
              const baseFrontOnlyMsg = isEn
                ? frontOnlyPopupInfo?.messageEn ||
                  'The other angles could not be made, so only the front view is shown.'
                : frontOnlyPopupInfo?.messageKo ||
                  '다른 각도를 만들지 못해 정면 모습만 보여드려요.';
              const quotaNote = isDemoAccount
                ? ''
                : vtonQuotaNotice(frontOnlyQuotaPayload, resolvedLang);
              return quotaNote ? `${baseFrontOnlyMsg} ${quotaNote}` : baseFrontOnlyMsg;
            })()}
          </span>
        </div>
      )}

      {/* Subtle Google Maps Required Attribution Micro-Caption (unobtrusive, ToS-compliant, never covers shoes or right rail) */}
      {placeBackdrop?.active && !placeMapAdjusterOpen && (
        <div
          className="studio-place-attribution-bar"
          data-maps-stage-attribution="true"
          onClick={(e) => e.stopPropagation()}
        >
          <strong>Google Maps</strong>
          {placeBackdrop.sourceMode === 'place_photo' &&
            Array.isArray(placeBackdrop.attributions) &&
            placeBackdrop.attributions.length > 0 && (
              <>
                <span aria-hidden="true" className="studio-place-attribution-sep">
                  ·
                </span>
                <span>
                  {placeBackdrop.attributions.map((attr, idx) => (
                    <span key={`${attr.displayName}-${idx}`}>
                      {idx > 0 ? ', ' : ''}
                      {attr.uri ? (
                        <a href={attr.uri} target="_blank" rel="noopener noreferrer">
                          {attr.displayName}
                        </a>
                      ) : (
                        attr.displayName
                      )}
                    </span>
                  ))}
                </span>
              </>
            )}
          {placeBackdrop.sourceMode !== 'place_photo' && (
            <>
              <span aria-hidden="true" className="studio-place-attribution-sep">
                ·
              </span>
              <span>{placeBackdrop.streetViewCopyright || '© Google'}</span>
              {placeBackdrop.sourceMode === 'street_view' && placeBackdrop.streetViewReportUrl && (
                <>
                  <span aria-hidden="true" className="studio-place-attribution-sep">
                    ·
                  </span>
                  <a
                    href={placeBackdrop.streetViewReportUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {isEn ? 'Report' : '신고'}
                  </a>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* Bottom-Floating Interactive Google Map Position Adjuster (avatar & live street backdrop stay visible above) */}
      {placeBackdrop?.active &&
        placeMapAdjusterOpen &&
        typeof placeBackdrop.lat === 'number' &&
        typeof placeBackdrop.lng === 'number' &&
        typeof onSelectPlaceMapSpot === 'function' && (
          <StageStreetViewMapSheet
            open={placeMapAdjusterOpen}
            onClose={() => onClosePlaceMapAdjuster?.()}
            lat={placeBackdrop.lat}
            lng={placeBackdrop.lng}
            initialLat={placeBackdrop.initialLat ?? null}
            initialLng={placeBackdrop.initialLng ?? null}
            placeName={placeBackdrop.placeName}
            heading={placeBackdrop.streetViewHeading ?? 0}
            panoQuality={placeBackdrop.panoQuality ?? null}
            lang={resolvedLang}
            theme={resolvedTheme}
            onSelectSpot={onSelectPlaceMapSpot}
            onChangeHeading={(nextDeg) => onChangePlaceBackdropHeading?.(nextDeg)}
            onResetSpot={onResetPlaceMapSpot}
            hasCustomSpot={Boolean(placeBackdrop.hasCustomSpot)}
          />
        )}

      {/* Bottom Sleek Architectural Angle Slider (-180° Back .. 0° Front .. +180° Back) with Progressive Readiness Lighting */}
      <div
        className={`studio-angle-scroll-dock is-sleek-dial ${!showAngleDock || placeMapAdjusterOpen ? 'is-hidden' : ''} ${
          isAngleInteracting ? 'is-interacting' : ''
        } ${scrollbarLighting.frontReady ? 'has-front-ready' : ''} ${
          scrollbarLighting.allReady ? 'is-all-ready' : ''
        }`.trim()}
        data-angle-scroll-dock="true"
        data-angle-dock-visible={showAngleDock && !placeMapAdjusterOpen ? 'true' : 'false'}
        data-ready-angles={readyCanonicalAngles.join(',')}
        data-front-ready={scrollbarLighting.frontReady ? 'true' : 'false'}
        data-back-ready={scrollbarLighting.backReady ? 'true' : 'false'}
        aria-hidden={!showAngleDock || placeMapAdjusterOpen ? 'true' : undefined}
        inert={!showAngleDock || placeMapAdjusterOpen}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="studio-angle-scroll-labels">
          <button
            type="button"
            data-angle-end-btn="left-back"
            data-angle-ready={scrollbarLighting.backReady ? 'true' : 'false'}
            className={`studio-angle-end-label ${angleScrollDeg <= -158 ? 'is-active' : ''} ${
              scrollbarLighting.backReady ? 'is-ready-lit' : ''
            } ${justLitAngles.includes(180) ? 'is-just-lit' : ''}`.trim()}
            onPointerDown={() => triggerHaptic('selection')}
            onClick={() => handleJumpAngleScroll(-180)}
          >
            {isEn ? 'Back' : '뒷모습'}
          </button>

          {(() => {
            const isAtFront = viewAngleDeg === 0 && Math.abs(angleScrollDeg) <= 12;
            const canTrigger360 =
              readyCanonicalAngles.length <= 1 && !isDemoAccount && Boolean(resolvedAiImageUrl);
            const isUnified360Action = canTrigger360 && isAtFront;
            const isLoading360 = canTrigger360 && progressiveBgAnglesLoading;

            return (
              <button
                type="button"
                data-angle-center-reset="true"
                data-angle-360-trigger={canTrigger360 ? 'true' : undefined}
                data-angle-ready={scrollbarLighting.frontReady ? 'true' : 'false'}
                disabled={isLoading360}
                className={`studio-angle-center-pill tabular-nums ${
                  isAtFront ? 'is-front' : ''
                } ${scrollbarLighting.frontReady ? 'is-ready-lit' : ''} ${
                  justLitAngles.includes(0) ? 'is-just-lit' : ''
                } ${isUnified360Action ? 'is-unified-360' : ''} ${
                  isLoading360 ? 'is-loading-360' : ''
                }`.trim()}
                title={
                  isUnified360Action
                    ? isEn
                      ? '0° Front · Tap for 360° full angles'
                      : '0° 정면 · 눌러서 360° 전체 각도 보기'
                    : isEn
                      ? 'Reset to 0° Front'
                      : '0° 정면으로 이동'
                }
                aria-label={
                  isUnified360Action
                    ? isEn
                      ? '0° Front · Tap for 360° full angles'
                      : '0° 정면 · 눌러서 360° 전체 각도 보기'
                    : isEn
                      ? 'Reset to 0° Front'
                      : '0° 정면으로 이동'
                }
                onPointerDown={() => triggerHaptic('selection')}
                onClick={() => {
                  if (isUnified360Action) {
                    trigger360OrPrompt(180);
                    return;
                  }
                  handleJumpAngleScroll(0);
                }}
              >
                {isLoading360 ? (
                  <span className="studio-angle-unified-360">
                    <RefreshCw
                      size={10.5}
                      strokeWidth={2.2}
                      className="animate-spin"
                      aria-hidden="true"
                    />
                    <span>{isEn ? '360°...' : '360° 생성 중'}</span>
                  </span>
                ) : (
                  <>
                    <span>{centerAngleReadout}</span>
                    {isUnified360Action && (
                      <>
                        <span className="studio-angle-unified-sep" aria-hidden="true" />
                        <span className="studio-angle-unified-360">
                          <RefreshCw size={10.5} strokeWidth={2.2} aria-hidden="true" />
                          <span>360°</span>
                        </span>
                      </>
                    )}
                  </>
                )}
              </button>
            );
          })()}

          <button
            type="button"
            data-angle-end-btn="right-back"
            data-angle-ready={scrollbarLighting.backReady ? 'true' : 'false'}
            className={`studio-angle-end-label ${angleScrollDeg >= 158 ? 'is-active' : ''} ${
              scrollbarLighting.backReady ? 'is-ready-lit' : ''
            } ${justLitAngles.includes(180) ? 'is-just-lit' : ''}`.trim()}
            onPointerDown={() => triggerHaptic('selection')}
            onClick={() => handleJumpAngleScroll(180)}
          >
            {isEn ? 'Back' : '뒷모습'}
          </button>
        </div>

        <div className="studio-angle-scroll-track-wrap">
          {scrollbarLighting.frontReady && (
            <div
              aria-hidden="true"
              className="studio-angle-ready-glow-bar"
              data-angle-ready-glow-bar="true"
              style={{
                left: `${50 - scrollbarLighting.leftReachPct}%`,
                width: `${scrollbarLighting.leftReachPct + scrollbarLighting.rightReachPct}%`,
              }}
            />
          )}
          <div className="studio-angle-scroll-ticks" aria-hidden="true">
            {ANGLE_SCROLL_TICKS.map((tickDeg) => {
              const canonical = mapSignedTickToCanonicalSlice(tickDeg);
              const isTickReady = Boolean(scrollbarLighting.readyTicks[tickDeg]);
              const isTickJustLit = justLitAngles.includes(canonical);
              return (
                <span
                  key={tickDeg}
                  data-tick-angle={tickDeg}
                  data-tick-ready={isTickReady ? 'true' : 'false'}
                  className={`studio-angle-tick ${tickDeg === 0 ? 'is-center' : ''} ${
                    Math.abs(tickDeg) === 180 ? 'is-end' : ''
                  } ${isTickReady ? 'is-ready-lit' : ''} ${
                    isTickJustLit ? 'is-just-lit' : ''
                  }`.trim()}
                />
              );
            })}
          </div>
          <input
            type="range"
            data-angle-scroll-input="true"
            className="studio-angle-scroll-input"
            min={-180}
            max={180}
            step={1}
            value={angleScrollDeg}
            aria-label={
              isEn
                ? 'Mannequin angle scroll (center 0 degrees front, both ends 180 degrees back)'
                : '마네킹 각도 스크롤 (가운데 0도 정면, 양 끝 뒷모습)'
            }
            onPointerDown={(e) => {
              e.stopPropagation();
              setIsAngleInteracting(true);
              triggerHaptic('selection');
            }}
            onChange={handleAngleScrollChange}
            onPointerUp={() => {
              setIsAngleInteracting(false);
              handleAngleScrollRelease();
            }}
            onPointerCancel={() => {
              setIsAngleInteracting(false);
              handleAngleScrollRelease();
            }}
            onTouchEnd={() => {
              setIsAngleInteracting(false);
              handleAngleScrollRelease();
            }}
            onKeyUp={handleAngleScrollRelease}
            onBlur={() => {
              setIsAngleInteracting(false);
              handleAngleScrollRelease();
            }}
          />
        </div>
      </div>
      </div>

      {stageFooter}

      {showAiPictureNotice && (
        <div className="studio-ai-picture-notice-row">
          <AiPictureNotice lang={resolvedLang} />
        </div>
      )}

      {showLookAlbumKeepCard &&
        lookAlbumOfferSlotEl &&
        createPortal(
          <LookAlbumKeepCard
            copy={lookAlbumCopy}
            busy={savingLookAlbum}
            onKeep={handleKeepLookConfirm}
            onSkip={handleKeepLookSkip}
            onNeverAsk={handleKeepLookNeverAsk}
          />,
          lookAlbumOfferSlotEl
        )}

      {/* Full-Viewport Lightbox Modal for Viewing Raw Nano Banana Original Generated Sheet */}
      {effectiveOriginalModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={originalModalRef}
            className="studio-original-lightbox-backdrop"
            data-vton-original-modal="true"
            data-stage-theme={resolvedTheme}
            role="dialog"
            aria-modal="true"
            aria-label={
              isEn ? 'Nano Banana generated original image' : '나노바나나 생성 원본 이미지'
            }
            onClick={handleCloseOriginalModal}
          >
            <div
              className="studio-original-lightbox-dialog"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="studio-original-lightbox-header">
                <div className="studio-original-lightbox-title-group">
                  <strong className="studio-original-lightbox-title">
                    {hasRawOriginalSheet
                      ? isEn
                        ? 'Nano Banana Original Sheet'
                        : '나노바나나 생성 원본'
                      : isEn
                        ? 'Loaded Character Image'
                        : '불러온 캐릭터 이미지'}
                  </strong>
                  <span className="studio-original-lightbox-meta tabular-nums">
                    {hasRawOriginalSheet
                      ? isEn
                        ? 'Raw 4×2 8-Angle Output'
                        : '4×2 8각도 원본 시트'
                      : isEn
                        ? 'Cached Cutout'
                        : '기존 캐시 컷아웃'}
                    {originalImgDims && originalImgDims.src === originalModalImageUrl
                      ? ` · ${originalImgDims.width} × ${originalImgDims.height}`
                      : ''}
                  </span>
                </div>
                <div className="studio-original-lightbox-actions">
                  <button
                    type="button"
                    className="studio-original-lightbox-btn"
                    data-vton-original-zoom="true"
                    aria-pressed={originalModalZoomed}
                    aria-label={
                      originalModalZoomed
                        ? isEn
                          ? 'Fit to screen'
                          : '화면에 맞추기'
                        : isEn
                          ? 'Zoom to 100%'
                          : '원본 크기 확대'
                    }
                    title={
                      originalModalZoomed
                        ? isEn
                          ? 'Fit to screen'
                          : '화면에 맞추기'
                        : isEn
                          ? 'Zoom to 100%'
                          : '원본 크기 확대'
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      setOriginalModalZoomed((prev) => !prev);
                    }}
                  >
                    {originalModalZoomed ? (
                      <ZoomOut size={15} aria-hidden="true" />
                    ) : (
                      <ZoomIn size={15} aria-hidden="true" />
                    )}
                    <span>
                      {originalModalZoomed
                        ? isEn
                          ? 'Fit'
                          : '화면 맞춤'
                        : isEn
                          ? '100%'
                          : '원본 확대'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="studio-original-lightbox-btn"
                    data-vton-original-fix="true"
                    disabled={aiLoading || isRepairingAngle || isShowingPinnedHistory}
                    aria-label={
                      isShowingPinnedHistory
                        ? pinnedFixDisabledReason
                        : isEn
                          ? 'Fix generated image'
                          : '이미지 교정'
                    }
                    title={
                      isShowingPinnedHistory
                        ? pinnedFixDisabledReason
                        : isEn
                          ? 'Fix generated image'
                          : '잘못 생성된 이미지 교정'
                    }
                    onClick={handleOpenFixModal}
                  >
                    <Wrench size={14} aria-hidden="true" />
                    <span>{isEn ? 'Fix' : '교정'}</span>
                  </button>
                  <button
                    type="button"
                    className="studio-original-lightbox-btn"
                    data-vton-original-download="true"
                    disabled={isShowingSampleModel}
                    aria-label={isEn ? 'Download original image' : '원본 이미지 저장'}
                    title={isEn ? 'Download original image' : '원본 이미지 저장'}
                    onClick={handleDownloadOriginalImage}
                  >
                    <Download size={15} aria-hidden="true" />
                    <span>{isEn ? 'Save' : '저장'}</span>
                  </button>
                  <button
                    type="button"
                    className="studio-original-lightbox-close"
                    data-vton-original-close="true"
                    aria-label={isEn ? 'Close original viewer' : '원본 보기 닫기'}
                    onClick={handleCloseOriginalModal}
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {isShowingPinnedHistory && (
                <div
                  className="studio-original-lightbox-note"
                  data-vton-original-fix-disabled-reason="true"
                >
                  {pinnedFixDisabledReason}
                </div>
              )}

              {!hasRawOriginalSheet && (
                <div className="studio-original-lightbox-note">
                  {isEn
                    ? 'This cached look was saved before raw sheet archiving. Newly generated outfits will display the full 4×2 Nano Banana original sheet here.'
                    : '이전 캐시 항목에는 8각도 원본 시트가 저장되어 있지 않아 현재 이미지를 표시합니다. 새로 생성되는 코디부터 나노바나나 원본 시트가 그대로 표시됩니다.'}
                </div>
              )}

              <div
                className={`studio-original-lightbox-canvas ${
                  originalModalZoomed ? 'is-zoomed' : ''
                }`.trim()}
              >
                <img
                  src={originalModalImageUrl}
                  alt={
                    hasRawOriginalSheet
                      ? isEn
                        ? 'Nano Banana raw generated turnaround sheet'
                        : '나노바나나에서 생성된 8각도 원본 시트 이미지'
                      : isEn
                        ? 'Loaded AI fitting character image'
                        : '불러온 AI 피팅 캐릭터 이미지'
                  }
                  className="studio-original-lightbox-img"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOriginalModalZoomed((prev) => !prev);
                  }}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      setOriginalImgDims({
                        src: originalModalImageUrl,
                        width: img.naturalWidth,
                        height: img.naturalHeight,
                      });
                    }
                  }}
                />
              </div>
              <AiPictureNotice lang={resolvedLang} className="studio-original-lightbox-notice" />
            </div>
          </div>,
          document.body
        )}
      {fixModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={fixModalRef}
            className="studio-original-lightbox-backdrop"
            data-vton-fix-modal="true"
            data-stage-theme={resolvedTheme}
            role="dialog"
            aria-modal="true"
            aria-label={isEn ? 'Fix AI Fitting Image' : '피팅 이미지 교정'}
            onClick={() => !isRepairingAngle && setFixModalOpen(false)}
          >
            <div
              className="studio-vton-fix-dialog"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="studio-original-lightbox-header">
                <div className="studio-original-lightbox-title-group">
                  <strong className="studio-original-lightbox-title">
                    {isEn ? 'Fix Generated Fitting' : '피팅 이미지 교정'}
                  </strong>
                  <span className="studio-original-lightbox-meta tabular-nums">
                    {isEn
                      ? `Current angle: ${canonicalSliceAngle}° · Fast single-angle repair or full 8-angle retry`
                      : `현재 각도 ${canonicalSliceAngle}° · 해당 각도만 빠르게 교정하거나 전체 8각도를 다시 생성할 수 있습니다`}
                  </span>
                </div>
                <button
                  type="button"
                  className="studio-original-lightbox-close"
                  aria-label={isEn ? 'Close fix dialog' : '교정 창 닫기'}
                  disabled={isRepairingAngle}
                  onClick={() => setFixModalOpen(false)}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              <div className="studio-vton-fix-body">
                <div className="studio-vton-fix-chips" role="group" aria-label={isEn ? 'Correction presets' : '교정 항목 선택'}>
                  {[
                    { key: 'coat_length', ko: '아우터·기장 불일치', en: 'Coat / Hem Length' },
                    { key: 'angle_turn', ko: '각도·방향 중복/오류', en: 'Angle / Direction' },
                    { key: 'bag_strap', ko: '가방·스트랩 위치', en: 'Bag / Strap Side' },
                    { key: 'sagging_fit', ko: '새깅·언더웨어 보정', en: 'Sagging / Underwear' },
                    { key: 'face_body', ko: '얼굴·체형 비율', en: 'Face / Proportions' },
                    { key: 'logo_detail', ko: '로고·디테일 누락', en: 'Logo / Print Detail' },
                  ].map((chip) => {
                    const active = fixPresetKeys.includes(chip.key);
                    return (
                      <button
                        key={chip.key}
                        type="button"
                        className={`studio-vton-fix-chip ${active ? 'is-active' : ''}`.trim()}
                        aria-pressed={active}
                        disabled={isRepairingAngle}
                        onClick={() => handleToggleFixPreset(chip.key)}
                      >
                        {isEn ? chip.en : chip.ko}
                      </button>
                    );
                  })}
                </div>

                <input
                  type="text"
                  className="studio-vton-fix-input"
                  value={fixCustomNote}
                  maxLength={180}
                  disabled={isRepairingAngle}
                  placeholder={
                    isEn
                      ? 'Optional note (e.g., Keep long parka coat on back view)'
                      : '추가 교정 메모 (예: 뒷모습에서도 롱파카 기장 유지)'
                  }
                  onChange={(e) => setFixCustomNote(e.target.value)}
                />

                {fixFeedbackMsg && (
                  <p className="studio-vton-fix-status" role="status">
                    {fixFeedbackMsg}
                  </p>
                )}

                <div className="studio-vton-fix-actions">
                  {canonicalSliceAngle !== 0 && (
                    <button
                      type="button"
                      className="studio-vton-fix-action is-primary"
                      data-vton-repair-angle="true"
                      disabled={isRepairingAngle}
                      onClick={handleRepairCurrentAngle}
                    >
                      <Zap size={14} aria-hidden="true" />
                      <span>
                        {isRepairingAngle
                          ? isEn
                            ? `Repairing ${canonicalSliceAngle}°...`
                            : `${canonicalSliceAngle}° 교정 중...`
                          : isEn
                            ? `Fast Fix ${canonicalSliceAngle}° Only (~6s)`
                            : `현재 ${canonicalSliceAngle}° 각도만 정면 기준 빠른 교정`}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    className={`studio-vton-fix-action ${canonicalSliceAngle === 0 ? 'is-primary' : ''}`.trim()}
                    data-vton-regenerate-all="true"
                    disabled={isRepairingAngle}
                    onClick={handleRegenerateAllWithFix}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    <span>
                      {isEn ? 'Regenerate All 8 Angles with Fix' : '전체 8각도 교정 규칙 적용 재생성'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
      <FittingStyleOptionsModal
        open={styleOptionsModalOpen && topTuckEligible}
        lang={resolvedLang}
        theme={resolvedTheme}
        initialMode={effectiveTopTuckMode}
        topGarment={vtonSlots?.top || vtonSlots?.top_mid || null}
        bottomGarment={vtonSlots?.bottom || null}
        isRegenerateContext={styleModalContext === 'restyle' && Boolean(resolvedAiImageUrl)}
        onConfirm={handleConfirmStyleOptions}
        onClose={() => setStyleOptionsModalOpen(false)}
      />
    </div>
  );
});

export default Studio2DFittingViewer;

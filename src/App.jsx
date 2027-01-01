import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { CARBON_DOM_CONTRACT } from './contracts/carbonDesignContract.ts';
import { SampleImportSheet, StatusCapsule } from './components/common/AppUI.jsx';
import BootScreen from './components/common/BootScreen.tsx';
import PermissionDeniedModal from './components/PermissionDeniedModal.jsx';
import AiConsentPromptHost from './components/common/AiConsentModal.tsx';
import { syncAiConsentFromUser } from './services/aiConsentGate.ts';
import AppErrorBoundary from './components/AppErrorBoundary.tsx';
import { BottomTabBar } from './components/ui/BottomTabBar.tsx';
import { getDefaultAppTabs } from './components/ui/navigationTabs.ts';
import {
  guardUserPermission,
  notifyPermissionDenied,
  resolveMenuPermissionCode,
  subscribePermissionDenied,
} from './utils/accessControl.ts';
import {
  getAvatarSpecSnapshot,
  getDefaultAvatarSpec,
  normalizeArchetypePreset,
  normalizeDominantHand,
  normalizeFramePreset,
  patchAvatarSpec,
  resetAvatarSpec,
  resetAvatarSpecMemorySnapshot,
  resolveProfileBodySavePatch,
} from './services/avatarSpecStore.ts';
import {
  deriveBodySpecFromUser,
  getConfirmedBodyGender,
  getDefaultBodySpec,
  getStoredBodySpec,
  sanitizeBodySpec,
  saveStoredBodySpec,
} from './services/parametricAvatar3D.ts';
import {
  bumpMemberProfileRevision,
  enqueueMemberProfileSave,
  fetchServerProfileConfig,
  getMemberProfileRevision,
  hasPendingMemberProfileSave,
  isMatchingServerUserId,
  mergeServerUser,
} from './services/profileConfigService.ts';
import {
  DEFAULT_SKIN_PROFILE,
  getConfirmedSkinGender,
  getStoredSkinProfile,
  resolveSkinProfile,
  saveStoredSkinProfile,
} from './services/skinProfileStore.ts';
import {
  FACE_MEMORY_EVENT,
  hasMemorizedFaceMetaSync,
  loadMemorizedFaceIdentity,
} from './services/faceMemoryStore.ts';
import {
  DEVICE_OWNER_STORAGE_KEY,
  GUEST_DEVICE_OWNER_ID,
  claimDeviceForMember,
  finishManualSignOutLooks,
  getCurrentDeviceMemberId,
  setCurrentDeviceMemberId,
} from './services/deviceMemberData.ts';
import { normalizeDeviceMemberId } from './services/deviceOwner.ts';
import { reopenLookAlbumOwner } from './services/lookAlbum/lookAlbumStore.ts';
import {
  apiFetch,
  clearOnboardingDraft,
  clearOnboardingDraftsExcept,
  clearPendingLogoutMark,
  getConfiguredApiBaseUrl,
  getCurrentSessionRef,
  getPendingLogoutMark,
  getPrefetchedSampleGarments,
  getStoredToken,
  hasUserPermission,
  isDemoVtonAccount,
  isEffectivelyOffline,
  isGoogleSignInAuthResult,
  isLiveAppEmbedSession,
  isSiteDemoUser,
  isStaticStandaloneWithoutApi,
  loadInstantSampleGarmentsFallback,
  prefetchSampleGarments,
  retryPendingLogout,
  setCookieSessionActive,
  setPendingLogoutMark,
  setSampleDemoMode,
  setStoredToken,
  shouldReloadForOtherTabAccountChange,
  waitWithTimeout,
} from './utils/api.ts';
import {
  clearPushSignedOutIfNewSubscription,
  unregisterPushOnLogout,
} from './services/pushSubscription.ts';
import { isSampleDemoRequest } from './utils/authStage.ts';
import {
  buildAppLoginPath,
  detectAppBasePath,
  formatOAuthErrorMessage,
  isMountedUnderAppRoute,
  parseInviteTokenFromPath,
  parseOAuthCallbackParams,
  resolveSampleLink,
  stripAppBasePath,
  toAppPath,
} from './utils/appRouter.ts';
import {
  clearPendingInviteToken,
  loadPendingInviteToken,
  loadStoredRealClosetKey,
  savePendingInviteToken,
  saveStoredRealClosetKey,
} from './services/closetService.ts';
import { filterActiveClosetGarments } from './shared/garmentStatus.js';
import {
  buildDemoOutfitItemsMap,
  hasDemoOutfitOnlyWearLogs,
  withDemoWearLogs,
} from './services/demoCalendarStore.ts';
import { scheduleIdleTask } from './utils/resourcePriority.ts';
import {
  getStoredLang,
  localizeApiMessage,
  setStoredLang,
  syncDocumentLang,
  tx,
} from './utils/i18n.ts';
import { vtonQuotaNotice } from './utils/vtonQuotaNotice.ts';
import {
  applyThemePreference,
  emitStatusCapsule,
  getStoredThemePreference,
  initNativeBackBridge,
  initNativeDeepLinkListener,
  subscribeThemeChange,
  triggerHaptic,
} from './utils/nativeBridge.ts';
import {
  SHARED_CLOSET_OFFLINE_EXPIRED_CODE,
  closetAccessGeneration,
  confirmClosetMembershipFromServer,
  filterDeniedClosets,
  getSharedClosetExpiryState,
  purgeDeniedClosetOfflineCache,
  purgeLostClosetsOfflineCache,
  resolveLostClosetBucketKey,
  setOfflineDefaultClosetKey,
  subscribeOfflineSync,
} from './utils/offlineSync.ts';
import {
  clearStoredRealClosetKey,
  isClosetAccessLost,
} from './utils/closetAccessLoss.ts';
import {
  clearPendingLogoFlight,
  resolveInitialTabFromPath,
} from './utils/logoTransition.ts';
import { applyNavOpacityCss, getStoredNavOpacity } from './utils/navOpacity.ts';
import {
  canOpenAccountDeletion,
  consumePendingAccountDeletion,
  isAccountDeletionPath,
  markPendingAccountDeletion,
} from './utils/accountDeletionLink.ts';
import {
  bootstrapLiveWeatherSurface,
  canDisableWeatherGlass,
  enforceWeatherGlassEntitlement,
  getCurrentWeatherSurfaceState,
  subscribeWeatherSurface,
} from './utils/weatherSurfaceTheme.ts';
import {
  computeCircleRevealRadius,
  runCircularThemeTransition,
} from './utils/themeTransition.ts';
import {
  dismissDeviceFaceNotice,
  shouldShowFloatingDeviceFaceNotice,
} from './utils/deviceFacePrivacyNotice.ts';
import LoginPortalParticleWave from './components/auth/LoginPortalParticleWave.tsx';
import OnboardingResumeBanner from './components/onboarding/OnboardingResumeBanner.tsx';
import FirstGuideBar from './components/onboarding/FirstGuideBar.tsx';
import DeviceFacePrivacyBanner from './components/common/DeviceFacePrivacyBanner.tsx';
import { getCurrentLookItemIds } from './services/currentLook.ts';
import {
  canCompleteRecordStep,
  computeGuideSaveResult,
  createDifferentClosetSaveResult,
  createInitialFirstGuideState,
  doesSaveEventMatchScope,
  hasExistingWearActivity,
  loadStoredFirstGuideState,
  resolveFirstGuideAction,
  saveFirstGuideState,
  transitionFirstGuideState,
} from './services/firstGuide.ts';
import { CBT_FREE_UPGRADE_COPY, hasPremiumFeatureAccess } from './shared/premiumFeatures.js';
import {
  clearOnboardingStarterCapsule,
  resetOnboardingFlow,
  resolveInitialOnboardingStep,
  resolveOnboardingPresentation,
} from './services/onboardingService.ts';
import {
  attachAntiGravityField,
  createAntiGravityState,
  syncAntiGravityExternalPause,
} from './services/antiGravityMotion.ts';
import { canAccessAdminMegascansLab } from './three/megascans/megascansAccess.ts';
import './styles/inventoryRarity.css';
import './styles/alwaysOnAi.css';
import { fetchProgressionSnapshot } from './services/possessionCaptureService.ts';
import { clearCachedClosetAiHistory } from './services/closetAiHistoryStore.ts';
import {
  LAUNDRY_BASKET_EVENT,
  consumeLaundryCompletionNotice,
  formatLaundryCompletionSkipNotice,
} from './services/laundryBasketStore.ts';
import { createAfterStatusCapsule } from './utils/afterStatusCapsule.ts';
import LevelUpToast from './components/progression/LevelUpToast.tsx';
import WeatherGlassThreeHost from './components/ui/WeatherGlassThreeHost.tsx';
import { lazyWithChunkRetry } from './utils/lazyWithChunkRetry.ts';

const LoginView = lazyWithChunkRetry(() => import('./components/LoginView.jsx'));
const WardrobeView = lazyWithChunkRetry(() => import('./components/WardrobeView.jsx'));
const AddGarmentModal = lazyWithChunkRetry(() => import('./components/AddGarmentModal.jsx'));
const ItemDetailSheet = lazyWithChunkRetry(() => import('./components/ItemDetailSheet.jsx'));
const OutfitStudioView = lazyWithChunkRetry(() => import('./components/OutfitStudioView.jsx'));
const CalendarView = lazyWithChunkRetry(() => import('./components/CalendarView.jsx'));
const StatsView = lazyWithChunkRetry(() => import('./components/StatsView.jsx'));
const SkinToneAnalysisModal = lazyWithChunkRetry(
  () => import('./components/SkinToneAnalysisModal.jsx')
);
const AccountSettingsSheet = lazyWithChunkRetry(
  () => import('./components/AccountSettingsSheet.jsx')
);
const AdminManagementView = lazyWithChunkRetry(() => import('./components/AdminManagementView.jsx'));
const OnboardingWizardModal = lazyWithChunkRetry(
  () => import('./components/onboarding/OnboardingWizardModal.tsx')
);
const AdminMegascansLabModal = lazyWithChunkRetry(
  () => import('./components/three/AdminMegascansLabModal.tsx')
);
const SharedClosetModal = lazyWithChunkRetry(() => import('./components/SharedClosetModal.tsx'));
const InviteLandingOverlay = lazyWithChunkRetry(
  () => import('./components/InviteLandingOverlay.tsx')
);
const WeatherGlassScissorOverlay = lazy(
  () => import('./components/weather/WeatherGlassScissorOverlay.tsx')
);
const CbtFloatingCloudWidget = lazy(() => import('./components/CbtFloatingCloudWidget.tsx'));
const PremiumCbtUpgradeModal = lazyWithChunkRetry(
  () => import('./components/common/PremiumCbtUpgradeModal.tsx')
);
const ProSubscriptionModal = lazyWithChunkRetry(() => import('./components/ProSubscriptionModal.tsx'));
const WardrobeCareArchiveSheet = lazyWithChunkRetry(
  () => import('./components/WardrobeCareArchiveSheet.tsx')
);
const NearbyCareMapModal = lazyWithChunkRetry(() => import('./components/NearbyCareMapModal.jsx'));
const AtelierMasterySheet = lazyWithChunkRetry(
  () => import('./components/progression/AtelierMasterySheet.tsx')
);
const AlwaysOnClosetAiSheet = lazyWithChunkRetry(
  () => import('./components/ai/AlwaysOnClosetAiSheet.tsx')
);
const McpOAuthConsentModal = lazyWithChunkRetry(
  () => import('./components/ai/McpOAuthConsentModal.tsx')
);

const DEFAULT_LOCAL_USER = {
  id: 0,
  username: 'wardrobe',
  displayName: 'My Wardrobe',
  role: 'member',
  defaultCloset: 'sample',
  closetName: 'MY WARDROBE',
  isSampleDemo: true,
  gender: 'female',
  heightCm: 170,
  weightKg: 52,
  personalColor: 'winter_cool',
  skinToneHex: '#F2DFD3',
  profileCompleted: true,
  handedness: 'right',
  dominantHand: 'right',
};

function parseAppLocation() {
  if (typeof window === 'undefined') {
    return {
      basePath: '',
      tab: 'outfits',
      itemId: null,
      inviteToken: null,
      showAuth: false,
      authResult: null,
      authError: null,
    };
  }
  const { pathname, search } = window.location;
  const basePath = detectAppBasePath(pathname);
  const subPath = stripAppBasePath(pathname, basePath);
  const params = new URLSearchParams(search);
  const { authResult, authError } = parseOAuthCallbackParams(search);

  if (isAccountDeletionPath(subPath)) {
    markPendingAccountDeletion();
    return {
      browserDeletion: isAccountDeletionPath(pathname),
      basePath,
      tab: 'stats',
      itemId: null,
      inviteToken: null,
      showAuth: Boolean(authError),
      authResult,
      authError,
    };
  }

  const inviteToken = parseInviteTokenFromPath(subPath);
  if (inviteToken) {
    return {
      basePath,
      tab: 'closet',
      itemId: null,
      inviteToken,
      showAuth: false,
      authResult,
      authError,
    };
  }

  if (
    subPath === '/login' ||
    subPath === '/login/' ||
    params.get('auth') === '1' ||
    params.get('verify_token') ||
    Boolean(authError)
  ) {
    return {
      basePath,
      tab: 'outfits',
      itemId: null,
      inviteToken: null,
      showAuth: true,
      authResult,
      authError,
    };
  }

  const sampleLink = resolveSampleLink(window.location);
  if (sampleLink) {
    return {
      basePath,
      tab: sampleLink.tab,
      sampleLink,
      itemId: null,
      inviteToken: null,
      showAuth: false,
      authResult,
      authError,
    };
  }

  const itemMatch = subPath.match(/^\/item\/(-?\d+)\/?$/);
  if (itemMatch) {
    return {
      basePath,
      tab: 'closet',
      itemId: Number(itemMatch[1]),
      inviteToken: null,
      showAuth: false,
      authResult,
      authError,
    };
  }
  return {
    basePath,
    tab: resolveInitialTabFromPath(subPath),
    itemId: null,
    inviteToken: null,
    showAuth: false,
    authResult,
    authError,
  };
}

function isRealMemberAccount(accountUser) {
  if (!accountUser || accountUser.isSampleDemo || isSiteDemoUser(accountUser)) {
    return false;
  }
  const rawId = accountUser.id;
  if (rawId === null || rawId === undefined) return false;
  if (typeof rawId === 'number') return Number.isFinite(rawId) && rawId > 0;
  const trimmed = String(rawId).trim();
  return Boolean(trimmed) && trimmed !== '0';
}

function hasStoredDeviceOwner() {
  if (typeof localStorage === 'undefined') return false;
  try {
    return Boolean(String(localStorage.getItem(DEVICE_OWNER_STORAGE_KEY) ?? '').trim());
  } catch {
    return false;
  }
}

/**
 * @param {string | null} [gender]
 * @returns {import('./services/skinProfileStore.ts').StoredSkinProfile}
 */
function createCleanSkinProfile(gender = null) {
  const resolved = gender === 'female' ? 'female' : gender === 'male' ? 'male' : null;
  return {
    ...DEFAULT_SKIN_PROFILE,
    ...(resolved ? { gender: resolved } : {}),
    portraitDataUrl: null,
  };
}

function mergeServerUserIntoSkinInput(baseSkin, serverUser, fallbackGender, fallbackConfirmed) {
  const base = { ...(baseSkin || {}) };
  if (!serverUser) {
    return {
      ...base,
      ...(fallbackGender ? { gender: fallbackGender } : {}),
      ...(fallbackConfirmed ? { genderConfirmed: true } : {}),
    };
  }
  const serverHex =
    typeof serverUser.skinToneHex === 'string' && serverUser.skinToneHex.trim()
      ? serverUser.skinToneHex.trim()
      : null;
  const serverColor =
    typeof serverUser.personalColor === 'string' && serverUser.personalColor.trim()
      ? serverUser.personalColor.trim()
      : null;
  const serverLabelKo =
    typeof serverUser.personalColorLabelKo === 'string' && serverUser.personalColorLabelKo.trim()
      ? serverUser.personalColorLabelKo.trim()
      : null;
  const hexChangedByServer =
    Boolean(serverHex) &&
    String(base.skinToneHex || '').trim().toUpperCase() !== serverHex.toUpperCase();
  const colorChangedByServer =
    Boolean(serverColor) &&
    String(base.personalColor || '').trim().toLowerCase() !== serverColor.toLowerCase();
  if (hexChangedByServer || colorChangedByServer) {
    delete base.mstLevel;
    delete base.mstUndertone;
    delete base.mstCode;
    delete base.presetKey;
    delete base.subTypeLabelKo;
  }
  const serverGender =
    serverUser.gender === 'female' || serverUser.gender === 'male' ? serverUser.gender : null;
  const resolvedGender = serverGender ?? fallbackGender ?? null;
  const isConfirmed = Boolean(serverGender && (serverUser.genderLocked || fallbackConfirmed));
  return {
    ...base,
    ...(serverHex ? { skinToneHex: serverHex } : {}),
    ...(serverColor ? { personalColor: serverColor } : {}),
    ...(serverLabelKo ? { personalColorLabelKo: serverLabelKo } : {}),
    ...(resolvedGender ? { gender: resolvedGender, genderConfirmed: isConfirmed } : { genderConfirmed: false }),
  };
}

function mergeServerUserIntoBodyInput(baseBody, serverUser, fallbackGender, fallbackConfirmed) {
  const base = { ...(baseBody || {}) };
  if (!serverUser) {
    return {
      input: {
        ...base,
        ...(fallbackGender ? { gender: fallbackGender } : {}),
        ...(fallbackConfirmed ? { genderConfirmed: true } : {}),
      },
      hasConfirmedGender: Boolean(fallbackGender),
    };
  }
  const serverGender =
    serverUser.gender === 'female' || serverUser.gender === 'male' ? serverUser.gender : null;
  const resolvedGender = serverGender ?? fallbackGender ?? null;
  const isConfirmed = Boolean(serverGender && (serverUser.genderLocked || fallbackConfirmed));
  const serverHeight = Number(serverUser.heightCm);
  const serverWeight = Number(serverUser.weightKg);
  const serverBodyFat = serverUser.bodyFatPct;
  const serverBodyShape =
    typeof serverUser.bodyShape === 'string' &&
    serverUser.bodyShape.trim() &&
    serverUser.bodyShapeCustom !== false
      ? serverUser.bodyShape.trim()
      : null;
  const serverInbody =
    typeof serverUser.inbodyType === 'string'
      ? serverUser.inbodyType
      : serverUser.inbodyType?.key ?? null;
  return {
    input: {
      ...base,
      ...(Number.isFinite(serverHeight) && serverHeight > 0 ? { heightCm: serverHeight } : {}),
      ...(Number.isFinite(serverWeight) && serverWeight > 0 ? { weightKg: serverWeight } : {}),
      ...(serverBodyShape ? { bodyShape: serverBodyShape } : {}),
      ...(serverBodyFat !== null && serverBodyFat !== undefined && Number.isFinite(Number(serverBodyFat))
        ? { bodyFatPct: Number(serverBodyFat) }
        : {}),
      ...(serverInbody ? { inbodyType: serverInbody } : {}),
      ...(resolvedGender ? { gender: resolvedGender, genderConfirmed: isConfirmed } : { genderConfirmed: false }),
    },
    hasConfirmedGender: isConfirmed,
  };
}

export default function App() {
  const isEmbedMode = isLiveAppEmbedSession();
  const [initialLoc] = useState(() => parseAppLocation());
  const appBasePath = initialLoc.basePath;
  const browserDeletion = Boolean(initialLoc.browserDeletion);
  const isAppRouteMount = !isEmbedMode && (browserDeletion || isMountedUnderAppRoute(appBasePath || undefined));
  const [oauthErrorCode, setOauthErrorCode] = useState(() => initialLoc.authError || '');
  const onboardingAutoPromptedRef = useRef(false);

  const [pendingInviteToken, setPendingInviteToken] = useState(() => {
    if (initialLoc.inviteToken) {
      savePendingInviteToken(initialLoc.inviteToken);
      return initialLoc.inviteToken;
    }
    return loadPendingInviteToken();
  });
  const [inviteAuthMode, setInviteAuthMode] = useState('register');

  const [shouldProbeSession] = useState(() => {
    if (isEmbedMode && initialLoc.showAuth) {
      setSampleDemoMode(false);
      return false;
    }
    if (isGoogleSignInAuthResult(initialLoc.authResult)) {
      clearPendingLogoutMark();
    }
    if (getPendingLogoutMark()) {
      setSampleDemoMode(false);
      return true;
    }
    const token = Boolean(getStoredToken());
    if (token) return true;
    // Under /app (ainvtry.com/app) or invite link, always probe HttpOnly cookie session via /auth/me first
    if (isAppRouteMount || Boolean(initialLoc.authResult) || Boolean(initialLoc.inviteToken)) {
      setSampleDemoMode(false);
      return true;
    }
    setSampleDemoMode(true);
    return false;
  });

  const startsWithoutActiveMember =
    shouldProbeSession || (isEmbedMode && initialLoc.showAuth) || isAppRouteMount;
  const canUseGuestStoredFaceOnMount =
    !startsWithoutActiveMember && !hasStoredDeviceOwner();

  const [user, setUser] = useState(() =>
    startsWithoutActiveMember ? null : DEFAULT_LOCAL_USER
  );
  const [authReady, setAuthReady] = useState(() => !shouldProbeSession);
  const [showAuthScreen, setShowAuthScreen] = useState(
    () =>
      !initialLoc.inviteToken &&
      (initialLoc.showAuth || (isAppRouteMount && !initialLoc.authResult))
  );
  const [loginPortal, setLoginPortal] = useState(null);

  const [activeTab, setActiveTab] = useState(initialLoc.tab);
  const [selectedItemId, setSelectedItemId] = useState(initialLoc.itemId);
  const [preEquippedGarment, setPreEquippedGarment] = useState(null);
  const [studioSessionKey, setStudioSessionKey] = useState(0);

  const [closetsOverview, setClosetsOverview] = useState({
    realClosets: [],
    wishlistCloset: {
      id: 0,
      closetKey: null,
      closetType: 'wishlist',
      name: '사고 싶은 옷',
      isPrivate: true,
      itemCount: 0,
      totalPrice: 0,
    },
  });
  const [activeRealClosetKey, setActiveRealClosetKey] = useState('');
  const [wardrobeMode, setWardrobeMode] = useState('real'); // 'real' | 'wishlist'
  const [sharedClosetModalOpen, setSharedClosetModalOpen] = useState(false);
  const activeRealClosetKeyRef = useRef(activeRealClosetKey);
  const closetsOverviewRef = useRef(closetsOverview);
  const accessLossHandledClosetRef = useRef('');
  const lastRecoveryTargetClosetRef = useRef('');
  const lastVisibilityOverviewAtRef = useRef(0);
  const staleOverviewRetryGenRef = useRef(-1);

  const [garments, setGarments] = useState(() => getPrefetchedSampleGarments() || []);
  const [wishlistGarments, setWishlistGarments] = useState([]);
  const [garmentsLoading, setGarmentsLoading] = useState(
    () => !(getPrefetchedSampleGarments()?.length > 0)
  );
  const [expiredSharedCloset, setExpiredSharedCloset] = useState(
    /** @type {{ closetKey: string, message: string } | null} */ (null)
  );
  const [refreshKey, setRefreshKey] = useState(0);
  const garmentsMutationSeqRef = useRef(0);

  const [skinProfile, setSkinProfile] = useState(() =>
    user?.isSampleDemo
      ? resolveSkinProfile(
          {
            skinToneHex: user.skinToneHex,
            personalColor: user.personalColor,
            gender: user.gender,
          },
          DEFAULT_SKIN_PROFILE
        )
      : canUseGuestStoredFaceOnMount
        ? getStoredSkinProfile()
        : createCleanSkinProfile()
  );
  const [bodySpec, setBodySpec] = useState(() =>
    user?.isSampleDemo
      ? deriveBodySpecFromUser(
          user,
          getDefaultBodySpec(user.gender === 'female' ? 'female' : 'male'),
          { allowSample: true }
        )
      : canUseGuestStoredFaceOnMount
        ? getStoredBodySpec()
        : getDefaultBodySpec('male')
  );
  const [faceMemoryChecked, setFaceMemoryChecked] = useState(false);
  const [hasMemorizedFaceMeta, setHasMemorizedFaceMeta] = useState(() =>
    canUseGuestStoredFaceOnMount ? hasMemorizedFaceMetaSync() : false
  );
  const [faceHydrationTarget, setFaceHydrationTarget] = useState(() =>
    canUseGuestStoredFaceOnMount ? 'sample' : null
  );
  const authClaimSeqRef = useRef(0);
  const pendingPurgeResetRef = useRef(false);
  const reloadingForAccountChangeRef = useRef(false);
  const activeUserRef = useRef(user);
  const [deviceFaceNoticeDismissedUserId, setDeviceFaceNoticeDismissedUserId] = useState(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileModalTab, setProfileModalTab] = useState('skin');
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingStep, setOnboardingStep] = useState('photo_capture');

  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [megascansLabOpen, setMegascansLabOpen] = useState(false);
  const [sampleImportOpen, setSampleImportOpen] = useState(false);
  const [firstGuideAddModalOpen, setFirstGuideAddModalOpen] = useState(false);
  const [firstFortyShown, setFirstFortyShown] = useState(false);
  // A failed load also leaves an empty list; only an answered one may be read as an empty closet.
  const [garmentsLoadedCloset, setGarmentsLoadedCloset] = useState('');
  const [permissionDeniedDetail, setPermissionDeniedDetail] = useState(null);
  const [premiumPrompt, setPremiumPrompt] = useState(null);
  const [premiumCbtUpgradeModalMounted, setPremiumCbtUpgradeModalMounted] = useState(false);
  const [proSubscriptionModalMounted, setProSubscriptionModalMounted] = useState(false);
  const [proSubscriptionModalOpen, setProSubscriptionModalOpen] = useState(false);
  const [careArchiveModal, setCareArchiveModal] = useState({ open: false, tab: 'care' });
  const [careArchiveMapOpen, setCareArchiveMapOpen] = useState(false);
  const [upgradingPremium, setUpgradingPremium] = useState(false);
  const [premiumUpgradeError, setPremiumUpgradeError] = useState(null);

  const [lang, setLang] = useState(() => getStoredLang());
  const langRef = useRef(lang);
  const [resolvedTheme, setResolvedTheme] = useState(() =>
    applyThemePreference(getStoredThemePreference())
  );
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);
  const [progression, setProgression] = useState(null);
  const [masterySheetOpen, setMasterySheetOpen] = useState(false);
  const [recentXpAward, setRecentXpAward] = useState(null);

  const refreshProgression = useCallback(async () => {
    if (!user || Number(user.id) <= 0 || user.isSampleDemo || isSiteDemoUser(user)) {
      setProgression(null);
      return;
    }
    try {
      const snap = await fetchProgressionSnapshot();
      if (snap) setProgression(snap);
    } catch {
      // Non-fatal progression fetch
    }
  }, [user]);

  useEffect(() => {
    void refreshProgression();
  }, [refreshProgression]);

  useEffect(() => {
    return subscribePermissionDenied((detail) => {
      setPermissionDeniedDetail(detail || {});
    });
  }, []);

  useEffect(() => {
    const onQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  useEffect(() => {
    langRef.current = lang;
    syncDocumentLang(lang);
  }, [lang]);

  const showToast = useCallback((msg) => {
    if (msg) emitStatusCapsule(msg);
  }, []);

  const handleOpenProfileModal = useCallback(
    (tab = 'skin') => {
      if (!guardUserPermission(user, 'menu:profile')) return;
      setProfileModalTab(tab === 'body' ? 'body' : 'skin');
      setProfileModalOpen(true);
    },
    [user]
  );

  const [accountSheetFocus, setAccountSheetFocus] = useState(null);
  const handleOpenAccountSheet = useCallback(() => {
    setAccountSheetFocus(null);
    setAccountSheetOpen(true);
  }, []);

  // The browser link stays reloadable while the deletion card is open.
  useEffect(() => {
    if (typeof window === 'undefined' || !authReady || !canOpenAccountDeletion(user)) return undefined;
    const timer = window.setTimeout(() => {
      if (!consumePendingAccountDeletion()) return;
      setAccountSheetFocus('delete');
      setAccountSheetOpen(true);
      if (!browserDeletion && isAccountDeletionPath(stripAppBasePath(window.location.pathname, appBasePath))) {
        window.history.replaceState(window.history.state, '', `${appBasePath}/stats${window.location.search}`);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [authReady, user, appBasePath, browserDeletion]);

  const [closetAiSheetOpen, setClosetAiSheetOpen] = useState(false);
  const [closetAiDockMode, setClosetAiDockMode] = useState('compact');
  const [mcpOAuthRequest, setMcpOAuthRequest] = useState(null);
  const [liveWeatherSurface, setLiveWeatherSurface] = useState(() => getCurrentWeatherSurfaceState());

  // Phase 2 Track A & D: Handle OpenRouter PKCE callback & Remote MCP OAuth 2.1 consent redirect
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !user ||
      Number(user.id) <= 0 ||
      user.isSampleDemo ||
      isSiteDemoUser(user)
    ) {
      return;
    }
    const url = new URL(window.location.href);
    const openRouterCode = url.searchParams.get('code');
    const openRouterState = url.searchParams.get('openrouter_state');
    if (openRouterCode && openRouterState) {
      url.searchParams.delete('code');
      url.searchParams.delete('openrouter_state');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      void (async () => {
        try {
          const { exchangeOpenRouterPkce } = await import('./services/alwaysOnAiService.ts');
          await exchangeOpenRouterPkce(openRouterCode, openRouterState);
          showToast(
            tx(langRef.current, 'OpenRouter 계정이 연결되었습니다.', 'OpenRouter account connected.')
          );
          setClosetAiSheetOpen(true);
        } catch (err) {
          showToast(
            err?.message ||
              tx(
                langRef.current,
                'OpenRouter 연결을 완료하지 못했습니다.',
                'Failed to finish OpenRouter connection.'
              )
          );
        }
      })();
      return;
    }

    const mcpConsentReqId = url.searchParams.get('mcp_oauth_req') || '';
    if (mcpConsentReqId) {
      void (async () => {
        try {
          const { fetchMcpOAuthConsentRequest } = await import('./services/alwaysOnAiService.ts');
          const res = await fetchMcpOAuthConsentRequest(mcpConsentReqId);
          if (res?.ok && res.consent) {
            setMcpOAuthRequest({
              consentRequestId: res.consent.requestId,
              clientId: res.consent.clientId,
              clientName: res.consent.clientName,
              redirectUri: res.consent.redirectUri,
              scope: res.consent.scope,
              state: res.consent.state || '',
            });
          }
        } catch {
          showToast(
            tx(
              langRef.current,
              '외부 AI 앱 연결 승인 요청이 만료되었거나 유효하지 않습니다.',
              'The AI connector authorization request has expired or is invalid.'
            )
          );
        }
      })();
    }
  }, [user, showToast]);

  const resetPurgedMemberStates = useCallback((nextUser) => {
    // 다른 회원으로 전환되어 기기 미디어를 비운 직후 이전 회원의 얼굴과 체형 상태를 초기화한다.
    const nextGender =
      nextUser?.gender === 'female' ? 'female' : nextUser?.gender === 'male' ? 'male' : null;
    const cleanSkin = saveStoredSkinProfile(createCleanSkinProfile(nextGender));
    setSkinProfile(cleanSkin);
    const cleanBody = saveStoredBodySpec(getDefaultBodySpec(nextGender || 'male'), {
      omitUnconfirmedGender: !nextGender,
    });
    setBodySpec(cleanBody);
    resetAvatarSpec(
      nextGender === 'female' ? 'feminine' : nextGender === 'male' ? 'masculine' : 'androgynous'
    );
    setHasMemorizedFaceMeta(false);
    setFaceMemoryChecked(false);
    setProfileModalOpen(false);
    setDeviceFaceNoticeDismissedUserId(null);
  }, []);

  const syncAccountToAvatar = useCallback((accountUser) => {
    if (!accountUser) return;
    const isSampleAccount = Boolean(accountUser.isSampleDemo || isSiteDemoUser(accountUser));
    const accountGender =
      accountUser.gender === 'female'
        ? 'female'
        : accountUser.gender === 'male'
          ? 'male'
          : null;
    const confirmedLocalGender = !isSampleAccount
      ? getConfirmedSkinGender(getStoredSkinProfile()) ??
        getConfirmedBodyGender(getStoredBodySpec()) ??
        null
      : null;
    const effectiveFrameGender = accountGender ?? confirmedLocalGender;
    const accountFramePreset = effectiveFrameGender
      ? normalizeFramePreset(effectiveFrameGender, 'androgynous')
      : 'androgynous';

    // 샘플 계정은 실제 회원의 저장된 프로필을 덮어쓰지 않고 화면 상태만 맞춥니다.
    const skinInput = {
      ...(accountUser.skinToneHex ? { skinToneHex: accountUser.skinToneHex } : {}),
      ...(accountUser.personalColor ? { personalColor: accountUser.personalColor } : {}),
      ...(accountGender ? { gender: accountGender } : {}),
    };
    const syncedSkin = isSampleAccount
      ? resolveSkinProfile(skinInput, DEFAULT_SKIN_PROFILE)
      : saveStoredSkinProfile(skinInput);
    setSkinProfile(syncedSkin);

    const syncedBody = isSampleAccount
      ? deriveBodySpecFromUser(accountUser, getDefaultBodySpec(accountGender || 'male'), {
          allowSample: true,
        })
      : saveStoredBodySpec(deriveBodySpecFromUser(accountUser, getStoredBodySpec()), {
          omitUnconfirmedGender: !accountGender,
        });
    setBodySpec(syncedBody);

    // 프로필·설정·스타일 노트가 같은 사람을 가리키도록 아바타 스펙을 함께 맞춥니다.
    const hasAccountHeight =
      isSampleAccount ||
      (accountUser.heightCm !== null &&
        accountUser.heightCm !== undefined &&
        Number.isFinite(Number(accountUser.heightCm)) &&
        Number(accountUser.heightCm) > 0);
    const hasAccountWeight =
      isSampleAccount ||
      (accountUser.weightKg !== null &&
        accountUser.weightKg !== undefined &&
        Number.isFinite(Number(accountUser.weightKg)) &&
        Number(accountUser.weightKg) > 0);
    const avatarPatch = {
      framePreset: accountFramePreset,
      ...(accountUser.bodyShape
        ? {
            archetypePreset: normalizeArchetypePreset(
              accountUser.bodyShape,
              accountFramePreset === 'feminine' ? 'hourglass' : 'rectangle'
            ),
          }
        : {}),
      anthropometrics: {
        heightCm: syncedBody.heightCm,
        weightKg: syncedBody.weightKg,
        heightEstimated: !hasAccountHeight,
        weightEstimated: !hasAccountWeight,
      },
      appearance: {
        skinToneHex: syncedSkin.skinToneHex,
        personalColor: syncedSkin.personalColor,
        mstLevel: syncedSkin.mstLevel,
        mstUndertone: syncedSkin.mstUndertone,
      },
      ...(accountUser.handedness || accountUser.dominantHand
        ? {
            dominantHand: normalizeDominantHand(
              accountUser.handedness ?? accountUser.dominantHand,
              'right'
            ),
          }
        : {}),
    };

    if (isSampleAccount) {
      patchAvatarSpec(avatarPatch, {
        persist: false,
        baseSpec: getDefaultAvatarSpec(accountFramePreset),
      });
    } else {
      patchAvatarSpec(avatarPatch);
    }
  }, []);

  // Native shell + theme + nav bar opacity + live weather glass + offline sync listener
  useEffect(() => {
    void initNativeBackBridge();
    void initNativeDeepLinkListener();
    applyNavOpacityCss(getStoredNavOpacity());
    void bootstrapLiveWeatherSurface({ user });

    const unsubTheme = subscribeThemeChange((effective) => {
      setResolvedTheme(effective);
    });
    const unsubWeather = subscribeWeatherSurface((nextWeather) => {
      setLiveWeatherSurface(nextWeather);
    });
    const unsubSync = subscribeOfflineSync((state) => {
      if ((state.flushed && state.flushed > 0) || (state.deadLettered && state.deadLettered > 0)) {
        setRefreshKey((k) => k + 1);
      }
    });
    const onFaceMemoryChanged = () => {
      if (!activeUserRef.current) {
        setHasMemorizedFaceMeta(false);
        return;
      }
      setHasMemorizedFaceMeta(hasMemorizedFaceMetaSync());
    };
    window.addEventListener(FACE_MEMORY_EVENT, onFaceMemoryChanged);

    return () => {
      window.removeEventListener(FACE_MEMORY_EVENT, onFaceMemoryChanged);
      unsubTheme();
      unsubWeather();
      unsubSync();
    };
  }, []);

  // 기기 소유권 확인이 끝난 뒤에만 저장된 얼굴 기억을 복원한다.
  useEffect(() => {
    if (!faceHydrationTarget) return undefined;
    let memoryCancelled = false;
    const expectedOwnerId = getCurrentDeviceMemberId();
    loadMemorizedFaceIdentity()
      .then((memory) => {
        if (memoryCancelled || getCurrentDeviceMemberId() !== expectedOwnerId) return;
        if (!memory?.singleFacePortraitDataUrl) {
          setHasMemorizedFaceMeta(hasMemorizedFaceMetaSync());
          return;
        }
        setHasMemorizedFaceMeta(true);
        const currentSkin = getStoredSkinProfile();
        if (currentSkin.portraitDataUrl === memory.singleFacePortraitDataUrl) {
          setSkinProfile((prev) =>
            prev?.portraitDataUrl === currentSkin.portraitDataUrl ? prev : currentSkin
          );
          return;
        }
        const snap = memory.analysisSnapshot;
        const hydratedSkin = saveStoredSkinProfile(
          {
            ...currentSkin,
            ...(snap
              ? {
                  skinToneHex: snap.skinToneHex || currentSkin.skinToneHex,
                  personalColor: snap.personalColor || currentSkin.personalColor,
                  personalColorLabelKo:
                    snap.personalColorLabelKo || currentSkin.personalColorLabelKo,
                  subTypeLabelKo: snap.subTypeLabelKo || currentSkin.subTypeLabelKo,
                  mstLevel: snap.mstLevel ?? currentSkin.mstLevel,
                  mstUndertone: snap.mstUndertone ?? currentSkin.mstUndertone,
                  mstCode: snap.mstCode ?? currentSkin.mstCode,
                }
              : {}),
            portraitDataUrl: memory.singleFacePortraitDataUrl,
          },
          { expectedOwnerId }
        );
        if (!hydratedSkin || getCurrentDeviceMemberId() !== expectedOwnerId) return;
        setSkinProfile(hydratedSkin);
        patchAvatarSpec({
          appearance: {
            ...(snap
              ? {
                  skinToneHex: hydratedSkin.skinToneHex,
                  personalColor: hydratedSkin.personalColor,
                  mstLevel: hydratedSkin.mstLevel,
                  mstUndertone: hydratedSkin.mstUndertone,
                }
              : {}),
            facePhotoUrl: memory.singleFacePortraitDataUrl,
          },
        });
      })
      .catch(() => {})
      .finally(() => {
        if (!memoryCancelled && getCurrentDeviceMemberId() === expectedOwnerId) {
          setFaceMemoryChecked(true);
        }
      });

    return () => {
      memoryCancelled = true;
    };
  }, [faceHydrationTarget]);

  // Browser URL <-> Tab / Item Detail / Invite Route Synchronization
  useEffect(() => {
    if (isEmbedMode) return undefined;
    const handlePopState = () => {
      const loc = parseAppLocation();
      if (loc.inviteToken) {
        savePendingInviteToken(loc.inviteToken);
        setPendingInviteToken(loc.inviteToken);
      }
      setShowAuthScreen(loc.showAuth);
      setActiveTab(loc.tab);
      setSelectedItemId(loc.itemId);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [isEmbedMode]);

  // Boot session -> Verify Bearer token OR HttpOnly cookie session via `/auth/me`
  useEffect(() => {
    if (!shouldProbeSession) {
      // The root mount already has a local sample session and skips LoginView.
      if (!isEmbedMode && initialLoc.sampleLink) {
        window.history.replaceState(window.history.state, '', initialLoc.sampleLink.path);
      }
      if (!isAppRouteMount && !(isEmbedMode && initialLoc.showAuth)) {
        syncAccountToAvatar(DEFAULT_LOCAL_USER);
      }
      return undefined;
    }

    let cancelled = false;
    const showSignedOutForPendingLogout = () => {
      setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
      setStoredToken(null);
      setCookieSessionActive(false);
      setSampleDemoMode(false);
      setUser(null);
      setShowAuthScreen(true);
      if (
        !isEmbedMode &&
        typeof window !== 'undefined' &&
        !isSampleDemoRequest(window.location.search)
      ) {
        window.history.replaceState({}, '', buildAppLoginPath(appBasePath));
      }
    };

    (async () => {
      if (isGoogleSignInAuthResult(initialLoc.authResult)) {
        clearPendingLogoutMark();
      }
      if (getPendingLogoutMark()) {
        const cleared = await retryPendingLogout();
        if (cancelled) return;
        if (!cleared || getPendingLogoutMark()) {
          showSignedOutForPendingLogout();
          return;
        }
      }

      const authMeAskedAt = Date.now();
      const data = await apiFetch('/auth/me');
      if (cancelled) return;
      if (getPendingLogoutMark()) {
        showSignedOutForPendingLogout();
        return;
      }
      if (data?.user) {
          const memberId = /** @type {{ id?: string | number }} */ (data.user).id;
          const realMember = isRealMemberAccount(data.user);
          const memberRevBeforeClaim = realMember ? getMemberProfileRevision(memberId) : 0;
          const claimSeq = ++authClaimSeqRef.current;
          let purged = false;
          if (realMember) {
            setCurrentDeviceMemberId(memberId);
            clearOnboardingDraftsExcept(memberId);
            try {
              // 실제 회원 세션 복구 시 기기 소유자를 확인하고 미기록 상태면 기존 기기 데이터를 귀속한다.
              purged = await claimDeviceForMember(memberId, { adoptUnownedDevice: true });
              if (purged) {
                pendingPurgeResetRef.current = true;
              }
              if (cancelled || authClaimSeqRef.current !== claimSeq) return;
              if (getPendingLogoutMark()) {
                showSignedOutForPendingLogout();
                return;
              }
              const bootSessionRef =
                typeof data?.sessionRef === 'string' && data.sessionRef.trim()
                  ? data.sessionRef.trim()
                  : null;
              const bootReopenKind = isGoogleSignInAuthResult(initialLoc.authResult)
                ? 'signin'
                : 'session';
              await reopenLookAlbumOwner(memberId, {
                askedAt: authMeAskedAt,
                sessionRef: bootSessionRef,
                kind: bootReopenKind,
                // Counted from the time of asking, so a slow answer never makes an old session look new.
                sessionStartedAt:
                  !data?._fromOfflineCache && typeof data?.sessionAgeSec === 'number'
                    ? authMeAskedAt - data.sessionAgeSec * 1000
                    : null,
              });
            } catch {
              // 기기 소유권 확인 오류가 세션 복구를 막지 않게 한다.
            }
            if (cancelled || authClaimSeqRef.current !== claimSeq) return;
          } else {
            setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
          }
          const didPurge = realMember && (purged || pendingPurgeResetRef.current);
          if (didPurge) {
            pendingPurgeResetRef.current = false;
            resetPurgedMemberStates(data.user);
          }
          const isStaleBootProfile =
            realMember &&
            !didPurge &&
            (memberRevBeforeClaim > 0 ||
              getMemberProfileRevision(memberId) !== memberRevBeforeClaim ||
              hasPendingMemberProfileSave(memberId));

          setCookieSessionActive(true, data.user.id);
          setSampleDemoMode(false);
          setUser((prev) => {
            if (isStaleBootProfile && prev && String(prev.id) === String(memberId)) {
              return {
                .../** @type {any} */ (data.user),
                handedness: prev.handedness,
                dominantHand: prev.dominantHand,
                skinToneHex: prev.skinToneHex,
                personalColor: prev.personalColor,
                personalColorLabelKo: prev.personalColorLabelKo,
                gender: prev.gender,
                heightCm: prev.heightCm,
                weightKg: prev.weightKg,
                bodyShape: prev.bodyShape,
              };
            }
            return data.user;
          });
          setShowAuthScreen(false);
          if (!isStaleBootProfile) {
            syncAccountToAvatar(data.user);
          }
          if (realMember) {
            setFaceMemoryChecked(false);
            setHasMemorizedFaceMeta(didPurge ? false : hasMemorizedFaceMetaSync());
            setFaceHydrationTarget(`member:${String(memberId)}:${claimSeq}`);
          } else {
            setHasMemorizedFaceMeta(false);
            setFaceHydrationTarget(null);
          }

          const hasPendingInvite = Boolean(initialLoc.inviteToken || loadPendingInviteToken());
          const presentation = resolveOnboardingPresentation(
            data.user,
            data.user.garmentCount,
            initialLoc.authResult
          );
          const shouldAutoOnboard =
            !browserDeletion && !hasPendingInvite && !onboardingAutoPromptedRef.current && presentation === 'wizard';
          if (shouldAutoOnboard) {
            onboardingAutoPromptedRef.current = true;
            setOnboardingStep(resolveInitialOnboardingStep(data.user, data.user.garmentCount));
            setOnboardingOpen(true);
          }

          if (initialLoc.authResult === 'google_linked') {
            showToast(
              langRef.current === 'en'
                ? 'Google account linked successfully.'
                : 'Google 계정이 성공적으로 연결되었습니다.'
            );
          } else if (initialLoc.authError) {
            showToast(formatOAuthErrorMessage(initialLoc.authError, langRef.current));
          }

          if (!isEmbedMode && typeof window !== 'undefined' && !initialLoc.inviteToken) {
            const subPath = stripAppBasePath(window.location.pathname, appBasePath);
            if (
              subPath === '/login' ||
              subPath === '/login/' ||
              initialLoc.authResult ||
              initialLoc.authError
            ) {
              const targetSub = subPath === '/login' ? '/' : subPath;
              window.history.replaceState({}, '', toAppPath(targetSub, appBasePath));
            }
          }
        } else {
          setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
          setStoredToken(null);
          setCookieSessionActive(false);
          if (initialLoc.inviteToken) {
            // Keep unauthenticated visitor on InviteLandingOverlay so they see inviter preview first
            setSampleDemoMode(false);
            setUser(null);
            setShowAuthScreen(false);
          } else if (isAppRouteMount) {
            setSampleDemoMode(false);
            setUser(null);
            setShowAuthScreen(true);
            if (typeof window !== 'undefined' && !isSampleDemoRequest(window.location.search)) {
              window.history.replaceState({}, '', buildAppLoginPath(appBasePath));
            }
          } else {
            setSampleDemoMode(true);
            setUser(DEFAULT_LOCAL_USER);
            syncAccountToAvatar(DEFAULT_LOCAL_USER);
          }
        }
    })()
      .catch(() => {
        if (cancelled) return;
        setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
        setStoredToken(null);
        setCookieSessionActive(false);
        if (initialLoc.inviteToken) {
          setSampleDemoMode(false);
          setUser(null);
          setShowAuthScreen(false);
        } else if (isAppRouteMount) {
          // Confirmed Option A: unauthenticated `/app` visit shows Login screen first (with Sample Closet button)
          setSampleDemoMode(false);
          setUser(null);
          setShowAuthScreen(true);
          if (typeof window !== 'undefined' && !isSampleDemoRequest(window.location.search)) {
            window.history.replaceState({}, '', buildAppLoginPath(appBasePath));
          }
        } else {
          setSampleDemoMode(true);
          setUser(DEFAULT_LOCAL_USER);
          syncAccountToAvatar(DEFAULT_LOCAL_USER);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setAuthReady(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    appBasePath,
    browserDeletion,
    initialLoc.authError,
    initialLoc.authResult,
    initialLoc.inviteToken,
    initialLoc.showAuth,
    initialLoc.sampleLink,
    isAppRouteMount,
    isEmbedMode,
    resetPurgedMemberStates,
    shouldProbeSession,
    showToast,
    syncAccountToAvatar,
  ]);

  const isSampleProfileUser = Boolean(user?.isSampleDemo || isSiteDemoUser(user));

  // Hydrate server-side profile configuration (`handedness`, default: `'right'`)
  useEffect(() => {
    if (!authReady) return undefined;
    let cancelled = false;
    const expectedMemberId = getCurrentDeviceMemberId();
    const startRevision = getMemberProfileRevision(expectedMemberId);
    fetchServerProfileConfig(getAvatarSpecSnapshot().spec.dominantHand)
      .then((cfg) => {
        if (
          cancelled ||
          cfg.stale ||
          getCurrentDeviceMemberId() !== expectedMemberId ||
          getMemberProfileRevision(expectedMemberId) !== startRevision ||
          hasPendingMemberProfileSave(expectedMemberId)
        ) {
          return;
        }
        if (cfg.hasStoredRecord && cfg.handedness !== getAvatarSpecSnapshot().spec.dominantHand) {
          patchAvatarSpec({ dominantHand: cfg.handedness }, { persist: !isSampleProfileUser });
        }
        setUser((prev) =>
          prev
            ? {
                ...prev,
                handedness: cfg.handedness,
                dominantHand: cfg.handedness,
              }
            : prev
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authReady, isSampleProfileUser, user?.id]);

  // Wave 5: Complete Toss Payments live redirect checkout (?billing=success&paymentKey=...&orderId=...)
  useEffect(() => {
    if (!authReady || !user?.id || user?.isSampleDemo || typeof window === 'undefined') {
      return undefined;
    }
    const params = new URLSearchParams(window.location.search);
    const billingResult = params.get('billing');
    if (billingResult !== 'success' && billingResult !== 'fail') return undefined;

    let cancelled = false;
    const stripBillingParams = () => {
      params.delete('billing');
      params.delete('paymentKey');
      params.delete('orderId');
      params.delete('amount');
      params.delete('code');
      params.delete('message');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash || ''}`;
      window.history.replaceState(window.history.state, '', nextUrl);
    };

    if (billingResult === 'fail') {
      const failMsg =
        params.get('message') ||
        tx(lang, '결제가 취소되었거나 완료되지 않았어요.', 'Payment was cancelled or incomplete.');
      stripBillingParams();
      emitStatusCapsule(failMsg);
      return undefined;
    }

    const paymentKey = String(params.get('paymentKey') || '').trim();
    const orderId = String(params.get('orderId') || '').trim();
    stripBillingParams();
    if (!paymentKey || !orderId) return undefined;

    apiFetch('/billing/confirm', {
      method: 'POST',
      body: JSON.stringify({ orderId, paymentKey, provider: 'toss_portone' }),
    })
      .then(/** @param {{ user?: typeof user }} res */ (res) => {
        if (cancelled) return;
        if (res?.user) {
          setUser((prev) => mergeServerUser(prev, res.user));
        }
        triggerHaptic('success');
        emitStatusCapsule(
          tx(lang, 'iNVTRY Pro 결제가 완료되었어요', 'iNVTRY Pro subscription is now active')
        );
      })
      .catch((err) => {
        if (cancelled) return;
        triggerHaptic('warning');
        emitStatusCapsule(
          localizeApiMessage(err?.message, lang) ||
            tx(lang, '결제 승인 확인에 실패했어요.', 'Could not confirm payment.')
        );
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, user?.id, user?.isSampleDemo, lang]);

  // Wave 5: Lazy-resume any interrupted in-flight async VTON job across reloads/tab switches
  useEffect(() => {
    if (!authReady || !user?.id || user?.isSampleDemo || typeof window === 'undefined') {
      return undefined;
    }
    let hasPendingJob = false;
    try {
      hasPendingJob = Boolean(window.sessionStorage.getItem('ainventory_active_vton_job_v1'));
    } catch {
      hasPendingJob = false;
    }
    if (!hasPendingJob) return undefined;

    const controller = new AbortController();
    emitStatusCapsule(
      tx(lang, '진행 중이던 AI 피팅 결과를 확인하고 있어요', 'Checking your in-progress AI try-on')
    );
    import('./services/vton2DService.ts')
      .then((mod) => mod.resumeActiveVtonJobIfAny({ signal: controller.signal }))
      .then((finalJob) => {
        if (controller.signal.aborted || !finalJob) return;
        if (finalJob.status === 'completed') {
          triggerHaptic('success');
          emitStatusCapsule(
            tx(lang, '이전 AI 피팅이 완료되었어요', 'Your previous AI try-on is ready')
          );
          setRefreshKey((k) => k + 1);
        } else if (finalJob.status === 'failed') {
          triggerHaptic('warning');
          emitStatusCapsule(
            [
              tx(lang, '피팅 생성을 완료하지 못했어요.', 'Could not finish the AI try-on.'),
              vtonQuotaNotice(finalJob, lang),
            ]
              .filter(Boolean)
              .join(' ')
          );
        }
      })
      .catch(() => {});

    return () => {
      controller.abort();
    };
  }, [authReady, user?.id, user?.isSampleDemo, lang]);

  // Hydrate shared closets + private wishlist overview for authenticated members
  const isAuthenticatedMember = Boolean(
    user && Number(user.id) > 0 && !user.isSampleDemo && !isSiteDemoUser(user)
  );

  const requestFreshClosetsOverviewOnce = useCallback(() => {
    const currentGen = closetAccessGeneration.get();
    if (staleOverviewRetryGenRef.current === currentGen) return false;
    staleOverviewRetryGenRef.current = currentGen;
    setRefreshKey((k) => k + 1);
    return true;
  }, []);

  const purgeLostClosetsFromOverview = useCallback(
    async (overview, extraKnownKeys, expectedGeneration) => {
      if (
        !overview ||
        overview._fromOfflineCache ||
        !Array.isArray(overview.realClosets) ||
        overview.realClosets.length === 0
      ) {
        return null;
      }
      if (
        typeof expectedGeneration === 'number' &&
        !closetAccessGeneration.isSame(expectedGeneration)
      ) {
        return null;
      }
      const currentUser = activeUserRef.current;
      const expectedMemberId = currentUser?.id;
      const expectedBucketKey = resolveLostClosetBucketKey();
      if (
        typeof expectedGeneration === 'number' &&
        !closetAccessGeneration.isSame(expectedGeneration, expectedBucketKey)
      ) {
        return null;
      }
      const prevRealClosetKeys = closetsOverviewRef.current.realClosets
        .map((c) => String(c?.closetKey || '').trim())
        .filter(Boolean);
      const currentDefaultKey = String(currentUser?.defaultCloset || '').trim();
      const nextWishlist = overview.wishlistCloset || closetsOverviewRef.current.wishlistCloset;
      const currentWishlistKey = String(
        nextWishlist?.closetKey || currentUser?.wishlistClosetKey || ''
      ).trim();
      const validClosetKeys = [
        ...overview.realClosets.map((c) => String(c?.closetKey || '').trim()).filter(Boolean),
        ...(currentDefaultKey ? [currentDefaultKey] : []),
        ...(currentWishlistKey ? [currentWishlistKey] : []),
        'sample',
      ];
      /** @type {import('./utils/offlineSync.ts').LostClosetsPurgeStatus} */
      let purgeStatus = { confirmed: true, skippedStale: false };
      await purgeLostClosetsOfflineCache(
        validClosetKeys,
        [...prevRealClosetKeys, ...(extraKnownKeys || [])],
        { expectedGeneration },
        (status) => {
          purgeStatus = status;
        }
      );
      if (
        activeUserRef.current?.id !== expectedMemberId ||
        resolveLostClosetBucketKey() !== expectedBucketKey
      ) {
        return null;
      }
      if (purgeStatus.skippedStale) {
        return null;
      }
      const expectedPostGen = purgeStatus.committedGeneration ?? expectedGeneration;
      if (
        typeof expectedPostGen === 'number' &&
        !closetAccessGeneration.isSame(expectedPostGen, expectedBucketKey)
      ) {
        return null;
      }
      const canKeepFreshMembership =
        !purgeStatus.confirmed &&
        !overview._fromOfflineCache &&
        typeof expectedGeneration === 'number';
      if (canKeepFreshMembership) {
        confirmClosetMembershipFromServer(
          overview.realClosets.map((c) => c?.closetKey),
          purgeStatus.committedGeneration ?? expectedGeneration,
          expectedBucketKey
        );
      }
      return {
        realClosets: filterDeniedClosets(overview.realClosets, expectedBucketKey),
        wishlistCloset: nextWishlist,
      };
    },
    []
  );

  useEffect(() => {
    if (!authReady || !isAuthenticatedMember) {
      setOfflineDefaultClosetKey(null);
      setClosetsOverview({
        realClosets: [],
        wishlistCloset: {
          id: 0,
          closetKey: null,
          closetType: 'wishlist',
          name: '사고 싶은 옷',
          isPrivate: true,
          itemCount: 0,
          totalPrice: 0,
        },
      });
      setActiveRealClosetKey('');
      setWishlistGarments([]);
      return undefined;
    }

    let cancelled = false;
    const expectedUserId = user.id;
    const expectedGeneration = closetAccessGeneration.get();
    setOfflineDefaultClosetKey(user.defaultCloset);
    apiFetch('/closets')
      .then(
        /** @param {{ realClosets?: any[], wishlistCloset?: any, _fromOfflineCache?: boolean }} res */
        async (res) => {
          if (cancelled || activeUserRef.current?.id !== expectedUserId) return;
          if (!closetAccessGeneration.isSame(expectedGeneration)) return;
          const realClosets = Array.isArray(res?.realClosets) ? res.realClosets : [];
          const fallbackWishlist = res?.wishlistCloset ?? {
            id: 0,
            closetKey: null,
            closetType: 'wishlist',
            name: '사고 싶은 옷',
            isPrivate: true,
            itemCount: 0,
            totalPrice: 0,
          };
          let overview = {
            realClosets: filterDeniedClosets(realClosets),
            wishlistCloset: fallbackWishlist,
          };
          if (!isEffectivelyOffline() && !res?._fromOfflineCache && realClosets.length > 0) {
            const refreshed = await purgeLostClosetsFromOverview(res, [activeRealClosetKeyRef.current], expectedGeneration);
            if (!refreshed || cancelled || activeUserRef.current?.id !== expectedUserId) return;
            overview = {
              realClosets: refreshed.realClosets,
              wishlistCloset: res?.wishlistCloset ?? fallbackWishlist,
            };
          }
          setClosetsOverview(overview);
          setActiveRealClosetKey((prev) => {
            const validKeys = new Set(overview.realClosets.map((c) => c.closetKey));
            if (prev && validKeys.has(prev)) return prev;
            const stored = loadStoredRealClosetKey(user.id);
            if (stored && validKeys.has(stored)) return stored;
            const firstShared = overview.realClosets.find((c) => c.closetType === 'shared');
            if (firstShared) return firstShared.closetKey;
            return user.defaultCloset || overview.realClosets[0]?.closetKey || '';
          });
        }
      )
      .catch(() => {
        // Offline fallback keeps defaultCloset active
      });

    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    isAuthenticatedMember,
    user?.id,
    user?.defaultCloset,
    refreshKey,
    purgeLostClosetsFromOverview,
  ]);

  const activeCloset = activeRealClosetKey || user?.defaultCloset || 'sample';
  const personalCalendarCloset = user?.defaultCloset || activeCloset;
  const wishlistClosetKey =
    closetsOverview.wishlistCloset?.closetKey || user?.wishlistClosetKey || null;

  useEffect(() => {
    activeRealClosetKeyRef.current = activeRealClosetKey;
  }, [activeRealClosetKey]);

  useEffect(() => {
    closetsOverviewRef.current = closetsOverview;
  }, [closetsOverview]);

  useEffect(() => {
    accessLossHandledClosetRef.current = '';
    lastRecoveryTargetClosetRef.current = '';
    lastVisibilityOverviewAtRef.current = 0;
    staleOverviewRetryGenRef.current = -1;
  }, [user?.id]);

  const handleSharedClosetAccessLost = useCallback(
    /** @param {string} rawLostClosetKey */
    (rawLostClosetKey) => {
      const lostClosetKey = String(rawLostClosetKey || '').trim();
      if (!lostClosetKey || lostClosetKey === 'sample' || !isAuthenticatedMember) return false;
      const currentUser = activeUserRef.current;
      const defaultClosetKey = String(currentUser?.defaultCloset || '').trim();
      const personalClosetKey =
        closetsOverviewRef.current.realClosets.find(
          (c) => c.isDefaultPersonal && c.closetKey && c.closetKey !== lostClosetKey
        )?.closetKey || '';
      const fallbackClosetKey =
        defaultClosetKey && defaultClosetKey !== lostClosetKey
          ? defaultClosetKey
          : personalClosetKey;

      // 기본 옷장 자체나 방금 돌아간 옷장이 실패하면 무한 재시도를 막습니다.
      if (
        !fallbackClosetKey ||
        fallbackClosetKey === lostClosetKey ||
        lostClosetKey === defaultClosetKey ||
        lostClosetKey === lastRecoveryTargetClosetRef.current
      ) {
        return false;
      }
      if (accessLossHandledClosetRef.current === lostClosetKey) {
        return false;
      }
      accessLossHandledClosetRef.current = lostClosetKey;
      lastRecoveryTargetClosetRef.current = fallbackClosetKey;

      garmentsMutationSeqRef.current += 1;
      setGarments([]);
      setExpiredSharedCloset(null);
      setGarmentsLoading(true);
      setPreEquippedGarment((prev) =>
        prev && String(prev.closet_owner || '') === lostClosetKey ? null : prev
      );
      setStudioSessionKey((k) => k + 1);
      setSelectedItemId(null);
      if (
        !isEmbedMode &&
        typeof window !== 'undefined' &&
        stripAppBasePath(window.location.pathname, appBasePath).startsWith('/item/')
      ) {
        window.history.replaceState({}, '', toAppPath('/closet', appBasePath));
      }
      setSharedClosetModalOpen(false);
      setFirstGuideAddModalOpen(false);
      setWardrobeMode('real');
      setClosetsOverview((prev) => ({
        ...prev,
        realClosets: prev.realClosets.filter((c) => c.closetKey !== lostClosetKey),
      }));

      clearStoredRealClosetKey(currentUser?.id, lostClosetKey);
      activeRealClosetKeyRef.current = fallbackClosetKey;
      setActiveRealClosetKey(fallbackClosetKey);
      // 403/404 for one closet may only add it to the denied list, never re-allow another.
      void purgeDeniedClosetOfflineCache(lostClosetKey);
      setRefreshKey((k) => k + 1);

      showToast(
        tx(
          langRef.current,
          '이 공유 옷장을 더 볼 수 없어요. 내 옷장으로 돌아왔어요.',
          'You can no longer see this shared closet. Back to your own closet.'
        )
      );
      return true;
    },
    [appBasePath, isAuthenticatedMember, isEmbedMode, showToast]
  );

  const applySharedClosetOfflineExpired = useCallback((closetKey) => {
    const cleanKey = String(closetKey || '').trim();
    if (!cleanKey || cleanKey === 'sample') return;
    garmentsMutationSeqRef.current += 1;
    setGarments([]);
    setGarmentsLoading(false);
    setPreEquippedGarment((prev) =>
      prev && String(prev.closet_owner || '') === cleanKey ? null : prev
    );
    setExpiredSharedCloset({
      closetKey: cleanKey,
      message: tx(
        langRef.current,
        '공유 옷장은 7일 넘게 연결되지 않으면 오프라인에서 볼 수 없어요. 인터넷에 연결하면 바로 다시 보여요.',
        "Shared closets can't be viewed offline after more than 7 days without connecting. Connect to the internet to see it again right away."
      ),
    });
  }, []);

  // 앱이 다시 전면으로 올라올 때, 그리고 공유 옷장이 열려 있는 동안 1분마다 권한 해제를 확인합니다.
  useEffect(() => {
    if (!authReady || !isAuthenticatedMember || typeof document === 'undefined') {
      return undefined;
    }
    let cancelled = false;
    const expectedUserId = user?.id;
    const isSharedClosetOnScreen = () => {
      const activeKey = activeRealClosetKeyRef.current;
      const defaultKey = String(activeUserRef.current?.defaultCloset || '').trim();
      const meta = closetsOverviewRef.current.realClosets.find((c) => c.closetKey === activeKey);
      if (!activeKey || activeKey === 'sample') return false;
      if (!meta) return activeKey !== defaultKey;
      const hasMultipleMembers =
        (typeof meta.memberCount === 'number' && meta.memberCount > 1) ||
        (Array.isArray(meta.members) && meta.members.length > 1);
      if (hasMultipleMembers) return true;
      if (typeof meta.memberCount === 'number' && meta.memberCount <= 1) return false;
      return meta.closetType === 'shared';
    };
    /** @param {{ onlyIfLost?: boolean }} [options] */
    const checkClosetAccess = ({ onlyIfLost = false } = {}) => {
      if (document.visibilityState !== 'visible') return;
      if (isEffectivelyOffline()) return;
      lastVisibilityOverviewAtRef.current = Date.now();

      const expectedGeneration = closetAccessGeneration.get();
      apiFetch('/closets')
        .then(
          /** @param {{ realClosets?: any[], wishlistCloset?: any, _fromOfflineCache?: boolean }} res */
          async (res) => {
            if (cancelled || activeUserRef.current?.id !== expectedUserId) return;
            if (isEffectivelyOffline()) return;
            if (!closetAccessGeneration.isSame(expectedGeneration)) return;
            if (!res || res._fromOfflineCache || !Array.isArray(res.realClosets)) return;
            const currentActiveKey = activeRealClosetKeyRef.current;
            const stillMember = res.realClosets.some((c) => c.closetKey === currentActiveKey);
            const isActiveShared = isSharedClosetOnScreen();
            // 서버가 빈 목록을 주면 옷장 조회 권한이 꺼진 것입니다. 열린 공유 옷장만 닫고 캐시는 두어요.
            if (res.realClosets.length === 0) {
              if (isActiveShared) handleSharedClosetAccessLost(currentActiveKey);
              return;
            }
            if (onlyIfLost && (stillMember || !isActiveShared)) return;
            const nextOverview = await purgeLostClosetsFromOverview(
              res,
              isActiveShared && !stillMember ? [currentActiveKey] : [],
              expectedGeneration
            );
            if (!nextOverview || cancelled || activeUserRef.current?.id !== expectedUserId) return;
            if (isActiveShared && !stillMember) {
              handleSharedClosetAccessLost(currentActiveKey);
              return;
            }
            setClosetsOverview(nextOverview);
          }
        )
        .catch(() => {
          // 네트워크 오류나 5xx, 401에서는 기존 오프라인 옷장과 캐시를 유지합니다.
        });
    };
    const onVisibilityChange = () => {
      if (Date.now() - lastVisibilityOverviewAtRef.current >= 60_000) checkClosetAccess();
    };
    const timer = window.setInterval(() => {
      if (isSharedClosetOnScreen()) checkClosetAccess({ onlyIfLost: true });
    }, 60_000);
    const MAX_EXPIRY_TIMER_MS = 24 * 60 * 60 * 1000;
    /** @type {number | null} */
    let expiryTimerId = null;
    const clearExpiryTimer = () => {
      if (expiryTimerId !== null) {
        window.clearTimeout(expiryTimerId);
        expiryTimerId = null;
      }
    };
    const checkSharedClosetExpiry = () => {
      clearExpiryTimer();
      if (cancelled || !isSharedClosetOnScreen()) return;
      const targetKey = activeRealClosetKeyRef.current;
      void getSharedClosetExpiryState(targetKey).then((state) => {
        if (cancelled || activeRealClosetKeyRef.current !== targetKey) return;
        if (state.expired) {
          applySharedClosetOfflineExpired(targetKey);
          return;
        }
        if (typeof state.expiresAt === 'number') {
          const remaining = Math.max(0, state.expiresAt - Date.now());
          const delay = Math.min(remaining + 1, MAX_EXPIRY_TIMER_MS);
          expiryTimerId = window.setTimeout(checkSharedClosetExpiry, delay);
        }
      });
    };
    checkSharedClosetExpiry();
    document.addEventListener('visibilitychange', checkSharedClosetExpiry);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', checkSharedClosetExpiry);
    window.addEventListener('pageshow', checkSharedClosetExpiry);
    return () => {
      cancelled = true;
      clearExpiryTimer();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', checkSharedClosetExpiry);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', checkSharedClosetExpiry);
      window.removeEventListener('pageshow', checkSharedClosetExpiry);
    };
  }, [
    authReady,
    isAuthenticatedMember,
    user?.id,
    activeRealClosetKey,
    closetsOverview,
    refreshKey,
    applySharedClosetOfflineExpired,
    handleSharedClosetAccessLost,
    purgeLostClosetsFromOverview,
  ]);

  useEffect(() => {
    if (!isAuthenticatedMember || !activeCloset || activeCloset === 'sample') return undefined;
    const cleanCloset = String(activeCloset).trim();
    const showPendingLaundryNotice = () => {
      const notice = consumeLaundryCompletionNotice(cleanCloset);
      const message = formatLaundryCompletionSkipNotice(notice, langRef.current);
      if (!message) return;
      triggerHaptic('warning');
      showToast(message);
    };
    // Wait for the message of the action itself, or it would cover this one
    const laundryNotice = createAfterStatusCapsule(showPendingLaundryNotice);
    laundryNotice.schedule();
    const onLaundryChanged = (ev) => {
      if (ev?.type !== 'storage') {
        const detail = ev?.detail;
        if (detail?.closetKey && detail.closetKey !== cleanCloset) return;
        if (detail?.memberId && detail.memberId !== getCurrentDeviceMemberId()) return;
      }
      laundryNotice.schedule();
    };
    window.addEventListener(LAUNDRY_BASKET_EVENT, onLaundryChanged);
    window.addEventListener('storage', onLaundryChanged);
    return () => {
      laundryNotice.cancel();
      window.removeEventListener(LAUNDRY_BASKET_EVENT, onLaundryChanged);
      window.removeEventListener('storage', onLaundryChanged);
    };
  }, [isAuthenticatedMember, activeCloset, showToast]);

  // Quietly pre-warm sample garments & active landing chunk during browser idle while user is on Login screen
  useEffect(() => {
    if (!showAuthScreen || typeof window === 'undefined') return undefined;
    let cancelled = false;
    const cancelIdle = scheduleIdleTask(() => {
      if (cancelled) return;
      void prefetchSampleGarments();
      void import('./components/OutfitStudioView.jsx').catch(() => {});
      void import('./services/vton2DService.ts')
        .then((m) => m.loadShowcaseDemoVtonSlices('stylized_isometric'))
        .catch(() => {});
      if (!isEmbedMode) {
        void import('./components/WardrobeView.jsx').catch(() => {});
      }
    }, 550);
    return () => {
      cancelled = true;
      cancelIdle();
    };
  }, [showAuthScreen, isEmbedMode]);

  // Load inventory garments (+ private wishlist when authenticated) for Closet, Detail, Outfits, Calendar & Stats
  useEffect(() => {
    if (!authReady || (showAuthScreen && !loginPortal)) return undefined;
    if (!user && pendingInviteToken) return undefined;
    let cancelled = false;
    let settled = false;
    const seqAtStart = garmentsMutationSeqRef.current;
    const q = encodeURIComponent(activeCloset);
    const includeWishParam = isAuthenticatedMember ? '&include_wishlist=1' : '';

    if (activeCloset === 'sample') {
      const prefetched = getPrefetchedSampleGarments();
      if (prefetched && prefetched.length > 0) {
        setGarments((prev) => (prev.length > 0 ? prev : prefetched));
        setGarmentsLoading(false);
      }
    }

    // Safety net: if sample closet network fetch takes > 2.2s on slow mobile/proxy links,
    // immediately hydrate the bundled sample catalog so Closet & Outfits never stall on empty skeletons.
    const provisionalFallbackTimer =
      activeCloset === 'sample' && typeof window !== 'undefined'
        ? window.setTimeout(() => {
            if (cancelled || settled || garmentsMutationSeqRef.current !== seqAtStart) return;
            void loadInstantSampleGarmentsFallback().then((fallbackList) => {
              if (cancelled || settled || garmentsMutationSeqRef.current !== seqAtStart) return;
              if (fallbackList.length > 0) {
                setGarments((prev) => (prev.length > 0 ? prev : fallbackList));
                setGarmentsLoading(false);
              }
            });
          }, 2200)
        : null;

    apiFetch(`/garments?closet=${q}${includeWishParam}`, { timeoutMs: 8000 })
      .then((res) => {
        if (cancelled || garmentsMutationSeqRef.current !== seqAtStart) return;
        settled = true;
        const nextList = Array.isArray(res?.garments) ? res.garments : [];
        setGarmentsLoadedCloset(activeCloset);
        if (nextList.length > 0 || activeCloset !== 'sample') {
          setGarments(nextList);
        } else {
          void loadInstantSampleGarmentsFallback().then((fallbackList) => {
            if (!cancelled && garmentsMutationSeqRef.current === seqAtStart) {
              setGarments(fallbackList);
            }
          });
        }
        if (Array.isArray(res?.wishlistGarments)) {
          setWishlistGarments(res.wishlistGarments);
        }
        setExpiredSharedCloset(null);
      })
      .catch((err) => {
        if (!cancelled && garmentsMutationSeqRef.current === seqAtStart) {
          settled = true;
          if (err?.data?.code === SHARED_CLOSET_OFFLINE_EXPIRED_CODE) {
            applySharedClosetOfflineExpired(activeCloset);
            return;
          }
          if (!isEffectivelyOffline() && isClosetAccessLost(err)) {
            if (handleSharedClosetAccessLost(activeCloset)) {
              return;
            }
          }
          const activeLang = langRef.current;
          showToast(
            localizeApiMessage(err?.message, activeLang) ||
              tx(activeLang, '옷장을 불러오지 못했습니다.', 'Failed to load wardrobe.')
          );
        }
      })
      .finally(() => {
        settled = true;
        if (provisionalFallbackTimer !== null) {
          window.clearTimeout(provisionalFallbackTimer);
        }
        if (!cancelled && garmentsMutationSeqRef.current === seqAtStart) {
          setGarmentsLoading(false);
        }
      });

    return () => {
      cancelled = true;
      if (provisionalFallbackTimer !== null) {
        window.clearTimeout(provisionalFallbackTimer);
      }
    };
  }, [
    activeCloset,
    applySharedClosetOfflineExpired,
    authReady,
    handleSharedClosetAccessLost,
    isAuthenticatedMember,
    loginPortal,
    pendingInviteToken,
    refreshKey,
    showAuthScreen,
    showToast,
    user,
  ]);

  const activeGarments = useMemo(
    () => filterActiveClosetGarments(garments),
    [garments]
  );

  const isSiteDemo = isSiteDemoUser(user);
  const [outfitsReloadKey, setOutfitsReloadKey] = useState(0);
  const [demoOutfitsState, setDemoOutfitsState] = useState(
    /** @type {{ closetOwner: string, list: any[], loading: boolean, failed: boolean }} */ ({
      closetOwner: '',
      list: [],
      loading: false,
      failed: false,
    })
  );
  const handleRetryOutfits = useCallback(() => {
    setOutfitsReloadKey((k) => k + 1);
  }, []);
  const shouldFetchOutfits =
    activeTab === 'stats' || (isSiteDemo && refreshKey >= 0 && hasDemoOutfitOnlyWearLogs(activeCloset));

  useEffect(() => {
    if (!authReady || (showAuthScreen && !loginPortal)) {
      setDemoOutfitsState({ closetOwner: '', list: [], loading: false, failed: false });
      return undefined;
    }
    if (!shouldFetchOutfits) {
      setDemoOutfitsState((prev) =>
        prev.closetOwner && prev.closetOwner !== activeCloset
          ? { closetOwner: '', list: [], loading: false, failed: false }
          : prev
      );
      return undefined;
    }
    let cancelled = false;
    setDemoOutfitsState((prev) => ({
      closetOwner: activeCloset,
      list: prev.closetOwner === activeCloset ? prev.list : [],
      loading: true,
      failed: false,
    }));
    apiFetch(`/outfits?closet=${encodeURIComponent(activeCloset)}`)
      .then(/** @param {{ outfits?: any[], _fromOfflineCache?: boolean }} res */ (res) => {
        if (cancelled) return;
        const hasValidList = Array.isArray(res?.outfits);
        setDemoOutfitsState({
          closetOwner: activeCloset,
          list: hasValidList ? res.outfits : [],
          loading: false,
          // 서버 대신 기기에 남은 목록이 왔으면 최신인지 알 수 없습니다.
          failed: !hasValidList || Boolean(res?._fromOfflineCache),
        });
      })
      .catch(() => {
        if (!cancelled) {
          setDemoOutfitsState({
            closetOwner: activeCloset,
            list: [],
            loading: false,
            failed: true,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [shouldFetchOutfits, authReady, showAuthScreen, loginPortal, activeCloset, refreshKey, outfitsReloadKey]);

  const demoOutfitItemsMap = useMemo(
    () =>
      isSiteDemo &&
      demoOutfitsState.closetOwner === activeCloset &&
      !demoOutfitsState.loading &&
      !demoOutfitsState.failed
        ? buildDemoOutfitItemsMap(demoOutfitsState.list)
        : null,
    [isSiteDemo, demoOutfitsState, activeCloset]
  );

  // Merge browser-only demo wear logs once for the shared site-demo account.
  // CalendarView keeps raw `garments` so its before/after save snapshots do not double-count.
  const displayGarments = useMemo(
    () =>
      isSiteDemo && refreshKey >= 0
        ? withDemoWearLogs(garments, activeCloset, demoOutfitItemsMap)
        : garments,
    [isSiteDemo, garments, activeCloset, demoOutfitItemsMap, refreshKey]
  );

  const activeDisplayGarments = useMemo(
    () => filterActiveClosetGarments(displayGarments),
    [displayGarments]
  );

  const isFirstGuideSampleMode = Boolean(!user || user.isSampleDemo || isSiteDemoUser(user));
  const firstGuideClosetKey = activeCloset || 'sample';
  /** @type {import('./services/firstGuide.ts').FirstGuideScope} */
  const firstGuideScope = useMemo(
    () => ({
      memberId: isFirstGuideSampleMode ? 'sample' : user?.id,
      closet: firstGuideClosetKey,
      isSample: isFirstGuideSampleMode,
    }),
    [isFirstGuideSampleMode, user?.id, firstGuideClosetKey]
  );
  const firstGuideScopeKey = `${firstGuideScope.isSample ? 'sample' : String(firstGuideScope.memberId ?? '')}:${firstGuideScope.closet}`;
  const firstGuideScopeRef = useRef(firstGuideScope);
  const firstGuideScopeKeyRef = useRef(firstGuideScopeKey);
  const currentCalendarClosetRef = useRef(personalCalendarCloset || 'sample');
  useEffect(() => {
    firstGuideScopeRef.current = firstGuideScope;
    firstGuideScopeKeyRef.current = firstGuideScopeKey;
  }, [firstGuideScope, firstGuideScopeKey]);
  useEffect(() => {
    currentCalendarClosetRef.current = personalCalendarCloset || 'sample';
  }, [personalCalendarCloset]);

  const [firstGuideResolved, setFirstGuideResolved] = useState(
    /** @type {{ scopeKey: string, state: import('./services/firstGuide.ts').FirstGuideState | null }} */ ({
      scopeKey: '',
      state: null,
    })
  );
  const resolvedFirstGuideScopeRef = useRef('');
  const [currentLookInfo, setCurrentLookInfo] = useState(
    /** @type {{ scopeKey: string, closet: string, itemIds: number[] }} */ ({
      scopeKey: '',
      closet: '',
      itemIds: [],
    })
  );
  const [openTodayDrawerNonce, setOpenTodayDrawerNonce] = useState(0);
  const [consumedOpenTodayDrawerNonce, setConsumedOpenTodayDrawerNonce] = useState(0);

  useEffect(() => {
    if (!authReady || showAuthScreen || !user || garmentsLoading) return undefined;
    if (resolvedFirstGuideScopeRef.current === firstGuideScopeKey) return undefined;
    const stored = loadStoredFirstGuideState(firstGuideScope);
    if (stored) {
      resolvedFirstGuideScopeRef.current = firstGuideScopeKey;
      setFirstGuideResolved({ scopeKey: firstGuideScopeKey, state: stored });
      return undefined;
    }
    if (firstGuideScope.isSample) {
      resolvedFirstGuideScopeRef.current = firstGuideScopeKey;
      setFirstGuideResolved({
        scopeKey: firstGuideScopeKey,
        state: createInitialFirstGuideState({ isSample: true }),
      });
      return undefined;
    }
    if (hasExistingWearActivity({ garments: activeGarments })) {
      const doneState = createInitialFirstGuideState({
        isSample: false,
        hasExistingWearRecord: true,
      });
      saveFirstGuideState(firstGuideScope, doneState);
      resolvedFirstGuideScopeRef.current = firstGuideScopeKey;
      setFirstGuideResolved({ scopeKey: firstGuideScopeKey, state: doneState });
      return undefined;
    }
    let cancelled = false;
    const q = encodeURIComponent(personalCalendarCloset || firstGuideClosetKey);
    apiFetch(`/calendar?closet=${q}`, { timeoutMs: 6000 })
      .then((res) => {
        if (cancelled) return;
        const entryList = Array.isArray(res?.logs)
          ? res.logs
          : Array.isArray(res?.entries)
            ? res.entries
            : [];
        const initial = createInitialFirstGuideState({
          isSample: false,
          calendarEntries: entryList,
        });
        if (initial.step === 'done') {
          saveFirstGuideState(firstGuideScope, initial);
        }
        resolvedFirstGuideScopeRef.current = firstGuideScopeKey;
        setFirstGuideResolved({ scopeKey: firstGuideScopeKey, state: initial });
      })
      .catch(() => {
        if (cancelled) return;
        resolvedFirstGuideScopeRef.current = firstGuideScopeKey;
        setFirstGuideResolved({
          scopeKey: firstGuideScopeKey,
          state: createInitialFirstGuideState({ isSample: false }),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    showAuthScreen,
    user,
    garmentsLoading,
    firstGuideScope,
    firstGuideScopeKey,
    activeGarments,
    personalCalendarCloset,
    firstGuideClosetKey,
  ]);

  const activeFirstGuideState =
    firstGuideResolved.scopeKey === firstGuideScopeKey ? firstGuideResolved.state : null;

  const activeLookItemIds = useMemo(
    () =>
      currentLookInfo.scopeKey === firstGuideScopeKey &&
      currentLookInfo.closet === firstGuideClosetKey
        ? currentLookInfo.itemIds
        : getCurrentLookItemIds(firstGuideClosetKey),
    [currentLookInfo, firstGuideScopeKey, firstGuideClosetKey]
  );

  const applyFirstGuideEvent = useCallback(
    /** @param {import('./services/firstGuide.ts').FirstGuideEvent} event */
    (event) => {
      setFirstGuideResolved((prev) => {
        if (!prev.state || prev.scopeKey !== firstGuideScopeKeyRef.current) return prev;
        const next = transitionFirstGuideState(prev.state, event);
        if (next === prev.state) return prev;
        saveFirstGuideState(firstGuideScopeRef.current, next);
        return { scopeKey: prev.scopeKey, state: next };
      });
    },
    []
  );

  const handleCurrentLookChange = useCallback(({ closet, itemIds }) => {
    const normalizedCloset = closet || 'sample';
    const scopeKey = firstGuideScopeKeyRef.current;
    const nextIds = Array.isArray(itemIds) ? itemIds : [];
    setCurrentLookInfo((prev) => {
      if (
        prev.scopeKey === scopeKey &&
        prev.closet === normalizedCloset &&
        prev.itemIds.length === nextIds.length &&
        prev.itemIds.every((id, idx) => id === nextIds[idx])
      ) {
        return prev;
      }
      return { scopeKey, closet: normalizedCloset, itemIds: nextIds };
    });
  }, []);

  const handleUserChangedLook = useCallback(
    ({ closet, itemIds }) => {
      if ((closet || 'sample') !== firstGuideClosetKey) return;
      applyFirstGuideEvent({ type: 'LOOK_CHANGED', itemIds });
    },
    [firstGuideClosetKey, applyFirstGuideEvent]
  );

  const handleConsumedOpenTodayDrawer = useCallback((handledNonce) => {
    const nextId = Number(handledNonce);
    if (!Number.isFinite(nextId) || nextId <= 0) return;
    setConsumedOpenTodayDrawerNonce((prev) => (nextId > prev ? nextId : prev));
  }, []);

  const selectedGarment = useMemo(() => {
    if (selectedItemId === null || selectedItemId === undefined) return null;
    return (
      displayGarments.find((g) => Number(g.id) === Number(selectedItemId)) ||
      wishlistGarments.find((g) => Number(g.id) === Number(selectedItemId)) ||
      null
    );
  }, [displayGarments, wishlistGarments, selectedItemId]);

  const handleApplySkinProfile = useCallback(
    /**
     * @param {any} nextProfile
     * @param {{ expectedOwnerId?: string, isCurrentSave?: () => boolean, throwOnError?: boolean, handedness?: 'right' | 'left', skipQueue?: boolean, editedFields?: string[] }} [options]
     */
    async (nextProfile, options = {}) => {
      const expectedOwnerId = options?.expectedOwnerId ?? getCurrentDeviceMemberId();
      const isCurrentSave =
        typeof options?.isCurrentSave === 'function' ? options.isCurrentSave : () => true;
      if (getCurrentDeviceMemberId() !== expectedOwnerId || !isCurrentSave()) return;

      const isRealMember = Boolean(user && !user.isSampleDemo);
      const lockedUserGender =
        user?.genderLocked && (user.gender === 'female' || user.gender === 'male')
          ? user.gender
          : null;
      const explicitGender =
        nextProfile?.gender === 'female' || nextProfile?.gender === 'male'
          ? nextProfile.gender
          : null;
      const explicitGenderConfirmed =
        Boolean(explicitGender) && nextProfile?.genderConfirmed === true;
      const accountGender =
        user?.gender === 'female' || user?.gender === 'male' ? user.gender : null;
      const resolvedGender =
        lockedUserGender ??
        explicitGender ??
        (isRealMember
          ? accountGender ??
            getConfirmedSkinGender(skinProfile) ??
            getConfirmedBodyGender(bodySpec) ??
            null
          : (bodySpec?.gender || skinProfile?.gender) === 'female'
            ? 'female'
            : 'male');
      const shouldMarkConfirmed =
        Boolean(resolvedGender) &&
        (explicitGenderConfirmed || Boolean(lockedUserGender && resolvedGender === lockedUserGender));
      const {
        gender: _ignoredProfileGender,
        genderConfirmed: _ignoredProfileConfirmed,
        ...skinRest
      } = nextProfile || {};

      const canWriteAccountProfile =
        isRealMember &&
        hasUserPermission(user, 'btn:profile:edit') &&
        hasUserPermission(user, 'profile:write');

      if (isRealMember && !canWriteAccountProfile && !isSiteDemoUser(user)) {
        guardUserPermission(user, 'btn:profile:edit');
        if (options?.throwOnError) {
          throw new Error(
            tx(
              lang,
              '현재 계정의 권한으로는 이 작업을 수행할 수 없습니다.',
              'Your account does not have permission to perform this action.'
            )
          );
        }
        return;
      }

      const candidateSkin = resolveSkinProfile(
        { ...skinRest, ...(resolvedGender ? { gender: resolvedGender } : {}) },
        skinProfile || DEFAULT_SKIN_PROFILE
      );
      const currentHandedness = getAvatarSpecSnapshot().spec.dominantHand;
      const requestedHandedness =
        options?.handedness !== undefined ? options.handedness : currentHandedness;
      const profilePatch = resolveProfileBodySavePatch({
        nextSpec: {
          personalColor: candidateSkin.personalColor,
          skinToneHex: candidateSkin.skinToneHex,
        },
        user,
        bodySpec,
        resolvedGender,
        shouldMarkConfirmed,
        handedness: requestedHandedness,
        ...(Array.isArray(options?.editedFields) ? { editedFields: options.editedFields } : {}),
      });

      const runSave = async () => {
        if (getCurrentDeviceMemberId() !== expectedOwnerId || !isCurrentSave()) return;
        let serverUser = null;
        if (canWriteAccountProfile && Object.keys(profilePatch).length > 0) {
          bumpMemberProfileRevision(expectedOwnerId);
          try {
            /** @type {{ user?: typeof user, offlineQueued?: boolean, _fromOfflineCache?: boolean }} */
            const profileRes = await apiFetch('/auth/profile', {
              method: 'POST',
              body: JSON.stringify({
                expectedMemberId: Number(user.id),
                ...profilePatch,
              }),
            });
            if (getCurrentDeviceMemberId() !== expectedOwnerId || !isCurrentSave()) return;
            if (
              !profileRes ||
              profileRes.offlineQueued ||
              profileRes._fromOfflineCache ||
              !profileRes.user ||
              !isMatchingServerUserId(profileRes.user.id, expectedOwnerId)
            ) {
              throw new Error(
                tx(
                  lang,
                  '계정에 저장하지 못했어요. 다시 시도해 주세요.',
                  'Could not save to your account. Please try again.'
                )
              );
            }
            serverUser = profileRes.user;
            bumpMemberProfileRevision(expectedOwnerId);
          } catch (err) {
            if (getCurrentDeviceMemberId() !== expectedOwnerId || !isCurrentSave()) return;
            if (options?.throwOnError) throw err;
            showToast(
              localizeApiMessage(err instanceof Error ? err.message : '', lang) ||
                tx(
                  lang,
                  '계정에 저장하지 못했어요. 다시 시도해 주세요.',
                  'Could not save to your account. Please try again.'
                )
            );
            return;
          }
        }

        if (getCurrentDeviceMemberId() !== expectedOwnerId || !isCurrentSave()) return;
        const saved = saveStoredSkinProfile(
          mergeServerUserIntoSkinInput(skinRest, serverUser, resolvedGender, shouldMarkConfirmed),
          { expectedOwnerId }
        );
        if (!saved) return;
        setSkinProfile(saved);

        setBodySpec((prev) => {
          if (!serverUser) {
            if (!resolvedGender) return prev;
            if (prev.gender === resolvedGender && (!shouldMarkConfirmed || prev.genderConfirmed)) {
              return prev;
            }
            const def = getDefaultBodySpec(resolvedGender);
            return saveStoredBodySpec({
              ...prev,
              gender: resolvedGender,
              ...(shouldMarkConfirmed ? { genderConfirmed: true } : {}),
              heightCm: prev.heightCm || def.heightCm,
              weightKg: prev.weightKg || def.weightKg,
            });
          }
          const mergedBody = mergeServerUserIntoBodyInput(
            prev,
            serverUser,
            resolvedGender,
            shouldMarkConfirmed
          );
          return saveStoredBodySpec(mergedBody.input, {
            omitUnconfirmedGender: !mergedBody.hasConfirmedGender,
          });
        });

        setUser((prev) => {
          if (!prev) return serverUser || prev;
          return {
            ...prev,
            skinToneHex: saved.skinToneHex,
            personalColor: saved.personalColor,
            personalColorLabelKo: saved.personalColorLabelKo,
            ...(resolvedGender ? { gender: resolvedGender } : {}),
            ...(serverUser || {}),
          };
        });

        showToast(
          isSiteDemoUser(user)
            ? tx(lang, '피부톤 미리보기 적용됨 (데모 전용)', 'Skin tone preview applied (Demo)')
            : tx(lang, '피부톤 적용됨', 'Skin tone applied')
        );
        return serverUser;
      };

      if (options?.skipQueue) {
        return await runSave();
      }
      const queued = await enqueueMemberProfileSave(expectedOwnerId, runSave);
      return queued?.status === 'completed' ? queued.value : undefined;
    },
    [user, bodySpec, skinProfile, lang, showToast]
  );

  const handleUpdateBodySpec = useCallback(
    /**
     * @param {any} nextSpec
     * @param {{ expectedOwnerId?: string, isCurrentSave?: () => boolean, throwOnError?: boolean, handedness?: 'right' | 'left', skipQueue?: boolean, editedFields?: string[] }} [options]
     */
    async (nextSpec, options = {}) => {
      const expectedOwnerId = options?.expectedOwnerId ?? getCurrentDeviceMemberId();
      const isCurrentSave =
        typeof options?.isCurrentSave === 'function' ? options.isCurrentSave : () => true;
      if (getCurrentDeviceMemberId() !== expectedOwnerId || !isCurrentSave()) return;

      const isRealMember = Boolean(user && !user.isSampleDemo);
      const lockedUserGender =
        user?.genderLocked && (user.gender === 'female' || user.gender === 'male')
          ? user.gender
          : null;
      const explicitGender =
        nextSpec?.gender === 'female' || nextSpec?.gender === 'male'
          ? nextSpec.gender
          : null;
      const explicitGenderConfirmed =
        Boolean(explicitGender) && nextSpec?.genderConfirmed === true;
      const accountGender =
        user?.gender === 'female' || user?.gender === 'male' ? user.gender : null;
      const resolvedGender =
        lockedUserGender ??
        explicitGender ??
        (isRealMember
          ? accountGender ??
            getConfirmedBodyGender(bodySpec) ??
            getConfirmedSkinGender(skinProfile) ??
            null
          : (bodySpec?.gender || skinProfile?.gender) === 'female'
            ? 'female'
            : 'male');
      const shouldMarkConfirmed =
        Boolean(resolvedGender) &&
        (explicitGenderConfirmed || Boolean(lockedUserGender && resolvedGender === lockedUserGender));
      const {
        gender: _ignoredSpecGender,
        genderConfirmed: _ignoredSpecConfirmed,
        heightEstimated: rawHeightEstimated,
        weightEstimated: rawWeightEstimated,
        heightEdited: rawHeightEdited,
        weightEdited: rawWeightEdited,
        ...specRest
      } = nextSpec || {};

      const canWriteAccountProfile =
        isRealMember &&
        hasUserPermission(user, 'btn:profile:edit') &&
        hasUserPermission(user, 'profile:write');

      if (isRealMember && !canWriteAccountProfile && !isSiteDemoUser(user)) {
        guardUserPermission(user, 'btn:profile:edit');
        if (options?.throwOnError) {
          throw new Error(
            tx(
              lang,
              '현재 계정의 권한으로는 이 작업을 수행할 수 없습니다.',
              'Your account does not have permission to perform this action.'
            )
          );
        }
        return;
      }

      const currentHandedness = getAvatarSpecSnapshot().spec.dominantHand;
      const requestedHandedness =
        options?.handedness !== undefined
          ? options.handedness
          : currentHandedness !== user?.handedness
            ? currentHandedness
            : undefined;
      const profilePatch = resolveProfileBodySavePatch({
        nextSpec: {
          ...specRest,
          ...(rawHeightEstimated !== undefined ? { heightEstimated: rawHeightEstimated } : {}),
          ...(rawWeightEstimated !== undefined ? { weightEstimated: rawWeightEstimated } : {}),
          ...(rawHeightEdited !== undefined ? { heightEdited: rawHeightEdited } : {}),
          ...(rawWeightEdited !== undefined ? { weightEdited: rawWeightEdited } : {}),
        },
        user,
        bodySpec,
        resolvedGender,
        shouldMarkConfirmed,
        handedness: requestedHandedness,
        ...(Array.isArray(options?.editedFields) ? { editedFields: options.editedFields } : {}),
      });

      const runSave = async () => {
        if (getCurrentDeviceMemberId() !== expectedOwnerId || !isCurrentSave()) return;
        let serverUser = null;
        if (canWriteAccountProfile && Object.keys(profilePatch).length > 0) {
          bumpMemberProfileRevision(expectedOwnerId);
          try {
            /** @type {{ user?: typeof user, offlineQueued?: boolean, _fromOfflineCache?: boolean }} */
            const profileRes = await apiFetch('/auth/profile', {
              method: 'POST',
              body: JSON.stringify({ ...profilePatch, expectedMemberId: Number(user.id) }),
            });
            if (getCurrentDeviceMemberId() !== expectedOwnerId || !isCurrentSave()) return;
            if (
              !profileRes ||
              profileRes.offlineQueued ||
              profileRes._fromOfflineCache ||
              !profileRes.user ||
              !isMatchingServerUserId(profileRes.user.id, expectedOwnerId)
            ) {
              throw new Error(
                tx(
                  lang,
                  '계정에 저장하지 못했어요. 다시 시도해 주세요.',
                  'Could not save to your account. Please try again.'
                )
              );
            }
            serverUser = profileRes.user;
            bumpMemberProfileRevision(expectedOwnerId);
          } catch (err) {
            if (getCurrentDeviceMemberId() !== expectedOwnerId || !isCurrentSave()) return;
            if (options?.throwOnError) throw err;
            showToast(
              localizeApiMessage(err instanceof Error ? err.message : '', lang) ||
                tx(
                  lang,
                  '계정에 저장하지 못했어요. 다시 시도해 주세요.',
                  'Could not save to your account. Please try again.'
                )
            );
            return;
          }
        }

        if (getCurrentDeviceMemberId() !== expectedOwnerId || !isCurrentSave()) return;
        const mergedBody = mergeServerUserIntoBodyInput(
          specRest,
          serverUser,
          resolvedGender,
          shouldMarkConfirmed
        );
        const savedBody = saveStoredBodySpec(mergedBody.input, {
          throwOnError: Boolean(options?.throwOnError),
          omitUnconfirmedGender: !mergedBody.hasConfirmedGender,
        });
        setBodySpec(savedBody);

        setSkinProfile((prev) => {
          if (!serverUser) {
            if (!resolvedGender) return prev;
            if (prev?.gender === resolvedGender && (!shouldMarkConfirmed || prev?.genderConfirmed)) {
              return prev;
            }
            return (
              saveStoredSkinProfile(
                {
                  ...prev,
                  gender: resolvedGender,
                  ...(shouldMarkConfirmed ? { genderConfirmed: true } : {}),
                },
                { expectedOwnerId }
              ) ?? prev
            );
          }
          return (
            saveStoredSkinProfile(
              mergeServerUserIntoSkinInput(prev, serverUser, resolvedGender, shouldMarkConfirmed),
              { expectedOwnerId }
            ) ?? prev
          );
        });

        setUser((prev) => {
          if (!prev) return serverUser || prev;
          return {
            ...prev,
            ...(profilePatch.gender !== undefined ? { gender: profilePatch.gender } : {}),
            ...(profilePatch.height_cm !== undefined ? { heightCm: profilePatch.height_cm } : {}),
            ...(profilePatch.weight_kg !== undefined ? { weightKg: profilePatch.weight_kg } : {}),
            ...(profilePatch.body_shape !== undefined ? { bodyShape: profilePatch.body_shape } : {}),
            ...(serverUser || {}),
          };
        });

        showToast(
          isSiteDemoUser(user)
            ? tx(lang, '체형 미리보기 적용됨 (데모 전용)', 'Body profile preview applied (Demo)')
            : tx(lang, '체형 적용됨', 'Body profile applied')
        );
        return serverUser;
      };

      if (options?.skipQueue) {
        return await runSave();
      }
      const queued = await enqueueMemberProfileSave(expectedOwnerId, runSave);
      return queued?.status === 'completed' ? queued.value : undefined;
    },
    [user, bodySpec, skinProfile, lang, showToast]
  );

  const isAdminAccount = hasUserPermission(user, 'admin:manage_roles');

  const appTabs = useMemo(() => getDefaultAppTabs(lang), [lang]);

  const visibleTabs = useMemo(() => {
    if (!isAdminAccount) return appTabs;
    return [
      ...appTabs,
      {
        key: 'admin',
        label: lang === 'en' ? 'Admin' : '관리',
        path: '/admin',
        Icon: ShieldCheck,
      },
    ];
  }, [appTabs, isAdminAccount, lang]);

  const navigateTab = useCallback(
    (tabKey) => {
      const target =
        visibleTabs.find((t) => t.key === tabKey) ||
        (tabKey === 'admin'
          ? { key: 'admin', label: lang === 'en' ? 'Admin' : '관리', path: '/admin', Icon: ShieldCheck }
          : appTabs[0]);
      const requiredPerm = resolveMenuPermissionCode(target.key);
      if (requiredPerm && !guardUserPermission(user, requiredPerm)) {
        return;
      }
      triggerHaptic('selection');
      setSelectedItemId(null);
      setActiveTab(target.key);
      const nextUrlPath = toAppPath(target.path, appBasePath);
      if (
        !isEmbedMode &&
        typeof window !== 'undefined' &&
        window.location.pathname !== nextUrlPath
      ) {
        window.history.pushState({}, '', nextUrlPath);
      }
      if (
        isEmbedMode &&
        typeof window !== 'undefined' &&
        window.parent !== window &&
        target.key !== 'admin'
      ) {
        window.parent.postMessage(
          {
            type: 'ainvtry-live-app-screen',
            screen: target.key,
          },
          window.location.origin
        );
      }
    },
    [appBasePath, appTabs, isEmbedMode, lang, user, visibleTabs]
  );

  const isStatsScreenShown = Boolean(
    authReady &&
      user &&
      !showAuthScreen &&
      !onboardingOpen &&
      !pendingInviteToken &&
      !loginPortal &&
      activeTab === 'stats' &&
      hasUserPermission(user, 'menu:stats')
  );

  const handleFirstGuideAction = useCallback(() => {
    const step = activeFirstGuideState?.step;
    if (step === 'look') {
      const action = resolveFirstGuideAction({
        step,
        activeTab,
        hasCurrentLook: activeLookItemIds.length > 0,
        garmentCount: activeGarments.length,
        isStatsScreenShown,
      });
      if (action === 'add_clothes') {
        if (!guardUserPermission(user, 'btn:closet:add')) return;
        setFirstGuideAddModalOpen(true);
        return;
      }
      if (action === 'go_outfits') {
        navigateTab('outfits');
        return;
      }
      if (action === 'confirm_look') {
        applyFirstGuideEvent({ type: 'LOOK_CONFIRMED', itemIds: activeLookItemIds });
      }
      return;
    }
    if (step === 'record') {
      setOpenTodayDrawerNonce((n) => n + 1);
      navigateTab('calendar');
      return;
    }
    if (step === 'result') {
      if (isStatsScreenShown) {
        applyFirstGuideEvent({ type: 'STATS_VIEWED' });
        return;
      }
      navigateTab('stats');
    }
  }, [
    activeFirstGuideState?.step,
    activeTab,
    activeLookItemIds,
    activeGarments.length,
    applyFirstGuideEvent,
    isStatsScreenShown,
    navigateTab,
    user,
  ]);

  const handleStatsViewed = useCallback(() => {
    applyFirstGuideEvent({ type: 'STATS_VIEWED' });
  }, [applyFirstGuideEvent]);

  const prevFirstGuideStepRef = useRef(null);
  useEffect(() => {
    const currentStep = activeFirstGuideState?.step ?? null;
    const prevStep = prevFirstGuideStepRef.current;
    prevFirstGuideStepRef.current = currentStep;
    if (currentStep === 'result' && prevStep !== 'result' && isStatsScreenShown) {
      applyFirstGuideEvent({ type: 'STATS_VIEWED' });
    }
  }, [activeFirstGuideState?.step, isStatsScreenShown, applyFirstGuideEvent]);

  const handleFirstGuideDismiss = useCallback(() => {
    applyFirstGuideEvent({ type: 'DISMISS' });
  }, [applyFirstGuideEvent]);

  const handleCalendarEntrySaved = useCallback(
    async (payload) => {
      if (activeFirstGuideState?.step !== 'record') return;
      const scopeKeyAtSave = firstGuideScopeKeyRef.current;
      const scopeAtSave = firstGuideScopeRef.current;
      const calendarClosetAtSave = currentCalendarClosetRef.current;
      if (
        !doesSaveEventMatchScope({
          eventMemberId: payload?.memberId,
          eventIsSample: payload?.isSample,
          eventClosetOwner: payload?.closetOwner,
          currentScope: scopeAtSave,
          currentCalendarCloset: calendarClosetAtSave,
        })
      ) {
        return;
      }
      const savedStatus = payload?.status === 'planned' ? 'planned' : 'worn';
      const savedIsEdit = Boolean(payload?.isEdit);
      const savedWornDate = payload?.wornDate;
      const savedTodayDate = payload?.todayDate;
      if (
        !canCompleteRecordStep({
          status: savedStatus,
          isEdit: savedIsEdit,
          wornDate: savedWornDate,
          todayDate: savedTodayDate,
        })
      ) {
        return;
      }
      const studioClosetAtSave = String(scopeAtSave.closet || 'sample').trim() || 'sample';
      const eventClosetOwner = String(payload?.closetOwner || '').trim();
      if (eventClosetOwner !== studioClosetAtSave) {
        applyFirstGuideEvent({
          type: 'ENTRY_SAVED',
          result: createDifferentClosetSaveResult(payload?.itemIds || []),
          isEdit: savedIsEdit,
          wornDate: savedWornDate,
          todayDate: savedTodayDate,
        });
        return;
      }
      /** @type {import('./utils/wardrobeUtilization.ts').GarmentWearLike[]} */
      const beforeList = /** @type {any[]} */ (
        filterActiveClosetGarments(payload?.garmentsSnapshot ?? activeGarments)
      );
      /** @type {import('./utils/wardrobeUtilization.ts').GarmentWearLike[] | null} */
      let afterList = null;
      if (Array.isArray(payload?.afterGarmentsSnapshot)) {
        afterList = /** @type {import('./utils/wardrobeUtilization.ts').GarmentWearLike[]} */ (
          filterActiveClosetGarments(payload.afterGarmentsSnapshot)
        );
      } else if (!isSiteDemoUser(user)) {
        try {
          const res = await apiFetch(`/garments?closet=${encodeURIComponent(eventClosetOwner)}`, {
            timeoutMs: 6000,
          });
          if (Array.isArray(res?.garments)) {
            afterList = filterActiveClosetGarments(res.garments);
          }
        } catch {
          afterList = null;
        }
      }
      if (
        firstGuideScopeKeyRef.current !== scopeKeyAtSave ||
        !doesSaveEventMatchScope({
          eventMemberId: payload?.memberId,
          eventIsSample: payload?.isSample,
          eventClosetOwner: payload?.closetOwner,
          currentScope: firstGuideScopeRef.current,
          currentCalendarCloset: currentCalendarClosetRef.current,
        })
      ) {
        return;
      }
      const result = computeGuideSaveResult({
        beforeGarments: beforeList,
        afterGarments: afterList,
        savedItemIds: payload?.itemIds || [],
        status: savedStatus,
        isSample: isFirstGuideSampleMode,
      });
      applyFirstGuideEvent({
        type: 'ENTRY_SAVED',
        result,
        isEdit: savedIsEdit,
        wornDate: savedWornDate,
        todayDate: savedTodayDate,
      });
    },
    [
      activeFirstGuideState?.step,
      activeGarments,
      user,
      isFirstGuideSampleMode,
      applyFirstGuideEvent,
    ]
  );

  // Enforce menu permission if user lands directly on /admin or a revoked tab URL
  useEffect(() => {
    if (!authReady || showAuthScreen || !user) return;
    const reqPerm = resolveMenuPermissionCode(activeTab);
    if (reqPerm && !hasUserPermission(user, reqPerm)) {
      notifyPermissionDenied({
        permissionCode: reqPerm,
        adminContactEmail: user?.adminContactEmail,
        username: user?.username,
      });
      const fallback =
        appTabs.find((t) => {
          const p = resolveMenuPermissionCode(t.key);
          return !p || hasUserPermission(user, p);
        }) || appTabs[0];
      if (fallback.key !== activeTab) {
        setActiveTab(fallback.key);
        if (!isEmbedMode && typeof window !== 'undefined') {
          window.history.replaceState({}, '', toAppPath(fallback.path, appBasePath));
        }
      }
    }
  }, [activeTab, appBasePath, appTabs, authReady, isEmbedMode, showAuthScreen, user]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleBrandNavigate = (event) => {
      const targetKey = typeof event?.detail === 'string' ? event.detail : 'outfits';
      navigateTab(targetKey);
    };
    window.addEventListener('ainventory:navigate-tab', handleBrandNavigate);
    return () => window.removeEventListener('ainventory:navigate-tab', handleBrandNavigate);
  }, [navigateTab]);

  // Sync language, theme, and tab spotlight from parent showcase site when embedded
  useEffect(() => {
    if (!isEmbedMode || typeof window === 'undefined') return undefined;
    const handleEmbedSync = (event) => {
      const detail = event?.detail || {};
      if (detail.lang === 'ko' || detail.lang === 'en') {
        const normalized = setStoredLang(detail.lang);
        setLang(normalized);
      }
      if (detail.theme === 'dark' || detail.theme === 'light') {
        const applied = applyThemePreference(detail.theme);
        setResolvedTheme(applied);
      }
      if (!showAuthScreen && detail.screen) {
        if (detail.screen === 'profile') {
          setProfileModalTab('skin');
          setProfileModalOpen(true);
        } else if (
          detail.screen === 'outfits' ||
          detail.screen === 'closet' ||
          detail.screen === 'calendar' ||
          detail.screen === 'stats'
        ) {
          setProfileModalOpen(false);
          setSelectedItemId(null);
          setActiveTab(detail.screen);
        }
      }
    };
    window.addEventListener('ainvtry:embed-sync', handleEmbedSync);
    return () => window.removeEventListener('ainvtry:embed-sync', handleEmbedSync);
  }, [isEmbedMode, showAuthScreen]);

  const handleOpenGarmentDetail = useCallback(
    (garment) => {
      if (!garment) return;
      setSelectedItemId(Number(garment.id));
      if (!isEmbedMode && typeof window !== 'undefined') {
        const nextPath = toAppPath(`/item/${garment.id}`, appBasePath);
        if (window.location.pathname !== nextPath) {
          window.history.pushState({}, '', nextPath);
        }
      }
    },
    [appBasePath, isEmbedMode]
  );

  const handleCloseGarmentDetail = useCallback(() => {
    setSelectedItemId(null);
    if (
      !isEmbedMode &&
      typeof window !== 'undefined' &&
      stripAppBasePath(window.location.pathname, appBasePath).startsWith('/item/')
    ) {
      const fallbackTab = appTabs.find((t) => t.key === activeTab) || appTabs[0];
      window.history.pushState({}, '', toAppPath(fallbackTab.path, appBasePath));
    }
  }, [activeTab, appBasePath, appTabs, isEmbedMode]);

  const handleTryInOutfits = useCallback(
    (garment) => {
      if (!garment) return;
      setPreEquippedGarment(garment);
      setStudioSessionKey((k) => k + 1);
      setSelectedItemId(null);
      setActiveTab('outfits');
      if (!isEmbedMode && typeof window !== 'undefined') {
        window.history.pushState({}, '', toAppPath('/outfits', appBasePath));
      }
    },
    [appBasePath, isEmbedMode]
  );

  const handleTryOutfitInOutfits = useCallback(
    (garmentIds, outfitTitle, options = null) => {
      if (!Array.isArray(garmentIds) || garmentIds.length === 0) return;
      const byId = new Map(
        (Array.isArray(garments) ? garments : []).map((g) => [Number(g?.id), g])
      );
      if (Array.isArray(options?.fallbackGarments)) {
        for (const g of options.fallbackGarments) {
          const id = Number(g?.id);
          if (Number.isFinite(id) && !byId.has(id)) {
            byId.set(id, g);
          }
        }
      }
      const resolved = [];
      const seen = new Set();
      for (const rawId of garmentIds) {
        const id = Number(rawId);
        const found = byId.get(id);
        if (found && !seen.has(id)) {
          seen.add(id);
          resolved.push(found);
        }
      }
      if (resolved.length === 0) {
        if (options?.emptyToast) showToast?.(options.emptyToast);
        return;
      }

      const primary = resolved[0];
      const bundled =
        resolved.length > 1 ? { ...primary, __pairingItems: resolved.slice(1) } : primary;

      setPreEquippedGarment(bundled);
      setStudioSessionKey((k) => k + 1);
      setSelectedItemId(null);
      setActiveTab('outfits');
      setClosetAiDockMode('minimized');
      if (options?.customToast) {
        showToast?.(options.customToast);
      } else {
        showToast?.(
          outfitTitle
            ? tx(
                lang,
                `'${outfitTitle}' 조합 ${resolved.length}벌을 스튜디오에 입혀보았어요.`,
                `Loaded ${resolved.length} pieces from "${outfitTitle}" in Studio.`
              )
            : tx(
                lang,
                `추천 코디 ${resolved.length}벌을 스튜디오에 바로 입혀보았어요.`,
                `Loaded ${resolved.length} recommended pieces in Fitting Studio.`
              )
        );
      }
      if (!isEmbedMode && typeof window !== 'undefined') {
        window.history.pushState({}, '', toAppPath('/outfits', appBasePath));
      }
    },
    [appBasePath, garments, isEmbedMode, lang, showToast]
  );

  const handleTryStoreCandidateInStudio = useCallback(
    (payload) => {
      const candidate = payload?.candidate;
      if (!candidate) return;
      const syntheticCandidate = {
        id: -9001,
        closet_owner: activeCloset || 'sample',
        name: candidate.name,
        category: candidate.category,
        subcategory: candidate.subcategory,
        color_name: candidate.color_name,
        color_hex: candidate.color_hex,
        price: candidate.price || 0,
        image_url: candidate.image_url,
        is_wishlist: true,
        is_store_preview: true,
        __pairingItems: Array.isArray(payload?.pairingOutfit?.existingItems)
          ? payload.pairingOutfit.existingItems
          : [],
      };
      setPreEquippedGarment(syntheticCandidate);
      setStudioSessionKey((k) => k + 1);
      setSelectedItemId(null);
      setActiveTab('outfits');
      showToast?.(
        tx(
          lang,
          '매장 옷을 내 옷장 조합과 함께 스튜디오에 불러왔어요.',
          'Loaded the store item with matching closet pieces in Studio.'
        )
      );
      if (!isEmbedMode && typeof window !== 'undefined') {
        window.history.pushState({}, '', toAppPath('/outfits', appBasePath));
      }
    },
    [activeCloset, appBasePath, isEmbedMode, lang, showToast]
  );

  const handleToggleTheme = useCallback(
    (event) => {
      const next = resolvedTheme === 'dark' ? 'light' : 'dark';
      triggerHaptic('selection');
      runCircularThemeTransition({
        event,
        applyTheme: () => {
          const applied = applyThemePreference(next);
          setResolvedTheme(applied);
        },
      });
    },
    [resolvedTheme]
  );

  const handleChangeLang = useCallback((nextLang) => {
    const normalized = setStoredLang(nextLang);
    setLang(normalized);
  }, []);

  // Choreographed 2-second Login -> App Portal Transition Refs
  // phase: 'flying' (0..880ms: app preloads underneath while logo glides to header)
  //      -> 'revealing' (GPU clip-path circle reveal frame-locked with fluid particle wave)
  const appShellRef = useRef(null);
  const portalOverlayRef = useRef(null);
  const particleWaveRef = useRef(null);
  const portalOriginRef = useRef(null);
  const portalTimersRef = useRef([]);

  const clearPortalTimers = useCallback(() => {
    for (const id of portalTimersRef.current) {
      window.clearTimeout(id);
    }
    portalTimersRef.current = [];
  }, []);

  useEffect(() => clearPortalTimers, [clearPortalTimers]);

  const handlePortalTargetResolved = useCallback((origin) => {
    if (origin && Number.isFinite(origin.x) && Number.isFinite(origin.y)) {
      portalOriginRef.current = origin;
    }
  }, []);

  const startLoginPortalTransition = useCallback(
    (commitAppState) => {
      clearPortalTimers();
      const reducedMotion = Boolean(
        typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches
      );

      if (reducedMotion || isEmbedMode || typeof window === 'undefined') {
        commitAppState();
        setLoginPortal(null);
        setShowAuthScreen(false);
        return;
      }

      // Prevent duplicate AppHeaderBrand FLIP when our 2-second portal handles the logo flight directly
      clearPendingLogoFlight();

      if (typeof window.scrollTo === 'function') {
        window.scrollTo(0, 0);
      }

      const vw = Math.max(1, document.documentElement.clientWidth || window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const fallbackOrigin = { x: Math.round(vw * 0.5), y: vw <= 560 ? 42 : 44 };
      const activeLoginVariant =
        document.querySelector('[data-motion-variant]')?.getAttribute('data-motion-variant') ||
        'luxury';
      portalOriginRef.current = fallbackOrigin;

      // Reset viewport scroll before preloading so landing studio settles cleanly at scrollY = 0
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });

      // Mount & preload the default Outfits landing screen immediately underneath the Login portal
      commitAppState();
      setLoginPortal({
        phase: 'flying',
        origin: fallbackOrigin,
        maxRadius: computeCircleRevealRadius(fallbackOrigin.x, fallbackOrigin.y, vw, vh),
        variant: activeLoginVariant,
      });

      const revealTimer = window.setTimeout(() => {
        // Wait 2 clean animation frames after logo dock so OutfitStudioView & Three.js first draw finish before reveal starts
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            const curVw = Math.max(1, document.documentElement.clientWidth || window.innerWidth);
            const curVh = Math.max(1, window.innerHeight);
            const headerBrandEl =
              document.querySelector('.hig-native-shell [data-header-brand-btn="true"] .hig-shell-brand-logo') ||
              document.querySelector('.hig-native-shell [data-header-brand-btn="true"]');
            let resolvedOrigin = portalOriginRef.current || {
              x: Math.round(curVw * 0.5),
              y: curVw <= 560 ? 42 : 44,
            };
            if (headerBrandEl) {
              const r = headerBrandEl.getBoundingClientRect();
              if (r.width > 10 && r.height > 10) {
                resolvedOrigin = {
                  x: Math.round(r.left + r.width * 0.5),
                  y: Math.round(r.top + r.height * 0.5),
                };
              }
            }
            const maxRadius = computeCircleRevealRadius(resolvedOrigin.x, resolvedOrigin.y, curVw, curVh);
            triggerHaptic('medium');
            setLoginPortal({
              phase: 'revealing',
              origin: resolvedOrigin,
              maxRadius,
              variant: activeLoginVariant,
            });
            // Chain post-reveal fallback after revealing begins so slow preloads never skip the silk wave
            const revealFinishFallback = window.setTimeout(() => {
              setLoginPortal(null);
              setShowAuthScreen(false);
            }, 3400);
            portalTimersRef.current.push(revealFinishFallback);
          });
        });
      }, 860);

      // Hard safety ceiling in case browser tab was backgrounded before reveal RAF fired
      const safetyCeilingTimer = window.setTimeout(() => {
        setLoginPortal(null);
        setShowAuthScreen(false);
      }, 7500);

      portalTimersRef.current = [revealTimer, safetyCeilingTimer];
    },
    [clearPortalTimers, isEmbedMode]
  );

  // Hardware-accelerated GPU clip-path circular reveal on .hig-native-shell (zero WebGL mask-image readback stall!)
  // Frame-locked 1:1 with LoginPortalParticleWave (radius + instantaneous velocity) in a single RAF loop.
  useLayoutEffect(() => {
    if (loginPortal?.phase !== 'revealing') return undefined;
    const shellEl = appShellRef.current;
    if (!shellEl) return undefined;

    const { origin, maxRadius } = loginPortal;
    const totalTarget = maxRadius + 96;
    // Unhurried, serene concentric silk-wave expansion into the main studio
    const durationMs = 1850;
    let startMs = 0;
    let prevNow = 0;
    let prevRadius = 0;
    let rafId = 0;
    let cancelled = false;

    const easePortalReveal = (t) => {
      const sCurve = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2.35) / 2;
      return 0.14 * t + 0.86 * sCurve;
    };

    const applyClipAt = (radiusPx) => {
      const clip = `circle(${radiusPx.toFixed(1)}px at ${origin.x}px ${origin.y}px)`;
      shellEl.style.webkitClipPath = clip;
      shellEl.style.clipPath = clip;
    };

    // Synchronously apply initial 0px clip before first paint so there is zero flash
    applyClipAt(0);
    particleWaveRef.current?.renderStep(0, 0, 0);

    const step = (now) => {
      if (cancelled) return;
      if (startMs === 0) {
        startMs = now;
        prevNow = now;
      }
      const t = Math.min(1, Math.max(0, (now - startMs) / durationMs));
      const dtSec = Math.max(0.004, (now - prevNow) / 1000);
      prevNow = now;

      const eased = easePortalReveal(t);
      const radiusPx = eased * totalTarget;
      const velocityPx = Math.max(0, (radiusPx - prevRadius) / dtSec);
      prevRadius = radiusPx;

      applyClipAt(radiusPx);
      particleWaveRef.current?.renderStep(t, radiusPx, velocityPx);

      if (t < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        particleWaveRef.current?.renderStep(1, totalTarget, 0);
        clearPortalTimers();
        setLoginPortal(null);
        setShowAuthScreen(false);
      }
    };

    rafId = window.requestAnimationFrame(step);

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      shellEl.style.webkitClipPath = '';
      shellEl.style.clipPath = '';
    };
  }, [loginPortal, clearPortalTimers]);

  // Shared mutable state ref for Zero-G Anti-Gravity calculation cycles (zero React re-renders)
  const antiGravityStateRef = useRef(null);
  const antiGravityEnabled =
    authReady && (!showAuthScreen || loginPortal?.phase === 'revealing');
  const antiGravityModalPaused = Boolean(
    selectedItemId !== null ||
      profileModalOpen ||
      onboardingOpen ||
      accountSheetOpen ||
      megascansLabOpen ||
      sampleImportOpen ||
      firstGuideAddModalOpen ||
      sharedClosetModalOpen ||
      Boolean(pendingInviteToken) ||
      permissionDeniedDetail !== null
  );
  const antiGravityModalPausedRef = useRef(antiGravityModalPaused);

  useEffect(() => {
    if (!antiGravityEnabled) return undefined;
    const shellEl = appShellRef.current;
    if (!shellEl) return undefined;
    if (!antiGravityStateRef.current) {
      antiGravityStateRef.current = createAntiGravityState();
    }
    return attachAntiGravityField(shellEl, {
      stateRef: antiGravityStateRef,
      initialPaused: antiGravityModalPausedRef.current,
    });
  }, [antiGravityEnabled]);

  useEffect(() => {
    antiGravityModalPausedRef.current = antiGravityModalPaused;
    if (!antiGravityEnabled) return;
    syncAntiGravityExternalPause(antiGravityStateRef, antiGravityModalPaused);
  }, [antiGravityEnabled, antiGravityModalPaused]);

  const handleEnterSampleCloset = useCallback((sampleLink = null) => {
    authClaimSeqRef.current += 1;
    pendingPurgeResetRef.current = false;
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    void import('./services/vton2DService.ts')
      .then((m) => m.loadShowcaseDemoVtonSlices('stylized_isometric'))
      .catch(() => {});
    startLoginPortalTransition(() => {
      setStoredToken(null);
      setCookieSessionActive(false);
      setOauthErrorCode('');
      setSampleDemoMode(true);
      setUser(DEFAULT_LOCAL_USER);
      if (hasStoredDeviceOwner()) {
        // 기존 회원의 기기 데이터를 지우지 않고 데모 화면에서만 얼굴 상태를 비운다.
        setFaceHydrationTarget(null);
        setSkinProfile(createCleanSkinProfile(DEFAULT_LOCAL_USER.gender));
        setBodySpec(getDefaultBodySpec(DEFAULT_LOCAL_USER.gender === 'female' ? 'female' : 'male'));
        setHasMemorizedFaceMeta(false);
        setFaceMemoryChecked(false);
      }
      syncAccountToAvatar(DEFAULT_LOCAL_USER);
      const prefetched = getPrefetchedSampleGarments();
      if (prefetched && prefetched.length > 0) {
        setGarments((prev) => (prev.length > 0 ? prev : prefetched));
        setGarmentsLoading(false);
      }
      setSelectedItemId(null);
      setActiveTab(sampleLink?.tab ?? 'outfits');
      if (!isEmbedMode && typeof window !== 'undefined') {
        window.history.replaceState({}, '', sampleLink?.path ?? toAppPath('/', appBasePath));
      }
    });
  }, [appBasePath, isEmbedMode, startLoginPortalTransition, syncAccountToAvatar]);

  const handleLoginSuccess = useCallback(
    async (loggedInUser, sampleLink = null, authMeta = null) => {
      if (loggedInUser && !loggedInUser.isOfflineFallback && !loggedInUser.isSampleDemo) {
        clearPendingLogoutMark();
      }
      const hasExplicitSessionRef =
        Boolean(authMeta) &&
        typeof authMeta === 'object' &&
        Object.prototype.hasOwnProperty.call(authMeta, 'sessionRef');
      const signInSessionRef = hasExplicitSessionRef
        ? typeof authMeta.sessionRef === 'string' && authMeta.sessionRef.trim()
          ? authMeta.sessionRef.trim()
          : null
        : getCurrentSessionRef();
      const realMember = isRealMemberAccount(loggedInUser);
      const claimSeq = ++authClaimSeqRef.current;
      let purged = false;
      if (realMember) {
        setCurrentDeviceMemberId(loggedInUser.id);
        clearOnboardingDraftsExcept(loggedInUser.id);
        try {
          // 실제 회원 로그인 시 기기 소유자를 먼저 확인하고 다르면 로컬 미디어를 비운다.
          purged = await claimDeviceForMember(loggedInUser.id);
          if (purged) {
            pendingPurgeResetRef.current = true;
          }
          if (authClaimSeqRef.current !== claimSeq || getPendingLogoutMark()) return;
          const signInAskedAt =
            typeof authMeta?.askedAt === 'number' && Number.isFinite(authMeta.askedAt)
              ? authMeta.askedAt
              : undefined;
          await reopenLookAlbumOwner(loggedInUser.id, {
            ...(signInAskedAt !== undefined ? { askedAt: signInAskedAt } : {}),
            sessionRef: signInSessionRef,
            kind: 'signin',
          });
        } catch {
          // 기기 소유권 확인 오류가 로그인을 막지 않게 한다.
        }
        if (authClaimSeqRef.current !== claimSeq) return;
        void clearPushSignedOutIfNewSubscription();
      } else {
        setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
      }
      const didPurge = realMember && (purged || pendingPurgeResetRef.current);
      if (didPurge) {
        pendingPurgeResetRef.current = false;
      }

      const demoAccount = isDemoVtonAccount(loggedInUser);
      const activePendingInvite = pendingInviteToken || loadPendingInviteToken();
      const presentation = resolveOnboardingPresentation(
        loggedInUser,
        loggedInUser?.garmentCount,
        null
      );
      const shouldAutoOnboard =
        !browserDeletion &&
        !activePendingInvite &&
        !demoAccount &&
        presentation === 'wizard' &&
        !onboardingAutoPromptedRef.current;

      const commitLoggedInState = () => {
        if (didPurge) {
          resetPurgedMemberStates(loggedInUser);
        }
        setOauthErrorCode('');
        setSampleDemoMode(Boolean(loggedInUser?.isOfflineFallback));
        if (!loggedInUser?.isOfflineFallback && !loggedInUser?.isSampleDemo) {
          setCookieSessionActive(true, loggedInUser?.id);
        }
        setUser(loggedInUser);
        if (demoAccount) {
          const prefetched = getPrefetchedSampleGarments();
          if (prefetched && prefetched.length > 0) {
            setGarments((prev) => (prev.length > 0 ? prev : prefetched));
            setGarmentsLoading(false);
          }
        }
        try {
          syncAccountToAvatar(loggedInUser);
        } catch {
          // Ignore storage restrictions inside sandboxed embed iframes
        }
        if (realMember) {
          setFaceMemoryChecked(false);
          setHasMemorizedFaceMeta(didPurge ? false : hasMemorizedFaceMetaSync());
          setFaceHydrationTarget(`member:${String(loggedInUser.id)}:${claimSeq}`);
        } else {
          setHasMemorizedFaceMeta(false);
          setFaceHydrationTarget(null);
        }
        setSelectedItemId(null);
        setActiveTab(activePendingInvite ? 'closet' : sampleLink?.tab ?? 'outfits');
        if (shouldAutoOnboard) {
          onboardingAutoPromptedRef.current = true;
          setOnboardingStep(
            resolveInitialOnboardingStep(loggedInUser, loggedInUser?.garmentCount)
          );
          setOnboardingOpen(true);
        }
        setRefreshKey((k) => k + 1);
        if (!browserDeletion && !isEmbedMode && typeof window !== 'undefined' && !activePendingInvite) {
          window.history.replaceState({}, '', sampleLink?.path ?? toAppPath('/', appBasePath));
        }
      };

      if (shouldAutoOnboard || activePendingInvite) {
        clearPortalTimers();
        setLoginPortal(null);
        commitLoggedInState();
        setShowAuthScreen(false);
        return;
      }

      if (demoAccount) {
        void prefetchSampleGarments();
        void import('./services/vton2DService.ts')
          .then((m) => m.loadShowcaseDemoVtonSlices('stylized_isometric'))
          .catch(() => {});
      }
      startLoginPortalTransition(commitLoggedInState);
    },
    [
      appBasePath,
      browserDeletion,
      clearPortalTimers,
      isEmbedMode,
      pendingInviteToken,
      resetPurgedMemberStates,
      startLoginPortalTransition,
      syncAccountToAvatar,
    ]
  );

  const handleOnboardingUserUpdated = useCallback(
    (nextUser) => {
      if (!nextUser) return;
      setUser(nextUser);
      try {
        syncAccountToAvatar(nextUser);
      } catch {
        // Ignore storage errors
      }
    },
    [syncAccountToAvatar]
  );

  // Keep the AI-processing consent gate in step with the signed-in user.
  useEffect(() => {
    activeUserRef.current = user;
    syncAiConsentFromUser(user);
  }, [user]);

  const handleAiConsentUserUpdated = useCallback((nextUser) => {
    if (!nextUser) return;
    setUser((prev) => mergeServerUser(prev, nextUser));
  }, []);

  const handleOpenOnboardingGuide = useCallback(
    async ({ resetIfCompleted = false } = {}) => {
      if (!user || user.isSampleDemo || isSiteDemoUser(user)) return;
      if (resetIfCompleted && user.onboarding?.status === 'completed') {
        try {
          const res = await resetOnboardingFlow();
          if (res?.user) {
            setUser(res.user);
            setOnboardingStep('photo_capture');
            setOnboardingOpen(true);
            return;
          }
        } catch {
          // Open locally at step 1 even if reset call failed transiently
        }
        setOnboardingStep('photo_capture');
        setOnboardingOpen(true);
        return;
      }
      setOnboardingStep(resolveInitialOnboardingStep(user, garments.length));
      setOnboardingOpen(true);
    },
    [garments.length, user]
  );

  const handleOnboardingDeferred = useCallback(
    (nextUser) => {
      if (nextUser) setUser(nextUser);
      setOnboardingOpen(false);
      showToast(
        tx(
          lang,
          '상단 배너에서 언제든 설정을 이어서 완료할 수 있어요',
          'You can resume setup anytime from the top banner'
        )
      );
    },
    [lang, showToast]
  );

  const handleOnboardingCompleted = useCallback(
    ({ user: nextUser, nextAction }) => {
      if (nextUser) {
        setUser(nextUser);
        // A member who just finished onboarding on this device is not a returning
        // account, so the "already synced" face notice must stay hidden this session.
        if (nextUser.id !== undefined && nextUser.id !== null) {
          setDeviceFaceNoticeDismissedUserId(nextUser.id);
        }
        try {
          syncAccountToAvatar(nextUser);
        } catch {
          // Ignore storage errors
        }
      }
      setOnboardingOpen(false);
      setRefreshKey((k) => k + 1);
      if (nextAction === 'open_add_garment') {
        setActiveTab('closet');
        if (!isEmbedMode && typeof window !== 'undefined') {
          window.history.replaceState({}, '', toAppPath('/closet', appBasePath));
        }
      } else {
        setActiveTab('outfits');
        if (!isEmbedMode && typeof window !== 'undefined') {
          window.history.replaceState({}, '', toAppPath('/', appBasePath));
        }
      }
      showToast(
        tx(lang, '아틀리에 초기 설정이 완료되었습니다', 'Your atelier setup is complete')
      );
    },
    [appBasePath, isEmbedMode, lang, showToast, syncAccountToAvatar]
  );

  const handleClearStarterCapsule = useCallback(async () => {
    try {
      const res = await clearOnboardingStarterCapsule();
      if (res?.user) setUser(res.user);
      setRefreshKey((k) => k + 1);
      showToast(
        tx(
          lang,
          `스타터 캡슐 ${res?.removedCount ?? 0}벌을 정리했습니다`,
          `Removed ${res?.removedCount ?? 0} starter capsule items`
        )
      );
    } catch (err) {
      showToast(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '스타터 캡슐 정리에 실패했습니다', 'Failed to clear starter capsule')
      );
    }
  }, [lang, showToast]);

  const closeMemberSheets = useCallback(() => {
    setAccountSheetOpen(false);
    setProfileModalOpen(false);
    setMegascansLabOpen(false);
    setSharedClosetModalOpen(false);
    setClosetAiSheetOpen(false);
    setFirstGuideAddModalOpen(false);
    setOnboardingOpen(false);
    setSelectedItemId(null);
    setSampleImportOpen(false);
    setPermissionDeniedDetail(null);
    setPremiumPrompt(null);
    setProSubscriptionModalOpen(false);
    setCareArchiveModal({ open: false, tab: 'care' });
    setCareArchiveMapOpen(false);
    setMasterySheetOpen(false);
    setMcpOAuthRequest(null);
    onboardingAutoPromptedRef.current = false;
  }, []);

  const clearDisplayedMemberState = useCallback(
    (options = {}) => {
      const {
        clearSessionStorage = true,
        clearChatCache = true,
        targetUserId = activeUserRef.current?.id,
        bumpGarmentsSeq = false,
      } = options;
      authClaimSeqRef.current += 1;
      pendingPurgeResetRef.current = false;
      setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
      if (bumpGarmentsSeq) {
        garmentsMutationSeqRef.current += 1;
      }
      clearPortalTimers();
      setLoginPortal(null);
      if (clearChatCache) {
        clearCachedClosetAiHistory(targetUserId);
      }
      clearOnboardingDraft(targetUserId);
      closeMemberSheets();
      if (clearSessionStorage) {
        setStoredToken(null);
        setCookieSessionActive(false);
        setSampleDemoMode(false);
      }
      setUser(null);
      setActiveRealClosetKey('');
      setWardrobeMode('real');
      setClosetsOverview({
        realClosets: [],
        wishlistCloset: {
          id: 0,
          closetKey: null,
          closetType: 'wishlist',
          name: '사고 싶은 옷',
          isPrivate: true,
          itemCount: 0,
          totalPrice: 0,
        },
      });
      setGarments([]);
      setWishlistGarments([]);
      setPreEquippedGarment(null);
      setExpiredSharedCloset(null);
      setProgression(null);
      setDemoOutfitsState({ closetOwner: '', list: [], loading: false, failed: false });
      setFaceHydrationTarget(null);
      setSkinProfile(createCleanSkinProfile());
      setBodySpec(getDefaultBodySpec('male'));
      setHasMemorizedFaceMeta(false);
      setFaceMemoryChecked(false);
      setDeviceFaceNoticeDismissedUserId(null);
      resetAvatarSpecMemorySnapshot();
      setShowAuthScreen(true);
      if (clearSessionStorage && !isEmbedMode && typeof window !== 'undefined') {
        window.history.replaceState({}, '', buildAppLoginPath(appBasePath));
      }
    },
    [appBasePath, clearPortalTimers, closeMemberSheets, isEmbedMode]
  );

  const handleLogout = useCallback(async (options = null) => {
    const logoutSessionRef = getCurrentSessionRef();
    let logoutMarkRev = null;
    if (!user?.isSampleDemo && !isStaticStandaloneWithoutApi()) {
      logoutMarkRev = setPendingLogoutMark(user?.id);
    }
    const logoutSeq = ++authClaimSeqRef.current;
    pendingPurgeResetRef.current = false;
    const isRealLogoutMember = Boolean(user && !user.isSampleDemo && !isSiteDemoUser(user));
    const logoutOwnerId = isRealLogoutMember ? normalizeDeviceMemberId(user?.id) : '';
    const explicitKeep =
      options && typeof options === 'object' && typeof options.keepLookAlbum === 'boolean'
        ? options.keepLookAlbum
        : undefined;
    let lookSignOutDeleteFailed = false;
    let lookSignOutKeepCloseFailed = false;
    if (logoutOwnerId) {
      try {
        const lookRes = await finishManualSignOutLooks(logoutOwnerId, {
          ...(explicitKeep !== undefined ? { keepLookAlbum: explicitKeep } : {}),
          closedRef: logoutSessionRef,
        });
        if (lookRes?.status === 'kept' && lookRes.closed === false) {
          lookSignOutKeepCloseFailed = true;
        } else if (
          explicitKeep !== true &&
          (!lookRes || lookRes.status === 'failed' || lookRes.status === 'not_done')
        ) {
          lookSignOutDeleteFailed = true;
        }
      } catch {
        // Keep logout unblocked if on-device photo storage fails.
        if (explicitKeep === true) {
          lookSignOutKeepCloseFailed = true;
        } else {
          lookSignOutDeleteFailed = true;
        }
      }
      if (authClaimSeqRef.current !== logoutSeq) return;
    }
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    clearPortalTimers();
    setLoginPortal(null);
    closeMemberSheets();
    clearCachedClosetAiHistory(user?.id);
    clearOnboardingDraft(user?.id);
    try {
      if (user && !user.isSampleDemo && !isSiteDemoUser(user)) {
        const skipServerDelete = isStaticStandaloneWithoutApi();
        const pushResult = await unregisterPushOnLogout(user, {
          apiBaseUrl: getConfiguredApiBaseUrl(),
          authToken: getStoredToken(),
          skipServerDelete,
        });
        if (pushResult?.markFailed) {
          showToast(
            tx(
              langRef.current,
              '이 기기에서 알림 숨김 상태를 저장하지 못했어요. 브라우저 설정에서 알림을 꺼 주세요.',
              'Could not save alert privacy on this device. Please turn off notifications in browser settings.'
            )
          );
        } else if (
          !skipServerDelete &&
          pushResult &&
          !pushResult.serverDeleted &&
          (pushResult.timedOut || pushResult.attempted)
        ) {
          showToast(
            tx(
              langRef.current,
              '서버에 알림 해제를 알리지 못해 이 기기에서는 알림 내용을 숨겨 둘게요.',
              'Could not tell the server to turn off alerts, so alert details stay hidden on this device.'
            )
          );
        }
      }
    } catch {
      // ignore push cleanup error
    }
    try {
      if (!user?.isSampleDemo && !isStaticStandaloneWithoutApi()) {
        if (logoutSessionRef) {
          await apiFetch('/auth/logout', {
            method: 'POST',
            body: JSON.stringify({ sessionRef: logoutSessionRef }),
          });
          if (logoutMarkRev !== null) {
            clearPendingLogoutMark(logoutMarkRev);
          }
        } else if (logoutMarkRev !== null) {
          await waitWithTimeout(retryPendingLogout(), 5000);
        }
      }
    } catch (err) {
      if (logoutMarkRev !== null && err?.status === 401) {
        clearPendingLogoutMark(logoutMarkRev);
      }
    }
    if (logoutMarkRev !== null && getPendingLogoutMark()) {
      showToast(
        tx(
          langRef.current,
          '서버에 로그아웃을 알리지 못했어요. 인터넷에 연결되면 다시 알릴게요.',
          'Could not tell the server about the sign-out. It will be sent again when you are online.'
        )
      );
    }
    if (lookSignOutKeepCloseFailed && authClaimSeqRef.current === logoutSeq) {
      showToast(
        tx(
          langRef.current,
          '사진은 남겨 두었지만, 다른 탭의 사진첩을 닫았는지 확인하지 못했어요. 열린 탭이 있으면 닫아 주세요.',
          'Photos are kept, but closing the album in other tabs could not be confirmed. Close any other open tabs.'
        )
      );
    } else if (lookSignOutDeleteFailed && authClaimSeqRef.current === logoutSeq) {
      showToast(
        tx(
          langRef.current,
          '로그아웃했어요. 이 기기의 피팅 사진은 지우지 못했어요. 브라우저 설정에서 이 사이트의 데이터를 지워 주세요.',
          "You're signed out. The fitting photos on this device couldn't be deleted. Please clear this site's data in your browser settings."
        )
      );
    }
    clearDisplayedMemberState({
      clearSessionStorage: true,
      clearChatCache: true,
      targetUserId: user?.id,
      bumpGarmentsSeq: true,
    });
  }, [clearDisplayedMemberState, clearPortalTimers, closeMemberSheets, showToast, user]);

  const handleAccountDeleted = useCallback(() => {
    clearDisplayedMemberState({
      clearSessionStorage: true,
      clearChatCache: true,
      targetUserId: user?.id,
      bumpGarmentsSeq: true,
    });
  }, [clearDisplayedMemberState, user?.id]);

  // Reload from scratch if another tab changes the device's signed-in member; never write localStorage here.
  useEffect(() => {
    if (isEmbedMode || typeof window === 'undefined') return undefined;
    const onStorage = (event) => {
      if (reloadingForAccountChangeRef.current) return;
      const shownUser = activeUserRef.current;
      let deviceOwnerId = '';
      try {
        deviceOwnerId =
          typeof localStorage !== 'undefined'
            ? String(localStorage.getItem(DEVICE_OWNER_STORAGE_KEY) ?? '').trim()
            : '';
      } catch {
        deviceOwnerId = '';
      }
      const shouldSwitch = shouldReloadForOtherTabAccountChange({
        key: event?.key ?? null,
        oldValue: event?.oldValue ?? null,
        newValue: event?.newValue ?? null,
        shownUser,
        deviceOwnerId,
        isSameStorageArea:
          !event?.storageArea ||
          typeof localStorage === 'undefined' ||
          event.storageArea === localStorage,
      });
      if (!shouldSwitch) return;
      reloadingForAccountChangeRef.current = true;
      clearDisplayedMemberState({
        clearSessionStorage: false,
        clearChatCache: false,
        targetUserId: shownUser?.id,
        bumpGarmentsSeq: true,
      });
      window.location.reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [clearDisplayedMemberState, isEmbedMode]);

  const handleGarmentRegistered = useCallback(
    (created, isWishlistTarget = false, xpAwards = null) => {
      if (created) {
        garmentsMutationSeqRef.current += 1;
        if (isWishlistTarget || created.is_wishlist) {
          setWishlistGarments((prev) => [
            { ...created, is_wishlist: true },
            ...prev.filter((g) => Number(g.id) !== Number(created.id)),
          ]);
        } else {
          setGarments((prev) => [
            created,
            ...prev.filter((g) => Number(g.id) !== Number(created.id)),
          ]);
        }
      }
      if (Array.isArray(xpAwards)) {
        const awarded = xpAwards.filter((a) => a && a.awarded && a.xpDelta > 0);
        if (awarded.length > 0) {
          const totalDelta = awarded.reduce((sum, a) => sum + Number(a.xpDelta || 0), 0);
          const last = awarded[awarded.length - 1];
          setRecentXpAward({
            ...last,
            xpDelta: totalDelta,
            leveledUp: awarded.some((a) => a.leveledUp),
            levelsGained: awarded.reduce((sum, a) => sum + Number(a.levelsGained || 0), 0),
            skillPointsGained: awarded.reduce((sum, a) => sum + Number(a.skillPointsGained || 0), 0),
            bonusIAwarded: awarded.reduce((sum, a) => sum + Number(a.bonusIAwarded || 0), 0),
          });
          void refreshProgression();
        }
      }
      setRefreshKey((k) => k + 1);
    },
    [refreshProgression]
  );

  const handleGarmentUpdated = useCallback((updated) => {
    if (!updated) return;
    garmentsMutationSeqRef.current += 1;
    if (updated.is_wishlist) {
      setWishlistGarments((prev) =>
        prev.map((g) => (Number(g.id) === Number(updated.id) ? { ...g, ...updated } : g))
      );
    } else {
      setGarments((prev) =>
        prev.map((g) => (Number(g.id) === Number(updated.id) ? { ...g, ...updated } : g))
      );
    }
  }, []);

  const handleGarmentDeleted = useCallback(
    (deletedId, wasWishlist = false) => {
      garmentsMutationSeqRef.current += 1;
      if (wasWishlist) {
        setWishlistGarments((prev) => prev.filter((g) => Number(g.id) !== Number(deletedId)));
      } else {
        setGarments((prev) => prev.filter((g) => Number(g.id) !== Number(deletedId)));
      }
      setSelectedItemId(null);
      setRefreshKey((k) => k + 1);
      if (
        !isEmbedMode &&
        typeof window !== 'undefined' &&
        stripAppBasePath(window.location.pathname, appBasePath).startsWith('/item/')
      ) {
        window.history.pushState({}, '', toAppPath('/closet', appBasePath));
      }
    },
    [appBasePath, isEmbedMode]
  );

  const handleGarmentPromotedToCloset = useCallback(
    (promotedGarment, targetClosetKey) => {
      if (!promotedGarment) return;
      garmentsMutationSeqRef.current += 1;
      setWishlistGarments((prev) =>
        prev.filter((g) => Number(g.id) !== Number(promotedGarment.id))
      );
      if (targetClosetKey && targetClosetKey === activeCloset) {
        setGarments((prev) => [
          promotedGarment,
          ...prev.filter((g) => Number(g.id) !== Number(promotedGarment.id)),
        ]);
      }
      setSelectedItemId(null);
      setRefreshKey((k) => k + 1);
    },
    [activeCloset]
  );

  const handleSelectRealCloset = useCallback(
    (nextKey) => {
      if (!nextKey) return;
      accessLossHandledClosetRef.current = '';
      lastRecoveryTargetClosetRef.current = '';
      activeRealClosetKeyRef.current = nextKey;
      setExpiredSharedCloset(null);
      setActiveRealClosetKey(nextKey);
      saveStoredRealClosetKey(user?.id, nextKey);
      setWardrobeMode('real');
    },
    [user?.id]
  );

  const handleViewOwnClosetFromExpired = useCallback(() => {
    const ownKey =
      String(user?.defaultCloset || '').trim() ||
      closetsOverviewRef.current.realClosets.find((c) => c.isDefaultPersonal && c.closetKey)?.closetKey ||
      '';
    if (!ownKey) return;
    setGarmentsLoading(true);
    handleSelectRealCloset(ownKey);
    if (activeTab !== 'closet') {
      navigateTab('closet');
    }
  }, [activeTab, handleSelectRealCloset, navigateTab, user?.defaultCloset]);

  const handleClosetsOverviewUpdated = useCallback(
    async (nextOverview, switchToClosetKey, expectedGeneration) => {
      if (
        typeof expectedGeneration === 'number' &&
        !closetAccessGeneration.isSame(expectedGeneration)
      ) {
        requestFreshClosetsOverviewOnce();
        return;
      }
      const expectedUserId = user?.id;
      let refreshed = null;
      if (nextOverview?.realClosets) {
        refreshed = await purgeLostClosetsFromOverview(nextOverview, [], expectedGeneration);
        if (activeUserRef.current?.id !== expectedUserId) return;
        if (!refreshed) {
          if (
            nextOverview &&
            !nextOverview._fromOfflineCache &&
            Array.isArray(nextOverview.realClosets) &&
            nextOverview.realClosets.length > 0
          ) {
            requestFreshClosetsOverviewOnce();
          }
          return;
        }
        setClosetsOverview(refreshed);
      }
      const canSwitch =
        switchToClosetKey &&
        (!refreshed || refreshed.realClosets.some((c) => c.closetKey === switchToClosetKey));
      if (canSwitch) {
        accessLossHandledClosetRef.current = '';
        lastRecoveryTargetClosetRef.current = '';
        activeRealClosetKeyRef.current = switchToClosetKey;
        setActiveRealClosetKey(switchToClosetKey);
        saveStoredRealClosetKey(user?.id, switchToClosetKey);
        setWardrobeMode('real');
      }
      setRefreshKey((k) => k + 1);
    },
    [purgeLostClosetsFromOverview, requestFreshClosetsOverviewOnce, user?.id]
  );

  const handleInviteAccepted = useCallback(
    async (res, expectedGeneration) => {
      if (
        typeof expectedGeneration === 'number' &&
        !closetAccessGeneration.isSame(expectedGeneration)
      ) {
        requestFreshClosetsOverviewOnce();
        return;
      }
      const expectedUserId = user?.id;
      let refreshed = null;
      if (res?.realClosets) {
        refreshed = await purgeLostClosetsFromOverview(res, [], expectedGeneration);
        if (activeUserRef.current?.id !== expectedUserId) return;
        if (!refreshed) {
          if (
            res &&
            !res._fromOfflineCache &&
            Array.isArray(res.realClosets) &&
            res.realClosets.length > 0
          ) {
            requestFreshClosetsOverviewOnce();
          }
          return;
        }
        setClosetsOverview(refreshed);
      }
      clearPendingInviteToken();
      setPendingInviteToken(null);
      const nextKey = res?.closet?.closetKey;
      const canSwitch =
        nextKey &&
        (!refreshed || refreshed.realClosets.some((c) => c.closetKey === nextKey));
      if (canSwitch) {
        accessLossHandledClosetRef.current = '';
        lastRecoveryTargetClosetRef.current = '';
        activeRealClosetKeyRef.current = nextKey;
        setActiveRealClosetKey(nextKey);
        saveStoredRealClosetKey(user?.id, nextKey);
      }
      setWardrobeMode('real');
      setActiveTab('closet');
      setRefreshKey((k) => k + 1);
      if (!isEmbedMode && typeof window !== 'undefined') {
        window.history.replaceState({}, '', toAppPath('/closet', appBasePath));
      }
      const closetTitle = res?.closet?.name || tx(lang, '공유 옷장', 'Shared Closet');
      showToast(
        res?.mode === 'merge'
          ? tx(
              lang,
              `${closetTitle}으로 옷장을 합쳤어요.`,
              `Merged wardrobes into ${closetTitle}.`
            )
          : tx(lang, `${closetTitle}에 입장했어요.`, `Joined ${closetTitle}.`)
      );
    },
    [
      appBasePath,
      isEmbedMode,
      lang,
      purgeLostClosetsFromOverview,
      requestFreshClosetsOverviewOnce,
      showToast,
      user?.id,
    ]
  );

  const handleClosetUpdated = useCallback(() => {
    setRefreshKey((k) => k + 1);
  }, []);

  const handleConsumePreEquipped = useCallback(() => {
    setPreEquippedGarment(null);
  }, []);

  const handleOpenSkinToneModal = useCallback(() => {
    handleOpenProfileModal('skin');
  }, [handleOpenProfileModal]);

  const handleOpenBodyProfileModal = useCallback(() => {
    handleOpenProfileModal('body');
  }, [handleOpenProfileModal]);

  const handleCloseProfileModal = useCallback(() => {
    setProfileModalOpen(false);
  }, []);

  const handleCloseAccountSheet = useCallback(() => {
    setAccountSheetOpen(false);
  }, []);

  const handleOpenSampleImport = useCallback(() => {
    if (!guardUserPermission(user, 'btn:closet:sample_import')) return;
    setSampleImportOpen(true);
  }, [user]);

  const handleOpenAdminPage = useCallback(() => {
    setAccountSheetOpen(false);
    navigateTab('admin');
  }, [navigateTab]);

  const canOpenMegascansLab = canAccessAdminMegascansLab(user);

  const handleOpenMegascansLab = useCallback(() => {
    if (!canAccessAdminMegascansLab(user)) return;
    setAccountSheetOpen(false);
    setMegascansLabOpen(true);
  }, [user]);

  const handleCloseMegascansLab = useCallback(() => {
    setMegascansLabOpen(false);
  }, []);

  const handleSelfPermissionsChanged = useCallback((nextPermissions) => {
    if (!Array.isArray(nextPermissions)) return;
    setUser((prev) => (prev ? { ...prev, permissions: nextPermissions } : prev));
  }, []);

  const handleCloseSampleImport = useCallback(() => {
    setSampleImportOpen(false);
  }, []);

  useEffect(() => {
    enforceWeatherGlassEntitlement(user);
  }, [user]);

  const handleRequestPremiumFeature = useCallback(
    (featureKey, onUnlocked) => {
      const normalizedKey = String(featureKey || 'general');
      const hasAccess =
        normalizedKey === 'weather_glass_control'
          ? canDisableWeatherGlass(user)
          : hasPremiumFeatureAccess(user);
      if (hasAccess) {
        onUnlocked?.();
        return true;
      }
      setPremiumUpgradeError(null);
      setPremiumCbtUpgradeModalMounted(true);
      setPremiumPrompt({
        featureKey: normalizedKey,
        onUnlocked: typeof onUnlocked === 'function' ? onUnlocked : null,
      });
      return false;
    },
    [user]
  );

  const handleClosePremiumPrompt = useCallback(() => {
    if (upgradingPremium) return;
    setPremiumUpgradeError(null);
    setPremiumPrompt(null);
  }, [upgradingPremium]);

  const handleConfirmCbtPremiumUpgrade = useCallback(async () => {
    if (upgradingPremium) return;
    setUpgradingPremium(true);
    setPremiumUpgradeError(null);
    const pendingCallback = premiumPrompt?.onUnlocked || null;
    try {
      /** @type {{ user?: typeof user }} */
      const res = await apiFetch('/auth/cbt-upgrade-premium', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (res?.user) {
        setUser((prev) => mergeServerUser(prev, res.user));
      } else {
        setUser((prev) =>
          prev
            ? {
                ...prev,
                subscriptionTier: 'premium',
                isPremium: true,
                subscriptionSource: 'cbt_free',
              }
            : prev
        );
      }
      setPremiumPrompt(null);
      showToast(
        lang === 'en'
          ? CBT_FREE_UPGRADE_COPY.upgradedToastEn
          : CBT_FREE_UPGRADE_COPY.upgradedToastKo
      );
      if (pendingCallback) {
        setTimeout(() => {
          pendingCallback();
        }, 40);
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : tx(
              lang,
              '업그레이드 처리 중 잠시 오류가 발생했어요. 다시 시도해 주세요.',
              'Could not complete the upgrade right now. Please try again.'
            );
      setPremiumUpgradeError(msg);
    } finally {
      setUpgradingPremium(false);
    }
  }, [lang, premiumPrompt, showToast, upgradingPremium]);

  if (!authReady) {
    return <BootScreen effectiveTheme={resolvedTheme} embed={isEmbedMode} />;
  }

  const isOnboardingLoginGate = Boolean(onboardingOpen && user && !showAuthScreen && !pendingInviteToken);
  const shouldRenderLogin = showAuthScreen || Boolean(loginPortal);
  const shouldRenderInviteOverlay = Boolean(pendingInviteToken && !showAuthScreen && !loginPortal);
  const shouldRenderAppShell =
    Boolean(user) && ((!showAuthScreen && !isOnboardingLoginGate) || Boolean(loginPortal));

  const activeRealClosetMeta =
    closetsOverview.realClosets.find((c) => c.closetKey === activeCloset) ||
    closetsOverview.realClosets[0] ||
    null;

  const portalShellClass =
    loginPortal?.phase === 'flying'
      ? 'is-login-portal-preloading'
      : loginPortal?.phase === 'revealing'
        ? 'is-login-portal-preloading is-login-portal-revealing'
        : '';

  const firstGuideOverlayOpen = Boolean(
    selectedGarment ||
      profileModalOpen ||
      onboardingOpen ||
      accountSheetOpen ||
      megascansLabOpen ||
      sampleImportOpen ||
      firstGuideAddModalOpen ||
      sharedClosetModalOpen ||
      closetAiSheetOpen ||
      proSubscriptionModalOpen ||
      careArchiveModal.open ||
      careArchiveMapOpen ||
      masterySheetOpen ||
      permissionDeniedDetail ||
      premiumPrompt ||
      pendingInviteToken
  );
  const firstGuidePending = Boolean(
    activeFirstGuideState &&
      activeFirstGuideState.step !== 'done' &&
      activeFirstGuideState.step !== 'dismissed' &&
      activeTab !== 'admin' &&
      !firstGuideOverlayOpen &&
      !loginPortal
  );
  // On the outfits tab the first 40 garments card says what to do next; two guides would double up.
  const showFirstGuideBar = firstGuidePending && !(activeTab === 'outfits' && firstFortyShown);

  return (
    <AppErrorBoundary>
      {shouldRenderInviteOverlay && pendingInviteToken && (
        <Suspense fallback={<div className="hig-boot-screen" aria-busy="true" />}>
          <InviteLandingOverlay
            token={pendingInviteToken}
            user={user}
            lang={lang}
            onRequireAuth={(mode) => {
              setInviteAuthMode(mode);
              setShowAuthScreen(true);
            }}
            onAccepted={handleInviteAccepted}
            onOpenCloset={(closetKey) => {
              clearPendingInviteToken();
              setPendingInviteToken(null);
              handleSelectRealCloset(closetKey);
              setActiveTab('closet');
              setRefreshKey((k) => k + 1);
              if (!isEmbedMode && typeof window !== 'undefined') {
                window.history.replaceState({}, '', toAppPath('/closet', appBasePath));
              }
            }}
            onDismiss={() => {
              clearPendingInviteToken();
              setPendingInviteToken(null);
              if (!user) {
                setShowAuthScreen(true);
                if (!isEmbedMode && typeof window !== 'undefined') {
                  window.history.replaceState({}, '', buildAppLoginPath(appBasePath));
                }
              } else if (!isEmbedMode && typeof window !== 'undefined') {
                window.history.replaceState({}, '', toAppPath('/closet', appBasePath));
              }
            }}
          />
        </Suspense>
      )}

      {shouldRenderLogin && (
        <div
          ref={portalOverlayRef}
          className={
            loginPortal
              ? `atelier-login-portal-overlay is-phase-${loginPortal.phase}`
              : 'atelier-login-host'
          }
          aria-hidden={Boolean(loginPortal) || undefined}
        >
          {!loginPortal && <StatusCapsule />}
          <Suspense
            fallback={<BootScreen effectiveTheme={resolvedTheme} embed={isEmbedMode} loadingFiles />}
          >
            <LoginView
              onLoginSuccess={handleLoginSuccess}
              onEnterSampleDemo={handleEnterSampleCloset}
              lang={lang}
              onChangeLang={handleChangeLang}
              effectiveTheme={resolvedTheme}
              onToggleTheme={handleToggleTheme}
              portalPhase={loginPortal?.phase || 'idle'}
              onPortalTargetResolved={handlePortalTargetResolved}
              initialAuthError={oauthErrorCode}
              initialAuthMode={pendingInviteToken ? inviteAuthMode : 'login'}
              pendingInviteToken={pendingInviteToken || ''}
            />
          </Suspense>
        </div>
      )}

      {isOnboardingLoginGate && (
        <Suspense fallback={<div className="hig-boot-screen" aria-busy="true" />}>
          <OnboardingWizardModal
            open={onboardingOpen}
            initialStep={onboardingStep}
            backdropMode="login_gate"
            user={user}
            theme={resolvedTheme}
            lang={lang}
            onToggleTheme={handleToggleTheme}
            onUserUpdated={handleOnboardingUserUpdated}
            onClosetSeeded={handleClosetUpdated}
            onDeferred={handleOnboardingDeferred}
            onCompleted={handleOnboardingCompleted}
          />
        </Suspense>
      )}

      <AiConsentPromptHost
        lang={lang}
        theme={resolvedTheme}
        onUserUpdated={handleAiConsentUserUpdated}
      />

      {loginPortal?.phase === 'revealing' && (
        <LoginPortalParticleWave
          ref={particleWaveRef}
          origin={loginPortal.origin}
          maxRadius={loginPortal.maxRadius}
          theme={resolvedTheme}
          variant={loginPortal.variant}
        />
      )}

      {shouldRenderAppShell && (
        <div
          ref={appShellRef}
          className={`hig-native-shell ${portalShellClass}`.trim()}
          data-first-guide-visible={showFirstGuideBar ? 'true' : undefined}
        >
          {gmpQuotaExceeded && (
            <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
              <span>
                Google Maps Platform quota reached. If you are the app owner, visit{' '}
                <a
                  href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline font-semibold text-amber-950 hover:text-amber-800"
                >
                  maps developer site
                </a>{' '}
                for instructions to update your account.
              </span>
            </div>
          )}
          <StatusCapsule />

      <main className="hig-native-viewport">
        <AppErrorBoundary
          compact
          key={`tab-boundary-${activeTab}`}
          onReset={() => setRefreshKey((k) => k + 1)}
        >
        <Suspense
          fallback={
            <div
              className="hig-screen-container"
              aria-busy="true"
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '12px',
                minHeight: '60vh',
                color: 'var(--hig-text-secondary, #8e8e93)',
                fontSize: '0.84rem',
                fontWeight: 500,
              }}
            >
              <div className="hig-spinner" aria-hidden="true" />
              <span>{lang === 'en' ? 'Opening Studio...' : '스튜디오 준비 중...'}</span>
            </div>
          }
        >
          {(() => {
            const showOnboardingResume =
              !onboardingOpen &&
              (activeTab === 'outfits' || activeTab === 'closet') &&
              resolveOnboardingPresentation(user, garments.length, null) === 'banner';

            if (showOnboardingResume) {
              return (
                <OnboardingResumeBanner
                  user={user}
                  garmentCount={garments.length}
                  lang={lang}
                  onResume={() => void handleOpenOnboardingGuide({ resetIfCompleted: false })}
                />
              );
            }

            const showDeviceFaceBanner =
              (activeTab === 'outfits' || activeTab === 'closet') &&
              shouldShowFloatingDeviceFaceNotice({
                user,
                hasLocalFacePhoto: Boolean(
                  skinProfile?.portraitDataUrl ||
                    getAvatarSpecSnapshot().spec?.appearance?.facePhotoUrl
                ),
                hasMemorizedFaceMeta,
                faceMemoryChecked,
                isEmbedMode,
                onboardingOpen,
                onboardingBannerVisible: showOnboardingResume,
                dismissedInSession:
                  deviceFaceNoticeDismissedUserId !== null &&
                  String(deviceFaceNoticeDismissedUserId) === String(user?.id ?? ''),
              });

            if (!showDeviceFaceBanner) return null;

            return (
              <DeviceFacePrivacyBanner
                lang={lang}
                onRegisterFace={() => {
                  if (user?.id) {
                    dismissDeviceFaceNotice(user.id);
                    setDeviceFaceNoticeDismissedUserId(user.id);
                  }
                  handleOpenProfileModal('skin');
                }}
                onDismiss={() => {
                  if (user?.id) {
                    dismissDeviceFaceNotice(user.id);
                    setDeviceFaceNoticeDismissedUserId(user.id);
                  }
                }}
              />
            );
          })()}

          {activeTab === 'closet' && expiredSharedCloset?.closetKey === activeCloset && (
            <section
              className="hig-screen-container"
              role="status"
              data-shared-closet-expired="true"
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '16px',
                minHeight: '60vh',
                padding: '24px',
                textAlign: 'center',
              }}
            >
              <p
                style={{
                  maxWidth: '360px',
                  margin: 0,
                  fontSize: '0.95rem',
                  lineHeight: 1.55,
                  color: 'var(--hig-text-primary, #1d1d1f)',
                }}
              >
                {expiredSharedCloset.message}
              </p>
              <button
                type="button"
                onClick={handleViewOwnClosetFromExpired}
                style={{
                  minHeight: '44px',
                  padding: '0 20px',
                  borderRadius: '999px',
                  border: '1px solid var(--hig-border-strong, rgba(29, 29, 31, 0.2))',
                  background: 'var(--hig-text-primary, #1d1d1f)',
                  color: 'var(--hig-bg-elevated, #ffffff)',
                  fontSize: '0.9rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {tx(lang, '내 옷장 보기', 'View my closet')}
              </button>
            </section>
          )}

          {activeTab !== 'closet' &&
            activeTab !== 'calendar' &&
            activeTab !== 'admin' &&
            expiredSharedCloset?.closetKey === activeCloset && (
              <div
                role="status"
                data-shared-closet-expired="true"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  margin: '12px 16px 0',
                  padding: '12px 16px',
                  borderRadius: '14px',
                  border: '1px solid var(--hig-border-subtle, rgba(29, 29, 31, 0.12))',
                  background: 'var(--hig-bg-elevated, #ffffff)',
                  color: 'var(--hig-text-primary, #1d1d1f)',
                  fontSize: '0.85rem',
                }}
              >
                <span>{expiredSharedCloset.message}</span>
                <button
                  type="button"
                  onClick={handleViewOwnClosetFromExpired}
                  style={{
                    flexShrink: 0,
                    minHeight: '36px',
                    padding: '0 14px',
                    borderRadius: '999px',
                    border: '1px solid var(--hig-border-strong, rgba(29, 29, 31, 0.2))',
                    background: 'var(--hig-text-primary, #1d1d1f)',
                    color: 'var(--hig-bg-elevated, #ffffff)',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {tx(lang, '내 옷장 보기', 'View my closet')}
                </button>
              </div>
            )}

          {activeTab === 'closet' && expiredSharedCloset?.closetKey !== activeCloset && (
            <WardrobeView
              user={user}
              activeCloset={activeCloset}
              garments={activeDisplayGarments}
              wishlistGarments={wishlistGarments}
              realClosets={closetsOverview.realClosets}
              wishlistClosetKey={wishlistClosetKey}
              wardrobeMode={wardrobeMode}
              onChangeWardrobeMode={setWardrobeMode}
              onSelectRealCloset={handleSelectRealCloset}
              onOpenShareModal={() => setSharedClosetModalOpen(true)}
              onTryInOutfits={handleTryInOutfits}
              onTryStoreCandidateInStudio={handleTryStoreCandidateInStudio}
              loading={garmentsLoading}
              closetLoaded={!garmentsLoading && garmentsLoadedCloset === activeCloset}
              onOpenFirstForty={() => navigateTab('outfits')}
              theme={resolvedTheme}
              lang={lang}
              skinProfile={skinProfile}
              progression={progression}
              onOpenMasterySheet={() => setMasterySheetOpen(true)}
              onOpenClosetAi={
                user && Number(user.id) > 0 && !user.isSampleDemo && !isSiteDemoUser(user)
                  ? () => {
                      setClosetAiDockMode('compact');
                      setClosetAiSheetOpen(true);
                    }
                  : undefined
              }
              onOpenProfile={handleOpenProfileModal}
              onOpenAccount={handleOpenAccountSheet}
              onSelectGarment={handleOpenGarmentDetail}
              onGarmentRegistered={handleGarmentRegistered}
              onRequestPremiumFeature={handleRequestPremiumFeature}
              onOpenCareArchive={(tab = 'care') =>
                setCareArchiveModal({ open: true, tab })
              }
              showToast={showToast}
            />
          )}

          {activeTab === 'outfits' && (
            <OutfitStudioView
              key={studioSessionKey}
              user={user}
              activeCloset={activeCloset}
              isSharedCloset={activeRealClosetMeta?.closetType === 'shared'}
              realClosets={closetsOverview.realClosets}
              garments={activeGarments}
              closetLoaded={!garmentsLoading && garmentsLoadedCloset === activeCloset}
              onFirstFortyShownChange={setFirstFortyShown}
              wishlistGarments={wishlistGarments}
              theme={resolvedTheme}
              lang={lang}
              skinProfile={skinProfile}
              bodySpec={bodySpec}
              onUpdateSkinProfile={handleApplySkinProfile}
              onToggleTheme={handleToggleTheme}
              onOpenProfile={handleOpenProfileModal}
              onOpenAccount={handleOpenAccountSheet}
              onOpenSkinToneModal={handleOpenSkinToneModal}
              onOpenBodyProfile={handleOpenBodyProfileModal}
              preEquippedGarment={preEquippedGarment}
              onConsumePreEquipped={handleConsumePreEquipped}
              onClosetUpdated={handleClosetUpdated}
              onGarmentRegistered={handleGarmentRegistered}
              onGarmentUpdated={handleGarmentUpdated}
              onNavigateTab={navigateTab}
              onRequestPremiumFeature={handleRequestPremiumFeature}
              showToast={showToast}
              onCurrentLookChange={handleCurrentLookChange}
              onUserChangedLook={handleUserChangedLook}
              morningAutoOpenAllowed={Boolean(
                user &&
                  Number(user.id) > 0 &&
                  !user.isSampleDemo &&
                  !isSiteDemoUser(user) &&
                  !isEmbedMode &&
                  !showAuthScreen &&
                  !loginPortal &&
                  !isOnboardingLoginGate &&
                  !firstGuidePending &&
                  !firstGuideOverlayOpen
              )}
            />
          )}

          {activeTab === 'calendar' && (
            <CalendarView
              user={user}
              activeCloset={personalCalendarCloset}
              garments={garments}
              garmentsCloset={activeCloset}
              theme={resolvedTheme}
              lang={lang}
              skinProfile={skinProfile}
              onOpenProfile={handleOpenProfileModal}
              onOpenAccount={handleOpenAccountSheet}
              refreshKey={refreshKey}
              onClosetUpdated={handleClosetUpdated}
              onRequestPremiumFeature={handleRequestPremiumFeature}
              showToast={showToast}
              openTodayDrawerNonce={openTodayDrawerNonce}
              consumedOpenTodayDrawerNonce={consumedOpenTodayDrawerNonce}
              onConsumedOpenTodayDrawer={handleConsumedOpenTodayDrawer}
              onEntrySaved={handleCalendarEntrySaved}
              onTryLookInOutfits={handleTryOutfitInOutfits}
              preferredLookItemIds={
                personalCalendarCloset !== firstGuideClosetKey && activeLookItemIds.length > 0
                  ? activeLookItemIds
                  : null
              }
            />
          )}

          {activeTab === 'stats' && hasUserPermission(user, 'menu:stats') && (
            <StatsView
              user={user}
              activeCloset={activeCloset}
              garments={activeDisplayGarments}
              outfits={
                demoOutfitsState.closetOwner === activeCloset ? demoOutfitsState.list : []
              }
              outfitsLoading={
                demoOutfitsState.closetOwner !== activeCloset || demoOutfitsState.loading
              }
              outfitsFailed={
                demoOutfitsState.closetOwner === activeCloset && demoOutfitsState.failed
              }
              onRetryOutfits={handleRetryOutfits}
              theme={resolvedTheme}
              lang={lang}
              skinProfile={skinProfile}
              bodySpec={bodySpec}
              onOpenProfile={handleOpenProfileModal}
              onOpenSkinToneModal={handleOpenSkinToneModal}
              onToggleTheme={handleToggleTheme}
              onOpenAccount={handleOpenAccountSheet}
              onSelectGarment={handleOpenGarmentDetail}
              onStyleGarment={handleTryInOutfits}
              onOpenOutfits={() => navigateTab('outfits')}
              onGarmentUpdated={handleGarmentUpdated}
              onRequestPremiumFeature={handleRequestPremiumFeature}
              showToast={showToast}
              onStatsViewed={handleStatsViewed}
            />
          )}

          {activeTab === 'admin' && isAdminAccount && (
            <AdminManagementView
              user={user}
              theme={resolvedTheme}
              lang={lang}
              skinProfile={skinProfile}
              onOpenProfile={handleOpenProfileModal}
              onOpenAccount={handleOpenAccountSheet}
              onUserPermissionsChanged={handleSelfPermissionsChanged}
              showToast={showToast}
            />
          )}
        </Suspense>
        </AppErrorBoundary>
      </main>

      {showFirstGuideBar && activeFirstGuideState && (
        <FirstGuideBar
          state={activeFirstGuideState}
          isSample={isFirstGuideSampleMode}
          lang={lang}
          activeTab={activeTab}
          hasCurrentLook={activeLookItemIds.length > 0}
          garmentCount={activeGarments.length}
          onPrimaryAction={handleFirstGuideAction}
          onDismiss={handleFirstGuideDismiss}
        />
      )}

      {/* Unified Bottom-Center Floating Glassmorphism Tab Bar + Trailing AI Chat Button */}
      <BottomTabBar
        id={CARBON_DOM_CONTRACT.floatingTabBarId}
        tabs={visibleTabs}
        activeTab={activeTab}
        lang={lang}
        onSelectTab={navigateTab}
        aiChatActive={closetAiSheetOpen}
        onOpenAiChat={() => {
          triggerHaptic('selection');
          if (!isAuthenticatedMember) {
            // 샘플 계정에서는 뒤에 가려지는 토스트 대신 열린 안내 패널 안에 이유를 직접 표시합니다.
            setPermissionDeniedDetail({
              permissionCode: 'ai:chat',
              featureLabelKo: '옷장 AI 채팅',
              featureLabelEn: 'Closet AI Chat',
              sampleMessage: tx(
                lang,
                '로그인하면 내 옷장 기반 AI 채팅과 대화 기록을 이용할 수 있습니다.',
                'Sign in to chat with Closet AI and access your history.'
              ),
              username: user?.username || null,
            });
            return;
          }
          setClosetAiDockMode('minimized');
          setClosetAiSheetOpen((prev) => !prev);
        }}
      />

      {/* Interactive Viewport-Wide WebGL Scissor Weather Glass Overlay (clipped strictly to [data-weather-glass="true"]) */}
      <Suspense fallback={null}>
        <WeatherGlassScissorOverlay />
      </Suspense>

      {/* Item Detail Route Sheet (`/item/:id`) */}
      {selectedGarment && (
        <Suspense fallback={null}>
          <ItemDetailSheet
            user={user}
            garment={selectedGarment}
            closetGarments={activeDisplayGarments}
            realClosets={closetsOverview.realClosets}
            activeRealClosetKey={activeCloset}
            open={Boolean(selectedGarment)}
            lang={lang}
            onClose={handleCloseGarmentDetail}
            onUpdated={handleGarmentUpdated}
            onDeleted={handleGarmentDeleted}
            onPromotedToCloset={handleGarmentPromotedToCloset}
            onTryInOutfits={handleTryInOutfits}
            onOpenCalendar={() => {
              setSelectedItemId(null);
              navigateTab('calendar');
            }}
            onRequestPremiumFeature={handleRequestPremiumFeature}
            onXpAwarded={(award) => setRecentXpAward(award)}
            onProgressionUpdated={(nextProg) => setProgression(nextProg)}
            showToast={showToast}
          />
        </Suspense>
      )}

      {/* Variant A Shared Closet Invite & Merge Management Sheet */}
      {sharedClosetModalOpen && isAuthenticatedMember && activeRealClosetMeta && (
        <Suspense fallback={null}>
          <SharedClosetModal
            open={sharedClosetModalOpen}
            onClose={() => setSharedClosetModalOpen(false)}
            user={user}
            activeCloset={activeRealClosetMeta}
            lang={lang}
            onOverviewUpdated={handleClosetsOverviewUpdated}
            showToast={showToast}
          />
        </Suspense>
      )}

      {/* Unified Portrait Skin-Tone Analyzer & Body Profile Modal */}
      {profileModalOpen && (
        <Suspense fallback={null}>
          <SkinToneAnalysisModal
            open={profileModalOpen}
            initialTab={profileModalTab}
            lang={lang}
            onClose={handleCloseProfileModal}
            user={user}
            skinProfile={skinProfile}
            bodySpec={bodySpec}
            theme={resolvedTheme}
            onApplySkinProfile={handleApplySkinProfile}
            onApplyBodySpec={handleUpdateBodySpec}
          />
        </Suspense>
      )}

      {accountSheetOpen && (
        <Suspense fallback={null}>
          <AccountSettingsSheet
            open={accountSheetOpen}
            focusSection={accountSheetFocus}
            onClose={handleCloseAccountSheet}
            user={user}
            skinProfile={skinProfile}
            bodySpec={bodySpec}
            theme={resolvedTheme}
            lang={lang}
            onChangeLang={handleChangeLang}
            onOpenProfile={handleOpenProfileModal}
            onOpenOnboarding={() => void handleOpenOnboardingGuide({ resetIfCompleted: true })}
            onClearStarterCapsule={handleClearStarterCapsule}
            onOpenSampleImport={handleOpenSampleImport}
            onOpenAdminPage={handleOpenAdminPage}
            onOpenMegascansLab={canOpenMegascansLab ? handleOpenMegascansLab : undefined}
            onRequestPremiumFeature={handleRequestPremiumFeature}
            onOpenProSubscription={() => {
              setProSubscriptionModalMounted(true);
              setProSubscriptionModalOpen(true);
            }}
            onOpenCareArchive={(tab = 'care') =>
              setCareArchiveModal({ open: true, tab })
            }
            onOpenClosetAi={() => {
              setClosetAiDockMode('compact');
              setClosetAiSheetOpen(true);
            }}
            onLogout={handleLogout}
            onAccountDeleted={handleAccountDeleted}
            onUserUpdated={handleAiConsentUserUpdated}
          />
        </Suspense>
      )}

      {megascansLabOpen && canOpenMegascansLab && (
        <Suspense fallback={null}>
          <AdminMegascansLabModal
            open={megascansLabOpen}
            onClose={handleCloseMegascansLab}
            user={user}
            theme={resolvedTheme}
            lang={lang}
          />
        </Suspense>
      )}

      <SampleImportSheet
        open={sampleImportOpen}
        lang={lang}
        onClose={handleCloseSampleImport}
        targetOwner={activeCloset}
        onImported={handleClosetUpdated}
      />

      {firstGuideAddModalOpen && (
        <Suspense fallback={null}>
          <AddGarmentModal
            open={firstGuideAddModalOpen}
            activeCloset={activeCloset}
            realClosetKey={activeCloset}
            wishlistClosetKey={wishlistClosetKey}
            isWishlistMode={false}
            isSharedCloset={activeRealClosetMeta?.closetType === 'shared'}
            lang={lang}
            onClose={() => setFirstGuideAddModalOpen(false)}
            onRegistered={(created, savedToWishlist, xpAwards) => {
              handleGarmentRegistered(created, Boolean(savedToWishlist && wishlistClosetKey), xpAwards);
            }}
            showToast={showToast}
          />
        </Suspense>
      )}

      <PermissionDeniedModal
        open={Boolean(permissionDeniedDetail)}
        detail={permissionDeniedDetail}
        user={user}
        lang={lang}
        onSignIn={!isEmbedMode ? handleLogout : undefined}
        onClose={() => setPermissionDeniedDetail(null)}
      />

      {(Boolean(premiumPrompt) || premiumCbtUpgradeModalMounted) && (
        <Suspense fallback={null}>
          <PremiumCbtUpgradeModal
            open={Boolean(premiumPrompt)}
            featureKey={premiumPrompt?.featureKey || 'general'}
            lang={lang}
            theme={resolvedTheme}
            upgrading={upgradingPremium}
            errorMessage={premiumUpgradeError}
            onConfirmUpgrade={handleConfirmCbtPremiumUpgrade}
            onClose={handleClosePremiumPrompt}
          />
        </Suspense>
      )}

      {(proSubscriptionModalOpen || proSubscriptionModalMounted) && (
        <Suspense fallback={null}>
          <ProSubscriptionModal
            open={proSubscriptionModalOpen}
            onClose={() => setProSubscriptionModalOpen(false)}
            user={user}
            lang={lang}
            theme={resolvedTheme}
            onUserUpdated={(updated) => setUser((prev) => mergeServerUser(prev, updated))}
            showToast={showToast}
          />
        </Suspense>
      )}

      {careArchiveModal.open && (
        <Suspense fallback={null}>
          <WardrobeCareArchiveSheet
            open={careArchiveModal.open}
            initialTab={careArchiveModal.tab}
            onClose={() => setCareArchiveModal((prev) => ({ ...prev, open: false }))}
            user={user}
            garments={garments}
            lang={lang}
            onOpenCareMap={() => setCareArchiveMapOpen(true)}
            showToast={showToast}
          />
        </Suspense>
      )}

      {careArchiveMapOpen && (
        <Suspense fallback={null}>
          <NearbyCareMapModal
            open={careArchiveMapOpen}
            onClose={() => setCareArchiveMapOpen(false)}
            user={user}
            garment={garments[0] || null}
            initialServiceType="dry_clean"
            lang={lang}
          />
        </Suspense>
      )}
        </div>
      )}

      {!isEmbedMode && (
        <Suspense fallback={null}>
          <CbtFloatingCloudWidget
            lang={lang}
            theme={resolvedTheme}
            activeTab={activeTab}
            user={user}
          />
        </Suspense>
      )}

      {masterySheetOpen && progression && (
        <Suspense fallback={null}>
          <AtelierMasterySheet
            key={String(user?.id ?? 'guest')}
            open={masterySheetOpen}
            userId={user?.id}
            progression={progression}
            lang={lang}
            onProgressionChange={(nextProg) => setProgression(nextProg)}
            onClose={() => setMasterySheetOpen(false)}
          />
        </Suspense>
      )}

      {closetAiSheetOpen && (
        <Suspense fallback={null}>
          <AlwaysOnClosetAiSheet
            open={closetAiSheetOpen}
            onClose={() => setClosetAiSheetOpen(false)}
            userId={user?.id}
            initialDockMode={closetAiDockMode}
            garments={garments}
            closetKey={activeCloset}
            weather={
              liveWeatherSurface && liveWeatherSurface.tempC != null
                ? {
                    tempC: liveWeatherSurface.tempC,
                    condition: lang === 'en' ? liveWeatherSurface.labelEn : liveWeatherSurface.labelKo,
                  }
                : null
            }
            lang={lang}
            onSelectGarment={handleOpenGarmentDetail}
            onEquipOutfitInStudio={handleTryOutfitInOutfits}
            onClosetUpdated={handleClosetUpdated}
            onOpenConnectorSettings={handleOpenAccountSheet}
            showToast={showToast}
          />
        </Suspense>
      )}

      {mcpOAuthRequest && (
        <Suspense fallback={null}>
          <McpOAuthConsentModal
            request={mcpOAuthRequest}
            lang={lang}
            onDismiss={() => {
              setMcpOAuthRequest(null);
              if (typeof window !== 'undefined') {
                const cleanUrl = new URL(window.location.href);
                [
                  'mcp_oauth_req',
                  'mcp_oauth',
                  'client_id',
                  'client_name',
                  'redirect_uri',
                  'code_challenge',
                  'code_challenge_method',
                  'scope',
                  'state',
                ].forEach((k) => cleanUrl.searchParams.delete(k));
                window.history.replaceState({}, '', `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`);
              }
            }}
          />
        </Suspense>
      )}

      <LevelUpToast
        award={recentXpAward}
        lang={lang}
        onOpenSkillTree={() => setMasterySheetOpen(true)}
        onDismiss={() => setRecentXpAward(null)}
      />

      <WeatherGlassThreeHost ready={!showAuthScreen} />
    </AppErrorBoundary>
  );
}

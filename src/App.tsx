import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BarChart3, Calendar, Layers, LayoutGrid, ShieldCheck } from 'lucide-react';
import { CARBON_DOM_CONTRACT } from './contracts/carbonDesignContract.ts';
import { SampleImportSheet, StatusCapsule } from './components/common/AppUI.tsx';
import PermissionDeniedModal from './components/PermissionDeniedModal.tsx';
import AppErrorBoundary from './components/AppErrorBoundary.tsx';
import { BottomTabBar } from './components/ui/BottomTabBar.tsx';
import {
  guardUserPermission,
  notifyPermissionDenied,
  resolveMenuPermissionCode,
  subscribePermissionDenied,
} from './utils/accessControl.ts';
import {
  getAvatarSpecSnapshot,
  normalizeDominantHand,
  patchAvatarSpec,
} from './services/avatarSpecStore.ts';
import {
  deriveBodySpecFromUser,
  getDefaultBodySpec,
  getStoredBodySpec,
  saveStoredBodySpec,
} from './services/parametricAvatar3D.ts';
import { fetchServerProfileConfig } from './services/profileConfigService.ts';
import { getStoredSkinProfile, saveStoredSkinProfile } from './services/skinToneAnalyzer.ts';
import {
  FACE_MEMORY_EVENT,
  hasMemorizedFaceMetaSync,
  loadMemorizedFaceIdentity,
} from './services/faceMemoryStore.ts';
import {
  apiFetch,
  getPrefetchedSampleGarments,
  getStoredToken,
  hasUserPermission,
  isDemoVtonAccount,
  isLiveAppEmbedSession,
  isSiteDemoUser,
  loadInstantSampleGarmentsFallback,
  prefetchSampleGarments,
  setCookieSessionActive,
  setSampleDemoMode,
  setStoredToken,
} from './utils/api.ts';
import {
  buildAppLoginPath,
  detectAppBasePath,
  formatOAuthErrorMessage,
  isMountedUnderAppRoute,
  parseInviteTokenFromPath,
  parseOAuthCallbackParams,
  stripAppBasePath,
  toAppPath,
} from './utils/appRouter.ts';
import {
  clearPendingInviteToken,
  fetchClosetsOverview,
  loadPendingInviteToken,
  loadStoredRealClosetKey,
  savePendingInviteToken,
  saveStoredRealClosetKey,
} from './services/closetService.ts';
import { scheduleIdleTask } from './utils/resourcePriority.ts';
import {
  getStoredLang,
  localizeApiMessage,
  setStoredLang,
  syncDocumentLang,
  tx,
} from './utils/i18n.ts';
import {
  applyThemePreference,
  emitStatusCapsule,
  getStoredThemePreference,
  initNativeBackBridge,
  initNativeDeepLinkListener,
  subscribeThemeChange,
  triggerHaptic,
} from './utils/nativeBridge.ts';
import { subscribeOfflineSync } from './utils/offlineSync.ts';
import { clearPendingLogoFlight, resolveInitialTabFromPath } from './utils/logoTransition.ts';
import { applyNavOpacityCss, getStoredNavOpacity } from './utils/stageBackgroundCatalog.ts';
import {
  bootstrapLiveWeatherSurface,
  canDisableWeatherGlass,
  enforceWeatherGlassEntitlement,
  getCurrentWeatherSurfaceState,
  subscribeWeatherSurface,
} from './utils/weatherSurfaceTheme.ts';
import { computeCircleRevealRadius, runCircularThemeTransition } from './utils/themeTransition.ts';
import {
  dismissDeviceFaceNotice,
  shouldShowFloatingDeviceFaceNotice,
} from './utils/deviceFacePrivacyNotice.ts';
import LoginPortalParticleWave from './components/auth/LoginPortalParticleWave.tsx';
import OnboardingResumeBanner from './components/onboarding/OnboardingResumeBanner.tsx';
import DeviceFacePrivacyBanner from './components/common/DeviceFacePrivacyBanner.tsx';
import PremiumCbtUpgradeModal from './components/common/PremiumCbtUpgradeModal.tsx';
import ProSubscriptionModal from './components/ProSubscriptionModal.tsx';
import { CBT_FREE_UPGRADE_COPY, hasPremiumFeatureAccess } from './shared/premiumFeatures.ts';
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
import { canAccessAdminMegascansLab } from './three/megascans/megascansCatalog.ts';
import './styles/inventoryRarity.css';
import './styles/alwaysOnAi.css';
import { fetchProgressionSnapshot } from './services/possessionCaptureService.ts';
import {
  exchangeOpenRouterPkce,
  fetchMcpOAuthConsentRequest,
} from './services/alwaysOnAiService.ts';
import { clearCachedClosetAiHistory } from './services/closetAiHistoryStore.ts';
import LevelUpToast from './components/progression/LevelUpToast.tsx';
import WeatherGlassThreeHost from './components/ui/WeatherGlassThreeHost.tsx';
import { lazyWithChunkRetry } from './utils/lazyWithChunkRetry.ts';
import type { LooseRecord } from './types/records.ts';
import type { UserProfile } from './contracts/carbonDesignContract.ts';
import type { ClosetsOverview } from './services/closetService.ts';
import type { AntiGravityCycleState, AntiGravityStateRef } from './services/antiGravityMotion.ts';
import type { LoginPortalParticleWaveHandle } from './components/auth/LoginPortalParticleWave.tsx';
import type { OnboardingStepKey } from './services/onboardingService.ts';
import type { ProgressionSnapshot } from './services/possessionCaptureService.ts';
import type { McpOAuthRequestParams } from './components/ai/McpOAuthConsentModal.tsx';
import type { PersonalColorSeasonKey } from './services/skinToneAnalyzer.ts';
import type { XpAwardSummary } from './services/possessionCaptureService.ts';
import type { GarmentRecord } from './contracts/carbonDesignContract.ts';

/** Signed-in account plus the loose profile fields the app reads (gender, body, contact). */
type AppUser = UserProfile & LooseRecord;
type AppGarment = GarmentRecord & LooseRecord;
type TimerId = ReturnType<typeof setTimeout>;
interface ProfileSaveOptions {
  throwOnError?: boolean;
}
import { errorMessageOf } from './utils/errorDetails.ts';

const LoginView = lazyWithChunkRetry(() => import('./components/LoginView.tsx'));
const WardrobeView = lazyWithChunkRetry(() => import('./components/WardrobeView.tsx'));
const ItemDetailSheet = lazyWithChunkRetry(() => import('./components/ItemDetailSheet.tsx'));
const OutfitStudioView = lazyWithChunkRetry(() => import('./components/OutfitStudioView.tsx'));
const CalendarView = lazyWithChunkRetry(() => import('./components/CalendarView.tsx'));
const StatsView = lazyWithChunkRetry(() => import('./components/StatsView.tsx'));
const SkinToneAnalysisModal = lazyWithChunkRetry(
  () => import('./components/SkinToneAnalysisModal.tsx')
);
const AccountSettingsSheet = lazyWithChunkRetry(
  () => import('./components/AccountSettingsSheet.tsx')
);
const AdminManagementView = lazyWithChunkRetry(
  () => import('./components/AdminManagementView.tsx')
);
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
const WardrobeCareArchiveSheet = lazyWithChunkRetry(
  () => import('./components/WardrobeCareArchiveSheet.tsx')
);
const NearbyCareMapModal = lazyWithChunkRetry(() => import('./components/NearbyCareMapModal.tsx'));
const AtelierMasterySheet = lazyWithChunkRetry(
  () => import('./components/progression/AtelierMasterySheet.tsx')
);
const AlwaysOnClosetAiSheet = lazyWithChunkRetry(
  () => import('./components/ai/AlwaysOnClosetAiSheet.tsx')
);
const McpOAuthConsentModal = lazyWithChunkRetry(
  () => import('./components/ai/McpOAuthConsentModal.tsx')
);

const DEFAULT_LOCAL_USER: AppUser = {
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

const FLOATING_TABS = [
  { key: 'outfits', label: 'Outfits', path: '/', Icon: Layers },
  { key: 'closet', label: 'Closet', path: '/closet', Icon: LayoutGrid },
  { key: 'calendar', label: 'Calendar', path: '/calendar', Icon: Calendar },
  { key: 'stats', label: 'Stats', path: '/stats', Icon: BarChart3 },
];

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

export default function App() {
  const isEmbedMode = isLiveAppEmbedSession();
  const [initialLoc] = useState(() => parseAppLocation());
  const appBasePath = initialLoc.basePath;
  const isAppRouteMount = !isEmbedMode && isMountedUnderAppRoute(appBasePath || undefined);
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

  const [user, setUser] = useState<AppUser | null>(() =>
    shouldProbeSession || (isEmbedMode && initialLoc.showAuth) || isAppRouteMount
      ? null
      : DEFAULT_LOCAL_USER
  );
  const [authReady, setAuthReady] = useState(() => !shouldProbeSession);
  const [showAuthScreen, setShowAuthScreen] = useState(
    () =>
      !initialLoc.inviteToken &&
      (initialLoc.showAuth || (isAppRouteMount && !initialLoc.authResult))
  );
  const [loginPortal, setLoginPortal] = useState<LooseRecord | null>(null);

  const [activeTab, setActiveTab] = useState(initialLoc.tab);
  const [selectedItemId, setSelectedItemId] = useState(initialLoc.itemId);
  const [preEquippedGarment, setPreEquippedGarment] = useState<LooseRecord | null>(null);
  const [studioSessionKey, setStudioSessionKey] = useState(0);

  const [closetsOverview, setClosetsOverview] = useState<ClosetsOverview>({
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

  const [garments, setGarments] = useState<AppGarment[]>(() => getPrefetchedSampleGarments() || []);
  const [wishlistGarments, setWishlistGarments] = useState<AppGarment[]>([]);
  const [garmentsLoading, setGarmentsLoading] = useState(
    () => !((getPrefetchedSampleGarments()?.length ?? 0) > 0)
  );
  const [refreshKey, setRefreshKey] = useState(0);
  const garmentsMutationSeqRef = useRef(0);

  const [skinProfile, setSkinProfile] = useState(() => getStoredSkinProfile());
  const [bodySpec, setBodySpec] = useState(() => getStoredBodySpec());
  const [faceMemoryChecked, setFaceMemoryChecked] = useState(false);
  const [hasMemorizedFaceMeta, setHasMemorizedFaceMeta] = useState(() =>
    hasMemorizedFaceMetaSync()
  );
  const [deviceFaceNoticeDismissedUserId, setDeviceFaceNoticeDismissedUserId] = useState<
    number | null
  >(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileModalTab, setProfileModalTab] = useState('skin');
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingStep, setOnboardingStep] = useState<OnboardingStepKey>('photo_capture');

  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [megascansLabOpen, setMegascansLabOpen] = useState(false);
  const [sampleImportOpen, setSampleImportOpen] = useState(false);
  const [permissionDeniedDetail, setPermissionDeniedDetail] = useState<LooseRecord | null>(null);
  const [premiumPrompt, setPremiumPrompt] = useState<LooseRecord | null>(null);
  const [proSubscriptionModalOpen, setProSubscriptionModalOpen] = useState(false);
  const [careArchiveModal, setCareArchiveModal] = useState<{
    open: boolean;
    tab: 'care' | 'backup';
  }>({ open: false, tab: 'care' });
  const [careArchiveMapOpen, setCareArchiveMapOpen] = useState(false);
  const [upgradingPremium, setUpgradingPremium] = useState(false);
  const [premiumUpgradeError, setPremiumUpgradeError] = useState<string | null>(null);

  const [lang, setLang] = useState(() => getStoredLang());
  const langRef = useRef(lang);
  const [resolvedTheme, setResolvedTheme] = useState(() =>
    applyThemePreference(getStoredThemePreference())
  );
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);
  const [progression, setProgression] = useState<ProgressionSnapshot | null>(null);
  const [masterySheetOpen, setMasterySheetOpen] = useState(false);
  const [recentXpAward, setRecentXpAward] = useState<XpAwardSummary | null>(null);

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

  const showToast = useCallback((msg: string) => {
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

  const handleOpenAccountSheet = useCallback(() => {
    setAccountSheetOpen(true);
  }, []);

  const [closetAiSheetOpen, setClosetAiSheetOpen] = useState(false);
  const [closetAiDockMode, setClosetAiDockMode] = useState<'compact' | 'expanded' | 'minimized'>(
    'compact'
  );
  const [mcpOAuthRequest, setMcpOAuthRequest] = useState<McpOAuthRequestParams | null>(null);
  const [liveWeatherSurface, setLiveWeatherSurface] = useState(() =>
    getCurrentWeatherSurfaceState()
  );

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
          await exchangeOpenRouterPkce(openRouterCode, openRouterState);
          showToast(
            tx(
              langRef.current,
              'OpenRouter 계정이 연결되었습니다.',
              'OpenRouter account connected.'
            )
          );
          setClosetAiSheetOpen(true);
        } catch (err) {
          showToast(
            errorMessageOf(err) ||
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

  const syncAccountToAvatar = useCallback((accountUser: AppUser | null | undefined) => {
    if (!accountUser || accountUser.isSampleDemo) return;
    const accountGender = accountUser.gender === 'female' ? 'female' : 'male';
    const currentSkin = getStoredSkinProfile();
    const syncedSkin = saveStoredSkinProfile({
      ...currentSkin,
      skinToneHex: accountUser.skinToneHex || currentSkin.skinToneHex,
      personalColor: (accountUser.personalColor || currentSkin.personalColor) as
        | PersonalColorSeasonKey
        | undefined,
      gender: accountGender,
    });
    setSkinProfile(syncedSkin);

    const syncedBody = saveStoredBodySpec(deriveBodySpecFromUser(accountUser, getStoredBodySpec()));
    setBodySpec(syncedBody);

    if (accountUser.handedness || accountUser.dominantHand) {
      patchAvatarSpec({
        dominantHand: normalizeDominantHand(
          accountUser.handedness ?? accountUser.dominantHand,
          'right'
        ),
      });
    }
  }, []);

  // Mount-time account snapshot for the one-shot weather surface bootstrap below
  const mountUserRef = useRef(user);

  // Native shell + theme + nav bar opacity + live weather glass + offline sync listener
  useEffect(() => {
    void initNativeBackBridge();
    void initNativeDeepLinkListener();
    applyNavOpacityCss(getStoredNavOpacity());
    void bootstrapLiveWeatherSurface({ user: mountUserRef.current });

    const unsubTheme = subscribeThemeChange((effective) => {
      setResolvedTheme(effective);
    });
    const unsubWeather = subscribeWeatherSurface((nextWeather) => {
      setLiveWeatherSurface(nextWeather);
    });
    const unsubSync = subscribeOfflineSync((state) => {
      if (state.flushed && state.flushed > 0) {
        setRefreshKey((k) => k + 1);
      }
    });
    const onFaceMemoryChanged = () => {
      setHasMemorizedFaceMeta(hasMemorizedFaceMetaSync());
    };
    window.addEventListener(FACE_MEMORY_EVENT, onFaceMemoryChanged);

    // Hydrate memorized face identity from IndexedDB so refreshing the page restores my face seamlessly
    let memoryCancelled = false;
    loadMemorizedFaceIdentity()
      .then((memory) => {
        if (memoryCancelled || !memory?.singleFacePortraitDataUrl) return;
        setHasMemorizedFaceMeta(true);
        const currentSkin = getStoredSkinProfile();
        if (currentSkin.portraitDataUrl === memory.singleFacePortraitDataUrl) return;
        const snap = memory.analysisSnapshot;
        const hydratedSkin = saveStoredSkinProfile({
          ...currentSkin,
          ...(snap
            ? {
                skinToneHex: snap.skinToneHex || currentSkin.skinToneHex,
                personalColor: snap.personalColor || currentSkin.personalColor,
                personalColorLabelKo: snap.personalColorLabelKo || currentSkin.personalColorLabelKo,
                subTypeLabelKo: snap.subTypeLabelKo || currentSkin.subTypeLabelKo,
                mstLevel: snap.mstLevel ?? currentSkin.mstLevel,
                mstUndertone: snap.mstUndertone ?? currentSkin.mstUndertone,
                mstCode: snap.mstCode ?? currentSkin.mstCode,
              }
            : {}),
          portraitDataUrl: memory.singleFacePortraitDataUrl,
        });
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
        if (!memoryCancelled) {
          setFaceMemoryChecked(true);
        }
      });

    return () => {
      memoryCancelled = true;
      window.removeEventListener(FACE_MEMORY_EVENT, onFaceMemoryChanged);
      unsubTheme();
      unsubWeather();
      unsubSync();
    };
  }, []);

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
    if (!shouldProbeSession) return undefined;

    let cancelled = false;
    apiFetch<{ user?: AppUser }>('/auth/me')
      .then((data) => {
        if (cancelled) return;
        if (data?.user) {
          setCookieSessionActive(true, data.user.id);
          setSampleDemoMode(false);
          setUser(data.user);
          setShowAuthScreen(false);
          syncAccountToAvatar(data.user);

          const hasPendingInvite = Boolean(initialLoc.inviteToken || loadPendingInviteToken());
          const presentation = resolveOnboardingPresentation(
            data.user,
            data.user.garmentCount,
            initialLoc.authResult
          );
          const shouldAutoOnboard =
            !hasPendingInvite && !onboardingAutoPromptedRef.current && presentation === 'wizard';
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
            if (typeof window !== 'undefined') {
              window.history.replaceState({}, '', buildAppLoginPath(appBasePath));
            }
          } else {
            setSampleDemoMode(true);
            setUser(DEFAULT_LOCAL_USER);
          }
        }
      })
      .catch(() => {
        if (cancelled) return;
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
          if (typeof window !== 'undefined') {
            window.history.replaceState({}, '', buildAppLoginPath(appBasePath));
          }
        } else {
          setSampleDemoMode(true);
          setUser(DEFAULT_LOCAL_USER);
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
    initialLoc.authError,
    initialLoc.authResult,
    initialLoc.inviteToken,
    isAppRouteMount,
    isEmbedMode,
    shouldProbeSession,
    showToast,
    syncAccountToAvatar,
  ]);

  // Hydrate server-side profile configuration (`handedness`, default: `'right'`)
  useEffect(() => {
    if (!authReady) return undefined;
    let cancelled = false;
    fetchServerProfileConfig(getAvatarSpecSnapshot().spec.dominantHand)
      .then((cfg) => {
        if (cancelled) return;
        if (cfg.hasStoredRecord && cfg.handedness !== getAvatarSpecSnapshot().spec.dominantHand) {
          patchAvatarSpec({ dominantHand: cfg.handedness });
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
  }, [authReady, user?.id]);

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

    apiFetch<{ user?: AppUser; [key: string]: unknown }>('/billing/confirm', {
      method: 'POST',
      body: JSON.stringify({ orderId, paymentKey, provider: 'toss_portone' }),
    })
      .then((res) => {
        if (cancelled) return;
        if (res?.user) {
          setUser((prev) => ({ ...(prev || {}), ...res.user }) as AppUser);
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
          localizeApiMessage(errorMessageOf(err), lang) ||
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
            finalJob.quotaRefunded
              ? tx(
                  lang,
                  '피팅 생성에 실패해 AI 횟수를 자동 환불했어요',
                  'Try-on failed — AI credit automatically refunded'
                )
              : tx(lang, '피팅 생성을 완료하지 못했어요', 'Could not finish the AI try-on')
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

  useEffect(() => {
    if (!authReady || !isAuthenticatedMember) {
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
    fetchClosetsOverview()
      .then((overview) => {
        if (cancelled) return;
        setClosetsOverview(overview);
        setActiveRealClosetKey((prev) => {
          const validKeys = new Set(overview.realClosets.map((c) => c.closetKey));
          if (prev && validKeys.has(prev)) return prev;
          const stored = loadStoredRealClosetKey(user?.id);
          if (stored && validKeys.has(stored)) return stored;
          const firstShared = overview.realClosets.find((c) => c.closetType === 'shared');
          if (firstShared) return firstShared.closetKey;
          return user?.defaultCloset || overview.realClosets[0]?.closetKey || '';
        });
      })
      .catch(() => {
        // Offline fallback keeps defaultCloset active
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, isAuthenticatedMember, user?.id, user?.defaultCloset, refreshKey]);

  const activeCloset = activeRealClosetKey || user?.defaultCloset || 'sample';
  const personalCalendarCloset = user?.defaultCloset || activeCloset;
  const wishlistClosetKey =
    closetsOverview.wishlistCloset?.closetKey || user?.wishlistClosetKey || null;

  // Quietly pre-warm sample garments & active landing chunk during browser idle while user is on Login screen
  useEffect(() => {
    if (!showAuthScreen || typeof window === 'undefined') return undefined;
    let cancelled = false;
    const cancelIdle = scheduleIdleTask(() => {
      if (cancelled) return;
      void prefetchSampleGarments();
      void import('./components/OutfitStudioView.tsx').catch(() => {});
      void import('./services/vton2DService.ts')
        .then((m) => m.loadShowcaseDemoVtonSlices('stylized_isometric'))
        .catch(() => {});
      if (!isEmbedMode) {
        void import('./components/WardrobeView.tsx').catch(() => {});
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
      })
      .catch((err) => {
        if (!cancelled && garmentsMutationSeqRef.current === seqAtStart) {
          settled = true;
          const activeLang = langRef.current;
          showToast(
            localizeApiMessage(errorMessageOf(err), activeLang) ||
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
    authReady,
    isAuthenticatedMember,
    loginPortal,
    pendingInviteToken,
    refreshKey,
    showAuthScreen,
    showToast,
    user,
  ]);

  const selectedGarment = useMemo(() => {
    if (selectedItemId === null || selectedItemId === undefined) return null;
    return (
      garments.find((g) => Number(g.id) === Number(selectedItemId)) ||
      wishlistGarments.find((g) => Number(g.id) === Number(selectedItemId)) ||
      null
    );
  }, [garments, wishlistGarments, selectedItemId]);

  const handleApplySkinProfile = useCallback(
    async (nextProfile: LooseRecord, options: ProfileSaveOptions = {}) => {
      const lockedUserGender =
        user?.genderLocked && (user.gender === 'female' || user.gender === 'male')
          ? user.gender
          : null;
      const explicitGender =
        nextProfile?.gender === 'female' || nextProfile?.gender === 'male'
          ? nextProfile.gender
          : null;
      const resolvedGender =
        lockedUserGender ??
        explicitGender ??
        (user && !user.isSampleDemo
          ? user.gender === 'female'
            ? 'female'
            : 'male'
          : (bodySpec?.gender || skinProfile?.gender) === 'female'
            ? 'female'
            : 'male');

      const saved = saveStoredSkinProfile({
        ...nextProfile,
        gender: resolvedGender,
      });
      setSkinProfile(saved);

      setBodySpec((prev) => {
        if (prev.gender === resolvedGender) return prev;
        const def = getDefaultBodySpec(resolvedGender);
        return saveStoredBodySpec({
          ...prev,
          gender: resolvedGender,
          heightCm: prev.heightCm || def.heightCm,
          weightKg: prev.weightKg || def.weightKg,
        });
      });

      setUser((prev) =>
        prev
          ? {
              ...prev,
              skinToneHex: saved.skinToneHex,
              personalColor: saved.personalColor,
              personalColorLabelKo: saved.personalColorLabelKo,
              gender: resolvedGender,
            }
          : prev
      );

      if (user && !user.isSampleDemo) {
        if (
          !hasUserPermission(user, 'btn:profile:edit') ||
          !hasUserPermission(user, 'profile:write')
        ) {
          if (!isSiteDemoUser(user)) {
            guardUserPermission(user, 'btn:profile:edit');
            return;
          }
        } else {
          try {
            const profileRes = await apiFetch<{ user?: AppUser }>('/auth/profile', {
              method: 'POST',
              body: JSON.stringify({
                personal_color: saved.personalColor,
                skin_tone_hex: saved.skinToneHex,
                gender: resolvedGender,
                handedness: getAvatarSpecSnapshot().spec.dominantHand,
              }),
            });
            if (profileRes?.user) {
              setUser((prev) =>
                prev ? ({ ...prev, ...profileRes.user } as AppUser) : (profileRes.user ?? null)
              );
            }
          } catch (err) {
            if (options?.throwOnError) throw err;
          }
        }
      }

      showToast(
        isSiteDemoUser(user)
          ? tx(lang, '피부톤 미리보기 적용됨 (데모 전용)', 'Skin tone preview applied (Demo)')
          : tx(lang, '피부톤 적용됨', 'Skin tone applied')
      );
    },
    [user, bodySpec, skinProfile, lang, showToast]
  );

  const handleUpdateBodySpec = useCallback(
    async (nextSpec: LooseRecord, options: ProfileSaveOptions = {}) => {
      const lockedUserGender =
        user?.genderLocked && (user.gender === 'female' || user.gender === 'male')
          ? user.gender
          : null;
      const explicitGender =
        nextSpec?.gender === 'female' || nextSpec?.gender === 'male' ? nextSpec.gender : null;
      const resolvedGender =
        lockedUserGender ??
        explicitGender ??
        (user && !user.isSampleDemo
          ? user.gender === 'female'
            ? 'female'
            : 'male'
          : (bodySpec?.gender || skinProfile?.gender) === 'female'
            ? 'female'
            : 'male');

      const savedBody = saveStoredBodySpec(
        {
          ...nextSpec,
          gender: resolvedGender,
        },
        { throwOnError: Boolean(options?.throwOnError) }
      );
      setBodySpec(savedBody);

      setSkinProfile((prev) => {
        if (prev?.gender === resolvedGender) return prev;
        return saveStoredSkinProfile({ ...prev, gender: resolvedGender });
      });

      setUser((prev) =>
        prev
          ? {
              ...prev,
              gender: resolvedGender,
              heightCm: savedBody.heightCm,
              weightKg: savedBody.weightKg,
              bodyShape: savedBody.bodyShape,
            }
          : prev
      );

      if (user && !user.isSampleDemo) {
        if (
          !hasUserPermission(user, 'btn:profile:edit') ||
          !hasUserPermission(user, 'profile:write')
        ) {
          if (!isSiteDemoUser(user)) {
            guardUserPermission(user, 'btn:profile:edit');
            return;
          }
        } else {
          try {
            const profileRes = await apiFetch<{ user?: AppUser }>('/auth/profile', {
              method: 'POST',
              body: JSON.stringify({
                gender: resolvedGender,
                height_cm: savedBody.heightCm,
                weight_kg: savedBody.weightKg,
                body_shape: savedBody.bodyShape,
                handedness: getAvatarSpecSnapshot().spec.dominantHand,
              }),
            });
            if (profileRes?.user) {
              setUser((prev) =>
                prev ? ({ ...prev, ...profileRes.user } as AppUser) : (profileRes.user ?? null)
              );
            }
          } catch (err) {
            if (options?.throwOnError) throw err;
          }
        }
      }

      showToast(
        isSiteDemoUser(user)
          ? tx(lang, '체형 미리보기 적용됨 (데모 전용)', 'Body profile preview applied (Demo)')
          : tx(lang, '체형 적용됨', 'Body profile applied')
      );
    },
    [user, bodySpec, skinProfile, lang, showToast]
  );

  const isAdminAccount = hasUserPermission(user, 'admin:manage_roles');

  const visibleTabs = useMemo(() => {
    if (!isAdminAccount) return FLOATING_TABS;
    return [
      ...FLOATING_TABS,
      {
        key: 'admin',
        label: lang === 'en' ? 'Admin' : '관리',
        path: '/admin',
        Icon: ShieldCheck,
      },
    ];
  }, [isAdminAccount, lang]);

  const navigateTab = useCallback(
    (tabKey: string) => {
      const target =
        visibleTabs.find((t) => t.key === tabKey) ||
        (tabKey === 'admin'
          ? { key: 'admin', label: 'Admin', path: '/admin', Icon: ShieldCheck }
          : FLOATING_TABS[0]);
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
    [appBasePath, isEmbedMode, user, visibleTabs]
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
        FLOATING_TABS.find((t) => {
          const p = resolveMenuPermissionCode(t.key);
          return !p || hasUserPermission(user, p);
        }) || FLOATING_TABS[0];
      if (fallback.key !== activeTab) {
        setActiveTab(fallback.key);
        if (!isEmbedMode && typeof window !== 'undefined') {
          window.history.replaceState({}, '', toAppPath(fallback.path, appBasePath));
        }
      }
    }
  }, [activeTab, appBasePath, authReady, isEmbedMode, showAuthScreen, user]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleBrandNavigate = (rawEvent: Event) => {
      const event = rawEvent as CustomEvent<unknown>;
      const targetKey = typeof event?.detail === 'string' ? event.detail : 'outfits';
      navigateTab(targetKey);
    };
    window.addEventListener('ainventory:navigate-tab', handleBrandNavigate);
    return () => window.removeEventListener('ainventory:navigate-tab', handleBrandNavigate);
  }, [navigateTab]);

  // Sync language, theme, and tab spotlight from parent showcase site when embedded
  useEffect(() => {
    if (!isEmbedMode || typeof window === 'undefined') return undefined;
    const handleEmbedSync = (event: Event) => {
      const detail: LooseRecord = (event as CustomEvent<LooseRecord | null>).detail || {};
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
    (garment: LooseRecord | null) => {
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
      const fallbackTab = FLOATING_TABS.find((t) => t.key === activeTab) || FLOATING_TABS[0];
      window.history.pushState({}, '', toAppPath(fallbackTab.path, appBasePath));
    }
  }, [activeTab, appBasePath, isEmbedMode]);

  const handleTryInOutfits = useCallback(
    (garment: LooseRecord | null) => {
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
    (garmentIds: unknown[], outfitTitle?: string) => {
      if (!Array.isArray(garmentIds) || garmentIds.length === 0) return;
      const byId = new Map(
        (Array.isArray(garments) ? garments : []).map((g) => [Number(g?.id), g])
      );
      const resolved: LooseRecord[] = [];
      const seen = new Set<number>();
      for (const rawId of garmentIds) {
        const id = Number(rawId);
        const found = byId.get(id);
        if (found && !seen.has(id)) {
          seen.add(id);
          resolved.push(found);
        }
      }
      if (resolved.length === 0) return;

      const primary = resolved[0];
      const bundled =
        resolved.length > 1 ? { ...primary, __pairingItems: resolved.slice(1) } : primary;

      setPreEquippedGarment(bundled);
      setStudioSessionKey((k) => k + 1);
      setSelectedItemId(null);
      setActiveTab('outfits');
      setClosetAiDockMode('minimized');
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
      if (!isEmbedMode && typeof window !== 'undefined') {
        window.history.pushState({}, '', toAppPath('/outfits', appBasePath));
      }
    },
    [appBasePath, garments, isEmbedMode, lang, showToast]
  );

  const handleTryStoreCandidateInStudio = useCallback(
    (payload: LooseRecord | null) => {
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
    (event?: { clientX?: number; clientY?: number } | null) => {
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

  const handleChangeLang = useCallback((nextLang: string) => {
    const normalized = setStoredLang(nextLang);
    setLang(normalized);
  }, []);

  // Choreographed 2-second Login -> App Portal Transition Refs
  // phase: 'flying' (0..880ms: app preloads underneath while logo glides to header)
  //      -> 'revealing' (GPU clip-path circle reveal frame-locked with fluid particle wave)
  const appShellRef = useRef<HTMLDivElement | null>(null);
  const portalOverlayRef = useRef<HTMLDivElement | null>(null);
  const particleWaveRef = useRef<LoginPortalParticleWaveHandle | null>(null);
  const portalOriginRef = useRef<LooseRecord | null>(null);
  const portalTimersRef = useRef<Array<TimerId | number>>([]);

  const clearPortalTimers = useCallback(() => {
    for (const id of portalTimersRef.current) {
      window.clearTimeout(id);
    }
    portalTimersRef.current = [];
  }, []);

  useEffect(() => clearPortalTimers, [clearPortalTimers]);

  const handlePortalTargetResolved = useCallback((origin: { x: number; y: number } | null) => {
    if (origin && Number.isFinite(origin.x) && Number.isFinite(origin.y)) {
      portalOriginRef.current = origin;
    }
  }, []);

  const startLoginPortalTransition = useCallback(
    (commitAppState: () => void) => {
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
              document.querySelector(
                '.hig-native-shell [data-header-brand-btn="true"] .hig-shell-brand-logo'
              ) || document.querySelector('.hig-native-shell [data-header-brand-btn="true"]');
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
            const maxRadius = computeCircleRevealRadius(
              resolvedOrigin.x,
              resolvedOrigin.y,
              curVw,
              curVh
            );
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

    const easePortalReveal = (t: number) => {
      const sCurve = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2.35) / 2;
      return 0.14 * t + 0.86 * sCurve;
    };

    const applyClipAt = (radiusPx: number) => {
      const clip = `circle(${radiusPx.toFixed(1)}px at ${origin.x}px ${origin.y}px)`;
      shellEl.style.setProperty('-webkit-clip-path', clip);
      shellEl.style.clipPath = clip;
    };

    // Synchronously apply initial 0px clip before first paint so there is zero flash
    applyClipAt(0);
    particleWaveRef.current?.renderStep(0, 0, 0);

    const step = (now: number) => {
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
      shellEl.style.removeProperty('-webkit-clip-path');
      shellEl.style.clipPath = '';
    };
  }, [loginPortal, clearPortalTimers]);

  // Shared mutable state ref for Zero-G Anti-Gravity calculation cycles (zero React re-renders)
  const antiGravityStateRef = useRef<AntiGravityCycleState | null>(null);
  const antiGravityEnabled = authReady && (!showAuthScreen || loginPortal?.phase === 'revealing');
  const antiGravityModalPaused = Boolean(
    selectedItemId !== null ||
    profileModalOpen ||
    onboardingOpen ||
    accountSheetOpen ||
    megascansLabOpen ||
    sampleImportOpen ||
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
      stateRef: antiGravityStateRef as AntiGravityStateRef,
      initialPaused: antiGravityModalPausedRef.current,
    });
  }, [antiGravityEnabled]);

  useEffect(() => {
    antiGravityModalPausedRef.current = antiGravityModalPaused;
    if (!antiGravityEnabled) return;
    syncAntiGravityExternalPause(
      antiGravityStateRef as AntiGravityStateRef,
      antiGravityModalPaused
    );
  }, [antiGravityEnabled, antiGravityModalPaused]);

  const handleEnterSampleCloset = useCallback(() => {
    void import('./services/vton2DService.ts')
      .then((m) => m.loadShowcaseDemoVtonSlices('stylized_isometric'))
      .catch(() => {});
    startLoginPortalTransition(() => {
      setStoredToken(null);
      setCookieSessionActive(false);
      setOauthErrorCode('');
      setSampleDemoMode(true);
      setUser(DEFAULT_LOCAL_USER);
      const prefetched = getPrefetchedSampleGarments();
      if (prefetched && prefetched.length > 0) {
        setGarments((prev) => (prev.length > 0 ? prev : prefetched));
        setGarmentsLoading(false);
      }
      setSelectedItemId(null);
      setActiveTab('outfits');
      if (!isEmbedMode && typeof window !== 'undefined') {
        window.history.replaceState({}, '', toAppPath('/', appBasePath));
      }
    });
  }, [appBasePath, isEmbedMode, startLoginPortalTransition]);

  const handleLoginSuccess = useCallback(
    (rawLoggedInUser: LooseRecord | undefined) => {
      const loggedInUser = rawLoggedInUser as AppUser | undefined;
      const demoAccount = isDemoVtonAccount(loggedInUser);
      const activePendingInvite = pendingInviteToken || loadPendingInviteToken();
      const presentation = resolveOnboardingPresentation(
        loggedInUser,
        loggedInUser?.garmentCount,
        null
      );
      const shouldAutoOnboard =
        !activePendingInvite &&
        !demoAccount &&
        presentation === 'wizard' &&
        !onboardingAutoPromptedRef.current;

      const commitLoggedInState = () => {
        setOauthErrorCode('');
        setSampleDemoMode(Boolean(loggedInUser?.isOfflineFallback));
        if (!loggedInUser?.isOfflineFallback && !loggedInUser?.isSampleDemo) {
          setCookieSessionActive(true, loggedInUser?.id);
        }
        setUser(loggedInUser ?? null);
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
        setSelectedItemId(null);
        setActiveTab(activePendingInvite ? 'closet' : 'outfits');
        if (shouldAutoOnboard) {
          onboardingAutoPromptedRef.current = true;
          setOnboardingStep(resolveInitialOnboardingStep(loggedInUser, loggedInUser?.garmentCount));
          setOnboardingOpen(true);
        }
        setRefreshKey((k) => k + 1);
        if (!isEmbedMode && typeof window !== 'undefined' && !activePendingInvite) {
          window.history.replaceState({}, '', toAppPath('/', appBasePath));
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
      clearPortalTimers,
      isEmbedMode,
      pendingInviteToken,
      startLoginPortalTransition,
      syncAccountToAvatar,
    ]
  );

  const handleOnboardingUserUpdated = useCallback(
    (nextUser: AppUser | null | undefined) => {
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
    (nextUser?: AppUser | null) => {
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
    ({ user: nextUser, nextAction }: { user?: UserProfile; nextAction?: string }) => {
      if (nextUser) {
        setUser(nextUser);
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
      showToast(tx(lang, '아틀리에 초기 설정이 완료되었습니다', 'Your atelier setup is complete'));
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
        localizeApiMessage(errorMessageOf(err), lang) ||
          tx(lang, '스타터 캡슐 정리에 실패했습니다', 'Failed to clear starter capsule')
      );
    }
  }, [lang, showToast]);

  const handleLogout = useCallback(async () => {
    clearPortalTimers();
    setLoginPortal(null);
    setMegascansLabOpen(false);
    setSharedClosetModalOpen(false);
    setClosetAiSheetOpen(false);
    setOnboardingOpen(false);
    onboardingAutoPromptedRef.current = false;
    clearCachedClosetAiHistory(user?.id);
    try {
      if (!user?.isSampleDemo) {
        await apiFetch('/auth/logout', { method: 'POST' });
      }
    } catch {
      // ignore logout error
    }
    setStoredToken(null);
    setCookieSessionActive(false);
    setSampleDemoMode(false);
    setUser(null);
    setActiveRealClosetKey('');
    setWardrobeMode('real');
    setWishlistGarments([]);
    setShowAuthScreen(true);
    if (!isEmbedMode && typeof window !== 'undefined') {
      window.history.replaceState({}, '', buildAppLoginPath(appBasePath));
    }
  }, [appBasePath, clearPortalTimers, isEmbedMode, user]);

  const handleAccountDeleted = useCallback(() => {
    garmentsMutationSeqRef.current += 1;
    clearCachedClosetAiHistory(user?.id);
    setAccountSheetOpen(false);
    setClosetAiSheetOpen(false);
    setMegascansLabOpen(false);
    setSharedClosetModalOpen(false);
    setStoredToken(null);
    setCookieSessionActive(false);
    setSampleDemoMode(false);
    setUser(null);
    setActiveRealClosetKey('');
    setWardrobeMode('real');
    setGarments([]);
    setWishlistGarments([]);
    setShowAuthScreen(true);
    if (!isEmbedMode && typeof window !== 'undefined') {
      window.history.replaceState({}, '', buildAppLoginPath(appBasePath));
    }
  }, [appBasePath, isEmbedMode, user?.id]);

  const handleGarmentRegistered = useCallback(
    (
      created: LooseRecord | null,
      isWishlistTarget: boolean = false,
      xpAwards: LooseRecord | LooseRecord[] | null = null
    ) => {
      if (created) {
        garmentsMutationSeqRef.current += 1;
        if (isWishlistTarget || created.is_wishlist) {
          setWishlistGarments((prev) => [
            created as AppGarment,
            ...prev.filter((g) => Number(g.id) !== Number(created.id)),
          ]);
        } else {
          setGarments((prev) => [
            created as AppGarment,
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
            skillPointsGained: awarded.reduce(
              (sum, a) => sum + Number(a.skillPointsGained || 0),
              0
            ),
            bonusIAwarded: awarded.reduce((sum, a) => sum + Number(a.bonusIAwarded || 0), 0),
          });
          void refreshProgression();
        }
      }
      setRefreshKey((k) => k + 1);
    },
    [refreshProgression]
  );

  const handleGarmentUpdated = useCallback((updated: LooseRecord | null) => {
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
    (deletedId: number | string, wasWishlist: boolean = false) => {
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
    (promotedGarment: LooseRecord | null, targetClosetKey?: string) => {
      if (!promotedGarment) return;
      garmentsMutationSeqRef.current += 1;
      setWishlistGarments((prev) =>
        prev.filter((g) => Number(g.id) !== Number(promotedGarment.id))
      );
      if (targetClosetKey && targetClosetKey === activeCloset) {
        setGarments((prev) => [
          promotedGarment as AppGarment,
          ...prev.filter((g) => Number(g.id) !== Number(promotedGarment.id)),
        ]);
      }
      setSelectedItemId(null);
      setRefreshKey((k) => k + 1);
    },
    [activeCloset]
  );

  const handleSelectRealCloset = useCallback(
    (nextKey: string) => {
      if (!nextKey) return;
      setActiveRealClosetKey(nextKey);
      saveStoredRealClosetKey(user?.id, nextKey);
      setWardrobeMode('real');
    },
    [user?.id]
  );

  const handleClosetsOverviewUpdated = useCallback(
    (nextOverview: ClosetsOverview | null, switchToClosetKey?: string | null) => {
      if (nextOverview?.realClosets) {
        setClosetsOverview({
          realClosets: nextOverview.realClosets,
          wishlistCloset: nextOverview.wishlistCloset || closetsOverview.wishlistCloset,
        });
      }
      if (switchToClosetKey) {
        setActiveRealClosetKey(switchToClosetKey);
        saveStoredRealClosetKey(user?.id, switchToClosetKey);
        setWardrobeMode('real');
      }
      setRefreshKey((k) => k + 1);
    },
    [closetsOverview.wishlistCloset, user?.id]
  );

  const handleInviteAccepted = useCallback(
    (res: LooseRecord | null) => {
      clearPendingInviteToken();
      setPendingInviteToken(null);
      if (res?.realClosets) {
        setClosetsOverview({
          realClosets: res.realClosets,
          wishlistCloset: res.wishlistCloset || closetsOverview.wishlistCloset,
        });
      }
      const nextKey = res?.closet?.closetKey;
      if (nextKey) {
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
          ? tx(lang, `${closetTitle}으로 옷장을 합쳤어요.`, `Merged wardrobes into ${closetTitle}.`)
          : tx(lang, `${closetTitle}에 입장했어요.`, `Joined ${closetTitle}.`)
      );
    },
    [appBasePath, closetsOverview.wishlistCloset, isEmbedMode, lang, showToast, user?.id]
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

  const handleSelfPermissionsChanged = useCallback(
    (nextPermissions: string[] | null | undefined) => {
      if (!Array.isArray(nextPermissions)) return;
      setUser((prev) => (prev ? { ...prev, permissions: nextPermissions } : prev));
    },
    []
  );

  const handleCloseSampleImport = useCallback(() => {
    setSampleImportOpen(false);
  }, []);

  useEffect(() => {
    enforceWeatherGlassEntitlement(user);
  }, [user]);

  const handleRequestPremiumFeature = useCallback(
    (featureKey: string, onUnlocked?: () => void) => {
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
      const res = await apiFetch<{ user?: AppUser; [key: string]: unknown }>(
        '/auth/cbt-upgrade-premium',
        {
          method: 'POST',
          body: JSON.stringify({}),
        }
      );
      if (res?.user) {
        setUser((prev) => ({ ...(prev || {}), ...res.user }) as AppUser);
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
        err instanceof Error && errorMessageOf(err)
          ? errorMessageOf(err)
          : tx(
              lang,
              '업그레이드 처리 중 잠시 오류가 발생했어요. 다시 시도해 주세요.',
              'Could not complete the upgrade right now. Please try again.'
            );
      setPremiumUpgradeError(msg ?? null);
    } finally {
      setUpgradingPremium(false);
    }
  }, [lang, premiumPrompt, showToast, upgradingPremium]);

  if (!authReady) {
    return <div className="hig-boot-screen" aria-busy="true" />;
  }

  const isOnboardingLoginGate = Boolean(
    onboardingOpen && user && !showAuthScreen && !pendingInviteToken
  );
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
          <Suspense fallback={<div className="hig-boot-screen" aria-busy="true" />}>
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

      {isOnboardingLoginGate && user && (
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
        <div ref={appShellRef} className={`hig-native-shell ${portalShellClass}`.trim()}>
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

                {activeTab === 'closet' && (
                  <WardrobeView
                    user={user}
                    activeCloset={activeCloset}
                    garments={garments}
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
                      setCareArchiveModal({ open: true, tab: tab === 'backup' ? 'backup' : 'care' })
                    }
                    showToast={showToast}
                  />
                )}

                {activeTab === 'outfits' && (
                  <OutfitStudioView
                    key={studioSessionKey}
                    user={user}
                    activeCloset={activeCloset}
                    garments={garments}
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
                    onNavigateTab={navigateTab}
                    onRequestPremiumFeature={handleRequestPremiumFeature}
                    showToast={showToast}
                  />
                )}

                {activeTab === 'calendar' && (
                  <CalendarView
                    user={user}
                    activeCloset={personalCalendarCloset}
                    garments={garments}
                    theme={resolvedTheme}
                    lang={lang}
                    skinProfile={skinProfile}
                    onOpenProfile={handleOpenProfileModal}
                    onOpenAccount={handleOpenAccountSheet}
                    refreshKey={refreshKey}
                    onClosetUpdated={handleClosetUpdated}
                    onRequestPremiumFeature={handleRequestPremiumFeature}
                    showToast={showToast}
                  />
                )}

                {activeTab === 'stats' && (
                  <StatsView
                    user={user}
                    activeCloset={activeCloset}
                    garments={garments}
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
                    onRequestPremiumFeature={handleRequestPremiumFeature}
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
                showToast(
                  tx(
                    lang,
                    '로그인하면 내 옷장 기반 AI 채팅과 대화 기록을 이용할 수 있습니다.',
                    'Sign in to chat with Closet AI and access your history.'
                  )
                );
                handleOpenAccountSheet();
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
                realClosets={closetsOverview.realClosets}
                activeRealClosetKey={activeCloset}
                open={Boolean(selectedGarment)}
                lang={lang}
                onClose={handleCloseGarmentDetail}
                onUpdated={handleGarmentUpdated}
                onDeleted={handleGarmentDeleted}
                onPromotedToCloset={handleGarmentPromotedToCloset}
                onTryInOutfits={handleTryInOutfits}
                onRequestPremiumFeature={handleRequestPremiumFeature}
                onXpAwarded={(award) => setRecentXpAward(award as XpAwardSummary)}
                onProgressionUpdated={(nextProg) => setProgression(nextProg as ProgressionSnapshot)}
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
                onOpenProSubscription={() => setProSubscriptionModalOpen(true)}
                onOpenCareArchive={(tab = 'care') => setCareArchiveModal({ open: true, tab })}
                onOpenClosetAi={() => {
                  setClosetAiDockMode('compact');
                  setClosetAiSheetOpen(true);
                }}
                onLogout={handleLogout}
                onAccountDeleted={handleAccountDeleted}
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

          <PermissionDeniedModal
            open={Boolean(permissionDeniedDetail)}
            detail={permissionDeniedDetail}
            user={user}
            lang={lang}
            onClose={() => setPermissionDeniedDetail(null)}
          />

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

          <ProSubscriptionModal
            open={proSubscriptionModalOpen}
            onClose={() => setProSubscriptionModalOpen(false)}
            user={user}
            lang={lang}
            theme={resolvedTheme}
            onUserUpdated={(updated) =>
              setUser((prev) => ({ ...(prev || {}), ...updated }) as AppUser)
            }
            showToast={showToast}
          />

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
            open={masterySheetOpen}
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
                    condition:
                      lang === 'en' ? liveWeatherSurface.labelEn : liveWeatherSurface.labelKo,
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
                window.history.replaceState(
                  {},
                  '',
                  `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`
                );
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

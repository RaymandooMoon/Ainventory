import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CARBON_DOM_CONTRACT } from '../contracts/carbonDesignContract.ts';
import { applyStudioSlotSwap } from '../services/a2uiDecisionSurfaces.ts';
import { setCurrentLook } from '../services/currentLook.ts';
import {
  bridgeLegacyPropsToAvatarSpec,
  useAvatarSpec,
} from '../services/avatarSpecStore.ts';
import {
  ACCESSORY_SUBTREE_SLOTS,
  ALL_EQUIPPABLE_SLOT_KEYS,
  FITTING_SLOTS,
  JEWELRY_SUBTREE_SLOTS,
  doesGarmentMatchSubSlot,
  isAccessorySlotKey,
  isJewelrySlotKey,
  isSwimwearGarment,
  isUmbrellaGarment,
  isWearableStudioGarment,
  mapGarmentToDefaultSubSlot,
  mapGarmentToFittingSlot,
  resolveParentFittingTab,
} from '../services/fittingRenderer.ts';
import { SEASON_BEST_SWATCHES } from '../services/skinToneAnalyzer.ts';
import { withRo } from '../shared/koreanParticle.js';
import { VALID_LOOK_STYLE_KEYS } from '../shared/outfitStylingEngine.js';
import { hasPremiumFeatureAccess } from '../shared/premiumFeatures.js';
import {
  doesUnderwearMatchGender,
  evaluateUnderwearOuterInteraction,
  isSaggingEligibleBottom,
} from '../shared/underwearStylingEngine.js';
import { apiFetch, isDemoVtonAccount, isSiteDemoUser } from '../utils/api.ts';
import { resolveCalendarClosetOwner } from '../utils/calendarClosetOwner.ts';
import { guardUserPermission } from '../utils/accessControl.ts';
import { lazyWithChunkRetry } from '../utils/lazyWithChunkRetry.ts';
import { fetchDirectOpenMeteoWeather, hasPlaceDayPassed } from '../utils/liveWeatherClient.ts';
import {
  getCurrentWeatherSurfaceState,
  previewScenarioWeatherSurface,
  resolveStudioWeatherSurface,
  subscribeWeatherSurface,
  syncLiveWeatherSurface,
} from '../utils/weatherSurfaceTheme.ts';
import {
  englishGarmentName,
  localizeApiMessage,
  localizeColorName,
  localizeGarmentName,
  localizeOutfitTitle,
  tx,
} from '../utils/i18n.ts';
import { triggerHaptic, withPublicBaseUrl } from '../utils/nativeBridge.ts';
import { trackProductEvent } from '../utils/productTelemetry.ts';
import { computeNextVisibleBatch } from '../utils/resourcePriority.ts';
import { buildAutoOutfitTitle } from '../utils/outfitTitleGenerator.ts';
import {
  getLocalDateKey,
  incrementTomorrowPromptShownCount,
  markTodayOutfitGenerated,
  readTodayOutfitGeneratedDate,
  readTomorrowPromptShownCount,
  shouldShowTomorrowOutfitPrompt,
} from '../utils/tomorrowPromptPolicy.ts';
import LazyStoreModalHost from './gacha/LazyStoreModalHost.tsx';
import Studio25DCanvas from './Studio25DCanvas.jsx';
import StudioUvSuggestionCard from './StudioUvSuggestionCard.jsx';
import WeatherDynamicIslandModal from './weather/WeatherDynamicIslandModal.tsx';
import StudioAuxiliaryDialogs from './studio/StudioAuxiliaryDialogs.tsx';
import StudioTopHeaderBar from './studio/StudioTopHeaderBar.tsx';
import StudioWardrobeDrawer from './studio/StudioWardrobeDrawer.tsx';
import StudioWeatherIslandContent, {
  StudioWeatherCondIcon,
} from './studio/StudioWeatherIslandContent.tsx';
import { useStudioStageEconomy } from './studio/useStudioStageEconomy.ts';
import { useStudioPlaceBackdrop } from './studio/useStudioPlaceBackdrop.ts';
import {
  DEFAULT_CITIES,
  DEFAULT_SCENARIOS,
  EMPTY_STUDIO_SLOTS,
  LIVE_WEATHER_FALLBACK_DEFAULTS,
  STUDIO_DRAWER_BATCH_CONFIG,
  STUDIO_TIMING_MS,
} from './studio/outfitStudioConstants.ts';
import {
  buildStudioWeatherRequestKey,
  deduplicateSavedOutfits,
  doesGarmentMatchOccasion,
  getDayMeanTemp,
  getKnownStudioTemps,
  parseSeasons,
  resolveCalendarWeatherRecord,
  resolveDisplayedOutfitTitle,
  resolveEffectiveStudioWeather,
  resolveGarmentDisplayName,
  resolveStudioCityDisplayLabel,
  resolveStudioWeatherPlace,
  weatherForDressing,
  withStudioPlaceTimezone,
} from './studio/outfitStudioFormatters.ts';
import {
  buildInitialStudioSlots,
  collectSeenClosetIds,
  doesSlotsMatchDemoShowcase,
  buildSlotsFromHistoryIds,
  buildSlotsFromSavedOutfit,
  computeToggledEquipSlots,
  findGarmentsThatLeft,
  mapWeatherRecToSlots,
  readCachedInitialStudioSlots,
  writeCachedInitialStudioSlots,
} from './studio/outfitStudioSlots.ts';
import {
  buildStudioOutfitExplanation,
  computeIsActiveVariantCustomEdited,
  curateStyledRecommendations,
  readStoredLookStyleConfig,
  writeStoredLookStyleConfig,
  resolveKnownStudioGender,
} from './studio/outfitStudioRecommendations.ts';
import { matchesGarmentSearchQuery } from '../shared/garmentColorSearch.js';
import { FIRST_OUTFIT_GOAL, askForBulkUpload, isGivenByApp } from '../services/firstFortyQuest.ts';
import { useFirstForty } from './firstForty/useFirstForty.ts';
import { getCurrentDeviceMemberId } from '../services/deviceOwner.ts';
import {
  LAUNDRY_BASKET_EVENT,
  loadLaundryBasket,
  syncLaundryBasketWithServer,
} from '../services/laundryBasketStore.ts';
import {
  buildExcludeIdsKey,
  dropAutoLiveSnapshots,
  hasBasketGarmentInSlots,
  isBasketOutOfDate,
  isFreshBasketAnswer,
  keepServerBasketExtras,
  normalizeBasketIdsKey,
  parseBasketIdsKey,
  shouldRepickAutoLook,
  shouldRetryPendingDateWeather,
} from './studio/autoLookRepick.ts';

import {
  buildMorningLooks,
  isTodayLiveWeatherPayload,
  readMorningAutoOpen,
  readMorningShownDate,
  shouldAutoOpenMorning,
  writeMorningShownDate,
} from '../services/morningLook.ts';

const AddGarmentModal = lazy(() => import('./AddGarmentModal.jsx'));
const MorningLookSheet = lazyWithChunkRetry(() => import('./morning/MorningLookSheet.tsx'));
import {
  TOP_TUCK_MODES,
  isTopTuckEligible,
  normalizeTopTuckMode,
  resolveEffectiveTopTuckMode,
} from '../shared/topTuckMode.js';
import {
  STYLING_PREF_EVENT,
  applyStylingDensityFilter,
  getStoredSelectedPlace,
  getStoredStylingPreference,
  saveStoredSelectedPlace,
  saveStoredStylingPreference,
} from '../services/stylingPreferenceStore.ts';
import { notifyGmpQuotaExceeded } from '../services/mapsClientService.ts';
import {
  claimStorageFullNotice,
  getLookAlbumKeepCopy,
  isPhoneOrTabletRuntime,
  syncLookAlbumOnCalendarSave,
} from '../services/lookAlbum/lookAlbumKeep.ts';
import { computeOutfitComboId } from '../services/vton2DService.ts';
import { normalizeHandedness } from '../services/vtonQualityControl.ts';
import '../styles/atelierTokens.css';
import '../styles/sharedClosetWishlist.css';
import './OutfitWardrobeDrawer.css';

const FirstFortyCard = lazyWithChunkRetry(() => import('./firstForty/FirstFortyCard.tsx'));
const FirstFortyPlaces = lazyWithChunkRetry(() => import('./firstForty/FirstFortyPlaces.tsx'));

export default function OutfitStudioView({
  user,
  activeCloset,
  isSharedCloset = false,
  realClosets = [],
  garments = [],
  wishlistGarments = [],
  theme = 'light',
  lang = 'ko',
  skinProfile,
  bodySpec,
  onUpdateSkinProfile,
  onToggleTheme,
  onOpenProfile,
  onOpenAccount,
  onOpenSkinToneModal,
  onOpenBodyProfile,
  preEquippedGarment,
  onConsumePreEquipped,
  onClosetUpdated,
  onGarmentRegistered,
  onGarmentUpdated,
  onNavigateTab,
  onRequestPremiumFeature,
  showToast,
  onCurrentLookChange,
  onUserChangedLook,
  morningAutoOpenAllowed = false,
  closetLoaded = false,
  onFirstFortyShownChange,
}) {
  const [addGarmentModalOpen, setAddGarmentModalOpen] = useState(false);
  const handleOpenAddGarment = useCallback(() => {
    if (!guardUserPermission(user, 'btn:closet:add')) return;
    triggerHaptic('selection');
    setAddGarmentModalOpen(true);
  }, [user]);

  const preEquipWishlistId = preEquippedGarment?.is_wishlist ? Number(preEquippedGarment.id) : null;
  const [wishlistDrawerState, setWishlistDrawerState] = useState(() => ({
    preEquipId: preEquipWishlistId,
    enabled: Boolean(preEquipWishlistId),
  }));
  const includeWishlistInDrawer =
    preEquipWishlistId !== null && wishlistDrawerState.preEquipId !== preEquipWishlistId
      ? true
      : wishlistDrawerState.enabled;
  const setIncludeWishlistInDrawer = (updater) => {
    setWishlistDrawerState((prev) => {
      const current =
        preEquipWishlistId !== null && prev.preEquipId !== preEquipWishlistId ? true : prev.enabled;
      const nextEnabled = typeof updater === 'function' ? Boolean(updater(current)) : Boolean(updater);
      return { preEquipId: preEquipWishlistId, enabled: nextEnabled };
    });
  };

  const drawerGarmentPool = useMemo(
    () =>
      includeWishlistInDrawer && wishlistGarments.length > 0
        ? [...garments, ...wishlistGarments]
        : garments,
    [garments, wishlistGarments, includeWishlistInDrawer]
  );
  const {
    spec: storedAvatarSpec,
    avatarConfigHash: storedAvatarHash,
    patchAvatarSpec,
  } = useAvatarSpec();

  const bridgedAvatar = useMemo(() => {
    void storedAvatarSpec;
    void storedAvatarHash;
    return bridgeLegacyPropsToAvatarSpec({
      skinProfile,
      bodySpec,
      user,
      personReferenceUrl:
        skinProfile?.portraitDataUrl || storedAvatarSpec?.appearance?.facePhotoUrl || null,
    });
  }, [skinProfile, bodySpec, user, storedAvatarSpec, storedAvatarHash]);

  const isDemoShowcaseAccount = useMemo(() => isDemoVtonAccount(user), [user]);
  const openableClosetKeys = useMemo(() => {
    if (!Array.isArray(realClosets) || realClosets.length === 0) return null;
    const keys = realClosets.map((c) => c?.closetKey).filter(Boolean);
    return keys.length > 0 ? keys : null;
  }, [realClosets]);

  const [laundryBasketKey, setLaundryBasketKey] = useState(() =>
    normalizeBasketIdsKey(loadLaundryBasket(activeCloset).garmentIds)
  );
  // Clothes that the server already holds in the basket while this device has not caught up yet.
  const [serverBasketExtraKey, setServerBasketExtraKey] = useState('');
  const laundryBasketIdSet = useMemo(
    () => parseBasketIdsKey(`${laundryBasketKey},${serverBasketExtraKey}`),
    [laundryBasketKey, serverBasketExtraKey]
  );
  const localBasketIdSetRef = useRef(parseBasketIdsKey(laundryBasketKey));
  useEffect(() => {
    localBasketIdSetRef.current = parseBasketIdsKey(laundryBasketKey);
  }, [laundryBasketKey]);
  const serverBasketExtraKeyRef = useRef(serverBasketExtraKey);
  useEffect(() => {
    serverBasketExtraKeyRef.current = serverBasketExtraKey;
  }, [serverBasketExtraKey]);
  // The same difference is read again only once, or a push that keeps failing would never let it rest.
  const lastBasketMismatchRef = useRef('');
  const basketUnavailableRef = useRef(false);
  // Counts the weather answers that carried the saved basket.
  const serverBasketHintRef = useRef(0);
  const excludeIdsKey = useMemo(
    () => buildExcludeIdsKey(laundryBasketIdSet, garments),
    [laundryBasketIdSet, garments]
  );
  const recommendableGarments = useMemo(() => {
    if (laundryBasketIdSet.size === 0 || garments.length === 0) return garments;
    const filtered = garments.filter((g) => !laundryBasketIdSet.has(Number(g?.id)));
    return filtered.length === garments.length ? garments : filtered;
  }, [garments, laundryBasketIdSet]);
  const localLaundryExcludedCount = useMemo(() => {
    if (laundryBasketIdSet.size === 0 || garments.length === 0) return 0;
    return garments.filter(
      (g) => g && (!g.status || g.status === 'active') && laundryBasketIdSet.has(Number(g.id))
    ).length;
  }, [garments, laundryBasketIdSet]);
  const garmentsRef = useRef(garments);
  useEffect(() => {
    garmentsRef.current = garments;
  }, [garments]);

  const [rawSlots, setSlots] = useState(() => {
    if (preEquippedGarment) {
      return buildInitialStudioSlots(garments, preEquippedGarment, isDemoShowcaseAccount);
    }
    if (isDemoShowcaseAccount && garments.length > 0) {
      return buildInitialStudioSlots(garments, null, true);
    }
    if (garments.length > 0) {
      const knownGender = resolveKnownStudioGender({ user, bodySpec, skinProfile });
      const storedLookStyle = readStoredLookStyleConfig().look1Style;
      const scopeKey = `${activeCloset || 'sample'}:${knownGender || 'unset'}:${storedLookStyle}:${getLocalDateKey()}`;
      const cached = readCachedInitialStudioSlots(
        scopeKey,
        recommendableGarments,
        laundryBasketIdSet
      );
      if (cached) return cached;
    }
    return { ...EMPTY_STUDIO_SLOTS };
  });
  const [hasExplicitSlotState, setHasExplicitSlotState] = useState(true);
  const [activeSlotKey, setActiveSlotKey] = useState(() =>
    preEquippedGarment ? mapGarmentToDefaultSubSlot(preEquippedGarment) : 'top'
  );
  const [occasionFilter, setOccasionFilter] = useState('all');
  const [seasonFilter, setSeasonFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [drawerSearchOpen, setDrawerSearchOpen] = useState(false);
  const [drawerVisibleCount, setDrawerVisibleCount] = useState(
    STUDIO_DRAWER_BATCH_CONFIG.initialCount
  );
  const drawerLoadMoreRef = useRef(null);
  const [selectedInspectorId, setSelectedInspectorId] = useState(
    () => preEquippedGarment?.id ?? null
  );
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [weatherPopupOpen, setWeatherPopupOpen] = useState(false);
  const [morningLookOpen, setMorningLookOpen] = useState(false);
  const morningAutoCheckedKeyRef = useRef('');
  const morningAutoFailureRef = useRef({ key: '', count: 0 });
  const [morningOnlineRetryTick, setMorningOnlineRetryTick] = useState(0);
  const [weatherAnchorRect, setWeatherAnchorRect] = useState(null);
  const [weatherOpenTrigger, setWeatherOpenTrigger] = useState('tap');
  const handleCloseWeatherPopup = useCallback(() => {
    setWeatherPopupOpen(false);
  }, []);
  const [manualRainUmbrellaCleared, setManualRainUmbrellaCleared] = useState(false);
  const [lookStyleConfig, setLookStyleConfig] = useState(() => readStoredLookStyleConfig());
  const isPremiumUser = useMemo(() => hasPremiumFeatureAccess(user), [user]);
  const [selectedVariantByLook, setSelectedVariantByLook] = useState({ 0: 0, 1: 0 });
  const [lastAppliedLookIdx, setLastAppliedLookIdx] = useState(0);
  const [userEditedFromRec, setUserEditedFromRec] = useState(() => Boolean(preEquippedGarment));
  const [userLookChangeTick, setUserLookChangeTick] = useState(0);
  const lastReportedLookChangeTickRef = useRef(0);
  const onCurrentLookChangeRef = useRef(onCurrentLookChange);
  const onUserChangedLookRef = useRef(onUserChangedLook);
  useEffect(() => {
    onCurrentLookChangeRef.current = onCurrentLookChange;
    onUserChangedLookRef.current = onUserChangedLook;
  }, [onCurrentLookChange, onUserChangedLook]);
  const [explanationPopupOpen, setExplanationPopupOpen] = useState(false);
  const selectedVariantByLookRef = useRef(selectedVariantByLook);
  useEffect(() => {
    selectedVariantByLookRef.current = selectedVariantByLook;
  }, [selectedVariantByLook]);
  const pendingVariantUnlockRef = useRef(null);
  const [pendingUnlockTick, setPendingUnlockTick] = useState(0);
  const [saggingFit, setSaggingFit] = useState(false);
  const [topTuckMode, setTopTuckMode] = useState('auto');
  const [streetSaggingPrompt, setStreetSaggingPrompt] = useState(false);
  const [underwearSimModalOpen, setUnderwearSimModalOpen] = useState(false);

  const userModifiedSlotsRef = useRef(Boolean(preEquippedGarment));
  const memberPickedLookRef = useRef(false);
  const pendingDateRepickRef = useRef(false);
  const lastDateRetryAtRef = useRef(0);
  const [dateRetryTick, setDateRetryTick] = useState(0);
  const rawSlotsRef = useRef(rawSlots);
  useEffect(() => {
    rawSlotsRef.current = rawSlots;
  }, [rawSlots]);
  const provisionalInitialSlotsRef = useRef(
    Boolean(!preEquippedGarment && !isDemoShowcaseAccount && garments.length > 0)
  );
  const [initialWeatherResolved, setInitialWeatherResolved] = useState(
    () => Boolean(preEquippedGarment || isDemoShowcaseAccount)
  );
  // True while a weather choice waits for its clothes. A choice by hand in the meantime ends the wait.
  const forceAutoApplyWeatherRef = useRef(false);
  const scenarioSnapshotsRef = useRef({});
  const seenClosetIdsRef = useRef({ closet: '', ids: new Set() });
  const ensuredSeedClosetsRef = useRef(new Set());

  const [cityKey] = useState('seoul');
  const [scenarioKey, setScenarioKey] = useState('live');
  const scenarioKeyRef = useRef(scenarioKey);
  useEffect(() => {
    scenarioKeyRef.current = scenarioKey;
  }, [scenarioKey]);
  // Counts the outfits that a weather choice put on by itself, however late its answer came.
  const [weatherLookNonce, setWeatherLookNonce] = useState(0);
  const [dayTarget, setDayTarget] = useState('today');
  const [gpsCoords] = useState(null);
  const [selectedPlace, setSelectedPlace] = useState(() => getStoredSelectedPlace());
  const [lastZonedPlace, setLastZonedPlace] = useState(null);
  const [localDateKey, setLocalDateKey] = useState(() => getLocalDateKey());
  const localDateKeyRef = useRef(localDateKey);
  useEffect(() => {
    localDateKeyRef.current = localDateKey;
  }, [localDateKey]);
  const [placeDayCount, setPlaceDayCount] = useState(0);
  const weatherForDayCheckRef = useRef(null);

  useEffect(() => {
    const cleanCloset = String(activeCloset || '').trim();
    const syncBasket = (ev) => {
      if (ev?.type !== 'storage') {
        const detail = ev?.detail;
        if (detail?.closetKey && detail.closetKey !== cleanCloset) return;
        if (detail?.memberId && detail.memberId !== getCurrentDeviceMemberId()) return;
      }
      const nextKey = normalizeBasketIdsKey(loadLaundryBasket(activeCloset).garmentIds);
      const before = localBasketIdSetRef.current;
      localBasketIdSetRef.current = parseBasketIdsKey(nextKey);
      setLaundryBasketKey((prev) => (prev === nextKey ? prev : nextKey));
      // A change here says nothing about the other clothes the server holds, so those stay left out.
      setServerBasketExtraKey((prev) =>
        keepServerBasketExtras(prev, before, parseBasketIdsKey(nextKey))
      );
    };
    window.addEventListener(LAUNDRY_BASKET_EVENT, syncBasket);
    window.addEventListener('storage', syncBasket);
    return () => {
      window.removeEventListener(LAUNDRY_BASKET_EVENT, syncBasket);
      window.removeEventListener('storage', syncBasket);
    };
  }, [activeCloset]);

  // The basket may have been filled on another device, so read the server's copy as the closet screen does.
  const isBasketMember = Boolean(
    user && Number(user.id) > 0 && !user.isSampleDemo && !isSiteDemoUser(user)
  );
  const refreshBasketRef = useRef(() => {});
  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    let readAgain = false;
    const readBasket = () => {
      const nextKey = normalizeBasketIdsKey(loadLaundryBasket(activeCloset).garmentIds);
      setLaundryBasketKey((prev) => (prev === nextKey ? prev : nextKey));
    };
    const refreshBasket = () => {
      if (!isBasketMember || !activeCloset) return;
      if (inFlight) {
        readAgain = true;
        return;
      }
      inFlight = true;
      const memberAtSync = getCurrentDeviceMemberId();
      const hintAtStart = serverBasketHintRef.current;
      let serverAnswered = false;
      const fetcher = async (path, init) => {
        const answer = await apiFetch(path, init);
        if (!init?.method || init.method === 'GET') {
          // Offline, the last stored copy comes back as a normal answer. It may be older than what is known here.
          if (!isFreshBasketAnswer(answer)) throw new Error('laundry basket not read from the server');
          // A weather answer that came in the meantime is newer: this read must not be stored over it.
          if (serverBasketHintRef.current !== hintAtStart) throw new Error('laundry basket read too old');
          serverAnswered = true;
        }
        return answer;
      };
      void syncLaundryBasketWithServer(activeCloset, fetcher)
        .then(() => {
          if (cancelled || getCurrentDeviceMemberId() !== memberAtSync) return;
          readBasket();
          // Only a basket that really came from the server lifts what the server had left out,
          // and only when no later answer has named clothes since this read began.
          if (serverAnswered && serverBasketHintRef.current === hintAtStart) {
            setServerBasketExtraKey('');
          }
        })
        .finally(() => {
          inFlight = false;
          if (readAgain && !cancelled) {
            readAgain = false;
            refreshBasket();
          }
        });
    };
    const handleReturn = () => {
      if (document.visibilityState === 'visible') refreshBasket();
    };
    readBasket();
    setServerBasketExtraKey('');
    lastBasketMismatchRef.current = '';
    basketUnavailableRef.current = false;
    refreshBasket();
    refreshBasketRef.current = refreshBasket;
    document.addEventListener('visibilitychange', handleReturn);
    return () => {
      cancelled = true;
      refreshBasketRef.current = () => {};
      document.removeEventListener('visibilitychange', handleReturn);
    };
  }, [activeCloset, isBasketMember]);

  useEffect(() => {
    const syncLocalDate = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const nextKey = getLocalDateKey();
      setLocalDateKey((prev) => (prev === nextKey ? prev : nextKey));
      let placeDayChanged = false;
      if (hasPlaceDayPassed(weatherForDayCheckRef.current)) {
        weatherForDayCheckRef.current = null;
        placeDayChanged = true;
        setPlaceDayCount((n) => n + 1);
      }
      const nowMs = Date.now();
      if (
        !placeDayChanged &&
        nextKey === localDateKeyRef.current &&
        shouldRetryPendingDateWeather({
          pendingDateRepick: pendingDateRepickRef.current,
          basketUnavailable: basketUnavailableRef.current,
          scenarioKey: scenarioKeyRef.current,
          isPageVisible: typeof document === 'undefined' || document.visibilityState !== 'hidden',
          lastRetryAtMs: lastDateRetryAtRef.current,
          nowMs,
        })
      ) {
        lastDateRetryAtRef.current = nowMs;
        setDateRetryTick((n) => n + 1);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncLocalDate();
      }
    };
    const timer = window.setInterval(syncLocalDate, 60_000);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  const dayToken = `${localDateKey}#${placeDayCount}`;
  const prevDayTokenRef = useRef(dayToken);
  useEffect(() => {
    if (prevDayTokenRef.current === dayToken) return;
    prevDayTokenRef.current = dayToken;
    scenarioSnapshotsRef.current = dropAutoLiveSnapshots(scenarioSnapshotsRef.current);
    if (scenarioKeyRef.current !== 'live' || isDemoShowcaseAccount) return;
    const decision = shouldRepickAutoLook({
      isDemoShowcase: isDemoShowcaseAccount,
      scenarioKey: scenarioKeyRef.current,
      dateChanged: true,
      pendingDateRepick: pendingDateRepickRef.current,
      basketHitEquipped: false,
      userModified: userModifiedSlotsRef.current,
      memberPicked: memberPickedLookRef.current,
      weatherReading: 'pending',
    });
    if (decision.promoteMemberPicked) {
      userModifiedSlotsRef.current = true;
      setUserEditedFromRec(true);
      pendingDateRepickRef.current = false;
    } else if (decision.nextPendingDateRepick) {
      pendingDateRepickRef.current = true;
      lastDateRetryAtRef.current = Date.now();
    }
  }, [dayToken, isDemoShowcaseAccount]);

  const weatherPlace = useMemo(
    () => resolveStudioWeatherPlace({ cityKey, selectedPlace, gpsCoords }),
    [cityKey, selectedPlace, gpsCoords]
  );

  const currentWeatherRequestKey = useMemo(
    () =>
      buildStudioWeatherRequestKey({
        scenarioKey,
        dayTarget,
        localDateKey: placeDayCount ? `${localDateKey}#${placeDayCount}` : localDateKey,
        cityKey,
        selectedPlace,
        gpsCoords,
      }),
    [scenarioKey, dayTarget, localDateKey, placeDayCount, cityKey, selectedPlace, gpsCoords]
  );

  const [stylingPref, setStylingPref] = useState(() => getStoredStylingPreference());
  const stylingPrefRef = useRef(stylingPref);
  useEffect(() => {
    stylingPrefRef.current = stylingPref;
  }, [stylingPref]);

  useEffect(() => {
    const syncPref = () => {
      setStylingPref(getStoredStylingPreference());
    };
    window.addEventListener(STYLING_PREF_EVENT, syncPref);
    window.addEventListener('storage', syncPref);
    return () => {
      window.removeEventListener(STYLING_PREF_EVENT, syncPref);
      window.removeEventListener('storage', syncPref);
    };
  }, []);

  const [weatherPayload, setWeatherPayload] = useState(null);
  const [activeRecId, setActiveRecId] = useState(null);
  const activeRecIdRef = useRef(null);
  const [loggingTomorrow, setLoggingTomorrow] = useState(false);
  const [showTomorrowPrompt, setShowTomorrowPrompt] = useState(false);
  const tomorrowPromptEvaluatedRef = useRef(false);
  const autoEquippedUmbrellaIdRef = useRef(null);

  const [savedOutfits, setSavedOutfits] = useState([]);
  const [outfitTitle, setOutfitTitle] = useState('');
  const [sampleOutfitNumber, setSampleOutfitNumber] = useState(null);
  const [hasCustomOutfitTitle, setHasCustomOutfitTitle] = useState(false);
  const [goldTitleAnimNonce, setGoldTitleAnimNonce] = useState(0);
  const [isGoldTitleWriting, setIsGoldTitleWriting] = useState(false);
  const [savingOutfit, setSavingOutfit] = useState(false);
  const [loggingWornToday, setLoggingWornToday] = useState(false);
  const [ootdShareOpen, setOotdShareOpen] = useState(false);
  const [calendarSavedModal, setCalendarSavedModal] = useState(null);
  const hasCustomOutfitTitleRef = useRef(false);
  const outfitTitleRef = useRef('');
  const titleGenCounterRef = useRef(0);
  const goldTitleTimerRef = useRef(null);
  const prevEquippedTitleSigRef = useRef('');

  useEffect(() => {
    return () => {
      if (goldTitleTimerRef.current) {
        clearTimeout(goldTitleTimerRef.current);
      }
    };
  }, []);

  const triggerGoldTitleAnimation = useCallback(() => {
    setGoldTitleAnimNonce((n) => n + 1);
    setIsGoldTitleWriting(true);
    if (goldTitleTimerRef.current) {
      clearTimeout(goldTitleTimerRef.current);
    }
    goldTitleTimerRef.current = setTimeout(() => {
      setIsGoldTitleWriting(false);
      goldTitleTimerRef.current = null;
    }, STUDIO_TIMING_MS.goldTitleAnimationMs);
  }, []);

  const triggerGoldAutoOutfitTitle = useCallback(
    (nextTitle) => {
      const clean = String(nextTitle || '').trim();
      if (!clean) return;
      setSampleOutfitNumber(null);
      setOutfitTitle(clean);
      outfitTitleRef.current = clean;
      triggerGoldTitleAnimation();
    },
    [triggerGoldTitleAnimation]
  );

  const {
    economyState,
    equippedStageBg,
    isEquippedStageOutdoor,
    freeDailyDrawAvailable,
    showFreeDrawBubble,
    defaultLightingIntensity,
    bgPickerOpen,
    storeOpen,
    handleOpenBackgroundPicker,
    handleCloseBgPicker,
    handleOpenStoreFromHeader,
    handleOpenStoreFromBgPicker,
    handleCloseStore,
    handleSelectStageBackground,
    handleUpdateStageLighting,
    handlePerformStoreDraw,
    handlePerformStoreMultiDraw,
    handleConsumeGuaranteedPrism,
  } = useStudioStageEconomy({
    user,
    isDemoShowcaseAccount,
    hasGarments: garments.length > 0,
    lang,
    showToast,
    onRequestPremiumFeature,
  });

  const activeParentTab = useMemo(
    () => resolveParentFittingTab(activeSlotKey),
    [activeSlotKey]
  );

  const handleSelectTopFittingTab = useCallback((tabKey) => {
    triggerHaptic('selection');
    setSelectedInspectorId(null);
    if (tabKey === 'outer') {
      setActiveSlotKey((prev) => (prev === 'outer' || prev === 'outer_mid' ? prev : 'outer'));
    } else if (tabKey === 'top') {
      setActiveSlotKey((prev) => (prev === 'top' || prev === 'top_mid' ? prev : 'top'));
    } else if (tabKey === 'underwear') {
      setActiveSlotKey((prev) =>
        prev === 'underwear' || prev === 'underwear_top' ? prev : 'underwear'
      );
    } else if (tabKey === 'accessory') {
      setActiveSlotKey((prev) => (isAccessorySlotKey(prev) ? prev : 'accessory'));
    } else if (tabKey === 'jewelry') {
      setActiveSlotKey((prev) => (isJewelrySlotKey(prev) ? prev : 'jwl_neck'));
    } else {
      setActiveSlotKey(tabKey);
    }
  }, []);

  const handleStepPrevFittingTab = useCallback(() => {
    const curIdx = FITTING_SLOTS.findIndex((s) => s.key === activeParentTab);
    const prevIdx = curIdx > 0 ? curIdx - 1 : FITTING_SLOTS.length - 1;
    handleSelectTopFittingTab(FITTING_SLOTS[prevIdx].key);
  }, [activeParentTab, handleSelectTopFittingTab]);

  const handleOpenBodyModal = useCallback(() => {
    if (onOpenBodyProfile) {
      onOpenBodyProfile();
    } else {
      onOpenProfile?.('body');
    }
  }, [onOpenBodyProfile, onOpenProfile]);

  useEffect(() => {
    if (preEquippedGarment) {
      onConsumePreEquipped?.();
    }
  }, [preEquippedGarment, onConsumePreEquipped]);

  const reloadOutfits = useCallback(async () => {
    try {
      const q = encodeURIComponent(activeCloset || 'sample');
      const res = await apiFetch(`/outfits?closet=${q}`);
      setSavedOutfits(res.outfits || []);
    } catch {
      // keep local state
    }
  }, [activeCloset]);

  useEffect(() => {
    let cancelled = false;
    const q = encodeURIComponent(activeCloset || 'sample');
    apiFetch(`/outfits?closet=${q}`)
      .then((res) => {
        if (!cancelled) {
          setSavedOutfits(res.outfits || []);
        }
      })
      .catch(() => {
        // keep local state
      });
    return () => {
      cancelled = true;
    };
  }, [activeCloset]);

  // null until the member chose or the account holds a gender: then no garment is filtered out by a guess.
  const effectiveGender = resolveKnownStudioGender({ user, bodySpec, skinProfile });

  useEffect(() => {
    const evaluatePrompt = () => {
      if (tomorrowPromptEvaluatedRef.current) return;
      const winHour =
        typeof window !== 'undefined' && typeof window.__AINVENTORY_HOUR_OVERRIDE__ === 'number'
          ? window.__AINVENTORY_HOUR_OVERRIDE__
          : null;
      const now = new Date();
      const currentHour = winHour != null && Number.isFinite(winHour) ? winHour : now.getHours();
      const shouldShow = shouldShowTomorrowOutfitPrompt({
        hour: currentHour,
        todayDateStr: getLocalDateKey(now),
        lastGeneratedDateStr: readTodayOutfitGeneratedDate(),
        shownCount: readTomorrowPromptShownCount(),
        dayTarget,
      });
      if (shouldShow) {
        tomorrowPromptEvaluatedRef.current = true;
        incrementTomorrowPromptShownCount();
        setShowTomorrowPrompt(true);
      }
    };

    evaluatePrompt();
    const handleFocusOrVis = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        evaluatePrompt();
      }
    };
    window.addEventListener('focus', handleFocusOrVis);
    document.addEventListener('visibilitychange', handleFocusOrVis);
    return () => {
      window.removeEventListener('focus', handleFocusOrVis);
      document.removeEventListener('visibilitychange', handleFocusOrVis);
    };
  }, [dayTarget]);

  const weatherSnapshotScopeKey = `${scenarioKey}:${dayTarget}`;

  useEffect(() => {
    if (pendingDateRepickRef.current) return;
    if (Object.values(rawSlots).some(Boolean)) {
      scenarioSnapshotsRef.current[weatherSnapshotScopeKey] = {
        rawSlots,
        activeRecId,
        manualRainUmbrellaCleared,
        memberPicked: memberPickedLookRef.current,
        userModified: userModifiedSlotsRef.current,
      };
    }
  }, [weatherSnapshotScopeKey, rawSlots, activeRecId, manualRainUmbrellaCleared]);

  // Track garment ids seen per closet and drop equipped ones that left the list.
  useEffect(() => {
    const closetKey = activeCloset || 'sample';
    if (seenClosetIdsRef.current.closet !== closetKey) {
      seenClosetIdsRef.current = { closet: closetKey, ids: new Set() };
    }
    if (garments.length === 0) return;

    const currentIds = new Set();
    for (const g of [...garments, ...wishlistGarments]) {
      const rawId = g?.id;
      if (rawId == null || String(rawId).trim() === '') continue;
      const id = Number(rawId);
      if (Number.isFinite(id)) currentIds.add(id);
    }

    const prevSeenIds = seenClosetIdsRef.current.ids;
    if (prevSeenIds.size > 0) {
      setSlots((prev) => {
        const leftKeys = findGarmentsThatLeft(prevSeenIds, currentIds, prev);
        if (leftKeys.length === 0) return prev;
        const next = { ...prev };
        for (const key of leftKeys) {
          next[key] = null;
        }
        return next;
      });
      // Clear departed garments from saved snapshots so switching back cannot restore them.
      for (const [scopeKey, snap] of Object.entries(scenarioSnapshotsRef.current)) {
        const snapLeftKeys = findGarmentsThatLeft(prevSeenIds, currentIds, snap?.rawSlots);
        if (snapLeftKeys.length === 0) continue;
        const nextRawSlots = { ...snap.rawSlots };
        for (const key of snapLeftKeys) {
          nextRawSlots[key] = null;
        }
        scenarioSnapshotsRef.current[scopeKey] = { ...snap, rawSlots: nextRawSlots };
      }
    }

    const nextSeenIds = new Set(prevSeenIds);
    for (const id of collectSeenClosetIds(closetKey, garments, wishlistGarments)) {
      nextSeenIds.add(id);
    }
    seenClosetIdsRef.current = { closet: closetKey, ids: nextSeenIds };
  }, [activeCloset, garments, wishlistGarments]);

  const initialLookCacheScopeKey = `${activeCloset || 'sample'}:${effectiveGender || 'unset'}:${lookStyleConfig.look1Style}:${localDateKey}`;

  // Hydrate demo showcase or today's cached AI Look 1 immediately as soon as garments load;
  // on a cold boot without a cached Look 1, wait cleanly for /weather/recommendations instead of
  // flashing arbitrary first-in-array placeholder garments that immediately swap out.
  useEffect(() => {
    if (garments.length === 0 || userModifiedSlotsRef.current || memberPickedLookRef.current) return;
    setSlots((prev) => {
      if (isDemoShowcaseAccount) {
        provisionalInitialSlotsRef.current = false;
        const target = buildInitialStudioSlots(garments, preEquippedGarment || null, true);
        const alreadyMatches = ALL_EQUIPPABLE_SLOT_KEYS.every(
          (key) => (prev[key]?.id ?? null) === (target[key]?.id ?? null)
        );
        return alreadyMatches ? prev : target;
      }
      if (preEquippedGarment) {
        return prev;
      }
      if (Object.values(prev).some(Boolean)) return prev;
      const cached = readCachedInitialStudioSlots(
        initialLookCacheScopeKey,
        recommendableGarments,
        laundryBasketIdSet
      );
      if (cached) {
        provisionalInitialSlotsRef.current = true;
        return cached;
      }
      return prev;
    });
  }, [
    garments,
    recommendableGarments,
    laundryBasketIdSet,
    preEquippedGarment,
    isDemoShowcaseAccount,
    initialLookCacheScopeKey,
  ]);

  const [weatherSurfaceState, setWeatherSurfaceState] = useState(() =>
    getCurrentWeatherSurfaceState()
  );
  useEffect(() => subscribeWeatherSurface(setWeatherSurfaceState), []);

  const prevScenarioKeyForGlassRef = useRef(scenarioKey);
  useEffect(() => {
    const prevKey = prevScenarioKeyForGlassRef.current;
    prevScenarioKeyForGlassRef.current = scenarioKey;
    if (scenarioKey === 'live' && prevKey === 'live') {
      return;
    }
    previewScenarioWeatherSurface(scenarioKey);
  }, [scenarioKey]);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({
      closet: activeCloset || 'sample',
      city: cityKey,
      scenario: scenarioKey,
      day_target: dayTarget,
      ...(effectiveGender ? { gender: effectiveGender } : {}),
      look1_style: lookStyleConfig.look1Style,
      look2_style: lookStyleConfig.look2Style,
    });
    if (skinProfile?.personalColor) {
      params.set('personal_color', skinProfile.personalColor);
    }
    if (skinProfile?.skinToneHex) {
      params.set('skin_tone_hex', skinProfile.skinToneHex);
    }
    if (excludeIdsKey) {
      params.set('exclude_ids', excludeIdsKey);
    }
    if (selectedPlace && Number.isFinite(selectedPlace.lat) && Number.isFinite(selectedPlace.lng)) {
      params.set('lat', String(selectedPlace.lat));
      params.set('lon', String(selectedPlace.lng));
      params.set('location_label', selectedPlace.name);
      if (selectedPlace.tpoCategory) {
        params.set('tpo_category', selectedPlace.tpoCategory);
      }
    } else if (cityKey === 'gps' && gpsCoords) {
      params.set('lat', String(gpsCoords.lat));
      params.set('lon', String(gpsCoords.lon));
      params.set('location_label', gpsCoords.label || 'GPS');
    }

    apiFetch(`/weather/recommendations?${params.toString()}`)
      .then(/** @param {{ weather?: Record<string, any>, recommendations?: any[], aiSkippedReason?: string | null, directorMeta?: Record<string, any> | null }} rawData */ async (rawData) => {
        if (cancelled) return;
        let data = rawData;
        const hasUsableLiveTemp = (w) =>
          Boolean(
            w &&
              ((typeof w.currentTemp === 'number' && Number.isFinite(w.currentTemp)) ||
                (typeof w.tempMin === 'number' &&
                  Number.isFinite(w.tempMin) &&
                  typeof w.tempMax === 'number' &&
                  Number.isFinite(w.tempMax)))
          );
        const rawLiveUnavailable =
          !rawData?.weather ||
          Boolean(rawData.weather.fallbackUsed) ||
          Boolean(rawData.weather.weatherUnavailable) ||
          rawData.weather.isSimulated === true ||
          !hasUsableLiveTemp(rawData.weather);
        if (scenarioKey === 'live' && rawLiveUnavailable) {
          const rescuedWeather = await fetchDirectOpenMeteoWeather({
            cityKey,
            cityName: weatherPlace.cityName,
            lat: weatherPlace.latitude,
            lon: weatherPlace.longitude,
            dayTarget,
          });
          if (cancelled) return;
          if (rescuedWeather) {
            const mergedWeather = {
              ...(rawData?.weather?.quotaFallbackTriggered
                ? { quotaFallbackTriggered: true }
                : {}),
              ...rescuedWeather,
              source: 'open-meteo',
              scenarioKey: 'live',
              dayTarget,
              requestKey: currentWeatherRequestKey,
              fallbackUsed: false,
              weatherUnavailable: false,
              isSimulated: false,
            };
            delete mergedWeather.reading;
            data = {
              ...rawData,
              weather: mergedWeather,
            };
          }
        }
        if (
          scenarioKey === 'live' &&
          (!data?.weather ||
            data.weather.fallbackUsed ||
            data.weather.weatherUnavailable ||
            data.weather.isSimulated === true ||
            !hasUsableLiveTemp(data.weather))
        ) {
          const rawW = data?.weather || {};
          data = {
            ...(data || {}),
            weather: {
              ...(rawW.cityKey ? { cityKey: rawW.cityKey } : { cityKey }),
              ...withStudioPlaceTimezone(weatherPlace, rawW),
              ...(rawW.date ? { date: rawW.date } : {}),
              ...(rawW.quotaFallbackTriggered ? { quotaFallbackTriggered: true } : {}),
              scenarioKey: 'live',
              dayTarget,
              requestKey: currentWeatherRequestKey,
              weatherUnavailable: true,
              fallbackUsed: Boolean(rawW.fallbackUsed),
              isRainy: false,
              isRaining: false,
              isSnowy: false,
              isWindy: false,
            },
          };
        } else if (data?.weather) {
          data = {
            ...data,
            weather: {
              ...data.weather,
              scenarioKey,
              dayTarget,
              requestKey: currentWeatherRequestKey,
            },
          };
        }
        if (data?.weather?.quotaFallbackTriggered) {
          notifyGmpQuotaExceeded();
        }
        if (data?.weather && typeof data.weather === 'object') {
          const receivedAt = Date.now();
          data = {
            ...data,
            weather: {
              ...data.weather,
              receivedAt,
              receivedDateKey: getLocalDateKey(new Date(receivedAt)),
            },
          };
        }
        const nextWeatherPayload = {
          ...data,
          requestExcludeIdsKey: excludeIdsKey,
          laundryBasketUnavailable: Boolean(
            /** @type {any} */ (data)?.laundryBasketUnavailable &&
              !(/** @type {any} */ (data)?._fromOfflineCache)
          ),
        };
        setWeatherPayload(nextWeatherPayload);
        // The server left out another basket than the one kept here: read it again, then pick again.
        // A stored answer from an earlier visit says nothing about the basket of now.
        const isStoredAnswer = Boolean(/** @type {any} */ (data)?._fromOfflineCache);
        const savedBasketIds = isStoredAnswer
          ? undefined
          : /** @type {any} */ (data)?.laundryBasketIds;
        if (Array.isArray(savedBasketIds)) serverBasketHintRef.current += 1;
        const localBasketIdSet = localBasketIdSetRef.current;
        // An answer without the basket (it could not be read) keeps what was known before.
        const serverExtraKey = Array.isArray(savedBasketIds)
          ? normalizeBasketIdsKey(savedBasketIds.filter((id) => !localBasketIdSet.has(Number(id))))
          : serverBasketExtraKeyRef.current;
        setServerBasketExtraKey(serverExtraKey);
        if (isBasketOutOfDate(savedBasketIds, localBasketIdSet, garmentsRef.current)) {
          const mismatchKey = `${normalizeBasketIdsKey(savedBasketIds)}|${normalizeBasketIdsKey(localBasketIdSet)}`;
          if (lastBasketMismatchRef.current !== mismatchKey) {
            lastBasketMismatchRef.current = mismatchKey;
            refreshBasketRef.current();
          }
        } else {
          lastBasketMismatchRef.current = '';
        }
        // This answer's looks already leave out what the server holds, without waiting for the read above.
        const responseBasketIdSet = new Set([
          ...localBasketIdSet,
          ...parseBasketIdsKey(serverExtraKey),
        ]);
        const responseGarments = serverExtraKey
          ? recommendableGarments.filter((g) => !responseBasketIdSet.has(Number(g?.id)))
          : recommendableGarments;
        // The server could not read the basket: suggest nothing rather than clothes in the wash.
        const basketUnavailable = nextWeatherPayload.laundryBasketUnavailable;
        basketUnavailableRef.current = basketUnavailable;
        if (basketUnavailable) lastDateRetryAtRef.current = Date.now();
        if (scenarioKey === 'live' && data?.weather?.timezone) {
          setLastZonedPlace(withStudioPlaceTimezone(weatherPlace, data.weather));
        }
        const effectiveW = resolveEffectiveStudioWeather(
          data?.weather,
          scenarioKey,
          dayTarget,
          currentWeatherRequestKey,
          weatherPlace
        );
        if (scenarioKey === 'live' && dayTarget === 'today' && effectiveW.reading === 'live') {
          syncLiveWeatherSurface(effectiveW);
        }
        const internalCalcWeather = weatherForDressing(effectiveW);
        const effectivePremium = Boolean(isPremiumUser);
        const skippedReason =
          data?.aiSkippedReason || data?.directorMeta?.aiSkippedReason || null;
        const serverLaundryExcludedCount = Number(
          /** @type {any} */ (data)?.laundryExcludedCount || 0
        );
        const serverReturnedEmptyDueToLaundry =
          Array.isArray(data?.recommendations) &&
          data.recommendations.length === 0 &&
          serverLaundryExcludedCount > 0;
        const recs =
          effectiveW.reading === 'pending' ||
          serverReturnedEmptyDueToLaundry ||
          basketUnavailable
            ? []
            : curateStyledRecommendations({
                rawRecs: data?.recommendations,
                garments: responseGarments,
                weather: effectiveW,
                fallbackAvgTemp:
                  effectiveW.reading === 'unavailable'
                    ? LIVE_WEATHER_FALLBACK_DEFAULTS.avgTemp
                    : undefined,
                lookStyleConfig,
                allowOutdoorUmbrella: isEquippedStageOutdoor,
                isPremium: effectivePremium,
                closetOwner: activeCloset || 'sample',
                personalColorKey: skinProfile?.personalColor || 'autumn_warm',
                tpoCategory: selectedPlace?.tpoCategory || 'daily',
                gender: isDemoShowcaseAccount ? null : effectiveGender,
                aiSkippedReason: skippedReason,
                dropEmptyLooks: localLaundryExcludedCount > 0 || serverLaundryExcludedCount > 0,
              });

        const shouldForceOverwriteSlots = Boolean(forceAutoApplyWeatherRef.current);
        // While suggestions are held back, what waits for them (a new day, a weather choice) keeps waiting.
        if (!basketUnavailable) forceAutoApplyWeatherRef.current = false;
        const isAutoLook = !userModifiedSlotsRef.current && !memberPickedLookRef.current;
        const basketHitEquipped = hasBasketGarmentInSlots(
          rawSlotsRef.current,
          responseBasketIdSet
        );
        const repickDecision = shouldRepickAutoLook({
          isDemoShowcase: isDemoShowcaseAccount,
          scenarioKey,
          dateChanged: false,
          pendingDateRepick: pendingDateRepickRef.current,
          basketHitEquipped,
          userModified: userModifiedSlotsRef.current,
          memberPicked: memberPickedLookRef.current,
          weatherReading: effectiveW.reading,
        });
        if (!basketUnavailable) {
          pendingDateRepickRef.current = repickDecision.nextPendingDateRepick;
        }
        if (repickDecision.promoteMemberPicked) {
          userModifiedSlotsRef.current = true;
          setUserEditedFromRec(true);
        }
        const forceReplace = shouldForceOverwriteSlots || repickDecision.shouldRepick;
        const hasEquippedRawSlots = Object.values(rawSlotsRef.current).some(Boolean);
        const canInitialAutoApply =
          isAutoLook &&
          !pendingDateRepickRef.current &&
          (!hasEquippedRawSlots || provisionalInitialSlotsRef.current);
        const shouldApplyRecSlots =
          forceReplace ||
          canInitialAutoApply ||
          (isDemoShowcaseAccount && isAutoLook);
        const isEmptyDueToLaundry =
          recs.length === 0 &&
          effectiveW.reading !== 'pending' &&
          !basketUnavailable &&
          (localLaundryExcludedCount > 0 || serverLaundryExcludedCount > 0);

        if (recs.length > 0 && shouldApplyRecSlots) {
          const chosenRecIdx = Math.max(
            0,
            recs.findIndex((r) => r.id === activeRecIdRef.current)
          );
          const chosenRec = recs[chosenRecIdx] || recs[0];
          const activeVarIdx = effectivePremium
            ? selectedVariantByLookRef.current[chosenRecIdx] ?? 0
            : 0;
          const activeVariant =
            chosenRec?.variants?.[activeVarIdx] &&
            !chosenRec.variants[activeVarIdx].locked &&
            chosenRec.variants[activeVarIdx].available !== false
              ? chosenRec.variants[activeVarIdx]
              : chosenRec;
          const rawMappedSlots = mapWeatherRecToSlots(
            activeVariant,
            responseGarments,
            internalCalcWeather,
            { allowOutdoorUmbrella: isEquippedStageOutdoor }
          );
          const mappedSlots = applyStylingDensityFilter(
            rawMappedSlots,
            stylingPrefRef.current,
            internalCalcWeather
          );
          if (!effectiveW.isRainy && !effectiveW.isRaining && !effectiveW.isSnowy) {
            autoEquippedUmbrellaIdRef.current = null;
          }
          setSlots((prev) => {
            if (isDemoShowcaseAccount && !shouldForceOverwriteSlots && isAutoLook) {
              provisionalInitialSlotsRef.current = false;
              return Object.values(prev).some(Boolean)
                ? prev
                : buildInitialStudioSlots(garmentsRef.current, preEquippedGarment || null, true);
            }
            if (
              !forceReplace &&
              !provisionalInitialSlotsRef.current &&
              Object.values(prev).some(Boolean)
            ) {
              return prev;
            }
            provisionalInitialSlotsRef.current = false;
            return mappedSlots;
          });
          if (forceReplace) setWeatherLookNonce((n) => n + 1);
          if (
            !isDemoShowcaseAccount &&
            scenarioKey === 'live' &&
            dayTarget === 'today' &&
            chosenRecIdx === 0 &&
            activeVarIdx === 0 &&
            effectiveW.reading === 'live'
          ) {
            writeCachedInitialStudioSlots(initialLookCacheScopeKey, mappedSlots);
          }
          setHasExplicitSlotState(true);
          setInitialWeatherResolved(true);
          memberPickedLookRef.current = false;
          activeRecIdRef.current = chosenRec.id;
          setActiveRecId(chosenRec.id);
          setLastAppliedLookIdx(chosenRecIdx);
          setUserEditedFromRec(false);
        } else if (recs.length === 0 && isEmptyDueToLaundry && !isDemoShowcaseAccount) {
          if (repickDecision.shouldRepick && isAutoLook) {
            provisionalInitialSlotsRef.current = false;
            setSlots({ ...EMPTY_STUDIO_SLOTS });
            setWeatherLookNonce((n) => n + 1);
            memberPickedLookRef.current = false;
            activeRecIdRef.current = null;
            setActiveRecId(null);
          }
          setHasExplicitSlotState(true);
          setInitialWeatherResolved(true);
        } else if (
          recs.length === 0 &&
          isAutoLook &&
          !pendingDateRepickRef.current &&
          !isEmptyDueToLaundry &&
          !basketUnavailable &&
          responseGarments.length > 0
        ) {
          setSlots((prev) =>
            Object.values(prev).some(Boolean)
              ? prev
              : buildInitialStudioSlots(
                  isDemoShowcaseAccount ? garmentsRef.current : responseGarments,
                  null,
                  isDemoShowcaseAccount,
                  effectiveGender
                )
          );
          setHasExplicitSlotState(true);
          setInitialWeatherResolved(true);
        } else {
          setInitialWeatherResolved(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setWeatherPayload({
            requestExcludeIdsKey: excludeIdsKey,
            weather: {
              cityKey,
              ...(scenarioKey === 'live' ? weatherPlace : { cityName: weatherPlace.cityName }),
              scenarioKey,
              dayTarget,
              requestKey: currentWeatherRequestKey,
              weatherUnavailable: true,
              fallbackUsed: true,
              isRainy: false,
              isRaining: false,
              isSnowy: false,
              isWindy: false,
            },
            recommendations: [],
          });
          if (
            !userModifiedSlotsRef.current &&
            !memberPickedLookRef.current &&
            !pendingDateRepickRef.current &&
            localLaundryExcludedCount === 0 &&
            recommendableGarments.length > 0
          ) {
            setSlots((prev) =>
              Object.values(prev).some(Boolean)
                ? prev
                : buildInitialStudioSlots(
                    isDemoShowcaseAccount ? garmentsRef.current : recommendableGarments,
                    null,
                    isDemoShowcaseAccount,
                    effectiveGender
                  )
            );
            setHasExplicitSlotState(true);
          }
          setInitialWeatherResolved(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeCloset,
    cityKey,
    scenarioKey,
    dayTarget,
    currentWeatherRequestKey,
    weatherPlace,
    gpsCoords,
    selectedPlace,
    skinProfile,
    effectiveGender,
    recommendableGarments,
    excludeIdsKey,
    localLaundryExcludedCount,
    dateRetryTick,
    lookStyleConfig,
    isEquippedStageOutdoor,
    isDemoShowcaseAccount,
    preEquippedGarment,
    isPremiumUser,
    initialLookCacheScopeKey,
  ]);

  const weather = useMemo(
    () =>
      resolveEffectiveStudioWeather(
        weatherPayload?.weather,
        scenarioKey,
        dayTarget,
        currentWeatherRequestKey,
        withStudioPlaceTimezone(weatherPlace, lastZonedPlace)
      ),
    [weatherPayload, scenarioKey, dayTarget, currentWeatherRequestKey, weatherPlace, lastZonedPlace]
  );
  // The first outfit and every later look switch must be dressed with the same temperature,
  // or going back to L1 gives other clothes and its AI picture is lost.
  const dressingWeather = useMemo(() => weatherForDressing(weather), [weather]);

  useEffect(() => {
    weatherForDayCheckRef.current = weather?.reading === 'live' ? weather : null;
  }, [weather]);

  const isRainyWeatherActive = Boolean(
    scenarioKey === 'rainy_cool' || weather?.isRainy || weather?.isRaining
  );

  const handleDestinationPlaceSelected = useCallback((nextPlace) => {
    scenarioSnapshotsRef.current = {};
    userModifiedSlotsRef.current = false;
    memberPickedLookRef.current = false;
    pendingDateRepickRef.current = false;
    forceAutoApplyWeatherRef.current = true;
    setSelectedPlace(nextPlace);
    saveStoredSelectedPlace(nextPlace);
  }, []);

  const {
    placeBackdropPref,
    placeBackdropData,
    backdropTargetQuery,
    activePlaceBackdrop,
    isLiveSvUnavailableForTarget,
    liveSvBillingError,
    mapAdjusterOpen,
    handleUpdatePlaceBackdropPref,
    handleUpdatePlaceBackdropBlur,
    handleSelectPlaceMapSpot,
    handleResetPlaceMapSpot,
    handleChangePlaceBackdropHeading,
    handleOpenMapAdjusterFromPicker,
    handleTogglePlaceMapAdjuster,
    handleClosePlaceMapAdjuster,
    handleRefreshPlaceBackdrop,
    handleSelectVerifiedStreetViewPlace,
  } = useStudioPlaceBackdrop({
    selectedPlace,
    weather,
    lang,
    showToast,
    onRequestPremiumFeature,
    onCloseBgPicker: handleCloseBgPicker,
    onDestinationPlaceSelected: handleDestinationPlaceSelected,
  });

  // Auto-seed 5 material items ONLY for built-in showcase closets (`sample`, `husband`, `wife`) —
  // never pollute a real member's personal closet with unrequested accessories or underwear.
  useEffect(() => {
    const needsSubSlotCheck =
      isAccessorySlotKey(activeSlotKey) || isJewelrySlotKey(activeSlotKey);
    if (!needsSubSlotCheck && !isRainyWeatherActive) return;

    const closetKey = activeCloset || 'sample';
    const isBuiltInShowcaseCloset =
      closetKey === 'sample' || closetKey === 'husband' || closetKey === 'wife';
    if (!isBuiltInShowcaseCloset) return;
    const checkSlot = isRainyWeatherActive && !needsSubSlotCheck ? 'acc_umbrella' : activeSlotKey;
    const matchingCount = garments.filter((g) => doesGarmentMatchSubSlot(g, checkSlot)).length;
    const umbrellaCount = isRainyWeatherActive
      ? garments.filter((g) => isWearableStudioGarment(g) && isUmbrellaGarment(g)).length
      : 1;

    if (matchingCount > 0 && umbrellaCount > 0) return;

    const guardKey = `${closetKey}:${checkSlot}:${isRainyWeatherActive ? 'rain' : 'slot'}`;
    if (ensuredSeedClosetsRef.current.has(guardKey)) return;
    ensuredSeedClosetsRef.current.add(guardKey);

    let cancelled = false;
    apiFetch('/garments/ensure-material-seeds', {
      method: 'POST',
      body: JSON.stringify({ closet_owner: closetKey }),
    })
      .then(/** @param {{ inserted?: number }} res */ (res) => {
        if (!cancelled && res?.inserted > 0) {
          onClosetUpdated?.();
        }
      })
      .catch(() => {
        // ignore offline/seed race
      });

    return () => {
      cancelled = true;
    };
  }, [activeSlotKey, isRainyWeatherActive, garments, activeCloset, onClosetUpdated]);

  const slots = useMemo(() => {
    const hasRawSelection = Object.values(rawSlots).some(Boolean);
    const baseSlots =
      !hasRawSelection && !hasExplicitSlotState && garments.length > 0
        ? buildInitialStudioSlots(
            isDemoShowcaseAccount ? garments : recommendableGarments,
            null,
            isDemoShowcaseAccount,
            effectiveGender
          )
        : rawSlots;

    /** @type {import('./studio/outfitStudioSlots.ts').StudioSlotsMap} */
    const next = { ...EMPTY_STUDIO_SLOTS };
    if (garments.length === 0) {
      for (const key of ALL_EQUIPPABLE_SLOT_KEYS) {
        next[key] = baseSlots[key] || null;
      }
      return next;
    }

    const byId = new Map(
      [...garments, ...wishlistGarments].map((g) => [Number(g.id), g])
    );
    for (const key of ALL_EQUIPPABLE_SLOT_KEYS) {
      const cur = baseSlots[key];
      if (!cur) continue;
      const resolved = byId.get(Number(cur.id)) || cur;
      next[key] = resolved && isWearableStudioGarment(resolved) ? resolved : null;
    }

    // Automatically equip first available umbrella ONLY on open-sky outdoor stages during rain
    // (unless user explicitly unequipped it). Enclosed-ceiling indoor stages suppress umbrella action,
    // and the unauthenticated static 7-item Demo Showcase look stays intact under live weather until a scenario is chosen.
    const shouldAutoEquipUmbrella =
      isRainyWeatherActive &&
      isEquippedStageOutdoor &&
      !(isDemoShowcaseAccount && scenarioKey === 'live');
    if (shouldAutoEquipUmbrella && !manualRainUmbrellaCleared && !next.acc_umbrella) {
      const firstUmbrella =
        recommendableGarments.find((g) => isWearableStudioGarment(g) && isUmbrellaGarment(g)) ||
        null;
      if (firstUmbrella) {
        next.acc_umbrella = firstUmbrella;
        autoEquippedUmbrellaIdRef.current = firstUmbrella.id;
      }
    } else if (
      !shouldAutoEquipUmbrella &&
      next.acc_umbrella &&
      autoEquippedUmbrellaIdRef.current != null &&
      Number(next.acc_umbrella.id) === Number(autoEquippedUmbrellaIdRef.current)
    ) {
      next.acc_umbrella = null;
    }

    return next;
  }, [
    rawSlots,
    hasExplicitSlotState,
    garments,
    recommendableGarments,
    wishlistGarments,
    isDemoShowcaseAccount,
    effectiveGender,
    scenarioKey,
    isRainyWeatherActive,
    isEquippedStageOutdoor,
    manualRainUmbrellaCleared,
  ]);

  const isDemoShowcaseOutfitEquipped = useMemo(
    () => isDemoShowcaseAccount && doesSlotsMatchDemoShowcase(slots, garments),
    [isDemoShowcaseAccount, slots, garments]
  );
  const displayedOutfitTitle = useMemo(
    () =>
      resolveDisplayedOutfitTitle({
        outfitTitle,
        hasCustomOutfitTitle,
        sampleOutfitNumber,
        lang,
      }),
    [outfitTitle, hasCustomOutfitTitle, sampleOutfitNumber, lang]
  );

  useEffect(() => {
    outfitTitleRef.current = displayedOutfitTitle;
  }, [displayedOutfitTitle]);

  const equippedWishlistCount = useMemo(
    () =>
      ALL_EQUIPPABLE_SLOT_KEYS.reduce(
        (acc, key) => (slots[key]?.is_wishlist ? acc + 1 : acc),
        0
      ),
    [slots]
  );

  const equippedTitleSig = useMemo(
    () =>
      ALL_EQUIPPABLE_SLOT_KEYS.map((slotKey) => `${slotKey}:${slots[slotKey]?.id ?? ''}`).join(
        '|'
      ),
    [slots]
  );

  useEffect(() => {
    if (prevEquippedTitleSigRef.current && prevEquippedTitleSigRef.current !== equippedTitleSig) {
      hasCustomOutfitTitleRef.current = false;
      setHasCustomOutfitTitle(false);
    }
    prevEquippedTitleSigRef.current = equippedTitleSig;
  }, [equippedTitleSig]);

  useEffect(() => {
    if (isDemoShowcaseOutfitEquipped && !hasCustomOutfitTitleRef.current) {
      setSampleOutfitNumber(1);
      setOutfitTitle('');
    } else if (!isDemoShowcaseOutfitEquipped) {
      setSampleOutfitNumber(null);
    }
  }, [isDemoShowcaseOutfitEquipped]);

  const totalWearableCount = useMemo(
    () => garments.filter((g) => isWearableStudioGarment(g)).length,
    [garments]
  );

  const activeProfileGender = useMemo(() => {
    const raw =
      bridgedAvatar?.spec?.framePreset === 'feminine'
        ? 'female'
        : bridgedAvatar?.spec?.framePreset === 'masculine'
          ? 'male'
          : effectiveGender;
    return raw;
  }, [bridgedAvatar, effectiveGender]);

  const isUnderwearForMember = useCallback(
    (garment) => !activeProfileGender || doesUnderwearMatchGender(garment, activeProfileGender),
    [activeProfileGender]
  );

  const hasGenderMismatchedUnderwear = Boolean(
    (slots.underwear && !isUnderwearForMember(slots.underwear)) ||
      (slots.underwear_top && !isUnderwearForMember(slots.underwear_top))
  );

  useEffect(() => {
    if (!hasGenderMismatchedUnderwear) return undefined;
    const timer = window.setTimeout(() => {
      setSlots((prev) => {
        const dropBottom =
          Boolean(prev.underwear) && !isUnderwearForMember(prev.underwear);
        const dropTop =
          Boolean(prev.underwear_top) &&
          !isUnderwearForMember(prev.underwear_top);
        if (!dropBottom && !dropTop) return prev;
        return {
          ...prev,
          ...(dropBottom ? { underwear: null } : {}),
          ...(dropTop ? { underwear_top: null } : {}),
        };
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [hasGenderMismatchedUnderwear, isUnderwearForMember]);

  const rawSlotGarmentCount = useMemo(
    () =>
      drawerGarmentPool.filter((g) => {
        if (!isWearableStudioGarment(g) || !doesGarmentMatchSubSlot(g, activeSlotKey)) {
          return false;
        }
        if (
          (activeSlotKey === 'underwear' || activeSlotKey === 'underwear_top') &&
          !isUnderwearForMember(g)
        ) {
          return false;
        }
        return true;
      }).length,
    [drawerGarmentPool, activeSlotKey, isUnderwearForMember]
  );

  const slotGarments = useMemo(() => {
    const q = searchQuery.trim();
    const isUnderwearTab = activeSlotKey === 'underwear' || activeSlotKey === 'underwear_top';
    const filtered = drawerGarmentPool.filter((g) => {
      if (!isWearableStudioGarment(g)) return false;
      if (!doesGarmentMatchSubSlot(g, activeSlotKey)) return false;
      if (isUnderwearTab && !isUnderwearForMember(g)) {
        return false;
      }
      if (!doesGarmentMatchOccasion(g, occasionFilter)) return false;
      if (seasonFilter !== 'all' && !parseSeasons(g.seasons).includes(seasonFilter)) {
        return false;
      }
      if (!q) return true;
      return matchesGarmentSearchQuery(g, q, {
        localizedName: localizeGarmentName(g.name, lang),
        localizedColor: localizeColorName(g.color_name, lang),
      });
    });

    if (isUnderwearTab) {
      const equippedUnderwearIds = new Set(
        [slots.underwear?.id, slots.underwear_top?.id]
          .filter((id) => id != null)
          .map((id) => Number(id))
      );
      if (equippedUnderwearIds.size === 0) return filtered;
      return filtered.filter((item) => !equippedUnderwearIds.has(Number(item.id)));
    }

    const equippedId = slots[activeSlotKey]?.id;
    if (equippedId == null) return filtered;
    // Exclude currently equipped slot item so "착용 중" appears ONLY once in .atelier-pinned-equipped-dock
    return filtered.filter((item) => Number(item.id) !== Number(equippedId));
  }, [
    drawerGarmentPool,
    activeSlotKey,
    isUnderwearForMember,
    occasionFilter,
    seasonFilter,
    searchQuery,
    lang,
    slots,
  ]);

  const equippedItems = useMemo(() => {
    return ALL_EQUIPPABLE_SLOT_KEYS.map((k) => slots[k]).filter(Boolean);
  }, [slots]);

  const isStudioSlotsResolved = Boolean(
    userEditedFromRec ||
      preEquippedGarment ||
      (isDemoShowcaseAccount ? garments.length > 0 : initialWeatherResolved)
  );

  useEffect(() => {
    if (!isStudioSlotsResolved) return;
    const closetKey = activeCloset || 'sample';
    const itemIds = equippedItems
      .filter((g) => !g.is_wishlist && Number(g.id) > 0)
      .map((g) => Number(g.id));
    setCurrentLook({
      closet: closetKey,
      itemIds,
    });
    onCurrentLookChangeRef.current?.({ closet: closetKey, itemIds });
    if (userLookChangeTick > lastReportedLookChangeTickRef.current) {
      lastReportedLookChangeTickRef.current = userLookChangeTick;
      if (itemIds.length > 0) {
        onUserChangedLookRef.current?.({ closet: closetKey, itemIds });
      }
    }
  }, [equippedItems, activeCloset, isStudioSlotsResolved, userLookChangeTick]);

  const equippedCountByParentTab = useMemo(() => {
    const accCount = ACCESSORY_SUBTREE_SLOTS.filter((s) => Boolean(slots[s.key])).length;
    const jwlCount = JEWELRY_SUBTREE_SLOTS.filter((s) => Boolean(slots[s.key])).length;
    return {
      outer: (slots.outer ? 1 : 0) + (slots.outer_mid ? 1 : 0),
      top: (slots.top ? 1 : 0) + (slots.top_mid ? 1 : 0),
      bottom: slots.bottom ? 1 : 0,
      onepiece: slots.onepiece ? 1 : 0,
      underwear: (slots.underwear ? 1 : 0) + (slots.underwear_top ? 1 : 0),
      socks: slots.socks ? 1 : 0,
      shoes: slots.shoes ? 1 : 0,
      accessory: accCount,
      jewelry: jwlCount,
    };
  }, [slots]);

  useEffect(() => {
    setDrawerVisibleCount(STUDIO_DRAWER_BATCH_CONFIG.initialCount);
  }, [activeSlotKey, occasionFilter, seasonFilter, searchQuery, mobileSheetOpen]);

  useEffect(() => {
    if (drawerVisibleCount >= slotGarments.length) return undefined;
    const sentinel = drawerLoadMoreRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') {
      setDrawerVisibleCount(slotGarments.length);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setDrawerVisibleCount((prev) =>
            computeNextVisibleBatch(prev, slotGarments.length, STUDIO_DRAWER_BATCH_CONFIG.pageSize)
          );
        }
      },
      { rootMargin: STUDIO_DRAWER_BATCH_CONFIG.rootMargin }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [drawerVisibleCount, slotGarments.length, mobileSheetOpen]);

  const isBottomSaggingEligible = useMemo(
    () => isSaggingEligibleBottom(slots.bottom),
    [slots.bottom]
  );
  const effectiveSaggingFit = isBottomSaggingEligible && saggingFit;
  const topTuckEligible = useMemo(
    () => isTopTuckEligible(slots, { saggingFit: effectiveSaggingFit }),
    [slots, effectiveSaggingFit]
  );
  const effectiveTopTuckMode = useMemo(
    () => resolveEffectiveTopTuckMode(topTuckMode, slots, { saggingFit: effectiveSaggingFit }),
    [topTuckMode, slots, effectiveSaggingFit]
  );

  const underwearInteraction = useMemo(() => {
    const outerTarget = slots.onepiece || slots.bottom || slots.top || null;
    const activeUnderwear = slots.underwear || slots.underwear_top || null;
    if (!activeUnderwear || !outerTarget) return null;
    return evaluateUnderwearOuterInteraction({
      underwear: activeUnderwear,
      outerGarment: outerTarget,
      gender:
        activeProfileGender ||
        (doesUnderwearMatchGender(activeUnderwear, 'male') ? 'male' : 'female'),
    });
  }, [slots.underwear, slots.underwear_top, slots.onepiece, slots.bottom, slots.top, activeProfileGender]);

  const findPreferredHipHopUnderwear = useCallback(
    (catalog = garments) => {
      const list = (Array.isArray(catalog) ? catalog : []).filter((g) =>
        isUnderwearForMember(g)
      );
      const boxerBriefs = list.find(
        (g) => String(g?.subcategory || '').toLowerCase() === 'boxer_briefs'
      );
      if (boxerBriefs) return boxerBriefs;
      const wovenBoxers = list.find(
        (g) => String(g?.subcategory || '').toLowerCase() === 'woven_boxers'
      );
      if (wovenBoxers) return wovenBoxers;
      return list.find((g) => mapGarmentToFittingSlot(g) === 'underwear') || null;
    },
    [garments, isUnderwearForMember]
  );

  const applySaggingPolicyForStyle = useCallback((_styleKey, mappedSlots) => {
    setSaggingFit(false);
    setStreetSaggingPrompt(false);
    return mappedSlots;
  }, []);

  const uniqueSavedOutfits = useMemo(() => deduplicateSavedOutfits(savedOutfits), [savedOutfits]);

  const cities = weatherPayload?.cities?.length ? weatherPayload.cities : DEFAULT_CITIES;
  const scenarios = useMemo(() => {
    const rawList = Array.isArray(weatherPayload?.scenarios) ? weatherPayload.scenarios : [];
    const byKey = new Map(
      rawList
        .filter((item) => item && typeof item.key === 'string')
        .map((item) => [item.key, item])
    );
    return DEFAULT_SCENARIOS.map((def) => {
      const matched = byKey.get(def.key);
      return matched?.label ? { ...def, label: matched.label } : def;
    });
  }, [weatherPayload]);

  const effectivePremiumAccess = isPremiumUser;
  const weatherAiSkippedReason =
    weatherPayload?.aiSkippedReason || weatherPayload?.directorMeta?.aiSkippedReason || null;

  const recommendations = useMemo(() => {
    if (weather.reading === 'pending' || weatherPayload?.laundryBasketUnavailable) return [];
    const serverReturnedEmptyDueToLaundry =
      weatherPayload?.requestExcludeIdsKey === excludeIdsKey &&
      Array.isArray(weatherPayload?.recommendations) &&
      weatherPayload.recommendations.length === 0 &&
      Number(weatherPayload?.laundryExcludedCount || 0) > 0;
    if (serverReturnedEmptyDueToLaundry) return [];
    return curateStyledRecommendations({
      rawRecs: weatherPayload?.recommendations,
      garments: recommendableGarments,
      weather,
      fallbackAvgTemp:
        weather.reading === 'unavailable' ? LIVE_WEATHER_FALLBACK_DEFAULTS.avgTemp : undefined,
      lookStyleConfig,
      allowOutdoorUmbrella: isEquippedStageOutdoor,
      isPremium: effectivePremiumAccess,
      closetOwner: activeCloset || 'sample',
      personalColorKey: skinProfile?.personalColor || 'autumn_warm',
      tpoCategory: selectedPlace?.tpoCategory || 'daily',
      gender: isDemoShowcaseAccount ? null : effectiveGender,
      aiSkippedReason: weatherAiSkippedReason,
      dropEmptyLooks:
        localLaundryExcludedCount > 0 || Number(weatherPayload?.laundryExcludedCount || 0) > 0,
    });
  }, [
    weatherPayload,
    weatherAiSkippedReason,
    excludeIdsKey,
    localLaundryExcludedCount,
    recommendableGarments,
    weather,
    lookStyleConfig,
    isEquippedStageOutdoor,
    effectivePremiumAccess,
    activeCloset,
    skinProfile?.personalColor,
    selectedPlace?.tpoCategory,
    isDemoShowcaseAccount,
    effectiveGender,
  ]);

  const isBasketUnavailable = Boolean(
    weather.reading !== 'pending' && weatherPayload?.laundryBasketUnavailable
  );
  const isLaundryEmptyRecommendations = Boolean(
    weather.reading !== 'pending' &&
      !isBasketUnavailable &&
      recommendations.length === 0 &&
      (localLaundryExcludedCount > 0 ||
        (weatherPayload?.requestExcludeIdsKey === excludeIdsKey &&
          Number(weatherPayload?.laundryExcludedCount || 0) > 0))
  );

  const activeRecommendation =
    recommendations.find((r) => r.id === activeRecId) || recommendations[0] || null;

  const activeLookIdx = useMemo(() => {
    const idx = recommendations.findIndex((r) => r.id === activeRecId);
    if (idx >= 0) return idx;
    return lastAppliedLookIdx === 1 && recommendations[1] ? 1 : 0;
  }, [recommendations, activeRecId, lastAppliedLookIdx]);

  const effectiveActiveRec = recommendations[activeLookIdx] || recommendations[0] || null;

  const activeVariantIdx = effectivePremiumAccess ? selectedVariantByLook[activeLookIdx] ?? 0 : 0;

  const activeVariantObj = useMemo(() => {
    const candidate = effectiveActiveRec?.variants?.[activeVariantIdx];
    if (
      candidate &&
      !candidate.locked &&
      candidate.available !== false &&
      Array.isArray(candidate.items) &&
      candidate.items.length > 0
    ) {
      return candidate;
    }
    return effectiveActiveRec;
  }, [effectiveActiveRec, activeVariantIdx]);

  const originalVariantItemIds = useMemo(() => {
    if (
      weather.reading === 'pending' ||
      !activeVariantObj ||
      recommendableGarments.length === 0
    ) {
      return new Set();
    }
    const rawMapped = mapWeatherRecToSlots(
      activeVariantObj,
      recommendableGarments,
      dressingWeather,
      { allowOutdoorUmbrella: isEquippedStageOutdoor }
    );
    const filtered = applyStylingDensityFilter(rawMapped, stylingPref, dressingWeather);
    return new Set(
      Object.values(filtered)
        .filter(Boolean)
        .map((g) => Number(g.id))
        .filter((n) => Number.isFinite(n) && n > 0)
    );
  }, [
    activeVariantObj,
    recommendableGarments,
    weather,
    dressingWeather,
    isEquippedStageOutdoor,
    stylingPref,
  ]);

  const isActiveVariantCustomEdited = useMemo(
    () =>
      computeIsActiveVariantCustomEdited({
        userEditedFromRec,
        effectiveActiveRec,
        originalVariantItemIds,
        slots,
      }),
    [userEditedFromRec, effectiveActiveRec, originalVariantItemIds, slots]
  );

  const outfitExplanationData = useMemo(
    () =>
      buildStudioOutfitExplanation({
        explanationPopupOpen,
        effectiveActiveRec,
        activeVariantObj,
        isDemoShowcaseOutfitEquipped,
        slots,
        weather,
        activeLookIdx,
        activeVariantIdx,
        lookStyleConfig,
        outfitTitle: displayedOutfitTitle,
        lang,
        isActiveVariantCustomEdited,
        originalVariantItemIds,
      }),
    [
      explanationPopupOpen,
      isDemoShowcaseOutfitEquipped,
      effectiveActiveRec,
      activeVariantObj,
      slots,
      weather,
      activeLookIdx,
      activeVariantIdx,
      lookStyleConfig,
      displayedOutfitTitle,
      lang,
      isActiveVariantCustomEdited,
      originalVariantItemIds,
    ]
  );

  const resolvedCityDisplayLabel = useMemo(
    () =>
      resolveStudioCityDisplayLabel({
        selectedPlace,
        cityKey,
        gpsCoords,
        cities,
        weather,
        lang,
      }),
    [selectedPlace, cityKey, gpsCoords, cities, weather, lang]
  );

  const handleSelectScenario = (nextScenario) => {
    if (!nextScenario || nextScenario === scenarioKey) return;
    if (!pendingDateRepickRef.current && Object.values(rawSlots).some(Boolean)) {
      scenarioSnapshotsRef.current[weatherSnapshotScopeKey] = {
        rawSlots,
        activeRecId,
        manualRainUmbrellaCleared,
        memberPicked: memberPickedLookRef.current,
        userModified: userModifiedSlotsRef.current,
      };
    }

    const nextScopeKey = `${nextScenario}:${dayTarget}`;
    const savedSnap = scenarioSnapshotsRef.current[nextScopeKey];
    if (savedSnap && Object.values(savedSnap.rawSlots || {}).some(Boolean)) {
      const restoredSlots = { ...savedSnap.rawSlots };
      if (
        nextScenario !== 'rainy_cool' &&
        restoredSlots.acc_umbrella &&
        autoEquippedUmbrellaIdRef.current != null &&
        Number(restoredSlots.acc_umbrella.id) === Number(autoEquippedUmbrellaIdRef.current)
      ) {
        restoredSlots.acc_umbrella = null;
      }
      if (nextScenario !== 'rainy_cool') {
        autoEquippedUmbrellaIdRef.current = null;
      }
      setSlots(restoredSlots);
      setActiveRecId(savedSnap.activeRecId ?? null);
      activeRecIdRef.current = savedSnap.activeRecId ?? null;
      setManualRainUmbrellaCleared(Boolean(savedSnap.manualRainUmbrellaCleared));
      setHasExplicitSlotState(true);
      // A look the app picked by itself stays automatic when its weather comes back,
      // so that a new day can still replace it.
      userModifiedSlotsRef.current = Boolean(savedSnap.userModified);
      memberPickedLookRef.current = Boolean(savedSnap.memberPicked);
      setUserEditedFromRec(Boolean(savedSnap.userModified));
      pendingDateRepickRef.current = false;
      forceAutoApplyWeatherRef.current = false;
      setScenarioKey(nextScenario);
      triggerHaptic('selection');
      return;
    }

    userModifiedSlotsRef.current = false;
    memberPickedLookRef.current = false;
    // Back to the live weather with no outfit kept for it (none yet, or yesterday's was dropped):
    // the tried-out weather's outfit must not stay when the forecast is late, so keep trying.
    pendingDateRepickRef.current = nextScenario === 'live' && !isDemoShowcaseAccount;
    lastDateRetryAtRef.current = Date.now();
    forceAutoApplyWeatherRef.current = true;
    setManualRainUmbrellaCleared(false);
    activeRecIdRef.current = null;
    setActiveRecId(null);
    if (nextScenario !== 'rainy_cool') {
      autoEquippedUmbrellaIdRef.current = null;
      setSlots((prev) => ({ ...prev, acc_umbrella: null }));
    }
    setScenarioKey(nextScenario);
    if (nextScenario === 'rainy_cool' && isEquippedStageOutdoor) {
      const firstUmbrella = recommendableGarments.find(
        (g) => isWearableStudioGarment(g) && isUmbrellaGarment(g)
      );
      if (firstUmbrella) {
        autoEquippedUmbrellaIdRef.current = firstUmbrella.id;
        setSlots((prev) => ({ ...prev, acc_umbrella: firstUmbrella }));
        setHasExplicitSlotState(true);
      }
    }
    triggerHaptic('selection');
  };

  const [plannedLookKey, setPlannedLookKey] = useState('');
  const handleSelectDayTarget = (nextDayTarget) => {
    const normalized = nextDayTarget === 'tomorrow' ? 'tomorrow' : 'today';
    if (normalized === dayTarget) return;
    if (!pendingDateRepickRef.current && Object.values(rawSlots).some(Boolean)) {
      scenarioSnapshotsRef.current[weatherSnapshotScopeKey] = {
        rawSlots,
        activeRecId,
        manualRainUmbrellaCleared,
        memberPicked: memberPickedLookRef.current,
        userModified: userModifiedSlotsRef.current,
      };
    }
    scenarioSnapshotsRef.current = {
      ...scenarioSnapshotsRef.current,
    };
    userModifiedSlotsRef.current = false;
    memberPickedLookRef.current = false;
    pendingDateRepickRef.current = false;
    forceAutoApplyWeatherRef.current = true;
    setManualRainUmbrellaCleared(false);
    activeRecIdRef.current = null;
    setActiveRecId(null);
    setDayTarget(normalized);
    triggerHaptic('selection');
  };

  // The tenth garment shows tomorrow's outfit by itself, once. A closet that already had ten when
  // the card first came keeps today and offers a button.
  const firstForty = useFirstForty({
    user,
    activeCloset,
    garments,
    closetLoaded,
    onShownChange: onFirstFortyShownChange,
  });
  const showTomorrowRef = useRef(handleSelectDayTarget);
  useEffect(() => {
    showTomorrowRef.current = handleSelectDayTarget;
  });
  const { shown: firstFortyShown, state: firstFortyState, update: updateFirstForty } = firstForty;
  const firstOutfitReached = firstForty.summary.count >= FIRST_OUTFIT_GOAL;
  const firstOutfitPossible = firstOutfitReached && firstForty.summary.missing.length === 0;
  useEffect(() => {
    if (!firstFortyShown) return;
    if (!firstOutfitReached && !firstFortyState.waitingForTen) {
      updateFirstForty({ waitingForTen: true });
    } else if (firstOutfitPossible && firstFortyState.waitingForTen) {
      updateFirstForty({ waitingForTen: false });
      showTomorrowRef.current('tomorrow');
    }
  }, [
    firstFortyShown,
    firstFortyState.waitingForTen,
    firstOutfitPossible,
    firstOutfitReached,
    updateFirstForty,
  ]);

  const syncAutoOutfitTitleForRec = useCallback(
    (rec, variantObj, nextSlots, styleKey) => {
      if (hasCustomOutfitTitleRef.current) return;
      const aiSkipped = Boolean(
        variantObj?.aiSkippedReason || rec?.aiSkippedReason || weatherAiSkippedReason
      );
      const directorTitle = aiSkipped
        ? null
        : lang === 'en'
          ? variantObj?.directorTitleEn || rec?.directorTitleEn
          : variantObj?.directorTitleKo || rec?.directorTitleKo;
      if (directorTitle) {
        triggerGoldAutoOutfitTitle(directorTitle);
        return;
      }
      titleGenCounterRef.current += 1;
      const nextTitle = buildAutoOutfitTitle({
        styleMode: styleKey,
        weather,
        scenarioKey,
        slots: nextSlots,
        activeRecommendation: rec,
        resolvedCityDisplayLabel,
        lang,
        previousTitle: outfitTitleRef.current,
        generationNonce: titleGenCounterRef.current,
      });
      triggerGoldAutoOutfitTitle(nextTitle);
    },
    [
      lang,
      weather,
      scenarioKey,
      resolvedCityDisplayLabel,
      triggerGoldAutoOutfitTitle,
      weatherAiSkippedReason,
    ]
  );

  const handleApplyRecommendation = useCallback(
    (rec, variantIndexOverride = null) => {
      if (!rec) return;
      const recIndex = Math.max(
        0,
        recommendations.findIndex((r) => r.id === rec.id)
      );
      const rawVarIdx =
        variantIndexOverride !== null && variantIndexOverride !== undefined
          ? Number(variantIndexOverride)
          : selectedVariantByLookRef.current[recIndex] ?? 0;
      const targetVarIdx = effectivePremiumAccess ? Math.max(0, Math.min(2, rawVarIdx)) : 0;

      if (rawVarIdx > 0 && !effectivePremiumAccess) {
        if (onRequestPremiumFeature) {
          onRequestPremiumFeature('ai_look_variants', () => {
            pendingVariantUnlockRef.current = { lookIdx: recIndex, variantIdx: rawVarIdx };
            setPendingUnlockTick((n) => n + 1);
          });
        }
        return;
      }

      const targetVariant =
        rec?.variants?.[targetVarIdx] &&
        !rec.variants[targetVarIdx].locked &&
        rec.variants[targetVarIdx].available !== false &&
        Array.isArray(rec.variants[targetVarIdx].items) &&
        rec.variants[targetVarIdx].items.length > 0
          ? rec.variants[targetVarIdx]
          : rec;

      triggerHaptic('selection');
      markTodayOutfitGenerated();
      userModifiedSlotsRef.current = false;
      memberPickedLookRef.current = true;
      pendingDateRepickRef.current = false;
      setUserEditedFromRec(false);
      const applyShowcase = isDemoShowcaseAccount && recIndex === 0 && targetVarIdx === 0;
      setManualRainUmbrellaCleared(applyShowcase);
      activeRecIdRef.current = rec.id;
      setActiveRecId(rec.id);
      setLastAppliedLookIdx(recIndex);
      setSelectedVariantByLook((prev) => {
        const next = { ...prev, [recIndex]: targetVarIdx };
        selectedVariantByLookRef.current = next;
        return next;
      });
      setHasExplicitSlotState(true);
      forceAutoApplyWeatherRef.current = false;
      setUserLookChangeTick((n) => n + 1);
      if (applyShowcase) {
        setSlots(buildInitialStudioSlots(garments, null, true));
        // The same clothes keep the name the person typed.
        if (isDemoShowcaseOutfitEquipped && hasCustomOutfitTitleRef.current) return;
        hasCustomOutfitTitleRef.current = false;
        setHasCustomOutfitTitle(false);
        setOutfitTitle('');
        setSampleOutfitNumber(1);
        triggerGoldTitleAnimation();
        return;
      }
      const rawMapped = mapWeatherRecToSlots(
        targetVariant,
        recommendableGarments,
        dressingWeather,
        { allowOutdoorUmbrella: isEquippedStageOutdoor }
      );
      const mapped = applyStylingDensityFilter(rawMapped, stylingPrefRef.current, dressingWeather);
      const resolvedStyleKey =
        rec.styleKey ||
        rec.presetKey ||
        rec.stylePreset ||
        (recIndex === 1 ? lookStyleConfig.look2Style : lookStyleConfig.look1Style);
      const finalizedSlots = applySaggingPolicyForStyle(resolvedStyleKey, mapped);
      setSlots(finalizedSlots);
      syncAutoOutfitTitleForRec(rec, targetVariant, finalizedSlots, resolvedStyleKey);
    },
    [
      recommendations,
      effectivePremiumAccess,
      onRequestPremiumFeature,
      garments,
      recommendableGarments,
      dressingWeather,
      isEquippedStageOutdoor,
      lookStyleConfig.look1Style,
      lookStyleConfig.look2Style,
      applySaggingPolicyForStyle,
      syncAutoOutfitTitleForRec,
      isDemoShowcaseAccount,
      isDemoShowcaseOutfitEquipped,
      triggerGoldTitleAnimation,
    ]
  );

  const handleSelectLookVariant = useCallback(
    (lookIndex, variantIdx, options = {}) => {
      const safeLookIdx = lookIndex === 1 ? 1 : 0;
      const safeVarIdx = Math.max(0, Math.min(2, Number(variantIdx) || 0));
      const openExplanation = Boolean(options?.openExplanation);
      const rec = recommendations[safeLookIdx] || null;
      if (!rec) return;

      if (safeVarIdx > 0 && !effectivePremiumAccess) {
        triggerHaptic('selection');
        if (onRequestPremiumFeature) {
          onRequestPremiumFeature('ai_look_variants', () => {
            pendingVariantUnlockRef.current = {
              lookIdx: safeLookIdx,
              variantIdx: safeVarIdx,
              openExplanation,
            };
            setPendingUnlockTick((n) => n + 1);
          });
        }
        return;
      }

      const targetVariant = rec.variants?.[safeVarIdx];
      if (safeVarIdx > 0 && targetVariant && targetVariant.available === false) {
        showToast?.(
          tx(
            lang,
            '옷장에 옷을 더 등록하면 다른 조합이 열려요.',
            'Add more clothes to your closet to unlock another option.'
          )
        );
        return;
      }

      // When user edited the currently active look+variant and clicks that same number,
      // preserve their custom outfit and open the live re-evaluated explanation popup.
      if (
        openExplanation &&
        !(isDemoShowcaseAccount && safeLookIdx === 0 && safeVarIdx === 0) &&
        isActiveVariantCustomEdited &&
        safeLookIdx === activeLookIdx &&
        safeVarIdx === activeVariantIdx
      ) {
        triggerHaptic('selection');
        setExplanationPopupOpen(true);
        return;
      }

      handleApplyRecommendation(rec, safeVarIdx);
      if (openExplanation) {
        setExplanationPopupOpen(true);
      }
    },
    [
      recommendations,
      effectivePremiumAccess,
      onRequestPremiumFeature,
      handleApplyRecommendation,
      isDemoShowcaseAccount,
      showToast,
      lang,
      isActiveVariantCustomEdited,
      activeLookIdx,
      activeVariantIdx,
    ]
  );

  const handleRestoreActiveVariant = useCallback(() => {
    if (!effectiveActiveRec) return;
    handleApplyRecommendation(effectiveActiveRec, activeVariantIdx);
  }, [effectiveActiveRec, activeVariantIdx, handleApplyRecommendation]);

  // Equip the clicked Option 2/3 immediately once the unlocked server/standalone payload arrives after CBT upgrade
  useEffect(() => {
    const pending = pendingVariantUnlockRef.current;
    if (!pending || !effectivePremiumAccess || weatherPayload?.isPremiumAccess !== true) return;
    const targetRec = recommendations[pending.lookIdx];
    const targetVariant = targetRec?.variants?.[pending.variantIdx];
    if (
      targetRec &&
      targetVariant &&
      !targetVariant.locked &&
      targetVariant.available !== false &&
      Array.isArray(targetVariant.items) &&
      targetVariant.items.length > 0
    ) {
      pendingVariantUnlockRef.current = null;
      handleApplyRecommendation(targetRec, pending.variantIdx);
      if (pending.openExplanation) {
        setExplanationPopupOpen(true);
      }
    }
  }, [
    effectivePremiumAccess,
    pendingUnlockTick,
    weatherPayload?.isPremiumAccess,
    recommendations,
    handleApplyRecommendation,
  ]);

  const handleUpdateStylingPref = (patch) => {
    triggerHaptic('selection');
    const nextPref = { ...stylingPrefRef.current, ...patch };
    stylingPrefRef.current = nextPref;
    setStylingPref(nextPref);
    saveStoredStylingPreference(nextPref);

    if (activeRecommendation) {
      const recIndex = Math.max(
        0,
        recommendations.findIndex((r) => r.id === activeRecommendation.id)
      );
      const activeVarIdx = effectivePremiumAccess ? selectedVariantByLookRef.current[recIndex] ?? 0 : 0;
      const activeVar =
        activeRecommendation.variants?.[activeVarIdx] &&
        !activeRecommendation.variants[activeVarIdx].locked &&
        Array.isArray(activeRecommendation.variants[activeVarIdx].items)
          ? activeRecommendation.variants[activeVarIdx]
          : activeRecommendation;
      const rawMapped = mapWeatherRecToSlots(activeVar, recommendableGarments, dressingWeather, {
        allowOutdoorUmbrella: isEquippedStageOutdoor,
      });
      const filtered = applyStylingDensityFilter(rawMapped, nextPref, dressingWeather);
      const resolvedStyleKey =
        activeRecommendation.styleKey ||
        activeRecommendation.presetKey ||
        (recIndex === 1 ? lookStyleConfig.look2Style : lookStyleConfig.look1Style);
      setSlots(applySaggingPolicyForStyle(resolvedStyleKey, filtered));
    } else {
      setSlots((prev) => applyStylingDensityFilter(prev, nextPref, dressingWeather));
    }
  };

  const handleToggleUvAccessorySlot = (slotKey, garment, isEquipped) => {
    if (!slotKey || !garment) return;
    userModifiedSlotsRef.current = true;
    pendingDateRepickRef.current = false;
    setUserEditedFromRec(true);
    setHasExplicitSlotState(true);
    forceAutoApplyWeatherRef.current = false;
    setUserLookChangeTick((n) => n + 1);
    setSlots((prev) => ({
      ...prev,
      [slotKey]: isEquipped ? null : garment,
    }));
    const enName = lang === 'en' ? englishGarmentName(garment) : '';
    showToast?.(
      isEquipped
        ? tx(lang, `${garment.name} 착용을 해제했어요.`, `Removed ${enName}.`)
        : tx(lang, `자외선 대비 ${garment.name}을(를) 착용했어요.`, `Equipped ${enName} for UV protection.`)
    );
  };

  const handleChangeLookStyle = (lookIndex, nextStyleKey) => {
    if (!VALID_LOOK_STYLE_KEYS.has(nextStyleKey)) return;
    triggerHaptic('selection');
    const nextConfig =
      lookIndex === 0
        ? { ...lookStyleConfig, look1Style: nextStyleKey }
        : { ...lookStyleConfig, look2Style: nextStyleKey };
    setLookStyleConfig(nextConfig);
    writeStoredLookStyleConfig(nextConfig);
    setSelectedVariantByLook((prev) => {
      const next = { ...prev, [lookIndex]: 0 };
      selectedVariantByLookRef.current = next;
      return next;
    });
    if (weather.reading === 'pending' || weatherPayload?.laundryBasketUnavailable) return;

    const nextRecs = curateStyledRecommendations({
      rawRecs: weatherPayload?.recommendations,
      garments: recommendableGarments,
      weather,
      fallbackAvgTemp:
        weather.reading === 'unavailable' ? LIVE_WEATHER_FALLBACK_DEFAULTS.avgTemp : undefined,
      lookStyleConfig: nextConfig,
      allowOutdoorUmbrella: isEquippedStageOutdoor,
      isPremium: effectivePremiumAccess,
      closetOwner: activeCloset || 'sample',
      personalColorKey: skinProfile?.personalColor || 'autumn_warm',
      tpoCategory: selectedPlace?.tpoCategory || 'daily',
      gender: isDemoShowcaseAccount ? null : effectiveGender,
      aiSkippedReason: weatherAiSkippedReason,
      dropEmptyLooks:
        localLaundryExcludedCount > 0 || Number(weatherPayload?.laundryExcludedCount || 0) > 0,
    });
    const targetRec = nextRecs[lookIndex];
    const prevRecAtIdx = recommendations[lookIndex];
    const isTargetLookActive = Boolean(
      (prevRecAtIdx && activeRecId === prevRecAtIdx.id) ||
        (targetRec && activeRecId === targetRec.id) ||
        (lookIndex === 0 && !activeRecId && !userModifiedSlotsRef.current)
    );
    if (targetRec && isTargetLookActive) {
      userModifiedSlotsRef.current = false;
      memberPickedLookRef.current = true;
      pendingDateRepickRef.current = false;
      setUserEditedFromRec(false);
      setManualRainUmbrellaCleared(false);
      activeRecIdRef.current = targetRec.id;
      setActiveRecId(targetRec.id);
      setLastAppliedLookIdx(lookIndex);
      setHasExplicitSlotState(true);
      forceAutoApplyWeatherRef.current = false;
      setUserLookChangeTick((n) => n + 1);
      const rawMapped = mapWeatherRecToSlots(targetRec, recommendableGarments, dressingWeather, {
        allowOutdoorUmbrella: isEquippedStageOutdoor,
      });
      const mapped = applyStylingDensityFilter(rawMapped, stylingPrefRef.current, dressingWeather);
      const finalizedSlots = applySaggingPolicyForStyle(nextStyleKey, mapped);
      setSlots(finalizedSlots);
      syncAutoOutfitTitleForRec(targetRec, targetRec.variants?.[0] || targetRec, finalizedSlots, nextStyleKey);
    }
  };

  const handleQuickSelectSkinPreset = (preset) => {
    if (!preset) return;
    const seasonInfo =
      SEASON_BEST_SWATCHES[preset.personalColor] || SEASON_BEST_SWATCHES.autumn_warm;
    triggerHaptic('selection');
    if (!userModifiedSlotsRef.current) {
      forceAutoApplyWeatherRef.current = true;
    }
    onUpdateSkinProfile?.({
      skinToneHex: preset.skinToneHex,
      personalColor: preset.personalColor,
      personalColorLabelKo: seasonInfo.labelKo,
      subTypeLabelKo: preset.subTypeLabelKo,
      ...(effectiveGender ? { gender: effectiveGender } : {}),
      presetKey: preset.key,
    });
    patchAvatarSpec({
      appearance: {
        skinToneHex: preset.skinToneHex,
        personalColor: preset.personalColor,
      },
    });
  };

  const calendarClosetOwner = resolveCalendarClosetOwner(
    user,
    activeCloset,
    isSiteDemoUser(user)
  );

  const handleLogTomorrowCalendar = async () => {
    if (!guardUserPermission(user, 'btn:calendar:log_wear')) return;
    const ownedEquipped = equippedItems.filter((g) => !g.is_wishlist && Number(g.id) > 0);
    if (ownedEquipped.length === 0) return;
    const clickDate = new Date();
    const todayKey = getLocalDateKey(clickDate);
    if (todayKey !== localDateKey) {
      setLocalDateKey(todayKey);
    }
    const targetDateObj = new Date(clickDate.getTime());
    if (dayTarget === 'tomorrow') {
      targetDateObj.setDate(targetDateObj.getDate() + 1);
    }
    const targetDate = getLocalDateKey(targetDateObj);
    setLoggingTomorrow(true);
    try {
      const labelTitle =
        localizeOutfitTitle(activeRecommendation?.title, lang) ||
        tx(
          lang,
          dayTarget === 'tomorrow'
            ? `${weather?.cityName || '서울'} 내일 코디`
            : `${weather?.cityName || '서울'} 오늘 코디`,
          dayTarget === 'tomorrow' ? 'Tomorrow Weather Look' : 'Today Weather Look'
        );
      const { weather_summary, temp_c } = resolveCalendarWeatherRecord(weather, {
        recordDateKey: targetDate,
        todayKey,
      });
      const knownTemps = getKnownStudioTemps(weather);
      const tempRangeSuffix =
        (weather_summary || temp_c !== null) && knownTemps.min !== null && knownTemps.max !== null
          ? ` (${knownTemps.min}°/${knownTemps.max}°)`
          : '';
      // Kept inline so standalone handler tests without module imports still work.
      const targetCalendarCloset =
        user && Number(user.id) > 0 && !user.isSampleDemo && !isSiteDemoUser(user) && user.defaultCloset
          ? user.defaultCloset
          : activeCloset || 'sample';
      await apiFetch('/calendar', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: targetCalendarCloset,
          worn_date: targetDate,
          outfit_id: null,
          item_ids: ownedEquipped.map((g) => g.id),
          status: 'planned',
          note: `${labelTitle}${tempRangeSuffix}`,
        }),
      });
      triggerHaptic('medium');
      if (dayTarget === 'tomorrow') setPlannedLookKey(`${todayKey}:${ownedEquipped.map((g) => g.id).join(',')}`);
      onClosetUpdated?.();
      showToast?.(
        tx(
          lang,
          dayTarget === 'tomorrow'
            ? '내일 예정에 추가했어요'
            : '오늘 예정에 추가했어요. 입은 뒤 캘린더에서 착용으로 바꿔 주세요',
          dayTarget === 'tomorrow'
            ? 'Planned for tomorrow'
            : 'Planned for today. Mark it as worn in the calendar after you wear it'
        )
      );
    } catch (err) {
      showToast?.(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '예정에 추가하지 못했어요', 'Could not add to the plan')
      );
    } finally {
      setLoggingTomorrow(false);
    }
  };

  const handleToggleEquip = (item) => {
    const { nextSlots, targetSlotKey, isUnequipping } = computeToggledEquipSlots(
      slots,
      item,
      activeSlotKey
    );

    setSelectedInspectorId(item?.id ?? null);
    userModifiedSlotsRef.current = true;
    pendingDateRepickRef.current = false;
    setUserEditedFromRec(true);
    markTodayOutfitGenerated();
    setActiveRecId(null);
    setHasExplicitSlotState(true);
    forceAutoApplyWeatherRef.current = false;
    setUserLookChangeTick((n) => n + 1);
    if (targetSlotKey === 'acc_umbrella') {
      autoEquippedUmbrellaIdRef.current = null;
      setManualRainUmbrellaCleared(isUnequipping);
    }
    triggerHaptic('selection');
    setSlots(nextSlots);
  };

  const handleUnequipSlot = (slotKey) => {
    const removedId = slots[slotKey]?.id;
    if (removedId != null) {
      setSelectedInspectorId((prev) => (prev === removedId ? null : prev));
    }
    userModifiedSlotsRef.current = true;
    pendingDateRepickRef.current = false;
    setUserEditedFromRec(true);
    setActiveRecId(null);
    setHasExplicitSlotState(true);
    forceAutoApplyWeatherRef.current = false;
    setUserLookChangeTick((n) => n + 1);
    if (slotKey === 'acc_umbrella') {
      autoEquippedUmbrellaIdRef.current = null;
      setManualRainUmbrellaCleared(true);
    }
    triggerHaptic('selection');
    setSlots({ ...slots, [slotKey]: null });
  };

  const syncLookAlbumForCurrentOutfit = useCallback(
    (recordTodayKey, targetDayKey, isPlanned) => {
      if (
        !user ||
        Number(user.id) <= 0 ||
        user.isSampleDemo ||
        isSiteDemoUser(user) ||
        isDemoShowcaseAccount
      ) {
        return;
      }
      const albumSlots =
        isEquippedStageOutdoor || !slots?.acc_umbrella
          ? slots
          : (({ acc_umbrella: _omitted, ...rest }) => rest)(slots);
      const { outfitComboId: albumComboId } = computeOutfitComboId(
        albumSlots,
        normalizeHandedness(bridgedAvatar?.spec?.dominantHand, 'right'),
        {
          saggingFit: Boolean(effectiveSaggingFit),
          topTuckMode: effectiveTopTuckMode,
        }
      );
      void syncLookAlbumOnCalendarSave({
        ownerId: user.id,
        todayKey: recordTodayKey,
        targetDayKey,
        outfitComboId: albumComboId,
        isPlanned,
      }).then((res) => {
        if (res.ok === false && res.reason === 'full' && claimStorageFullNotice(user.id)) {
          showToast?.(
            getLookAlbumKeepCopy({
              lang,
              isComputer: !isPhoneOrTabletRuntime(),
            }).storageFull
          );
        }
      });
    },
    [
      user,
      isDemoShowcaseAccount,
      isEquippedStageOutdoor,
      slots,
      bridgedAvatar?.spec?.dominantHand,
      effectiveSaggingFit,
      effectiveTopTuckMode,
      lang,
      showToast,
    ]
  );

  const handleSaveOutfit = async (e) => {
    e?.preventDefault?.();
    if (!guardUserPermission(user, 'btn:outfits:save')) return;
    const savableEquipped = equippedItems.filter((g) => Number(g.id) > 0);
    if (savableEquipped.length === 0) return;
    const ownedForCalendar = savableEquipped.filter((g) => !g.is_wishlist);
    const clickDate = new Date();
    const todayKey = getLocalDateKey(clickDate);
    if (todayKey !== localDateKey) {
      setLocalDateKey(todayKey);
    }
    const targetDateObj = new Date(clickDate.getTime());
    if (dayTarget === 'tomorrow') {
      targetDateObj.setDate(targetDateObj.getDate() + 1);
    }
    const targetDate = getLocalDateKey(targetDateObj);
    setSavingOutfit(true);
    try {
      const title =
        displayedOutfitTitle.trim() ||
        localizeOutfitTitle(activeRecommendation?.title, lang) ||
        savableEquipped
          .slice(0, 2)
          .map((g) => resolveGarmentDisplayName(g, lang))
          .join(' · ');
      const savedOutfitRes = await apiFetch('/outfits', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: activeCloset || 'sample',
          title,
          occasion: 'Daily',
          season: '봄/가을',
          item_ids: savableEquipped.map((g) => g.id),
        }),
      });

      let calendarFailed = false;
      if (ownedForCalendar.length > 0) {
        // 기록에는 실제로 읽은 그날의 날씨만 남깁니다. 연출 날씨나 다른 날의 예보는 남기지 않습니다.
        const { weather_summary, temp_c } = resolveCalendarWeatherRecord(weather, {
          recordDateKey: targetDate,
          todayKey,
        });
        try {
          await apiFetch('/calendar', {
            method: 'POST',
            body: JSON.stringify({
              closet_owner: calendarClosetOwner,
              worn_date: targetDate,
              outfit_id: savedOutfitRes?.id ?? null,
              item_ids: ownedForCalendar.map((g) => g.id),
              weather_summary,
              temp_c,
              status: dayTarget === 'tomorrow' ? 'planned' : 'worn',
              note: title,
            }),
          });
        } catch {
          calendarFailed = true;
        }
      }

      if (ownedForCalendar.length > 0 && !calendarFailed) {
        syncLookAlbumForCurrentOutfit(todayKey, targetDate, dayTarget === 'tomorrow');
      }

      markTodayOutfitGenerated();
      trackProductEvent('outfit_saved', {
        itemCount: savableEquipped.length,
        dayTarget,
      });
      hasCustomOutfitTitleRef.current = false;
      setOutfitTitle('');
      triggerHaptic('medium');
      await reloadOutfits();
      onClosetUpdated?.();

      if (ownedForCalendar.length === 0) {
        showToast?.(
          tx(
            lang,
            '코디는 저장했어요. 위시리스트 옷만 있어 캘린더 기록은 건너뛰었어요.',
            'Saved the outfit. Skipped the calendar entry because it only has wishlist items.'
          )
        );
        return;
      }

      if (calendarFailed) {
        showToast?.(
          tx(
            lang,
            '코디는 저장했어요. 캘린더에는 기록하지 못했어요.',
            'Saved the outfit. It was not added to the calendar.'
          )
        );
        return;
      }

      const [, mPart, dPart] = targetDate.split('-');
      setCalendarSavedModal({
        dateStr: targetDate,
        monthNum: Number(mPart) || targetDateObj.getMonth() + 1,
        dayNum: Number(dPart) || targetDateObj.getDate(),
        title,
      });
      if (ownedForCalendar.length < savableEquipped.length) {
        showToast?.(
          tx(
            lang,
            '위시리스트 옷은 빼고 보유한 옷만 캘린더에 기록했어요.',
            'Logged only owned items to the calendar (wishlist items excluded).'
          )
        );
      }
    } catch (err) {
      showToast?.(
        localizeApiMessage(err?.message, lang) || tx(lang, '저장 실패', 'Failed to save outfit')
      );
    } finally {
      setSavingOutfit(false);
    }
  };

  const handleLogWornToday = async () => {
    if (!guardUserPermission(user, 'btn:calendar:log_wear')) return;
    const allEquipped = equippedItems.filter((g) => Number(g.id) > 0);
    if (allEquipped.length === 0 || loggingWornToday) return;
    const ownedEquipped = allEquipped.filter((g) => !g.is_wishlist);
    if (ownedEquipped.length === 0) {
      showToast?.(
        tx(
          lang,
          '위시리스트 옷은 입은 옷으로 기록할 수 없어요.',
          "A wishlist item can't be logged as worn."
        )
      );
      return;
    }
    const clickDate = new Date();
    const todayKey = getLocalDateKey(clickDate);
    if (todayKey !== localDateKey) {
      setLocalDateKey(todayKey);
    }
    setLoggingWornToday(true);
    try {
      const title =
        displayedOutfitTitle.trim() ||
        localizeOutfitTitle(activeRecommendation?.title, lang) ||
        ownedEquipped
          .slice(0, 2)
          .map((g) => resolveGarmentDisplayName(g, lang))
          .join(' · ');
      // 기록에는 실제로 읽은 그날의 날씨만 남깁니다. 연출 날씨나 다른 날의 예보는 남기지 않습니다.
      const { weather_summary, temp_c } = resolveCalendarWeatherRecord(weather, {
        recordDateKey: todayKey,
        todayKey,
      });
      await apiFetch('/calendar', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: calendarClosetOwner,
          worn_date: todayKey,
          outfit_id: null,
          item_ids: ownedEquipped.map((g) => g.id),
          weather_summary,
          temp_c,
          status: 'worn',
          note: title,
        }),
      });
      syncLookAlbumForCurrentOutfit(todayKey, todayKey, false);
      markTodayOutfitGenerated();
      trackProductEvent('wear_logged', {
        source: 'studio_quick',
        itemCount: ownedEquipped.length,
      });
      triggerHaptic('medium');
      onClosetUpdated?.();
      showToast?.(
        ownedEquipped.length < allEquipped.length
          ? tx(
              lang,
              '위시리스트 옷은 빼고 보유한 옷만 오늘 착용으로 기록했어요.',
              'Logged only owned items as worn today (wishlist items excluded).'
            )
          : tx(
              lang,
              '오늘 이 코디 착용을 기록했어요. 옷장 통계에 바로 반영됩니다.',
              'Logged as worn today. Your closet stats are updated.'
            )
      );
    } catch (err) {
      showToast?.(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '오늘 착용 기록에 실패했어요.', 'Could not log today wear.')
      );
    } finally {
      setLoggingWornToday(false);
    }
  };

  const handleApplySavedOutfit = (outfit) => {
    const next = buildSlotsFromSavedOutfit(outfit, garments);
    userModifiedSlotsRef.current = true;
    pendingDateRepickRef.current = false;
    setUserEditedFromRec(true);
    setActiveRecId(null);
    setHasExplicitSlotState(true);
    forceAutoApplyWeatherRef.current = false;
    setUserLookChangeTick((n) => n + 1);
    if (next.acc_umbrella) {
      setManualRainUmbrellaCleared(false);
    }
    triggerHaptic('selection');
    setSlots(next);
  };

  const handleRestoreHistorySlots = useCallback(
    (slotGarmentIds) => {
      const restored = buildSlotsFromHistoryIds(slotGarmentIds, garments);
      if (!restored) return false;
      userModifiedSlotsRef.current = true;
      pendingDateRepickRef.current = false;
      setUserEditedFromRec(true);
      setActiveRecId(null);
      setHasExplicitSlotState(true);
      forceAutoApplyWeatherRef.current = false;
      setUserLookChangeTick((n) => n + 1);
      setManualRainUmbrellaCleared(!restored.nextSlots.acc_umbrella);
      triggerHaptic('selection');
      setSlots(restored.nextSlots);
      return true;
    },
    [garments]
  );

  const handleDeleteSavedOutfit = async (outfitId) => {
    if (!guardUserPermission(user, 'btn:outfits:save')) return;
    try {
      await apiFetch(`/outfits/${outfitId}`, { method: 'DELETE' });
      await reloadOutfits();
    } catch (err) {
      showToast?.(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '코디 삭제에 실패했습니다.', 'Failed to delete outfit.')
      );
    }
  };

  const handleNavigateToCloset = useCallback(() => {
    setMobileSheetOpen(false);
    triggerHaptic('selection');
    const closetTabBtn =
      typeof document !== 'undefined'
        ? document.querySelector('[data-nav-tab="closet"]')
        : null;
    if (closetTabBtn && typeof closetTabBtn.click === 'function') {
      closetTabBtn.click();
    }
  }, []);

  const handleToggleSaggingFit = useCallback(() => {
    triggerHaptic('selection');
    const next = !effectiveSaggingFit;
    setSaggingFit(next);
    setStreetSaggingPrompt(false);
    if (next && !slots.underwear) {
      const preferred = findPreferredHipHopUnderwear(garments);
      if (preferred) {
        setSlots((prev) => ({ ...prev, underwear: preferred }));
        setHasExplicitSlotState(true);
      }
    }
    showToast?.(
      next
        ? tx(
            lang,
            '새깅 팬츠 핏 ON — AI 피팅 생성 시 로우 드롭 & 밴드 노출이 반영됩니다',
            'Sagging Fit ON — low-drop waist & exposed band will apply on AI Try-On'
          )
        : tx(lang, '새깅 팬츠 핏 OFF — 기본 웨이스트 핏으로 전환됨', 'Sagging Fit OFF — standard waist fit')
    );
  }, [effectiveSaggingFit, slots.underwear, findPreferredHipHopUnderwear, garments, lang, showToast]);

  const handleCycleTopTuckMode = useCallback(() => {
    triggerHaptic('selection');
    const currentIdx = TOP_TUCK_MODES.indexOf(effectiveTopTuckMode);
    const nextMode = TOP_TUCK_MODES[(currentIdx + 1) % TOP_TUCK_MODES.length];
    setTopTuckMode(nextMode);
    if (nextMode === 'tuck_out') {
      showToast?.(
        tx(
          lang,
          '상의 빼입으로 바꿨어요. 다음 AI 피팅부터 반영됩니다.',
          'Set top to untucked. Applies on your next AI Try-On.'
        )
      );
    } else if (nextMode === 'tuck_in') {
      showToast?.(
        tx(
          lang,
          '상의 넣입으로 바꿨어요. 다음 AI 피팅부터 반영됩니다.',
          'Set top to tucked in. Applies on your next AI Try-On.'
        )
      );
    } else {
      showToast?.(
        tx(lang, '상의 연출을 자동으로 돌렸어요.', 'Top styling reset to auto.')
      );
    }
  }, [effectiveTopTuckMode, lang, showToast]);

  const handleSelectSubSlotKey = (nextSlotKey) => {
    setSelectedInspectorId(null);
    setActiveSlotKey(nextSlotKey);
  };

  const handleResetDrawerFilters = () => {
    setOccasionFilter('all');
    setSeasonFilter('all');
    setSearchQuery('');
  };

  const handleAcceptStreetSagging = () => {
    triggerHaptic('selection');
    setSaggingFit(true);
    setStreetSaggingPrompt(false);
    if (!slots.underwear) {
      const preferred = findPreferredHipHopUnderwear(garments);
      if (preferred) {
        setSlots((prev) => ({ ...prev, underwear: preferred }));
        setHasExplicitSlotState(true);
      }
    }
    showToast?.(
      tx(
        lang,
        '새깅 팬츠 핏 적용됨 — AI 피팅 생성 시 로우 드롭이 반영됩니다',
        'Sagging Fit applied — will render on AI Try-On'
      )
    );
  };

  const handleDeclineStreetSagging = () => {
    triggerHaptic('selection');
    setSaggingFit(false);
    setStreetSaggingPrompt(false);
  };

  const handleChangeUnderwearFromSim = () => {
    triggerHaptic('selection');
    setUnderwearSimModalOpen(false);
    handleSelectTopFittingTab('underwear');
  };

  const handleDeclineTomorrowPrompt = () => {
    triggerHaptic('selection');
    setShowTomorrowPrompt(false);
  };

  const handleConfirmTomorrowPrompt = () => {
    triggerHaptic('medium');
    setShowTomorrowPrompt(false);
    handleSelectDayTarget('tomorrow');
  };

  const handleCloseCalendarSavedModal = () => {
    triggerHaptic('selection');
    setCalendarSavedModal(null);
  };

  const handleGoCalendarFromSavedModal = () => {
    triggerHaptic('medium');
    setCalendarSavedModal(null);
    onNavigateTab?.('calendar');
  };

  const handleSwapExplanationGarment = (slotKey, replacement) => {
    if (!replacement) return;
    const wearableOwned = garments.filter((g) => isWearableStudioGarment(g));
    const precheck = applyStudioSlotSwap({}, slotKey, Number(replacement.id), wearableOwned);
    if (!precheck.ok || !precheck.swappedGarment) return;
    const ownedMatch = precheck.swappedGarment;
    userModifiedSlotsRef.current = true;
    pendingDateRepickRef.current = false;
    setUserEditedFromRec(true);
    setHasExplicitSlotState(true);
    forceAutoApplyWeatherRef.current = false;
    setUserLookChangeTick((n) => n + 1);
    setActiveRecId(null);
    triggerHaptic('selection');
    setSlots((prev) => {
      const applied = applyStudioSlotSwap(prev, slotKey, Number(ownedMatch.id), wearableOwned);
      if (!applied.ok) return prev;
      if (
        (slotKey === 'top' || slotKey === 'top_mid' || slotKey === 'bottom') &&
        applied.nextSlots.onepiece &&
        !isSwimwearGarment(applied.nextSlots.onepiece)
      ) {
        return { ...applied.nextSlots, onepiece: null };
      }
      return applied.nextSlots;
    });
    showToast?.(
      tx(
        lang,
        `${withRo(ownedMatch.name)} 바로 교체했어요.`,
        `Swapped to ${englishGarmentName(ownedMatch)}.`
      )
    );
  };

  const handleOpenMorningLook = useCallback(() => {
    setWeatherPopupOpen(false);
    setMorningLookOpen(true);
  }, []);

  const handleUseMorningLook = useCallback(
    (look) => {
      setMorningLookOpen(false);
      if (!look) return;
      const matchedRec =
        recommendations.find((r) => r.id === look.recId) || recommendations[0] || null;
      if (matchedRec) {
        handleApplyRecommendation(matchedRec, look.variantIndex);
      }
    },
    [recommendations, handleApplyRecommendation]
  );

  const handleMorningOpenCalendar = useCallback(() => {
    setMorningLookOpen(false);
    onNavigateTab?.('calendar');
  }, [onNavigateTab]);

  const handleMorningOpenCloset = useCallback(() => {
    setMorningLookOpen(false);
    onNavigateTab?.('closet');
  }, [onNavigateTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleOnline = () => setMorningOnlineRetryTick((n) => n + 1);
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);

  const todayKey = getLocalDateKey();
  const isMorningMember = Boolean(
    user && Number(user.id) > 0 && !user.isSampleDemo && !isSiteDemoUser(user)
  );
  const isMorningBrowserOnly = !isMorningMember;
  // 캘린더는 내 기본 옷장의 기록만 보여 줍니다. 공유 옷장을 볼 때 여기서 기록하면 내 캘린더에 나타나지 않습니다.
  const isMorningClosetMine =
    !isMorningMember || (activeCloset || 'sample') === (user.defaultCloset || activeCloset || 'sample');
  const morningLooks = useMemo(() => buildMorningLooks(recommendations, 3), [recommendations]);
  const hasTodayLiveWeatherPayload = isTodayLiveWeatherPayload(weatherPayload);
  const morningWeatherSource =
    scenarioKey === 'live' && dayTarget === 'today' && hasTodayLiveWeatherPayload
      ? weatherPayload.weather
      : null;
  const morningAutoBlocked = Boolean(
    !morningAutoOpenAllowed ||
      loggingWornToday ||
      savingOutfit ||
      weatherPopupOpen ||
      mobileSheetOpen ||
      bgPickerOpen ||
      storeOpen ||
      ootdShareOpen ||
      explanationPopupOpen ||
      addGarmentModalOpen ||
      showTomorrowPrompt ||
      underwearSimModalOpen ||
      Boolean(calendarSavedModal) ||
      Boolean(streetSaggingPrompt && isBottomSaggingEligible)
  );
  const morningAutoBlockedRef = useRef(morningAutoBlocked);
  useEffect(() => {
    morningAutoBlockedRef.current = morningAutoBlocked;
  }, [morningAutoBlocked]);

  useEffect(() => {
    if (!isMorningMember || !isMorningClosetMine || morningLookOpen) return undefined;
    if (
      scenarioKey !== 'live' ||
      dayTarget !== 'today' ||
      !hasTodayLiveWeatherPayload ||
      morningLooks.length === 0 ||
      garments.length === 0
    ) {
      return undefined;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return undefined;
    }
    const autoKey = `${user.id}:${activeCloset || 'sample'}:${todayKey}`;
    if (morningAutoCheckedKeyRef.current === autoKey) return undefined;

    const canCheck = shouldAutoOpenMorning({
      now: new Date(),
      closetHasGarments: garments.length > 0,
      isMember: isMorningMember,
      blocked: morningAutoBlocked,
      todayLogged: false,
      lastShownDate: readMorningShownDate(user.id),
      autoOpenEnabled: readMorningAutoOpen(),
      todayKey,
    });
    if (!canCheck) return undefined;

    morningAutoCheckedKeyRef.current = autoKey;
    let cancelled = false;
    let settled = false;
    const recordFailedCheck = () => {
      if (morningAutoFailureRef.current.key !== autoKey) {
        morningAutoFailureRef.current = { key: autoKey, count: 1 };
      } else {
        morningAutoFailureRef.current.count += 1;
      }
      // Allow one more try later the same day after the first failed check.
      if (morningAutoFailureRef.current.count < 2) {
        morningAutoCheckedKeyRef.current = '';
      }
    };
    apiFetch(`/calendar?closet=${encodeURIComponent(activeCloset || 'sample')}`)
      .then((res) => {
        settled = true;
        if (cancelled) return;
        if (res?._fromOfflineCache) {
          recordFailedCheck();
          return;
        }
        const rows = Array.isArray(res?.logs) ? res.logs : [];
        const todayLogged = rows.some(
          (row) =>
            row &&
            String(row.worn_date || '').slice(0, 10) === todayKey &&
            row.status === 'worn'
        );
        const shouldOpenNow = shouldAutoOpenMorning({
          now: new Date(),
          closetHasGarments: garments.length > 0,
          isMember: isMorningMember,
          blocked: morningAutoBlockedRef.current,
          todayLogged,
          lastShownDate: readMorningShownDate(user.id),
          autoOpenEnabled: readMorningAutoOpen(),
          todayKey,
        });
        if (shouldOpenNow) {
          writeMorningShownDate(user.id, todayKey);
          setMorningLookOpen(true);
        }
      })
      .catch(() => {
        settled = true;
        if (cancelled) return;
        recordFailedCheck();
      });

    return () => {
      cancelled = true;
      if (!settled && morningAutoCheckedKeyRef.current === autoKey) {
        morningAutoCheckedKeyRef.current = '';
      }
    };
  }, [
    isMorningMember,
    isMorningClosetMine,
    morningLookOpen,
    hasTodayLiveWeatherPayload,
    morningLooks.length,
    garments.length,
    user,
    activeCloset,
    todayKey,
    morningAutoBlocked,
    scenarioKey,
    dayTarget,
    morningOnlineRetryTick,
  ]);

  const resolvedOotdTitle =
    displayedOutfitTitle.trim() ||
    localizeOutfitTitle(activeRecommendation?.title, lang) ||
    tx(lang, '오늘의 코디', 'Today Look');

  const knownWeatherTemps = getKnownStudioTemps(weather);
  const dayMeanTemp = getDayMeanTemp(weather);
  const resolvedOotdWeatherLabel =
    weather?.reading === 'scenario'
      ? weather?.condition
        ? tx(lang, `연출 날씨 · ${weather.condition}`, `Simulated · ${weather.condition}`)
        : tx(lang, '연출 날씨', 'Simulated')
      : weather?.reading === 'live' && weather?.condition
        ? `${weather.condition}${dayMeanTemp !== null ? ` ${dayMeanTemp}°C` : ''}`
        : '';
  const islandHeaderTempBadge =
    knownWeatherTemps.current !== null && scenarioKey === 'live' && dayTarget !== 'tomorrow'
      ? `${knownWeatherTemps.current}°C`
      : dayMeanTemp !== null
        ? `${dayMeanTemp}°C`
        : null;

  const sharedWardrobeDrawerProps = {
    lang,
    slots,
    activeSlotKey,
    activeParentTab,
    equippedCountByParentTab,
    slotGarments,
    rawSlotGarmentCount,
    totalWearableCount,
    wishlistCount: wishlistGarments.length,
    includeWishlistInDrawer,
    equippedWishlistCount,
    occasionFilter,
    seasonFilter,
    searchQuery,
    drawerSearchOpen,
    drawerVisibleCount,
    drawerLoadMoreRef,
    selectedInspectorId,
    topTuckEligible,
    effectiveTopTuckMode,
    isBottomSaggingEligible,
    effectiveSaggingFit,
    underwearInteraction,
    onSelectTopFittingTab: handleSelectTopFittingTab,
    onStepPrevFittingTab: handleStepPrevFittingTab,
    onSelectSubSlotKey: handleSelectSubSlotKey,
    onToggleWishlistInDrawer: () => setIncludeWishlistInDrawer((prev) => !prev),
    onSetDrawerSearchOpen: setDrawerSearchOpen,
    onOccasionFilterChange: setOccasionFilter,
    onSeasonFilterChange: setSeasonFilter,
    onSearchQueryChange: setSearchQuery,
    onResetFilters: handleResetDrawerFilters,
    onCycleTopTuckMode: handleCycleTopTuckMode,
    onToggleSaggingFit: handleToggleSaggingFit,
    onOpenUnderwearSimModal: () => setUnderwearSimModalOpen(true),
    onSelectInspectorId: setSelectedInspectorId,
    onToggleEquip: handleToggleEquip,
    onUnequipSlot: handleUnequipSlot,
    onNavigateToCloset: handleNavigateToCloset,
  };

  const ownedLookItems = equippedItems.filter((g) => !g.is_wishlist && Number(g.id) > 0);
  const lookIdsOf = (rec) => (rec?.items || []).map((item) => item?.id).sort().join(',');
  const otherLook = recommendations.find(
    (rec, index) => index !== activeLookIdx && lookIdsOf(rec) !== lookIdsOf(recommendations[activeLookIdx])
  );
  const firstFortyCard = firstForty.shown ? (
    <Suspense fallback={null}>
      <FirstFortyCard
        lang={lang}
        summary={firstForty.summary}
        hasOwnPhoto={Boolean(
          skinProfile?.portraitDataUrl || storedAvatarSpec?.appearance?.facePhotoUrl
        )}
        look={{
          isTomorrow: dayTarget === 'tomorrow',
          pending: weather.reading === 'pending',
          itemCount: ownedLookItems.length,
          givenByAppCount: ownedLookItems.filter((g) => isGivenByApp(g)).length,
          canSwap: Boolean(otherLook),
          planning: loggingTomorrow,
          planned:
            plannedLookKey === `${localDateKey}:${ownedLookItems.map((g) => g.id).join(',')}`,
          onShowTomorrow: () => handleSelectDayTarget('tomorrow'),
          onSwap: () => handleApplyRecommendation(otherLook),
          onPlan: handleLogTomorrowCalendar,
        }}
        onAddOne={handleOpenAddGarment}
        onAddMany={() => {
          if (!guardUserPermission(user, 'btn:closet:add')) return;
          triggerHaptic('selection');
          askForBulkUpload();
          onNavigateTab?.('closet');
        }}
        onClose={() => {
          firstForty.update({ closed: true });
          showToast?.(
            tx(
              lang,
              '옷장 탭의 옷 수 옆에서 다시 열 수 있어요.',
              'You can open it again next to the item count in the closet tab.'
            )
          );
        }}
      />
    </Suspense>
  ) : null;
  const showFirstFortyPlaces = firstForty.shown && garments.length === 0;

  return (
    <section className="hig-screen-container hig-outfits-screen" aria-label={tx(lang, '코디', 'Outfits')}>
      <StudioTopHeaderBar
        theme={theme}
        lang={lang}
        skinProfile={skinProfile}
        freeDailyDrawAvailable={freeDailyDrawAvailable}
        showFreeDrawBubble={showFreeDrawBubble}
        onToggleTheme={onToggleTheme}
        onOpenStore={handleOpenStoreFromHeader}
        onOpenProfile={onOpenProfile}
        onOpenAccount={onOpenAccount}
      />

      <div className="studio-25d-layout">
        {/* Ambient full-bleed stage backdrop behind both panes so the translucent right inventory drawer refracts live color & light */}
        <div className="studio-layout-ambient-bleed" aria-hidden="true">
          <img
            src={
              activePlaceBackdrop?.active && activePlaceBackdrop?.imageUrl
                ? activePlaceBackdrop.imageUrl
                : withPublicBaseUrl(equippedStageBg.imageUrl)
            }
            alt=""
            draggable={false}
            decoding="async"
            referrerPolicy="no-referrer"
          />
        </div>

        {/* Center: Isometric Parametric Character Stage */}
        <div className="studio-25d-stage-col">
          {showFirstFortyPlaces ? (
            <Suspense fallback={<div className="ff-places" aria-hidden="true" />}>
              <FirstFortyPlaces lang={lang} onAdd={handleOpenAddGarment} />
            </Suspense>
          ) : (
          <Studio25DCanvas
            isDemoShowcaseOutfitEquipped={isDemoShowcaseOutfitEquipped}
            isSharedCloset={isSharedCloset}
            openableClosetKeys={openableClosetKeys}
            onLookAlbumNotice={showToast}
            slots={slots}
            isProvisionalInitialSlots={Boolean(
              !isDemoShowcaseAccount && !preEquippedGarment && !initialWeatherResolved
            )}
            theme={theme}
            lang={lang}
            user={user}
            skinProfile={skinProfile}
            bodySpec={bodySpec}
            avatarSpec={bridgedAvatar.spec}
            avatarConfigHash={bridgedAvatar.avatarConfigHash}
            weather={weather}
            dayTarget={dayTarget}
            scenarioKey={scenarioKey}
            weatherLookNonce={weatherLookNonce}
            stageFooter={
              <StudioUvSuggestionCard
                weather={weather}
                garments={garments}
                slots={slots}
                onToggleAccessorySlot={handleToggleUvAccessorySlot}
                lang={lang}
              />
            }
            locationLabel={resolvedCityDisplayLabel}
            onOpenWeatherPopup={(anchorRect = null, trigger = 'tap') => {
              if (!guardUserPermission(user, 'btn:outfits:weather_scenario')) return;
              if (anchorRect) setWeatherAnchorRect(anchorRect);
              setWeatherOpenTrigger(trigger === 'long-press' ? 'long-press' : 'tap');
              setWeatherPopupOpen(true);
            }}
            weatherPopupOpen={weatherPopupOpen}
            recommendations={recommendations}
            activeRecId={activeRecId}
            activeLookIdx={activeLookIdx}
            lookStyleConfig={lookStyleConfig}
            selectedVariantByLook={selectedVariantByLook}
            isActiveVariantCustomEdited={isActiveVariantCustomEdited}
            onApplyRecommendation={handleApplyRecommendation}
            onSelectLookVariant={handleSelectLookVariant}
            onAiLookGenerated={(meta) => {
              markTodayOutfitGenerated();
              if (!isDemoShowcaseOutfitEquipped && !hasCustomOutfitTitleRef.current) {
                titleGenCounterRef.current += 1;
                const nextTitle = buildAutoOutfitTitle({
                  styleMode: meta?.styleMode,
                  weather,
                  scenarioKey,
                  slots: meta?.slots || slots,
                  activeRecommendation,
                  resolvedCityDisplayLabel,
                  lang,
                  previousTitle: outfitTitleRef.current,
                  generationNonce: titleGenCounterRef.current,
                });
                triggerGoldAutoOutfitTitle(nextTitle);
              }
            }}
            forceRefreshNonce={0}
            activeSlotKey={activeSlotKey}
            onSelectSlot={(slotKey) => {
              setSelectedInspectorId(null);
              setActiveSlotKey(slotKey);
              if (window.innerWidth < 600) {
                setMobileSheetOpen(true);
              }
            }}
            onUnequipSlot={handleUnequipSlot}
            onRestoreHistorySlots={handleRestoreHistorySlots}
            onQuickSelectPreset={handleQuickSelectSkinPreset}
            onOpenSkinToneModal={(tabHint) => {
              if (typeof tabHint === 'string' && onOpenProfile) {
                onOpenProfile(tabHint);
              } else if (onOpenSkinToneModal) {
                onOpenSkinToneModal();
              } else {
                onOpenProfile?.('skin');
              }
            }}
            onOpenBodyModal={handleOpenBodyModal}
            stageBackgroundId={economyState.equippedBackgroundId}
            lightingPreset={economyState.lightingPreset}
            lightingIntensity={economyState.lightingIntensity}
            placeBackdrop={activePlaceBackdrop}
            onUpdatePlaceBackdropBlur={handleUpdatePlaceBackdropBlur}
            placeMapAdjusterOpen={mapAdjusterOpen}
            onTogglePlaceMapAdjuster={handleTogglePlaceMapAdjuster}
            onClosePlaceMapAdjuster={handleClosePlaceMapAdjuster}
            onSelectPlaceMapSpot={handleSelectPlaceMapSpot}
            onChangePlaceBackdropHeading={handleChangePlaceBackdropHeading}
            onResetPlaceMapSpot={handleResetPlaceMapSpot}
            onOpenBackgroundPicker={handleOpenBackgroundPicker}
            onRequestPremiumFeature={onRequestPremiumFeature}
            onOpenMobileDrawer={() => setMobileSheetOpen(true)}
            onOpenAddGarment={handleOpenAddGarment}
            mobileDrawerOpen={mobileSheetOpen}
            saggingFit={effectiveSaggingFit}
            topTuckMode={effectiveTopTuckMode}
            onTopTuckModeChange={(nextMode) => setTopTuckMode(normalizeTopTuckMode(nextMode))}
            stylingPref={stylingPref}
            onUpdateStylingPref={handleUpdateStylingPref}
            selectedPlace={selectedPlace}
            outfitSaveBar={{
              title: displayedOutfitTitle,
              onTitleChange: (val) => {
                const isCustom = val.trim().length > 0;
                hasCustomOutfitTitleRef.current = isCustom;
                setHasCustomOutfitTitle(isCustom);
                setSampleOutfitNumber(null);
                setIsGoldTitleWriting(false);
                setOutfitTitle(val);
              },
              onClearTitle: () => {
                triggerHaptic('selection');
                hasCustomOutfitTitleRef.current = false;
                setHasCustomOutfitTitle(false);
                setSampleOutfitNumber(null);
                setIsGoldTitleWriting(false);
                setOutfitTitle('');
              },
              onSave: handleSaveOutfit,
              saving: savingOutfit,
              onLogWornToday: handleLogWornToday,
              loggingWornToday,
              onOpenOotdShare: () => {
                triggerHaptic('selection');
                setOotdShareOpen(true);
              },
              canSave: equippedItems.length > 0,
              isGoldTitleWriting,
              goldTitleAnimNonce,
            }}
          />
          )}
          {!firstForty.isWide && firstFortyCard}

          <div
            data-look-album-offer-slot="true"
            aria-live="polite"
            className="look-album-offer-slot"
          />
        </div>

        {/* Right Side (>= 600px): 42% Dark Smoked-Glass Wardrobe Drawer */}
        <StudioWardrobeDrawer
          {...sharedWardrobeDrawerProps}
          variant="desktop"
          topCard={firstForty.isWide ? firstFortyCard : null}
          topCardOnly={showFirstFortyPlaces}
          uniqueSavedOutfits={uniqueSavedOutfits}
          onApplySavedOutfit={handleApplySavedOutfit}
          onDeleteSavedOutfit={handleDeleteSavedOutfit}
        />
      </div>

      {/* Weather · Location · AI Look 1/2 In-Place Expanding Dynamic Island */}
      <WeatherDynamicIslandModal
        id={CARBON_DOM_CONTRACT.weatherRecommendPanelId}
        open={weatherPopupOpen}
        onClose={handleCloseWeatherPopup}
        anchorRect={weatherAnchorRect}
        openTrigger={weatherOpenTrigger}
        lang={lang}
        eyebrow={tx(
          lang,
          dayTarget === 'tomorrow' ? '내일 날씨 코디' : '오늘 날씨 코디',
          dayTarget === 'tomorrow' ? 'Tomorrow Weather' : 'Today Weather'
        )}
        title={tx(
          lang,
          `${resolvedCityDisplayLabel} · ${dayTarget === 'tomorrow' ? '내일' : '오늘'} 날씨와 코디`,
          `${resolvedCityDisplayLabel} · ${dayTarget === 'tomorrow' ? 'Tomorrow' : 'Today'} Weather & Looks`
        )}
        headerTempBadge={islandHeaderTempBadge}
        headerIcon={<StudioWeatherCondIcon weather={weather} scenarioKey={scenarioKey} size={17} />}
      >
        <StudioWeatherIslandContent
          lang={lang}
          weather={weather}
          weatherSurfaceState={
            weatherPopupOpen && weather.reading === 'live'
              ? resolveStudioWeatherSurface(weather, weatherSurfaceState, Date.now())
              : weatherSurfaceState
          }
          dayTarget={dayTarget}
          scenarioKey={scenarioKey}
          isRainyWeatherActive={isRainyWeatherActive}
          scenarios={scenarios}
          loggingTomorrow={loggingTomorrow}
          hasEquippedItems={equippedItems.length > 0}
          recommendations={recommendations}
          activeRecId={activeRecId}
          lookStyleConfig={lookStyleConfig}
          selectedVariantByLook={selectedVariantByLook}
          effectivePremiumAccess={effectivePremiumAccess}
          onSelectDayTarget={handleSelectDayTarget}
          onLogTomorrowCalendar={handleLogTomorrowCalendar}
          onSelectScenario={handleSelectScenario}
          onChangeLookStyle={handleChangeLookStyle}
          onApplyRecommendation={handleApplyRecommendation}
          onSelectLookVariant={handleSelectLookVariant}
          isSampleOutfitWorn={isDemoShowcaseOutfitEquipped}
          laundryExcludedEmpty={isLaundryEmptyRecommendations}
          laundryBasketUnavailable={isBasketUnavailable}
          onOpenMorningLook={
            isMorningClosetMine &&
            scenarioKey === 'live' &&
            dayTarget === 'today' &&
            hasTodayLiveWeatherPayload
              ? handleOpenMorningLook
              : undefined
          }
        />
      </WeatherDynamicIslandModal>

      {/* Mobile Narrow-Viewport (< 600px) Dark Smoked-Glass Wardrobe Sheet */}
      <StudioWardrobeDrawer
        {...sharedWardrobeDrawerProps}
        variant="mobile"
        mobileOpen={mobileSheetOpen}
        onCloseMobile={() => setMobileSheetOpen(false)}
      />

      {/* Auxiliary Sheets, Background Picker, OOTD Share, and Explanation Modals */}
      <StudioAuxiliaryDialogs
        lang={lang}
        showToast={showToast}
        streetSaggingPromptOpen={Boolean(streetSaggingPrompt && isBottomSaggingEligible)}
        onCloseStreetSaggingPrompt={() => setStreetSaggingPrompt(false)}
        onAcceptStreetSagging={handleAcceptStreetSagging}
        onDeclineStreetSagging={handleDeclineStreetSagging}
        underwearSimModalOpen={underwearSimModalOpen}
        underwearInteraction={underwearInteraction}
        onCloseUnderwearSimModal={() => setUnderwearSimModalOpen(false)}
        onChangeUnderwearFromSim={handleChangeUnderwearFromSim}
        showTomorrowPrompt={showTomorrowPrompt}
        onCloseTomorrowPrompt={() => setShowTomorrowPrompt(false)}
        onDeclineTomorrowPrompt={handleDeclineTomorrowPrompt}
        onConfirmTomorrowPrompt={handleConfirmTomorrowPrompt}
        bgPickerOpen={bgPickerOpen}
        onCloseBgPicker={handleCloseBgPicker}
        economyState={economyState}
        onSelectStageBackground={handleSelectStageBackground}
        onUpdateStageLighting={handleUpdateStageLighting}
        onOpenStoreFromBgPicker={handleOpenStoreFromBgPicker}
        placeBackdropPref={placeBackdropPref}
        placeBackdropData={placeBackdropData}
        selectedPlaceName={backdropTargetQuery}
        gpsCoords={gpsCoords}
        onSelectVerifiedPlace={handleSelectVerifiedStreetViewPlace}
        onUpdatePlaceBackdropPref={handleUpdatePlaceBackdropPref}
        onOpenMapAdjuster={handleOpenMapAdjusterFromPicker}
        onRefreshPlaceBackdrop={handleRefreshPlaceBackdrop}
        streetViewUnavailable={isLiveSvUnavailableForTarget}
        streetViewBillingRequired={liveSvBillingError}
        defaultLightingIntensity={defaultLightingIntensity}
        placeSearchDisabled={Boolean(user?.isSampleDemo) || isSiteDemoUser(user)}
        calendarSavedModal={calendarSavedModal}
        onDismissCalendarSavedModal={() => setCalendarSavedModal(null)}
        onCloseCalendarSavedModal={handleCloseCalendarSavedModal}
        onGoCalendarFromSavedModal={handleGoCalendarFromSavedModal}
        ootdShareOpen={ootdShareOpen}
        onCloseOotdShare={() => setOotdShareOpen(false)}
        equippedItems={equippedItems}
        resolvedOotdTitle={resolvedOotdTitle}
        resolvedOotdWeatherLabel={resolvedOotdWeatherLabel}
        explanationPopupOpen={explanationPopupOpen}
        outfitExplanationData={outfitExplanationData}
        garments={garments}
        weather={weather}
        onCloseExplanationPopup={() => setExplanationPopupOpen(false)}
        onRestoreActiveVariant={handleRestoreActiveVariant}
        onSwapSlotGarment={handleSwapExplanationGarment}
        onGarmentsUpdated={(updatedList) => {
          updatedList.forEach((item) => onGarmentUpdated?.(item));
        }}
      />

      {/* In-App Stage Background Store & Tiered Gacha Modal (lazy-loaded on first open) */}
      <LazyStoreModalHost
        open={storeOpen}
        onClose={handleCloseStore}
        lang={lang}
        economyState={economyState}
        onPerformDraw={handlePerformStoreDraw}
        onPerformMultiDraw={handlePerformStoreMultiDraw}
        onConsumePrism={handleConsumeGuaranteedPrism}
        onSelectBackground={handleSelectStageBackground}
        onGoCalendar={() => onNavigateTab?.('calendar')}
      />

      {morningLookOpen && (
        <Suspense fallback={null}>
          <MorningLookSheet
            lang={lang}
            open={morningLookOpen}
            onClose={() => setMorningLookOpen(false)}
            looks={morningLooks}
            weatherSource={morningWeatherSource}
            closetOwner={activeCloset || 'sample'}
            isBrowserOnly={isMorningBrowserOnly}
            todayKey={todayKey}
            garments={garments}
            onUseLook={handleUseMorningLook}
            onOpenCalendar={handleMorningOpenCalendar}
            onOpenCloset={handleMorningOpenCloset}
            onSaved={() => onClosetUpdated?.()}
            showToast={showToast}
          />
        </Suspense>
      )}

      {addGarmentModalOpen && (
        <Suspense fallback={null}>
          <AddGarmentModal
            open={addGarmentModalOpen}
            activeCloset={activeCloset}
            isWishlistMode={false}
            isSharedCloset={false}
            lang={lang}
            onClose={() => setAddGarmentModalOpen(false)}
            onRegistered={(created) => {
              onGarmentRegistered?.(created, false);
              onClosetUpdated?.();
            }}
            showToast={showToast}
          />
        </Suspense>
      )}
    </section>
  );
}

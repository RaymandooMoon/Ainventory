import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CARBON_DOM_CONTRACT } from '../contracts/carbonDesignContract.ts';
import { applyStudioSlotSwap } from '../services/a2uiDecisionSurfaces.ts';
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
import { formatKoreanDistrictLocation } from '../services/vtonQualityControl.ts';
import { VALID_LOOK_STYLE_KEYS } from '../shared/outfitStylingEngine.js';
import { hasPremiumFeatureAccess } from '../shared/premiumFeatures.js';
import {
  doesUnderwearMatchGender,
  evaluateUnderwearOuterInteraction,
  isSaggingEligibleBottom,
} from '../shared/underwearStylingEngine.js';
import { CITY_COORDS, apiFetch, isDemoVtonAccount } from '../utils/api.ts';
import { guardUserPermission } from '../utils/accessControl.ts';
import { fetchDirectOpenMeteoWeather } from '../utils/liveWeatherClient.ts';
import {
  getCurrentWeatherSurfaceState,
  previewScenarioWeatherSurface,
  subscribeWeatherSurface,
  syncLiveWeatherSurface,
} from '../utils/weatherSurfaceTheme.ts';
import {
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
import {
  DEFAULT_LIGHTING_INTENSITY,
  DEMO_CYBERPUNK_LIGHTING_INTENSITY,
  ECONOMY_STATE_EVENT,
  STORE_MULTI_DRAW_COUNT,
  createDemoCyberpunkEconomyState,
  consumeGuaranteedPrism,
  equipStageBackground,
  getStageBackgroundById,
  hasFreeDailyDrawRemaining,
  loadStoredEconomyState,
  rollBackgroundGacha,
  rollBackgroundGachaMulti,
  saveStoredEconomyState,
  updateStageLightingSettings,
} from '../utils/stageBackgroundCatalog.ts';
import {
  buildEconomyCloudPayload,
  mergeRemoteEconomyState,
  shouldPushMergedEconomyToCloud,
} from '../services/economyCloudSync.ts';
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
import {
  DEFAULT_CITIES,
  DEFAULT_SCENARIOS,
  EMPTY_STUDIO_SLOTS,
  SHORT_SCENARIO_LABELS,
  STUDIO_DRAWER_BATCH_CONFIG,
  STUDIO_TIMING_MS,
} from './studio/outfitStudioConstants.ts';
import {
  deduplicateSavedOutfits,
  doesGarmentMatchOccasion,
  parseSeasons,
  resolveEffectiveStudioWeather,
  resolveGarmentDisplayName,
  resolveStudioCityDisplayLabel,
} from './studio/outfitStudioFormatters.ts';
import {
  buildInitialStudioSlots,
  buildSlotsFromHistoryIds,
  buildSlotsFromSavedOutfit,
  computeToggledEquipSlots,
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
} from './studio/outfitStudioRecommendations.ts';
import { matchesGarmentSearchQuery } from '../shared/garmentColorSearch.js';

const AddGarmentModal = lazy(() => import('./AddGarmentModal.jsx'));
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
  inferTpoFromPlaceTypes,
  saveStoredSelectedPlace,
  saveStoredStylingPreference,
} from '../services/stylingPreferenceStore.ts';
import {
  autocompleteDestinationPlaces,
  buildPlacePhotoProxyUrl,
  buildStreetViewProxyUrl,
  createPlacesSessionToken,
  fetchDestinationPlaceDetails,
  fetchPlaceBackdropBundle,
  notifyGmpQuotaExceeded,
  peekCachedPlaceBackdropBundle,
  preloadBackdropImage,
  searchDestinationPlacesWithLocation,
} from '../services/mapsClientService.ts';
import { filterPlacesByEyeLevelStreetView } from '../services/streetViewProbeService.ts';
import {
  EMPTY_PLACE_BACKDROP_DATA,
  STREET_VIEW_HEADING_OPTIONS,
  getStoredPlaceBackdropPref,
  resolveActivePlaceBackdropVisual,
  saveStoredPlaceBackdropPref,
} from '../services/placeBackdropStore.ts';
import {
  PLACE_PHOTO_PROXY_MAX_HEIGHT,
  PLACE_PHOTO_PROXY_MAX_WIDTH,
  STREET_VIEW_PORTRAIT_PITCH,
} from '../utils/placeBackdropOptics.ts';
import '../styles/atelierTokens.css';
import '../styles/sharedClosetWishlist.css';
import './OutfitWardrobeDrawer.css';

export default function OutfitStudioView({
  user,
  activeCloset,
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
  onNavigateTab,
  onRequestPremiumFeature,
  showToast,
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

  const [rawSlots, setSlots] = useState(() => {
    if (preEquippedGarment) {
      return buildInitialStudioSlots(garments, preEquippedGarment, isDemoShowcaseAccount);
    }
    if (isDemoShowcaseAccount && garments.length > 0) {
      return buildInitialStudioSlots(garments, null, true);
    }
    if (garments.length > 0) {
      const avatarGender = bridgedAvatar?.spec?.framePreset === 'feminine' ? 'female' : 'male';
      const storedLookStyle = readStoredLookStyleConfig().look1Style;
      const scopeKey = `${activeCloset || 'sample'}:${avatarGender}:${storedLookStyle}:${getLocalDateKey()}`;
      const cached = readCachedInitialStudioSlots(scopeKey, garments);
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
  const provisionalInitialSlotsRef = useRef(
    Boolean(!preEquippedGarment && !isDemoShowcaseAccount && garments.length > 0)
  );
  const [initialWeatherResolved, setInitialWeatherResolved] = useState(
    () => Boolean(preEquippedGarment || isDemoShowcaseAccount)
  );
  const forceAutoApplyWeatherRef = useRef(false);
  const scenarioSnapshotsRef = useRef({});
  const ensuredSeedClosetsRef = useRef(new Set());

  const [cityKey, setCityKey] = useState('seoul');
  const [scenarioKey, setScenarioKey] = useState('live');
  const [dayTarget, setDayTarget] = useState('today');
  const [gpsCoords, setGpsCoords] = useState(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const [selectedPlace, setSelectedPlace] = useState(() => getStoredSelectedPlace());
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeSuggestions, setPlaceSuggestions] = useState([]);
  const [placeSearching, setPlaceSearching] = useState(false);
  const [placePickingId, setPlacePickingId] = useState(null);
  const [placeSearchError, setPlaceSearchError] = useState('');
  const [streetViewOnlySearch, setStreetViewOnlySearch] = useState(true);
  const [placeSearchFilteredOutCount, setPlaceSearchFilteredOutCount] = useState(0);
  const placeSessionTokenRef = useRef(createPlacesSessionToken());
  const placeSearchTimerRef = useRef(null);
  const placeSearchSeqRef = useRef(0);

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
      if (placeSearchTimerRef.current) {
        clearTimeout(placeSearchTimerRef.current);
      }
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
    outfitTitleRef.current = outfitTitle;
  }, [outfitTitle]);

  useEffect(() => {
    return () => {
      if (goldTitleTimerRef.current) {
        clearTimeout(goldTitleTimerRef.current);
      }
    };
  }, []);

  const triggerGoldAutoOutfitTitle = useCallback((nextTitle) => {
    const clean = String(nextTitle || '').trim();
    if (!clean) return;
    setOutfitTitle(clean);
    outfitTitleRef.current = clean;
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

  const [economyState, setEconomyState] = useState(() =>
    isDemoShowcaseAccount
      ? createDemoCyberpunkEconomyState(loadStoredEconomyState())
      : loadStoredEconomyState()
  );
  const [bgPickerOpen, setBgPickerOpen] = useState(false);
  const [storeOpen, setStoreOpen] = useState(false);
  const [placeBackdropPref, setPlaceBackdropPref] = useState(() => getStoredPlaceBackdropPref());
  const [placeBackdropData, setPlaceBackdropData] = useState(EMPTY_PLACE_BACKDROP_DATA);
  const [placeBackdropRefreshNonce, setPlaceBackdropRefreshNonce] = useState(0);
  const [failedBackdropUrls, setFailedBackdropUrls] = useState(() => new Set());
  const [liveSvUnavailableKey, setLiveSvUnavailableKey] = useState('');
  const [liveSvBillingError, setLiveSvBillingError] = useState(false);
  const [liveSvCopyright, setLiveSvCopyright] = useState(null);
  const [mapAdjusterOpen, setMapAdjusterOpen] = useState(false);
  const [customBackdropSpot, setCustomBackdropSpot] = useState(null);
  const prevBackdropTargetKeyRef = useRef('');

  const handleUpdatePlaceBackdropPref = useCallback((patch) => {
    setPlaceBackdropPref((prev) => {
      const next = saveStoredPlaceBackdropPref({ ...prev, ...patch });
      if (!next.enabled) {
        setMapAdjusterOpen(false);
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (isDemoShowcaseAccount) {
      setEconomyState((prev) => createDemoCyberpunkEconomyState(prev));
    } else {
      setEconomyState(loadStoredEconomyState());
    }
  }, [isDemoShowcaseAccount]);

  useEffect(() => {
    const syncEconomy = (ev) => {
      const incoming = ev?.detail ? ev.detail : loadStoredEconomyState();
      setEconomyState(
        isDemoShowcaseAccount ? createDemoCyberpunkEconomyState(incoming) : incoming
      );
    };
    window.addEventListener(ECONOMY_STATE_EVENT, syncEconomy);
    window.addEventListener('storage', syncEconomy);
    return () => {
      window.removeEventListener(ECONOMY_STATE_EVENT, syncEconomy);
      window.removeEventListener('storage', syncEconomy);
    };
  }, [isDemoShowcaseAccount]);

  const freeDailyDrawAvailable = hasFreeDailyDrawRemaining(economyState, getLocalDateKey());
  const equippedStageBg = useMemo(
    () => getStageBackgroundById(economyState?.equippedBackgroundId),
    [economyState?.equippedBackgroundId]
  );
  const isEquippedStageOutdoor = Boolean(equippedStageBg.isOutdoor);

  const handleSelectStageBackground = useCallback(
    (bgId) => {
      if (isDemoShowcaseAccount) {
        setEconomyState((prev) =>
          prev.unlockedIds.includes(bgId) ? { ...prev, equippedBackgroundId: bgId } : prev
        );
      } else {
        const next = equipStageBackground(bgId);
        setEconomyState(next);
      }
      const item = getStageBackgroundById(bgId);
      showToast?.(
        tx(
          lang,
          `${item.tier}등급 '${item.nameKo}' 배경 적용됨`,
          `Equipped ${item.tier} · ${item.nameEn}`
        )
      );
    },
    [isDemoShowcaseAccount, lang, showToast]
  );

  const handleUpdateStageLighting = useCallback(
    (patch) => {
      if (isDemoShowcaseAccount) {
        setEconomyState((prev) => ({
          ...prev,
          ...(patch?.lightingPreset !== undefined ? { lightingPreset: patch.lightingPreset } : {}),
          ...(patch?.lightingIntensity !== undefined
            ? { lightingIntensity: patch.lightingIntensity }
            : {}),
        }));
        return;
      }
      const next = updateStageLightingSettings(patch);
      setEconomyState(next);
    },
    [isDemoShowcaseAccount]
  );

  const isMemberEconomyAccount = Boolean(
    user && Number(user.id) > 0 && !user.isSampleDemo && !isDemoShowcaseAccount
  );
  const economyCloudHydratedRef = useRef(false);
  const economyPutQueueRef = useRef(Promise.resolve());

  useEffect(() => {
    economyCloudHydratedRef.current = false;
    if (!isMemberEconomyAccount) {
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/user/economy');
        const remote = res?.state || res?.economy;
        if (cancelled) return;
        if (remote) {
          const local = loadStoredEconomyState();
          const merged = mergeRemoteEconomyState(local, remote);
          const saved = saveStoredEconomyState(merged);
          if (!cancelled) setEconomyState(saved);
          if (shouldPushMergedEconomyToCloud(saved, remote)) {
            const payload = JSON.stringify(buildEconomyCloudPayload(saved, true));
            economyPutQueueRef.current = economyPutQueueRef.current
              .then(() => apiFetch('/user/economy', { method: 'PUT', body: payload }))
              .catch(() => {});
          }
        }
        economyCloudHydratedRef.current = true;
      } catch {
        // Offline fallback keeps local state; hydrated stays false so writes safely merge
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isMemberEconomyAccount, user?.id]);

  const persistStudioEconomyChange = useCallback(
    (nextEconomy) => {
      const saved = saveStoredEconomyState(nextEconomy);
      setEconomyState(saved);
      if (isMemberEconomyAccount) {
        const useSafeMerge = !economyCloudHydratedRef.current;
        const payload = JSON.stringify(buildEconomyCloudPayload(saved, useSafeMerge));
        economyPutQueueRef.current = economyPutQueueRef.current
          .then(() => apiFetch('/user/economy', { method: 'PUT', body: payload }))
          .catch(() => {});
      }
      return saved;
    },
    [isMemberEconomyAccount]
  );

  const handlePerformStoreDraw = useCallback(() => {
    const outcome = rollBackgroundGacha(economyState, getLocalDateKey());
    if (outcome.ok) {
      persistStudioEconomyChange(outcome.nextState);
    }
    return {
      ...outcome,
      drawnItem: outcome.background,
      isDuplicate: !outcome.isNewUnlock,
    };
  }, [economyState, persistStudioEconomyChange]);

  const handlePerformStoreMultiDraw = useCallback(() => {
    const outcome = rollBackgroundGachaMulti(economyState, STORE_MULTI_DRAW_COUNT);
    if (outcome.ok) {
      persistStudioEconomyChange(outcome.nextState);
    }
    return outcome;
  }, [economyState, persistStudioEconomyChange]);

  const handleConsumeGuaranteedPrism = useCallback(
    (prismTier) => {
      const outcome = consumeGuaranteedPrism(economyState, prismTier);
      if (outcome.ok) {
        persistStudioEconomyChange(outcome.nextState);
      }
      return {
        ...outcome,
        drawnItem: outcome.background,
        isDuplicate: !outcome.isNewUnlock,
      };
    },
    [economyState, persistStudioEconomyChange]
  );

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

  const effectiveGender =
    (user && !user.isSampleDemo
      ? user.gender
      : bodySpec?.gender || skinProfile?.gender) === 'female'
      ? 'female'
      : 'male';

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
    if (Object.values(rawSlots).some(Boolean)) {
      scenarioSnapshotsRef.current[weatherSnapshotScopeKey] = {
        rawSlots,
        activeRecId,
        manualRainUmbrellaCleared,
      };
    }
  }, [weatherSnapshotScopeKey, rawSlots, activeRecId, manualRainUmbrellaCleared]);

  const initialLookCacheScopeKey = `${activeCloset || 'sample'}:${effectiveGender}:${lookStyleConfig.look1Style}:${getLocalDateKey()}`;

  // Hydrate demo showcase or today's cached AI Look 1 immediately as soon as garments load;
  // on a cold boot without a cached Look 1, wait cleanly for /weather/recommendations instead of
  // flashing arbitrary first-in-array placeholder garments that immediately swap out.
  useEffect(() => {
    if (garments.length === 0 || userModifiedSlotsRef.current) return;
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
      const cached = readCachedInitialStudioSlots(initialLookCacheScopeKey, garments);
      if (cached) {
        provisionalInitialSlotsRef.current = true;
        return cached;
      }
      return prev;
    });
  }, [garments, preEquippedGarment, isDemoShowcaseAccount, initialLookCacheScopeKey]);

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
      gender: effectiveGender,
      look1_style: lookStyleConfig.look1Style,
      look2_style: lookStyleConfig.look2Style,
    });
    if (skinProfile?.personalColor) {
      params.set('personal_color', skinProfile.personalColor);
    }
    if (skinProfile?.skinToneHex) {
      params.set('skin_tone_hex', skinProfile.skinToneHex);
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
      .then(async (rawData) => {
        if (cancelled) return;
        let data = rawData;
        if (scenarioKey === 'live' && rawData?.weather?.fallbackUsed) {
          const fallbackCity =
            CITY_COORDS.find((c) => c.key === cityKey) ||
            CITY_COORDS.find((c) => c.key === 'seoul') ||
            CITY_COORDS[0];
          const rescueLat =
            selectedPlace && Number.isFinite(selectedPlace.lat)
              ? Number(selectedPlace.lat)
              : cityKey === 'gps' && gpsCoords && Number.isFinite(Number(gpsCoords.lat))
                ? Number(gpsCoords.lat)
                : Number(rawData?.weather?.latitude ?? fallbackCity?.lat ?? 37.5665);
          const rescueLon =
            selectedPlace && Number.isFinite(selectedPlace.lng)
              ? Number(selectedPlace.lng)
              : cityKey === 'gps' && gpsCoords && Number.isFinite(Number(gpsCoords.lon))
                ? Number(gpsCoords.lon)
                : Number(rawData?.weather?.longitude ?? fallbackCity?.lon ?? 126.978);
          const rescueName =
            selectedPlace?.name ||
            (cityKey === 'gps' && gpsCoords?.label) ||
            rawData?.weather?.cityName ||
            fallbackCity?.name ||
            '서울';
          const rescuedWeather = await fetchDirectOpenMeteoWeather({
            cityKey,
            cityName: rescueName,
            lat: rescueLat,
            lon: rescueLon,
            dayTarget,
          });
          if (cancelled) return;
          if (rescuedWeather) {
            data = {
              ...rawData,
              weather: {
                ...(rawData?.weather || {}),
                ...rescuedWeather,
              },
            };
          }
        }
        if (data?.weather?.quotaFallbackTriggered) {
          notifyGmpQuotaExceeded();
        }
        setWeatherPayload(data);
        if (scenarioKey === 'live' && dayTarget === 'today' && data?.weather) {
          syncLiveWeatherSurface(data.weather);
        }

        const effectiveW = {
          ...(data?.weather || {}),
          scenarioKey,
          dayTarget,
          ...(scenarioKey === 'rainy_cool' ? { isRainy: true, isRaining: true } : {}),
          ...(scenarioKey === 'snowy_winter' ? { isSnowy: true } : {}),
        };
        const effectivePremium = Boolean(isPremiumUser);
        const recs = curateStyledRecommendations({
          rawRecs: data?.recommendations,
          garments,
          weather: effectiveW,
          lookStyleConfig,
          allowOutdoorUmbrella: isEquippedStageOutdoor,
          isPremium: effectivePremium,
          closetOwner: activeCloset || 'sample',
          personalColorKey: skinProfile?.personalColor || 'autumn_warm',
          tpoCategory: selectedPlace?.tpoCategory || 'daily',
          gender: isDemoShowcaseAccount ? null : effectiveGender,
        });

        const shouldForceOverwriteSlots = Boolean(forceAutoApplyWeatherRef.current);
        forceAutoApplyWeatherRef.current = false;
        if (
          recs.length > 0 &&
          (shouldForceOverwriteSlots || !userModifiedSlotsRef.current)
        ) {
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
          const rawMappedSlots = mapWeatherRecToSlots(activeVariant, garments, effectiveW, {
            allowOutdoorUmbrella: isEquippedStageOutdoor,
          });
          const mappedSlots = applyStylingDensityFilter(
            rawMappedSlots,
            stylingPrefRef.current,
            effectiveW
          );
          if (!effectiveW.isRainy && !effectiveW.isRaining && !effectiveW.isSnowy) {
            autoEquippedUmbrellaIdRef.current = null;
          }
          setSlots((prev) => {
            if (isDemoShowcaseAccount && !shouldForceOverwriteSlots && !userModifiedSlotsRef.current) {
              provisionalInitialSlotsRef.current = false;
              return Object.values(prev).some(Boolean)
                ? prev
                : buildInitialStudioSlots(garments, preEquippedGarment || null, true);
            }
            if (
              !shouldForceOverwriteSlots &&
              !provisionalInitialSlotsRef.current &&
              Object.values(prev).some(Boolean)
            ) {
              return prev;
            }
            provisionalInitialSlotsRef.current = false;
            return mappedSlots;
          });
          if (
            !isDemoShowcaseAccount &&
            scenarioKey === 'live' &&
            dayTarget === 'today' &&
            chosenRecIdx === 0 &&
            activeVarIdx === 0
          ) {
            writeCachedInitialStudioSlots(initialLookCacheScopeKey, mappedSlots);
          }
          setHasExplicitSlotState(true);
          setInitialWeatherResolved(true);
          activeRecIdRef.current = chosenRec.id;
          setActiveRecId(chosenRec.id);
          setLastAppliedLookIdx(chosenRecIdx);
          setUserEditedFromRec(false);
        } else if (recs.length === 0 && !userModifiedSlotsRef.current && garments.length > 0) {
          setSlots((prev) =>
            Object.values(prev).some(Boolean)
              ? prev
              : buildInitialStudioSlots(garments, null, isDemoShowcaseAccount, effectiveGender)
          );
          setHasExplicitSlotState(true);
          setInitialWeatherResolved(true);
        } else {
          setInitialWeatherResolved(true);
        }
      })
      .catch(() => {
        if (!cancelled && !userModifiedSlotsRef.current && garments.length > 0) {
          setSlots((prev) =>
            Object.values(prev).some(Boolean)
              ? prev
              : buildInitialStudioSlots(garments, null, isDemoShowcaseAccount, effectiveGender)
          );
          setHasExplicitSlotState(true);
        }
        if (!cancelled) {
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
    gpsCoords,
    selectedPlace,
    skinProfile,
    effectiveGender,
    garments,
    lookStyleConfig,
    isEquippedStageOutdoor,
    isDemoShowcaseAccount,
    preEquippedGarment,
    isPremiumUser,
    initialLookCacheScopeKey,
  ]);

  const weather = useMemo(
    () => resolveEffectiveStudioWeather(weatherPayload?.weather, scenarioKey, dayTarget),
    [weatherPayload, scenarioKey, dayTarget]
  );

  const isRainyWeatherActive = Boolean(
    scenarioKey === 'rainy_cool' || weather?.isRainy || weather?.isRaining
  );

  // Conditional Google Maps Real-Place Backdrop auto-refresh (strictly fetches ONLY when enabled)
  const backdropTargetPlaceId = selectedPlace?.placeId || '';
  const backdropTargetLat =
    selectedPlace && Number.isFinite(selectedPlace.lat)
      ? Number(selectedPlace.lat)
      : Number.isFinite(Number(weather?.latitude))
        ? Number(weather.latitude)
        : null;
  const backdropTargetLng =
    selectedPlace && Number.isFinite(selectedPlace.lng)
      ? Number(selectedPlace.lng)
      : Number.isFinite(Number(weather?.longitude))
        ? Number(weather.longitude)
        : null;
  const backdropTargetQuery = selectedPlace?.name || weather?.cityName || '';
  const backdropTargetKey = `${backdropTargetPlaceId}|${backdropTargetLat ?? ''}|${backdropTargetLng ?? ''}|${backdropTargetQuery}`;

  useEffect(() => {
    if (!placeBackdropPref.enabled) {
      return undefined;
    }
    if (!backdropTargetPlaceId && backdropTargetLat === null && !backdropTargetQuery) {
      return undefined;
    }

    const targetChanged =
      prevBackdropTargetKeyRef.current !== '' &&
      prevBackdropTargetKeyRef.current !== backdropTargetKey;
    prevBackdropTargetKeyRef.current = backdropTargetKey;

    const controller = new AbortController();
    let cancelled = false;

    const loadBackdrop = async () => {
      if (targetChanged) {
        setPlaceBackdropPref((prev) =>
          prev.selectedPhotoIndex === 0
            ? prev
            : saveStoredPlaceBackdropPref({ ...prev, selectedPhotoIndex: 0 })
        );
        setFailedBackdropUrls(new Set());
      }

      // Instant 0ms hydration when the destination was already loaded in this session
      const cachedBundle =
        placeBackdropRefreshNonce === 0
          ? peekCachedPlaceBackdropBundle({
              placeId: backdropTargetPlaceId || null,
              lat: backdropTargetLat,
              lng: backdropTargetLng,
              query: backdropTargetQuery,
              lang,
            })
          : null;
      if (cachedBundle) {
        setPlaceBackdropData({
          ...cachedBundle,
          loading: false,
          error: null,
          quotaExceeded: false,
        });
        return;
      }

      await Promise.resolve();
      if (cancelled || controller.signal.aborted) return;

      setPlaceBackdropData((prev) => ({
        ...prev,
        loading: true,
        error: null,
        quotaExceeded: false,
      }));

      try {
        const bundle = await fetchPlaceBackdropBundle({
          placeId: backdropTargetPlaceId || null,
          lat: backdropTargetLat,
          lng: backdropTargetLng,
          query: backdropTargetQuery,
          lang,
          signal: controller.signal,
          bypassCache: placeBackdropRefreshNonce > 0,
        });
        if (cancelled || controller.signal.aborted) return;
        setPlaceBackdropData({
          ...bundle,
          loading: false,
          error: null,
          quotaExceeded: false,
        });
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        const isQuota = err instanceof Error && err.message === 'QUOTA_EXCEEDED';
        setPlaceBackdropData((prev) => ({
          ...prev,
          photos: [],
          streetView: EMPTY_PLACE_BACKDROP_DATA.streetView,
          loading: false,
          quotaExceeded: isQuota,
          error: isQuota
            ? tx(
                lang,
                'Google Maps 할당량 한도에 도달해 기본 스튜디오 배경을 유지합니다.',
                'Google Maps quota reached; keeping your default studio backdrop.'
              )
            : tx(
                lang,
                '장소 배경을 불러오지 못해 기본 스튜디오 배경을 유지합니다.',
                'Unable to load place backdrop; keeping your studio backdrop.'
              ),
        }));
      }
    };

    void loadBackdrop();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    placeBackdropPref.enabled,
    backdropTargetKey,
    backdropTargetPlaceId,
    backdropTargetLat,
    backdropTargetLng,
    backdropTargetQuery,
    placeBackdropRefreshNonce,
    lang,
  ]);

  const isLiveSvUnavailableForTarget = Boolean(
    liveSvUnavailableKey && liveSvUnavailableKey === backdropTargetKey
  );

  const activeCustomSpot =
    customBackdropSpot && customBackdropSpot.targetKey === backdropTargetKey
      ? customBackdropSpot
      : null;

  const activePlaceBackdrop = useMemo(() => {
    const initialLat =
      typeof selectedPlace?.streetViewLat === 'number' && Number.isFinite(selectedPlace.streetViewLat)
        ? selectedPlace.streetViewLat
        : backdropTargetLat ?? 37.5636;
    const initialLng =
      typeof selectedPlace?.streetViewLng === 'number' && Number.isFinite(selectedPlace.streetViewLng)
        ? selectedPlace.streetViewLng
        : backdropTargetLng ?? 126.9826;
    const resolvedLat = activeCustomSpot ? activeCustomSpot.lat : initialLat;
    const resolvedLng = activeCustomSpot ? activeCustomSpot.lng : initialLng;

    // When the user manually drags/taps a spot on the bottom Google Map adjuster,
    // override Street View panoId immediately with zero extra Places API roundtrips.
    const effectiveBackdropData = activeCustomSpot
      ? {
          ...placeBackdropData,
          lat: activeCustomSpot.lat,
          lng: activeCustomSpot.lng,
          streetView: {
            available: true,
            panoId: activeCustomSpot.panoId,
            copyright: activeCustomSpot.copyright || '© Google',
            date: null,
            reportProblemLink: `https://cbks0.googleapis.com/cbk?output=report&panoid=${encodeURIComponent(
              activeCustomSpot.panoId
            )}&cb_client=api&cbp=1,0,,0,0`,
          },
        }
      : placeBackdropData;

    const resolved = resolveActivePlaceBackdropVisual({
      pref: placeBackdropPref,
      data: effectiveBackdropData,
      fallbackLat: resolvedLat,
      fallbackLng: resolvedLng,
      fallbackPlaceName: backdropTargetQuery || selectedPlace?.name || weather?.cityName || '',
      fallbackStreetViewPanoId:
        activeCustomSpot?.panoId || selectedPlace?.streetViewPanoId || null,
      fallbackStreetViewCopyright:
        activeCustomSpot?.copyright || selectedPlace?.streetViewCopyright || null,
      liveStreetViewUnavailable: isLiveSvUnavailableForTarget || liveSvBillingError,
      buildPhotoUrl: (photoName) =>
        buildPlacePhotoProxyUrl(
          photoName,
          PLACE_PHOTO_PROXY_MAX_WIDTH,
          PLACE_PHOTO_PROXY_MAX_HEIGHT
        ),
      buildStreetViewUrl: (panoId, heading) =>
        buildStreetViewProxyUrl(panoId, heading, STREET_VIEW_PORTRAIT_PITCH),
    });
    const isBrokenImage = Boolean(resolved.imageUrl && failedBackdropUrls.has(resolved.imageUrl));
    if (!resolved.active || (!resolved.imageUrl && !resolved.liveMapMode) || isBrokenImage) {
      return { ...resolved, active: false, imageUrl: null, liveMapMode: null };
    }
    return {
      ...resolved,
      lat: resolvedLat,
      lng: resolvedLng,
      initialLat,
      initialLng,
      hasCustomSpot: Boolean(activeCustomSpot),
      panoQuality: activeCustomSpot?.panoQuality || null,
      streetViewPanoId:
        activeCustomSpot?.panoId ||
        placeBackdropData?.streetView?.panoId ||
        selectedPlace?.streetViewPanoId ||
        null,
      streetViewCopyright:
        activeCustomSpot?.copyright ||
        liveSvCopyright ||
        selectedPlace?.streetViewCopyright ||
        resolved.streetViewCopyright,
      onLiveStatusChange: (status) => {
        if (status?.billingError || status?.authFailed) {
          setLiveSvBillingError(true);
          setLiveSvUnavailableKey('');
          setLiveSvCopyright(null);
        } else if (!status?.available) {
          setLiveSvBillingError(false);
          setLiveSvUnavailableKey(backdropTargetKey);
          setLiveSvCopyright(null);
        } else {
          setLiveSvBillingError(false);
          setLiveSvUnavailableKey('');
          if (status.copyright) setLiveSvCopyright(status.copyright);
        }
      },
      onImageError: () => {
        const brokenUrl = resolved.imageUrl;
        if (!brokenUrl) return;
        setFailedBackdropUrls((prev) => {
          const next = new Set(prev);
          next.add(brokenUrl);
          return next;
        });
        if (
          resolved.sourceMode === 'place_photo' &&
          placeBackdropData.photos.length > 1 &&
          resolved.photoIndex + 1 < placeBackdropData.photos.length
        ) {
          handleUpdatePlaceBackdropPref({ selectedPhotoIndex: resolved.photoIndex + 1 });
        }
      },
    };
  }, [
    activeCustomSpot,
    placeBackdropPref,
    placeBackdropData,
    backdropTargetKey,
    backdropTargetLat,
    backdropTargetLng,
    backdropTargetQuery,
    selectedPlace?.name,
    selectedPlace?.streetViewLat,
    selectedPlace?.streetViewLng,
    selectedPlace?.streetViewPanoId,
    selectedPlace?.streetViewCopyright,
    weather?.cityName,
    isLiveSvUnavailableForTarget,
    liveSvBillingError,
    liveSvCopyright,
    failedBackdropUrls,
    handleUpdatePlaceBackdropPref,
  ]);

  const handleSelectPlaceMapSpot = useCallback(
    (spot) => {
      if (!spot?.panoId || !Number.isFinite(spot.lat) || !Number.isFinite(spot.lng)) return;
      setCustomBackdropSpot({
        targetKey: backdropTargetKey,
        lat: spot.lat,
        lng: spot.lng,
        panoId: spot.panoId,
        copyright: spot.copyright || '© Google',
        panoQuality: spot.panoQuality || 'ground_street',
      });
      setLiveSvUnavailableKey('');
      setLiveSvBillingError(false);
      setLiveSvCopyright(spot.copyright || '© Google');
      handleUpdatePlaceBackdropPref({ enabled: true, sourceMode: 'street_view' });
    },
    [backdropTargetKey, handleUpdatePlaceBackdropPref]
  );

  const handleResetPlaceMapSpot = useCallback(() => {
    setCustomBackdropSpot(null);
  }, []);

  const handleChangePlaceBackdropHeading = useCallback(
    (nextHeading) => {
      handleUpdatePlaceBackdropPref({ streetViewHeading: nextHeading });
    },
    [handleUpdatePlaceBackdropPref]
  );

  const handleOpenMapAdjusterFromPicker = useCallback(() => {
    setBgPickerOpen(false);
    handleUpdatePlaceBackdropPref({ enabled: true, sourceMode: 'street_view' });
    setMapAdjusterOpen(true);
  }, [handleUpdatePlaceBackdropPref]);

  // Low-priority background preload of sibling Street View headings (0°/90°/180°/270°) & next Place Photo
  // so changing viewing direction or cycling photos applies instantaneously (0ms blank flash).
  useEffect(() => {
    if (!placeBackdropPref.enabled || !activePlaceBackdrop?.active || !activePlaceBackdrop?.imageUrl) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      if (activePlaceBackdrop.sourceMode === 'street_view' && activePlaceBackdrop.streetViewPanoId) {
        const currentHeading = activePlaceBackdrop.streetViewHeading ?? 0;
        for (const opt of STREET_VIEW_HEADING_OPTIONS) {
          if (opt.heading === currentHeading) continue;
          preloadBackdropImage(
            buildStreetViewProxyUrl(
              activePlaceBackdrop.streetViewPanoId,
              opt.heading,
              STREET_VIEW_PORTRAIT_PITCH
            )
          );
        }
      } else if (
        activePlaceBackdrop.sourceMode === 'place_photo' &&
        Array.isArray(placeBackdropData.photos) &&
        placeBackdropData.photos.length > 1
      ) {
        const nextIdx = (activePlaceBackdrop.photoIndex + 1) % placeBackdropData.photos.length;
        const nextPhoto = placeBackdropData.photos[nextIdx];
        if (nextPhoto?.photoName) {
          preloadBackdropImage(
            buildPlacePhotoProxyUrl(
              nextPhoto.photoName,
              PLACE_PHOTO_PROXY_MAX_WIDTH,
              PLACE_PHOTO_PROXY_MAX_HEIGHT
            )
          );
        }
      }
    }, STUDIO_TIMING_MS.streetViewPreloadDelayMs);

    return () => window.clearTimeout(timer);
  }, [
    placeBackdropPref.enabled,
    activePlaceBackdrop?.active,
    activePlaceBackdrop?.imageUrl,
    activePlaceBackdrop?.sourceMode,
    activePlaceBackdrop?.streetViewPanoId,
    activePlaceBackdrop?.streetViewHeading,
    activePlaceBackdrop?.photoIndex,
    placeBackdropData.photos,
  ]);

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
      .then((res) => {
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
        ? buildInitialStudioSlots(garments, null, isDemoShowcaseAccount, effectiveGender)
        : rawSlots;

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
        garments.find((g) => isWearableStudioGarment(g) && isUmbrellaGarment(g)) || null;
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
    wishlistGarments,
    isDemoShowcaseAccount,
    effectiveGender,
    scenarioKey,
    isRainyWeatherActive,
    isEquippedStageOutdoor,
    manualRainUmbrellaCleared,
  ]);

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
    }
    prevEquippedTitleSigRef.current = equippedTitleSig;
  }, [equippedTitleSig]);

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
          : bodySpec?.gender || skinProfile?.gender || user?.gender || 'male';
    return raw === 'female' ? 'female' : 'male';
  }, [bridgedAvatar, bodySpec, skinProfile, user]);

  const hasGenderMismatchedUnderwear = Boolean(
    (slots.underwear && !doesUnderwearMatchGender(slots.underwear, activeProfileGender)) ||
      (slots.underwear_top && !doesUnderwearMatchGender(slots.underwear_top, activeProfileGender))
  );

  useEffect(() => {
    if (!hasGenderMismatchedUnderwear) return undefined;
    const timer = window.setTimeout(() => {
      setSlots((prev) => {
        const dropBottom =
          Boolean(prev.underwear) && !doesUnderwearMatchGender(prev.underwear, activeProfileGender);
        const dropTop =
          Boolean(prev.underwear_top) &&
          !doesUnderwearMatchGender(prev.underwear_top, activeProfileGender);
        if (!dropBottom && !dropTop) return prev;
        return {
          ...prev,
          ...(dropBottom ? { underwear: null } : {}),
          ...(dropTop ? { underwear_top: null } : {}),
        };
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [hasGenderMismatchedUnderwear, activeProfileGender]);

  const rawSlotGarmentCount = useMemo(
    () =>
      drawerGarmentPool.filter((g) => {
        if (!isWearableStudioGarment(g) || !doesGarmentMatchSubSlot(g, activeSlotKey)) {
          return false;
        }
        if (
          (activeSlotKey === 'underwear' || activeSlotKey === 'underwear_top') &&
          !doesUnderwearMatchGender(g, activeProfileGender)
        ) {
          return false;
        }
        return true;
      }).length,
    [drawerGarmentPool, activeSlotKey, activeProfileGender]
  );

  const slotGarments = useMemo(() => {
    const q = searchQuery.trim();
    const isUnderwearTab = activeSlotKey === 'underwear' || activeSlotKey === 'underwear_top';
    const filtered = drawerGarmentPool.filter((g) => {
      if (!isWearableStudioGarment(g)) return false;
      if (!doesGarmentMatchSubSlot(g, activeSlotKey)) return false;
      if (isUnderwearTab && !doesUnderwearMatchGender(g, activeProfileGender)) {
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
    activeProfileGender,
    occasionFilter,
    seasonFilter,
    searchQuery,
    lang,
    slots,
  ]);

  const equippedItems = useMemo(() => {
    return ALL_EQUIPPABLE_SLOT_KEYS.map((k) => slots[k]).filter(Boolean);
  }, [slots]);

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
      gender: activeProfileGender,
    });
  }, [slots.underwear, slots.underwear_top, slots.onepiece, slots.bottom, slots.top, activeProfileGender]);

  const findPreferredHipHopUnderwear = useCallback(
    (catalog = garments) => {
      const list = (Array.isArray(catalog) ? catalog : []).filter((g) =>
        doesUnderwearMatchGender(g, activeProfileGender)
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
    [garments, activeProfileGender]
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

  const recommendations = useMemo(
    () =>
      curateStyledRecommendations({
        rawRecs: weatherPayload?.recommendations,
        garments,
        weather,
        lookStyleConfig,
        allowOutdoorUmbrella: isEquippedStageOutdoor,
        isPremium: effectivePremiumAccess,
        closetOwner: activeCloset || 'sample',
        personalColorKey: skinProfile?.personalColor || 'autumn_warm',
        tpoCategory: selectedPlace?.tpoCategory || 'daily',
        gender: isDemoShowcaseAccount ? null : effectiveGender,
      }),
    [
      weatherPayload,
      garments,
      weather,
      lookStyleConfig,
      isEquippedStageOutdoor,
      effectivePremiumAccess,
      activeCloset,
      skinProfile?.personalColor,
      selectedPlace?.tpoCategory,
      isDemoShowcaseAccount,
      effectiveGender,
    ]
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
    if (!activeVariantObj || garments.length === 0) return new Set();
    const rawMapped = mapWeatherRecToSlots(activeVariantObj, garments, weather, {
      allowOutdoorUmbrella: isEquippedStageOutdoor,
    });
    const filtered = applyStylingDensityFilter(rawMapped, stylingPref, weather);
    return new Set(
      Object.values(filtered)
        .filter(Boolean)
        .map((g) => Number(g.id))
        .filter((n) => Number.isFinite(n) && n > 0)
    );
  }, [activeVariantObj, garments, weather, isEquippedStageOutdoor, stylingPref]);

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
        slots,
        weather,
        activeLookIdx,
        activeVariantIdx,
        lookStyleConfig,
        outfitTitle,
        lang,
        isActiveVariantCustomEdited,
        originalVariantItemIds,
      }),
    [
      explanationPopupOpen,
      effectiveActiveRec,
      activeVariantObj,
      slots,
      weather,
      activeLookIdx,
      activeVariantIdx,
      lookStyleConfig,
      outfitTitle,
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

  const handleSelectCity = (nextCity) => {
    scenarioSnapshotsRef.current = {};
    userModifiedSlotsRef.current = false;
    forceAutoApplyWeatherRef.current = true;
    setManualRainUmbrellaCleared(false);
    activeRecIdRef.current = null;
    setActiveRecId(null);
    setSelectedPlace(null);
    saveStoredSelectedPlace(null);
    setCityKey(nextCity);
    triggerHaptic('selection');
  };

  const runDestinationPlaceSearch = (rawInput, onlyStreetView = streetViewOnlySearch) => {
    setPlaceSearchError('');
    if (placeSearchTimerRef.current) {
      clearTimeout(placeSearchTimerRef.current);
    }
    const trimmed = String(rawInput || '').trim();
    if (trimmed.length < 2) {
      placeSearchSeqRef.current += 1;
      setPlaceSuggestions([]);
      setPlaceSearchFilteredOutCount(0);
      setPlaceSearching(false);
      return;
    }
    const reqSeq = ++placeSearchSeqRef.current;
    setPlaceSearching(true);
    placeSearchTimerRef.current = setTimeout(async () => {
      try {
        if (onlyStreetView) {
          const candidates = await searchDestinationPlacesWithLocation({
            input: trimmed,
            lang,
            lat: gpsCoords?.lat,
            lng: gpsCoords?.lon,
          });
          if (placeSearchSeqRef.current !== reqSeq) return;
          const verified = await filterPlacesByEyeLevelStreetView(candidates, {
            onlySupported: true,
          });
          if (placeSearchSeqRef.current !== reqSeq) return;
          setPlaceSuggestions(verified.places);
          setPlaceSearchFilteredOutCount(verified.filteredOutCount);
        } else {
          const list = await autocompleteDestinationPlaces({
            input: trimmed,
            sessionToken: placeSessionTokenRef.current,
            lang,
            lat: gpsCoords?.lat,
            lng: gpsCoords?.lon,
          });
          if (placeSearchSeqRef.current !== reqSeq) return;
          setPlaceSuggestions(list);
          setPlaceSearchFilteredOutCount(0);
        }
      } catch (err) {
        if (placeSearchSeqRef.current !== reqSeq) return;
        setPlaceSuggestions([]);
        setPlaceSearchFilteredOutCount(0);
        setPlaceSearchError(
          err?.message ||
            tx(lang, '장소 검색에 실패했습니다.', 'Failed to search places.')
        );
      } finally {
        if (placeSearchSeqRef.current === reqSeq) {
          setPlaceSearching(false);
        }
      }
    }, STUDIO_TIMING_MS.placeSearchDebounceMs);
  };

  const handlePlaceQueryChange = (rawInput) => {
    setPlaceQuery(rawInput);
    runDestinationPlaceSearch(rawInput, streetViewOnlySearch);
  };

  const handleToggleStreetViewOnlySearch = (nextOnly) => {
    triggerHaptic('selection');
    setStreetViewOnlySearch(nextOnly);
    if (placeQuery.trim().length >= 2) {
      runDestinationPlaceSearch(placeQuery, nextOnly);
    }
  };

  const applySelectedDestinationPlace = (nextPlace, { enableStreetViewBackdrop = false } = {}) => {
    scenarioSnapshotsRef.current = {};
    userModifiedSlotsRef.current = false;
    forceAutoApplyWeatherRef.current = true;
    setLiveSvUnavailableKey('');
    setLiveSvBillingError(false);
    setLiveSvCopyright(nextPlace.streetViewCopyright || null);
    setCustomBackdropSpot(null);
    setSelectedPlace(nextPlace);
    saveStoredSelectedPlace(nextPlace);
    setPlaceQuery('');
    setPlaceSuggestions([]);
    setPlaceSearchFilteredOutCount(0);
    setPlaceBackdropRefreshNonce((n) => n + 1);
    if (enableStreetViewBackdrop) {
      handleUpdatePlaceBackdropPref({ enabled: true, sourceMode: 'street_view' });
    }
    triggerHaptic('medium');
    showToast?.(
      tx(
        lang,
        `${nextPlace.name} (${nextPlace.tpoLabelKo}) 기준 날씨와 눈높이 배경을 불러옵니다.`,
        `Loading weather & eye-level backdrop for ${nextPlace.name} (${nextPlace.tpoLabelEn}).`
      )
    );
  };

  const handleSelectVerifiedStreetViewPlace = (candidate) => {
    if (!candidate?.placeId || typeof candidate.lat !== 'number' || typeof candidate.lng !== 'number') {
      return;
    }
    const tpo = inferTpoFromPlaceTypes(
      candidate.primaryType,
      candidate.types,
      candidate.mainText || candidate.fullText
    );
    applySelectedDestinationPlace(
      {
        placeId: candidate.placeId,
        name: candidate.mainText || candidate.fullText,
        formattedAddress: candidate.formattedAddress || candidate.secondaryText || '',
        lat: candidate.lat,
        lng: candidate.lng,
        primaryType: candidate.primaryType || '',
        streetViewPanoId: candidate.streetViewPanoId || null,
        streetViewLat:
          typeof candidate.streetViewLat === 'number' ? candidate.streetViewLat : candidate.lat,
        streetViewLng:
          typeof candidate.streetViewLng === 'number' ? candidate.streetViewLng : candidate.lng,
        streetViewCopyright: candidate.streetViewCopyright || '© Google',
        ...tpo,
      },
      { enableStreetViewBackdrop: true }
    );
  };

  const handlePickDestinationPlace = async (suggestion) => {
    if (!suggestion?.placeId || placePickingId) return;
    // Fast-path: candidates from eye-level Street View filtered search already carry verified coords & panoId
    if (typeof suggestion.lat === 'number' && typeof suggestion.lng === 'number') {
      handleSelectVerifiedStreetViewPlace(suggestion);
      return;
    }
    setPlacePickingId(suggestion.placeId);
    setPlaceSearchError('');
    try {
      const details = await fetchDestinationPlaceDetails({
        placeId: suggestion.placeId,
        sessionToken: placeSessionTokenRef.current,
        lang,
      });
      placeSessionTokenRef.current = createPlacesSessionToken();
      const tpo = inferTpoFromPlaceTypes(
        details.primaryType,
        details.types,
        details.name || suggestion.mainText
      );
      applySelectedDestinationPlace({
        placeId: details.placeId,
        name: details.name || suggestion.mainText,
        formattedAddress: details.formattedAddress || suggestion.secondaryText,
        lat: details.lat,
        lng: details.lng,
        primaryType: details.primaryType,
        ...tpo,
      });
    } catch (err) {
      setPlaceSearchError(
        err?.message ||
          tx(lang, '장소 좌표를 불러오지 못했습니다.', 'Could not load place details.')
      );
    } finally {
      setPlacePickingId(null);
    }
  };

  const handleClearSelectedPlace = () => {
    triggerHaptic('selection');
    scenarioSnapshotsRef.current = {};
    forceAutoApplyWeatherRef.current = true;
    setSelectedPlace(null);
    saveStoredSelectedPlace(null);
    setPlaceQuery('');
    setPlaceSuggestions([]);
    setPlaceSearchFilteredOutCount(0);
  };

  const handleSelectScenario = (nextScenario) => {
    if (!nextScenario || nextScenario === scenarioKey) return;
    if (Object.values(rawSlots).some(Boolean)) {
      scenarioSnapshotsRef.current[weatherSnapshotScopeKey] = {
        rawSlots,
        activeRecId,
        manualRainUmbrellaCleared,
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
      userModifiedSlotsRef.current = true;
      forceAutoApplyWeatherRef.current = false;
      setScenarioKey(nextScenario);
      triggerHaptic('selection');
      return;
    }

    userModifiedSlotsRef.current = false;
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
      const firstUmbrella = garments.find(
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

  const handleSelectDayTarget = (nextDayTarget) => {
    const normalized = nextDayTarget === 'tomorrow' ? 'tomorrow' : 'today';
    if (normalized === dayTarget) return;
    if (Object.values(rawSlots).some(Boolean)) {
      scenarioSnapshotsRef.current[weatherSnapshotScopeKey] = {
        rawSlots,
        activeRecId,
        manualRainUmbrellaCleared,
      };
    }
    scenarioSnapshotsRef.current = {
      ...scenarioSnapshotsRef.current,
    };
    userModifiedSlotsRef.current = false;
    forceAutoApplyWeatherRef.current = true;
    setManualRainUmbrellaCleared(false);
    activeRecIdRef.current = null;
    setActiveRecId(null);
    setDayTarget(normalized);
    triggerHaptic('selection');
  };

  const handleUseGpsLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      showToast?.(tx(lang, '위치 정보를 사용할 수 없습니다.', 'Geolocation is unavailable.'));
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(4));
        const lon = Number(pos.coords.longitude.toFixed(4));
        let geoJson = null;
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timeoutId = controller
          ? setTimeout(() => {
              controller.abort();
            }, STUDIO_TIMING_MS.reverseGeocodeTimeoutMs)
          : null;
        try {
          const resp = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&accept-language=ko`,
            controller ? { signal: controller.signal } : undefined
          );
          if (resp.ok) {
            geoJson = await resp.json();
          }
        } catch {
          // Fallback to closest city centroid if reverse geocoding times out or fails offline
        } finally {
          if (timeoutId) {
            clearTimeout(timeoutId);
          }
        }
        const resolvedLabel = formatKoreanDistrictLocation(geoJson, lat, lon, CITY_COORDS);
        setLocatingGps(false);
        setGpsCoords({
          lat,
          lon,
          label: resolvedLabel,
        });
        scenarioSnapshotsRef.current = {};
        userModifiedSlotsRef.current = false;
        forceAutoApplyWeatherRef.current = true;
        setManualRainUmbrellaCleared(false);
        activeRecIdRef.current = null;
        setActiveRecId(null);
        setCityKey('gps');
        setScenarioKey('live');
      },
      () => {
        setLocatingGps(false);
        showToast?.(tx(lang, '위치 권한을 확인해 주세요.', 'Please check location permissions.'));
      },
      { timeout: STUDIO_TIMING_MS.geolocationTimeoutMs }
    );
  };

  const syncAutoOutfitTitleForRec = useCallback(
    (rec, variantObj, nextSlots, styleKey) => {
      if (hasCustomOutfitTitleRef.current) return;
      const directorTitle =
        lang === 'en'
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
    [lang, weather, scenarioKey, resolvedCityDisplayLabel, triggerGoldAutoOutfitTitle]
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
      setUserEditedFromRec(false);
      setManualRainUmbrellaCleared(false);
      activeRecIdRef.current = rec.id;
      setActiveRecId(rec.id);
      setLastAppliedLookIdx(recIndex);
      setSelectedVariantByLook((prev) => {
        const next = { ...prev, [recIndex]: targetVarIdx };
        selectedVariantByLookRef.current = next;
        return next;
      });
      setHasExplicitSlotState(true);
      const rawMapped = mapWeatherRecToSlots(targetVariant, garments, weather, {
        allowOutdoorUmbrella: isEquippedStageOutdoor,
      });
      const mapped = applyStylingDensityFilter(rawMapped, stylingPrefRef.current, weather);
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
      weather,
      isEquippedStageOutdoor,
      lookStyleConfig.look1Style,
      lookStyleConfig.look2Style,
      applySaggingPolicyForStyle,
      syncAutoOutfitTitleForRec,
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
      const rawMapped = mapWeatherRecToSlots(activeVar, garments, weather, {
        allowOutdoorUmbrella: isEquippedStageOutdoor,
      });
      const filtered = applyStylingDensityFilter(rawMapped, nextPref, weather);
      const resolvedStyleKey =
        activeRecommendation.styleKey ||
        activeRecommendation.presetKey ||
        (recIndex === 1 ? lookStyleConfig.look2Style : lookStyleConfig.look1Style);
      setSlots(applySaggingPolicyForStyle(resolvedStyleKey, filtered));
    } else {
      setSlots((prev) => applyStylingDensityFilter(prev, nextPref, weather));
    }
  };

  const handleToggleUvAccessorySlot = (slotKey, garment, isEquipped) => {
    if (!slotKey || !garment) return;
    userModifiedSlotsRef.current = true;
    setUserEditedFromRec(true);
    setHasExplicitSlotState(true);
    setSlots((prev) => ({
      ...prev,
      [slotKey]: isEquipped ? null : garment,
    }));
    showToast?.(
      isEquipped
        ? tx(lang, `${garment.name} 착용을 해제했어요.`, `Removed ${garment.name}.`)
        : tx(lang, `자외선 대비 ${garment.name}을(를) 착용했어요.`, `Equipped ${garment.name} for UV protection.`)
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

    const nextRecs = curateStyledRecommendations({
      rawRecs: weatherPayload?.recommendations,
      garments,
      weather,
      lookStyleConfig: nextConfig,
      allowOutdoorUmbrella: isEquippedStageOutdoor,
      isPremium: effectivePremiumAccess,
      closetOwner: activeCloset || 'sample',
      personalColorKey: skinProfile?.personalColor || 'autumn_warm',
      tpoCategory: selectedPlace?.tpoCategory || 'daily',
      gender: isDemoShowcaseAccount ? null : effectiveGender,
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
      setUserEditedFromRec(false);
      setManualRainUmbrellaCleared(false);
      activeRecIdRef.current = targetRec.id;
      setActiveRecId(targetRec.id);
      setLastAppliedLookIdx(lookIndex);
      setHasExplicitSlotState(true);
      const rawMapped = mapWeatherRecToSlots(targetRec, garments, weather, {
        allowOutdoorUmbrella: isEquippedStageOutdoor,
      });
      const mapped = applyStylingDensityFilter(rawMapped, stylingPrefRef.current, weather);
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
      gender: effectiveGender,
      presetKey: preset.key,
    });
    patchAvatarSpec({
      appearance: {
        skinToneHex: preset.skinToneHex,
        personalColor: preset.personalColor,
      },
    });
  };

  const handleLogTomorrowCalendar = async () => {
    if (equippedItems.length === 0) return;
    setLoggingTomorrow(true);
    try {
      const targetDate =
        weather?.date ||
        (dayTarget === 'tomorrow'
          ? new Date(Date.now() + 86400000).toISOString().slice(0, 10)
          : new Date().toISOString().slice(0, 10));
      const labelTitle =
        localizeOutfitTitle(activeRecommendation?.title, lang) ||
        tx(
          lang,
          dayTarget === 'tomorrow'
            ? `${weather?.cityName || '서울'} 내일 코디`
            : `${weather?.cityName || '서울'} 오늘 코디`,
          dayTarget === 'tomorrow' ? 'Tomorrow Weather Look' : 'Today Weather Look'
        );
      await apiFetch('/calendar', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: activeCloset || 'sample',
          worn_date: targetDate,
          outfit_id: null,
          item_ids: equippedItems.map((g) => g.id),
          status: 'planned',
          note: `${labelTitle} (${weather?.tempMin ?? 9}°/${weather?.tempMax ?? 17}°)`,
        }),
      });
      triggerHaptic('medium');
      onClosetUpdated?.();
      showToast?.(
        tx(
          lang,
          dayTarget === 'tomorrow' ? '내일 캘린더에 추가됨' : '오늘 캘린더에 추가됨',
          dayTarget === 'tomorrow' ? 'Added to tomorrow calendar' : 'Added to today calendar'
        )
      );
    } catch (err) {
      showToast?.(
        localizeApiMessage(err?.message, lang) || tx(lang, '기록 실패', 'Failed to log outfit')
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
    setUserEditedFromRec(true);
    markTodayOutfitGenerated();
    setActiveRecId(null);
    setHasExplicitSlotState(true);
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
    setUserEditedFromRec(true);
    setActiveRecId(null);
    setHasExplicitSlotState(true);
    if (slotKey === 'acc_umbrella') {
      autoEquippedUmbrellaIdRef.current = null;
      setManualRainUmbrellaCleared(true);
    }
    triggerHaptic('selection');
    setSlots({ ...slots, [slotKey]: null });
  };

  const handleSaveOutfit = async (e) => {
    e?.preventDefault?.();
    if (!guardUserPermission(user, 'btn:outfits:save')) return;
    const ownedEquipped = equippedItems.filter((g) => Number(g.id) > 0);
    if (ownedEquipped.length === 0) return;
    setSavingOutfit(true);
    try {
      const title =
        outfitTitle.trim() ||
        localizeOutfitTitle(activeRecommendation?.title, lang) ||
        ownedEquipped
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
          item_ids: ownedEquipped.map((g) => g.id),
        }),
      });

      const targetDate =
        weather?.date && /^\d{4}-\d{2}-\d{2}$/.test(String(weather.date))
          ? String(weather.date)
          : dayTarget === 'tomorrow'
            ? getLocalDateKey(new Date(Date.now() + 86400000))
            : getLocalDateKey(new Date());

      await apiFetch('/calendar', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: activeCloset || 'sample',
          worn_date: targetDate,
          outfit_id: savedOutfitRes?.id ?? null,
          item_ids: ownedEquipped.map((g) => g.id),
          weather_summary: weather?.condition || SHORT_SCENARIO_LABELS[scenarioKey]?.ko || '예보',
          temp_c:
            typeof weather?.avgTemp === 'number' && Number.isFinite(weather.avgTemp)
              ? Math.round(weather.avgTemp)
              : null,
          status: dayTarget === 'tomorrow' ? 'planned' : 'worn',
          note: title,
        }),
      });

      markTodayOutfitGenerated();
      trackProductEvent('outfit_saved', {
        itemCount: ownedEquipped.length,
        dayTarget,
      });
      hasCustomOutfitTitleRef.current = false;
      setOutfitTitle('');
      triggerHaptic('medium');
      await reloadOutfits();
      onClosetUpdated?.();

      const [, mPart, dPart] = targetDate.split('-');
      setCalendarSavedModal({
        dateStr: targetDate,
        monthNum: Number(mPart) || new Date().getMonth() + 1,
        dayNum: Number(dPart) || new Date().getDate(),
        title,
      });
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
    const ownedEquipped = equippedItems.filter((g) => Number(g.id) > 0);
    if (ownedEquipped.length === 0 || loggingWornToday) return;
    setLoggingWornToday(true);
    try {
      const todayKey = getLocalDateKey(new Date());
      const title =
        outfitTitle.trim() ||
        localizeOutfitTitle(activeRecommendation?.title, lang) ||
        ownedEquipped
          .slice(0, 2)
          .map((g) => resolveGarmentDisplayName(g, lang))
          .join(' · ');
      await apiFetch('/calendar', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: activeCloset || 'sample',
          worn_date: todayKey,
          outfit_id: null,
          item_ids: ownedEquipped.map((g) => g.id),
          weather_summary: weather?.condition || SHORT_SCENARIO_LABELS[scenarioKey]?.ko || '맑음',
          temp_c:
            typeof weather?.avgTemp === 'number' && Number.isFinite(weather.avgTemp)
              ? Math.round(weather.avgTemp)
              : null,
          status: 'worn',
          note: title,
        }),
      });
      markTodayOutfitGenerated();
      trackProductEvent('wear_logged', {
        source: 'studio_quick',
        itemCount: ownedEquipped.length,
      });
      triggerHaptic('medium');
      onClosetUpdated?.();
      showToast?.(
        tx(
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
    setUserEditedFromRec(true);
    setActiveRecId(null);
    setHasExplicitSlotState(true);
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
      setUserEditedFromRec(true);
      setActiveRecId(null);
      setHasExplicitSlotState(true);
      setManualRainUmbrellaCleared(!restored.nextSlots.acc_umbrella);
      triggerHaptic('selection');
      setSlots(restored.nextSlots);
      return true;
    },
    [garments]
  );

  const handleDeleteSavedOutfit = async (outfitId) => {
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

  const handleOpenStoreFromHeader = () => {
    if (!guardUserPermission(user, 'btn:outfits:store')) return;
    triggerHaptic('selection');
    setStoreOpen(true);
  };

  const handleOpenStoreFromBgPicker = () => {
    if (!guardUserPermission(user, 'btn:outfits:store')) return;
    setStoreOpen(true);
  };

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

  const handleRefreshPlaceBackdrop = () => {
    setLiveSvUnavailableKey('');
    setLiveSvBillingError(false);
    setPlaceBackdropRefreshNonce((n) => n + 1);
  };

  const handleSwapExplanationGarment = (slotKey, replacement) => {
    if (!replacement) return;
    const wearableOwned = garments.filter((g) => isWearableStudioGarment(g));
    const precheck = applyStudioSlotSwap({}, slotKey, Number(replacement.id), wearableOwned);
    if (!precheck.ok || !precheck.swappedGarment) return;
    const ownedMatch = precheck.swappedGarment;
    userModifiedSlotsRef.current = true;
    setUserEditedFromRec(true);
    setHasExplicitSlotState(true);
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
        `${ownedMatch.name}(으)로 바로 교체했어요.`,
        `Swapped to ${ownedMatch.name_en || ownedMatch.name}.`
      )
    );
  };

  const showFreeDrawBubble =
    freeDailyDrawAvailable &&
    garments.length > 0 &&
    user?.onboarding?.status !== 'not_started' &&
    user?.onboarding?.status !== 'in_progress' &&
    user?.onboarding?.status !== 'deferred';

  const resolvedOotdTitle =
    outfitTitle.trim() ||
    localizeOutfitTitle(activeRecommendation?.title, lang) ||
    tx(lang, '오늘의 코디', 'Today Look');

  const resolvedOotdWeatherLabel = weather?.condition
    ? `${weather.condition}${typeof weather?.avgTemp === 'number' && Number.isFinite(weather.avgTemp) ? ` ${Math.round(weather.avgTemp)}°C` : ''}`
    : '';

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

  return (
    <section className="hig-screen-container hig-outfits-screen" aria-label="Outfits">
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
          <Studio25DCanvas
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
              if (!hasCustomOutfitTitleRef.current) {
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
            onUpdatePlaceBackdropBlur={(blurPx) => handleUpdatePlaceBackdropPref({ blurPx })}
            placeMapAdjusterOpen={mapAdjusterOpen}
            onTogglePlaceMapAdjuster={() => {
              if (mapAdjusterOpen) {
                setMapAdjusterOpen(false);
                return;
              }
              if (onRequestPremiumFeature) {
                onRequestPremiumFeature('place_backdrop', () => setMapAdjusterOpen(true));
                return;
              }
              setMapAdjusterOpen(true);
            }}
            onClosePlaceMapAdjuster={() => setMapAdjusterOpen(false)}
            onSelectPlaceMapSpot={handleSelectPlaceMapSpot}
            onChangePlaceBackdropHeading={handleChangePlaceBackdropHeading}
            onResetPlaceMapSpot={handleResetPlaceMapSpot}
            onOpenBackgroundPicker={() => {
              if (!guardUserPermission(user, 'btn:outfits:stage_bg')) return;
              if (onRequestPremiumFeature) {
                onRequestPremiumFeature('place_backdrop', () => setBgPickerOpen(true));
                return;
              }
              setBgPickerOpen(true);
            }}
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
              title: outfitTitle,
              onTitleChange: (val) => {
                hasCustomOutfitTitleRef.current = val.trim().length > 0;
                setIsGoldTitleWriting(false);
                setOutfitTitle(val);
              },
              onClearTitle: () => {
                triggerHaptic('selection');
                hasCustomOutfitTitleRef.current = false;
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

          {/* Non-intrusive UV Smart Accessory 1-Tap Suggestion Card */}
          <StudioUvSuggestionCard
            weather={weather}
            garments={garments}
            slots={slots}
            onToggleAccessorySlot={handleToggleUvAccessorySlot}
            lang={lang}
          />
        </div>

        {/* Right Side (>= 600px): 42% Dark Smoked-Glass Wardrobe Drawer */}
        <StudioWardrobeDrawer
          {...sharedWardrobeDrawerProps}
          variant="desktop"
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
        headerTempBadge={
          typeof weather?.currentTemp === 'number' &&
          Number.isFinite(weather.currentTemp) &&
          scenarioKey === 'live' &&
          dayTarget !== 'tomorrow'
            ? `${Math.round(weather.currentTemp)}°C`
            : typeof weather?.avgTemp === 'number' && Number.isFinite(weather.avgTemp)
              ? `${Math.round(weather.avgTemp)}°C`
              : null
        }
        headerIcon={<StudioWeatherCondIcon weather={weather} scenarioKey={scenarioKey} size={17} />}
      >
        <StudioWeatherIslandContent
          lang={lang}
          weather={weather}
          weatherSurfaceState={weatherSurfaceState}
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
        onCloseBgPicker={() => setBgPickerOpen(false)}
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
        defaultLightingIntensity={
          isDemoShowcaseAccount ? DEMO_CYBERPUNK_LIGHTING_INTENSITY : DEFAULT_LIGHTING_INTENSITY
        }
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
      />

      {/* In-App Stage Background Store & Tiered Gacha Modal (lazy-loaded on first open) */}
      <LazyStoreModalHost
        open={storeOpen}
        onClose={() => setStoreOpen(false)}
        lang={lang}
        economyState={economyState}
        onPerformDraw={handlePerformStoreDraw}
        onPerformMultiDraw={handlePerformStoreMultiDraw}
        onConsumePrism={handleConsumeGuaranteedPrism}
        onSelectBackground={handleSelectStageBackground}
        onGoCalendar={() => onNavigateTab?.('calendar')}
      />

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

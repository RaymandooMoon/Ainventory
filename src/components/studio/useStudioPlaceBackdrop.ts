import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StreetViewMapSelectionPayload } from '../StageStreetViewMapSheet.tsx';
import {
  buildPlacePhotoProxyUrl,
  buildStreetViewProxyUrl,
  fetchPlaceBackdropBundle,
  peekCachedPlaceBackdropBundle,
  preloadBackdropImage,
} from '../../services/mapsClientService.ts';
import type { PlaceBackdropBundleResponse } from '../../services/mapsClientService.ts';
import {
  EMPTY_PLACE_BACKDROP_DATA,
  STREET_VIEW_HEADING_OPTIONS,
  getStoredPlaceBackdropPref,
  resolveActivePlaceBackdropVisual,
  saveStoredPlaceBackdropPref,
} from '../../services/placeBackdropStore.ts';
import type {
  ActivePlaceBackdropVisual,
  PlaceBackdropDataState,
  PlaceBackdropPhotoItem,
  PlaceBackdropPreference,
} from '../../services/placeBackdropStore.ts';
import type { StreetViewPanoQuality } from '../../services/streetViewProbeService.ts';
import { inferTpoFromPlaceTypes } from '../../services/stylingPreferenceStore.ts';
import type { SelectedTpoPlace } from '../../services/stylingPreferenceStore.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import {
  PLACE_PHOTO_PROXY_MAX_HEIGHT,
  PLACE_PHOTO_PROXY_MAX_WIDTH,
  STREET_VIEW_PORTRAIT_PITCH,
} from '../../utils/placeBackdropOptics.ts';
import { STUDIO_TIMING_MS } from './outfitStudioConstants.ts';

const DEFAULT_STUDIO_FALLBACK_LAT = 37.5636;
const DEFAULT_STUDIO_FALLBACK_LNG = 126.9826;

export interface PlaceBackdropWeatherInput {
  readonly latitude?: number | null;
  readonly longitude?: number | null;
  readonly cityName?: string | null;
}

export interface ResolvedPlaceBackdropTarget {
  readonly placeId: string;
  readonly lat: number | null;
  readonly lng: number | null;
  readonly query: string;
  readonly targetKey: string;
}

export interface CustomBackdropSpotState {
  readonly targetKey: string;
  readonly lat: number;
  readonly lng: number;
  readonly panoId: string;
  readonly copyright: string;
  readonly panoQuality: StreetViewPanoQuality;
}

export interface LiveStreetViewStatusPayload {
  readonly available: boolean;
  readonly copyright: string | null;
  readonly authFailed?: boolean;
  readonly billingError?: boolean;
}

export interface VerifiedStreetViewCandidateInput {
  readonly placeId?: string | null;
  readonly mainText?: string | null;
  readonly fullText?: string | null;
  readonly formattedAddress?: string | null;
  readonly secondaryText?: string | null;
  readonly lat?: number | null;
  readonly lng?: number | null;
  readonly primaryType?: string | null;
  readonly types?: readonly string[] | null;
  readonly streetViewPanoId?: string | null;
  readonly streetViewLat?: number | null;
  readonly streetViewLng?: number | null;
  readonly streetViewCopyright?: string | null;
}

export interface StudioActivePlaceBackdropCore extends ActivePlaceBackdropVisual {
  readonly initialLat?: number;
  readonly initialLng?: number;
  readonly hasCustomSpot?: boolean;
  readonly panoQuality?: StreetViewPanoQuality | null;
  readonly streetViewPanoId?: string | null;
}

export interface StudioActivePlaceBackdrop extends StudioActivePlaceBackdropCore {
  readonly onLiveStatusChange?: (status: LiveStreetViewStatusPayload) => void;
  readonly onImageError?: () => void;
}

export interface UseStudioPlaceBackdropOptions {
  readonly selectedPlace: SelectedTpoPlace | null;
  readonly weather: PlaceBackdropWeatherInput | null | undefined;
  readonly lang?: string;
  readonly showToast?: (message: string) => void;
  readonly onRequestPremiumFeature?: (featureKey: string, onUnlocked: () => void) => void;
  readonly onCloseBgPicker?: () => void;
  readonly onDestinationPlaceSelected: (nextPlace: SelectedTpoPlace) => void;
}

export interface UseStudioPlaceBackdropResult {
  readonly placeBackdropPref: PlaceBackdropPreference;
  readonly placeBackdropData: PlaceBackdropDataState;
  readonly backdropTargetQuery: string;
  readonly activePlaceBackdrop: StudioActivePlaceBackdrop;
  readonly isLiveSvUnavailableForTarget: boolean;
  readonly liveSvBillingError: boolean;
  readonly mapAdjusterOpen: boolean;
  readonly handleUpdatePlaceBackdropPref: (patch: Partial<PlaceBackdropPreference>) => void;
  readonly handleUpdatePlaceBackdropBlur: (blurPx: number) => void;
  readonly handleSelectPlaceMapSpot: (spot: StreetViewMapSelectionPayload) => void;
  readonly handleResetPlaceMapSpot: () => void;
  readonly handleChangePlaceBackdropHeading: (nextHeading: number) => void;
  readonly handleOpenMapAdjusterFromPicker: () => void;
  readonly handleTogglePlaceMapAdjuster: () => void;
  readonly handleClosePlaceMapAdjuster: () => void;
  readonly handleRefreshPlaceBackdrop: () => void;
  readonly handleSelectVerifiedStreetViewPlace: (
    candidate: VerifiedStreetViewCandidateInput | Record<string, unknown>
  ) => void;
}

interface ComputeActiveBackdropParams {
  readonly pref: PlaceBackdropPreference;
  readonly data: PlaceBackdropDataState;
  readonly target: ResolvedPlaceBackdropTarget;
  readonly selectedPlace: SelectedTpoPlace | null | undefined;
  readonly weatherCityName?: string | null;
  readonly customSpot: CustomBackdropSpotState | null;
  readonly liveSvUnavailableKey: string;
  readonly liveSvBillingError: boolean;
  readonly liveSvCopyright: string | null;
  readonly failedBackdropUrls: ReadonlySet<string>;
  readonly buildPhotoUrl?: (photoName: string) => string;
  readonly buildStreetViewUrl?: (panoId: string, heading: number) => string;
}

interface CollectPreloadUrlsParams {
  readonly enabled: boolean;
  readonly activeBackdrop: Pick<
    StudioActivePlaceBackdropCore,
    'active' | 'imageUrl' | 'sourceMode' | 'streetViewPanoId' | 'streetViewHeading' | 'photoIndex'
  > | null;
  readonly photos: readonly PlaceBackdropPhotoItem[];
  readonly buildPhotoUrl?: (photoName: string) => string;
  readonly buildStreetViewUrl?: (panoId: string, heading: number) => string;
}

type BackdropStateStore = ReturnType<typeof usePlaceBackdropStates>;

function defaultBuildPlacePhotoUrl(photoName: string): string {
  return buildPlacePhotoProxyUrl(
    photoName,
    PLACE_PHOTO_PROXY_MAX_WIDTH,
    PLACE_PHOTO_PROXY_MAX_HEIGHT
  );
}

function defaultBuildStreetViewUrl(panoId: string, heading: number): string {
  return buildStreetViewProxyUrl(panoId, heading, STREET_VIEW_PORTRAIT_PITCH);
}

function toLoadedBackdropData(bundle: PlaceBackdropBundleResponse): PlaceBackdropDataState {
  return { ...bundle, loading: false, error: null, quotaExceeded: false };
}

export function resolvePlaceBackdropTarget(
  selectedPlace: SelectedTpoPlace | null | undefined,
  weather: PlaceBackdropWeatherInput | null | undefined
): ResolvedPlaceBackdropTarget {
  const placeId = selectedPlace?.placeId || '';
  const lat =
    selectedPlace && Number.isFinite(selectedPlace.lat)
      ? Number(selectedPlace.lat)
      : Number.isFinite(Number(weather?.latitude))
        ? Number(weather?.latitude)
        : null;
  const lng =
    selectedPlace && Number.isFinite(selectedPlace.lng)
      ? Number(selectedPlace.lng)
      : Number.isFinite(Number(weather?.longitude))
        ? Number(weather?.longitude)
        : null;
  const query = selectedPlace?.name || weather?.cityName || '';
  return { placeId, lat, lng, query, targetKey: `${placeId}|${lat ?? ''}|${lng ?? ''}|${query}` };
}

export function applyCustomSpotToBackdropData(
  baseData: PlaceBackdropDataState,
  customSpot: CustomBackdropSpotState | null
): PlaceBackdropDataState {
  if (!customSpot) return baseData;
  return {
    ...baseData,
    lat: customSpot.lat,
    lng: customSpot.lng,
    streetView: {
      available: true,
      panoId: customSpot.panoId,
      copyright: customSpot.copyright || '© Google',
      date: null,
      reportProblemLink: `https://cbks0.googleapis.com/cbk?output=report&panoid=${encodeURIComponent(
        customSpot.panoId
      )}&cb_client=api&cbp=1,0,,0,0`,
    },
  };
}

function resolveBackdropCoords(
  selectedPlace: SelectedTpoPlace | null | undefined,
  target: ResolvedPlaceBackdropTarget,
  activeCustomSpot: CustomBackdropSpotState | null
) {
  const initialLat =
    typeof selectedPlace?.streetViewLat === 'number' && Number.isFinite(selectedPlace.streetViewLat)
      ? selectedPlace.streetViewLat
      : target.lat ?? DEFAULT_STUDIO_FALLBACK_LAT;
  const initialLng =
    typeof selectedPlace?.streetViewLng === 'number' && Number.isFinite(selectedPlace.streetViewLng)
      ? selectedPlace.streetViewLng
      : target.lng ?? DEFAULT_STUDIO_FALLBACK_LNG;
  return {
    initialLat,
    initialLng,
    resolvedLat: activeCustomSpot ? activeCustomSpot.lat : initialLat,
    resolvedLng: activeCustomSpot ? activeCustomSpot.lng : initialLng,
  };
}

export function computeStudioActivePlaceBackdrop(
  p: ComputeActiveBackdropParams
): StudioActivePlaceBackdropCore {
  const spot = p.customSpot?.targetKey === p.target.targetKey ? p.customSpot : null;
  const svBlocked =
    Boolean(p.liveSvUnavailableKey && p.liveSvUnavailableKey === p.target.targetKey) ||
    p.liveSvBillingError;
  const coords = resolveBackdropCoords(p.selectedPlace, p.target, spot);
  const resolved = resolveActivePlaceBackdropVisual({
    pref: p.pref,
    data: applyCustomSpotToBackdropData(p.data, spot),
    fallbackLat: coords.resolvedLat,
    fallbackLng: coords.resolvedLng,
    fallbackPlaceName: p.target.query || p.selectedPlace?.name || p.weatherCityName || '',
    fallbackStreetViewPanoId: spot?.panoId || p.selectedPlace?.streetViewPanoId || null,
    fallbackStreetViewCopyright: spot?.copyright || p.selectedPlace?.streetViewCopyright || null,
    liveStreetViewUnavailable: svBlocked,
    buildPhotoUrl: p.buildPhotoUrl ?? defaultBuildPlacePhotoUrl,
    buildStreetViewUrl: p.buildStreetViewUrl ?? defaultBuildStreetViewUrl,
  });
  const broken = Boolean(resolved.imageUrl && p.failedBackdropUrls.has(resolved.imageUrl));
  if (!resolved.active || (!resolved.imageUrl && !resolved.liveMapMode) || broken) {
    return { ...resolved, active: false, imageUrl: null, liveMapMode: null };
  }
  return {
    ...resolved,
    lat: coords.resolvedLat,
    lng: coords.resolvedLng,
    initialLat: coords.initialLat,
    initialLng: coords.initialLng,
    hasCustomSpot: Boolean(spot),
    panoQuality: spot?.panoQuality || null,
    streetViewPanoId: spot?.panoId || p.data?.streetView?.panoId || p.selectedPlace?.streetViewPanoId || null,
    streetViewCopyright:
      spot?.copyright || p.liveSvCopyright || p.selectedPlace?.streetViewCopyright || resolved.streetViewCopyright,
  };
}

export function buildVerifiedDestinationTpoPlace(
  candidate: VerifiedStreetViewCandidateInput | Record<string, unknown> | null | undefined
): SelectedTpoPlace | null {
  if (!candidate || typeof candidate !== 'object') return null;
  const c = candidate as VerifiedStreetViewCandidateInput;
  if (!c.placeId || typeof c.lat !== 'number' || typeof c.lng !== 'number') return null;
  const placeName = c.mainText || c.fullText || '';
  const tpo = inferTpoFromPlaceTypes(
    c.primaryType,
    Array.isArray(c.types) ? [...c.types] : null,
    placeName
  );
  return {
    placeId: c.placeId,
    name: placeName,
    formattedAddress: c.formattedAddress || c.secondaryText || '',
    lat: c.lat,
    lng: c.lng,
    primaryType: c.primaryType || '',
    streetViewPanoId: c.streetViewPanoId || null,
    streetViewLat: typeof c.streetViewLat === 'number' ? c.streetViewLat : c.lat,
    streetViewLng: typeof c.streetViewLng === 'number' ? c.streetViewLng : c.lng,
    streetViewCopyright: c.streetViewCopyright || '© Google',
    ...tpo,
  };
}

export function collectBackdropPreloadUrls({
  enabled,
  activeBackdrop,
  photos,
  buildPhotoUrl = defaultBuildPlacePhotoUrl,
  buildStreetViewUrl = defaultBuildStreetViewUrl,
}: CollectPreloadUrlsParams): string[] {
  if (!enabled || !activeBackdrop?.active || !activeBackdrop.imageUrl) return [];
  if (activeBackdrop.sourceMode === 'street_view' && activeBackdrop.streetViewPanoId) {
    const currentHeading = activeBackdrop.streetViewHeading ?? 0;
    return STREET_VIEW_HEADING_OPTIONS.filter((opt) => opt.heading !== currentHeading).map((opt) =>
      buildStreetViewUrl(activeBackdrop.streetViewPanoId!, opt.heading)
    );
  }
  if (activeBackdrop.sourceMode === 'place_photo' && photos.length > 1) {
    const nextPhoto = photos[(activeBackdrop.photoIndex + 1) % photos.length];
    return nextPhoto?.photoName ? [buildPhotoUrl(nextPhoto.photoName)] : [];
  }
  return [];
}

export function formatPlaceBackdropLoadError(
  err: unknown,
  lang: string
): { readonly quotaExceeded: boolean; readonly error: string } {
  const isQuota = err instanceof Error && err.message === 'QUOTA_EXCEEDED';
  return {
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
  };
}

function buildPlaceBackdropErrorState(
  prev: PlaceBackdropDataState,
  err: unknown,
  lang: string
): PlaceBackdropDataState {
  const formatted = formatPlaceBackdropLoadError(err, lang);
  return {
    ...prev,
    photos: [],
    streetView: EMPTY_PLACE_BACKDROP_DATA.streetView,
    loading: false,
    quotaExceeded: formatted.quotaExceeded,
    error: formatted.error,
  };
}

type BundleLoadSetters = Pick<
  BackdropStateStore,
  'setPlaceBackdropPref' | 'setFailedBackdropUrls' | 'setPlaceBackdropData'
>;

async function runPlaceBackdropBundleLoad(
  store: BundleLoadSetters,
  target: ResolvedPlaceBackdropTarget,
  opts: { targetChanged: boolean; refreshNonce: number; lang: string; signal: AbortSignal; isCancelled: () => boolean }
): Promise<void> {
  if (opts.targetChanged) {
    store.setPlaceBackdropPref((prev) =>
      prev.selectedPhotoIndex === 0 ? prev : saveStoredPlaceBackdropPref({ ...prev, selectedPhotoIndex: 0 })
    );
    store.setFailedBackdropUrls(new Set());
  }
  const req = { placeId: target.placeId || null, lat: target.lat, lng: target.lng, query: target.query, lang: opts.lang };
  const cached = opts.refreshNonce === 0 ? peekCachedPlaceBackdropBundle(req) : null;
  if (cached) {
    store.setPlaceBackdropData(toLoadedBackdropData(cached));
    return;
  }
  await Promise.resolve();
  if (opts.isCancelled()) return;
  store.setPlaceBackdropData((prev) => ({ ...prev, loading: true, error: null, quotaExceeded: false }));
  try {
    const bundle = await fetchPlaceBackdropBundle({ ...req, signal: opts.signal, bypassCache: opts.refreshNonce > 0 });
    if (!opts.isCancelled()) store.setPlaceBackdropData(toLoadedBackdropData(bundle));
  } catch (err) {
    if (!opts.isCancelled()) {
      store.setPlaceBackdropData((prev) => buildPlaceBackdropErrorState(prev, err, opts.lang));
    }
  }
}

function usePlaceBackdropStates() {
  const [placeBackdropPref, setPlaceBackdropPref] = useState<PlaceBackdropPreference>(() =>
    getStoredPlaceBackdropPref()
  );
  const [placeBackdropData, setPlaceBackdropData] = useState<PlaceBackdropDataState>(EMPTY_PLACE_BACKDROP_DATA);
  const [placeBackdropRefreshNonce, setPlaceBackdropRefreshNonce] = useState(0);
  const [failedBackdropUrls, setFailedBackdropUrls] = useState<Set<string>>(() => new Set());
  const [liveSvUnavailableKey, setLiveSvUnavailableKey] = useState('');
  const [liveSvBillingError, setLiveSvBillingError] = useState(false);
  const [liveSvCopyright, setLiveSvCopyright] = useState<string | null>(null);
  const [mapAdjusterOpen, setMapAdjusterOpen] = useState(false);
  const [customBackdropSpot, setCustomBackdropSpot] = useState<CustomBackdropSpotState | null>(null);

  const handleUpdatePlaceBackdropPref = useCallback((patch: Partial<PlaceBackdropPreference>) => {
    setPlaceBackdropPref((prev) => saveStoredPlaceBackdropPref({ ...prev, ...patch }));
    if (patch.enabled === false) setMapAdjusterOpen(false);
  }, []);
  const handleUpdatePlaceBackdropBlur = useCallback(
    (blurPx: number) => handleUpdatePlaceBackdropPref({ blurPx }),
    [handleUpdatePlaceBackdropPref]
  );
  const handleRefreshPlaceBackdrop = useCallback(() => {
    setLiveSvUnavailableKey('');
    setLiveSvBillingError(false);
    setPlaceBackdropRefreshNonce((n) => n + 1);
  }, []);

  return {
    placeBackdropPref, setPlaceBackdropPref, placeBackdropData, setPlaceBackdropData,
    placeBackdropRefreshNonce, setPlaceBackdropRefreshNonce, failedBackdropUrls, setFailedBackdropUrls,
    liveSvUnavailableKey, setLiveSvUnavailableKey, liveSvBillingError, setLiveSvBillingError,
    liveSvCopyright, setLiveSvCopyright, mapAdjusterOpen, setMapAdjusterOpen,
    customBackdropSpot, setCustomBackdropSpot,
    handleUpdatePlaceBackdropPref, handleUpdatePlaceBackdropBlur, handleRefreshPlaceBackdrop,
  };
}

function usePlaceBackdropBundleEffect(
  store: BackdropStateStore,
  target: ResolvedPlaceBackdropTarget,
  lang: string
) {
  const prevTargetKeyRef = useRef('');
  const { placeId, lat, lng, query, targetKey } = target;
  const enabled = store.placeBackdropPref.enabled;
  const refreshNonce = store.placeBackdropRefreshNonce;
  const { setPlaceBackdropPref, setFailedBackdropUrls, setPlaceBackdropData } = store;

  useEffect(() => {
    if (!enabled || (!placeId && lat === null && !query)) return undefined;
    const targetChanged = prevTargetKeyRef.current !== '' && prevTargetKeyRef.current !== targetKey;
    prevTargetKeyRef.current = targetKey;
    const controller = new AbortController();
    let cancelled = false;
    void runPlaceBackdropBundleLoad(
      { setPlaceBackdropPref, setFailedBackdropUrls, setPlaceBackdropData },
      { placeId, lat, lng, query, targetKey },
      { targetChanged, refreshNonce, lang, signal: controller.signal, isCancelled: () => cancelled || controller.signal.aborted }
    );
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [enabled, targetKey, placeId, lat, lng, query, refreshNonce, lang, setPlaceBackdropPref, setFailedBackdropUrls, setPlaceBackdropData]);
}

function useLiveStreetViewStatusCallback(store: BackdropStateStore, targetKey: string) {
  const { setLiveSvBillingError, setLiveSvUnavailableKey, setLiveSvCopyright } = store;
  return useCallback(
    (status: LiveStreetViewStatusPayload) => {
      if (status?.billingError || status?.authFailed) {
        setLiveSvBillingError(true);
        setLiveSvUnavailableKey('');
        setLiveSvCopyright(null);
      } else if (!status?.available) {
        setLiveSvBillingError(false);
        setLiveSvUnavailableKey(targetKey);
        setLiveSvCopyright(null);
      } else {
        setLiveSvBillingError(false);
        setLiveSvUnavailableKey('');
        if (status.copyright) setLiveSvCopyright(status.copyright);
      }
    },
    [targetKey, setLiveSvBillingError, setLiveSvUnavailableKey, setLiveSvCopyright]
  );
}

function useActiveStudioPlaceBackdrop(
  store: BackdropStateStore,
  target: ResolvedPlaceBackdropTarget,
  selectedPlace: SelectedTpoPlace | null,
  weatherCityName: string
): StudioActivePlaceBackdrop {
  const { placeId, lat, lng, query, targetKey } = target;
  const handleLiveStatusChange = useLiveStreetViewStatusCallback(store, targetKey);
  const {
    placeBackdropPref, placeBackdropData, customBackdropSpot, liveSvUnavailableKey,
    liveSvBillingError, liveSvCopyright, failedBackdropUrls,
    setFailedBackdropUrls, handleUpdatePlaceBackdropPref,
  } = store;

  return useMemo(() => {
    const core = computeStudioActivePlaceBackdrop({
      pref: placeBackdropPref,
      data: placeBackdropData,
      target: { placeId, lat, lng, query, targetKey },
      selectedPlace,
      weatherCityName,
      customSpot: customBackdropSpot,
      liveSvUnavailableKey,
      liveSvBillingError,
      liveSvCopyright,
      failedBackdropUrls,
    });
    if (!core.active) return core;
    return {
      ...core,
      onLiveStatusChange: handleLiveStatusChange,
      onImageError: () => {
        if (!core.imageUrl) return;
        const brokenUrl = core.imageUrl;
        setFailedBackdropUrls((prev) => new Set(prev).add(brokenUrl));
        if (core.sourceMode === 'place_photo' && placeBackdropData.photos.length > 1 && core.photoIndex + 1 < placeBackdropData.photos.length) {
          handleUpdatePlaceBackdropPref({ selectedPhotoIndex: core.photoIndex + 1 });
        }
      },
    };
  }, [
    placeBackdropPref, placeBackdropData, placeId, lat, lng, query, targetKey,
    selectedPlace, weatherCityName, customBackdropSpot, liveSvUnavailableKey,
    liveSvBillingError, liveSvCopyright, failedBackdropUrls,
    handleLiveStatusChange, handleUpdatePlaceBackdropPref, setFailedBackdropUrls,
  ]);
}

function usePlaceBackdropSiblingPreloadEffect(
  enabled: boolean,
  activeBackdrop: StudioActivePlaceBackdrop,
  photos: readonly PlaceBackdropPhotoItem[]
) {
  const { active, imageUrl, sourceMode, streetViewPanoId, streetViewHeading, photoIndex } = activeBackdrop;
  useEffect(() => {
    if (!enabled || !active || !imageUrl) return undefined;
    const timer = window.setTimeout(() => {
      const urls = collectBackdropPreloadUrls({
        enabled,
        activeBackdrop: { active, imageUrl, sourceMode, streetViewPanoId, streetViewHeading, photoIndex },
        photos,
      });
      for (const url of urls) preloadBackdropImage(url);
    }, STUDIO_TIMING_MS.streetViewPreloadDelayMs);
    return () => window.clearTimeout(timer);
  }, [enabled, active, imageUrl, sourceMode, streetViewPanoId, streetViewHeading, photoIndex, photos]);
}

function usePlaceMapSpotActions(store: BackdropStateStore, targetKey: string) {
  const {
    handleUpdatePlaceBackdropPref, setCustomBackdropSpot,
    setLiveSvUnavailableKey, setLiveSvBillingError, setLiveSvCopyright,
  } = store;

  const handleSelectPlaceMapSpot = useCallback(
    (spot: StreetViewMapSelectionPayload) => {
      if (!spot?.panoId || !Number.isFinite(spot.lat) || !Number.isFinite(spot.lng)) return;
      setCustomBackdropSpot({
        targetKey,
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
    [targetKey, handleUpdatePlaceBackdropPref, setCustomBackdropSpot, setLiveSvUnavailableKey, setLiveSvBillingError, setLiveSvCopyright]
  );

  const handleResetPlaceMapSpot = useCallback(() => setCustomBackdropSpot(null), [setCustomBackdropSpot]);
  const handleChangePlaceBackdropHeading = useCallback(
    (nextHeading: number) => handleUpdatePlaceBackdropPref({ streetViewHeading: nextHeading }),
    [handleUpdatePlaceBackdropPref]
  );

  return { handleSelectPlaceMapSpot, handleResetPlaceMapSpot, handleChangePlaceBackdropHeading };
}

function usePlaceMapAdjusterVisibility(
  store: BackdropStateStore,
  onRequestPremiumFeature?: (featureKey: string, onUnlocked: () => void) => void,
  onCloseBgPicker?: () => void
) {
  const { mapAdjusterOpen, setMapAdjusterOpen, handleUpdatePlaceBackdropPref } = store;

  const handleOpenMapAdjusterFromPicker = useCallback(() => {
    onCloseBgPicker?.();
    handleUpdatePlaceBackdropPref({ enabled: true, sourceMode: 'street_view' });
    setMapAdjusterOpen(true);
  }, [onCloseBgPicker, handleUpdatePlaceBackdropPref, setMapAdjusterOpen]);

  const handleTogglePlaceMapAdjuster = useCallback(() => {
    if (mapAdjusterOpen) {
      setMapAdjusterOpen(false);
      return;
    }
    if (onRequestPremiumFeature) {
      onRequestPremiumFeature('place_backdrop', () => setMapAdjusterOpen(true));
      return;
    }
    setMapAdjusterOpen(true);
  }, [mapAdjusterOpen, onRequestPremiumFeature, setMapAdjusterOpen]);

  const handleClosePlaceMapAdjuster = useCallback(() => setMapAdjusterOpen(false), [setMapAdjusterOpen]);
  return { handleOpenMapAdjusterFromPicker, handleTogglePlaceMapAdjuster, handleClosePlaceMapAdjuster };
}

function useVerifiedPlaceSelection(
  store: BackdropStateStore,
  opts: Pick<UseStudioPlaceBackdropOptions, 'showToast' | 'onDestinationPlaceSelected'> & { readonly lang: string }
) {
  const {
    handleUpdatePlaceBackdropPref, setLiveSvUnavailableKey, setLiveSvBillingError,
    setLiveSvCopyright, setCustomBackdropSpot, setPlaceBackdropRefreshNonce,
  } = store;
  const { lang, showToast, onDestinationPlaceSelected } = opts;

  return useCallback(
    (candidate: VerifiedStreetViewCandidateInput | Record<string, unknown>) => {
      const nextPlace = buildVerifiedDestinationTpoPlace(candidate);
      if (!nextPlace) return;
      setLiveSvUnavailableKey('');
      setLiveSvBillingError(false);
      setLiveSvCopyright(nextPlace.streetViewCopyright || null);
      setCustomBackdropSpot(null);
      onDestinationPlaceSelected(nextPlace);
      setPlaceBackdropRefreshNonce((n) => n + 1);
      handleUpdatePlaceBackdropPref({ enabled: true, sourceMode: 'street_view' });
      triggerHaptic('medium');
      showToast?.(
        tx(
          lang,
          `${nextPlace.name} (${nextPlace.tpoLabelKo}) 기준 날씨와 눈높이 배경을 불러옵니다.`,
          `Loading weather & eye-level backdrop for ${nextPlace.name} (${nextPlace.tpoLabelEn}).`
        )
      );
    },
    [lang, showToast, onDestinationPlaceSelected, handleUpdatePlaceBackdropPref, setLiveSvUnavailableKey, setLiveSvBillingError, setLiveSvCopyright, setCustomBackdropSpot, setPlaceBackdropRefreshNonce]
  );
}

export function useStudioPlaceBackdrop({
  selectedPlace,
  weather,
  lang = 'ko',
  showToast,
  onRequestPremiumFeature,
  onCloseBgPicker,
  onDestinationPlaceSelected,
}: UseStudioPlaceBackdropOptions): UseStudioPlaceBackdropResult {
  const store = usePlaceBackdropStates();
  const target = resolvePlaceBackdropTarget(selectedPlace, weather);
  const weatherCityName = weather?.cityName ?? '';

  usePlaceBackdropBundleEffect(store, target, lang);
  const activePlaceBackdrop = useActiveStudioPlaceBackdrop(store, target, selectedPlace, weatherCityName);
  usePlaceBackdropSiblingPreloadEffect(
    store.placeBackdropPref.enabled,
    activePlaceBackdrop,
    store.placeBackdropData.photos
  );
  const spotActions = usePlaceMapSpotActions(store, target.targetKey);
  const adjusterActions = usePlaceMapAdjusterVisibility(store, onRequestPremiumFeature, onCloseBgPicker);
  const handleSelectVerifiedStreetViewPlace = useVerifiedPlaceSelection(store, {
    lang,
    showToast,
    onDestinationPlaceSelected,
  });

  return {
    placeBackdropPref: store.placeBackdropPref,
    placeBackdropData: store.placeBackdropData,
    backdropTargetQuery: target.query,
    activePlaceBackdrop,
    isLiveSvUnavailableForTarget: Boolean(
      store.liveSvUnavailableKey && store.liveSvUnavailableKey === target.targetKey
    ),
    liveSvBillingError: store.liveSvBillingError,
    mapAdjusterOpen: store.mapAdjusterOpen,
    handleUpdatePlaceBackdropPref: store.handleUpdatePlaceBackdropPref,
    handleUpdatePlaceBackdropBlur: store.handleUpdatePlaceBackdropBlur,
    handleRefreshPlaceBackdrop: store.handleRefreshPlaceBackdrop,
    handleSelectVerifiedStreetViewPlace,
    ...spotActions,
    ...adjusterActions,
  };
}

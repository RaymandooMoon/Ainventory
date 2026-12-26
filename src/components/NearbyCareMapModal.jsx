import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider, AdvancedMarker, Map as GoogleMap, Pin, useMap } from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  ExternalLink,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  RefreshCw,
  Star,
} from 'lucide-react';
import {
  fetchGoogleMapsBrowserKey,
  fetchNearbyCareShops,
} from '../services/mapsClientService.ts';
import { getStoredSelectedPlace } from '../services/stylingPreferenceStore.ts';
import { isSampleDemoMode, isSiteDemoUser } from '../utils/api.ts';
import {
  formatDistanceMeters,
  inferDefaultCareServiceType,
  resolveNearbyCareErrorMessage,
} from '../utils/garmentCareEngine.ts';
import { localizeGarmentName, tx } from '../utils/i18n.ts';
import { triggerHaptic } from '../utils/nativeBridge.ts';
import { ResponsiveSheetModal } from './common/AppUI.jsx';

function SyncMapCenter({ center: { lat, lng } }) {
  const map = useMap();
  useEffect(() => {
    map?.panTo({ lat, lng });
  }, [map, lat, lng]);
  return null;
}

const DEFAULT_SEOUL_CENTER = { lat: 37.5665, lng: 126.978 };

// 주변 검색 요청은 대략적인 위치만 쓰도록 위도와 경도를 소수 둘째 자리로 반올림한다.
function roundApproxCoord(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return num;
  return Number(num.toFixed(2)) + 0;
}
const GOOGLE_MAPS_MAP_ID =
  typeof import.meta.env.VITE_GOOGLE_MAPS_MAP_ID === 'string' &&
  import.meta.env.VITE_GOOGLE_MAPS_MAP_ID.trim()
    ? import.meta.env.VITE_GOOGLE_MAPS_MAP_ID.trim()
    : undefined;

const CARE_SERVICE_TABS = [
  { key: 'dry_clean', ko: '드라이클리닝', en: 'Dry Cleaning' },
  { key: 'laundry', ko: '일반 세탁', en: 'Laundry' },
  { key: 'alteration', ko: '옷 수선', en: 'Alteration' },
  { key: 'leather_care', ko: '가죽·명품 케어', en: 'Leather Care' },
];

export default function NearbyCareMapModal({
  open,
  onClose,
  user = null,
  garment = null,
  initialServiceType = null,
  lang = 'ko',
}) {
  const isSampleAccount = user
    ? Boolean(user.isSampleDemo || isSiteDemoUser(user))
    : isSampleDemoMode();
  const authUserId = user?.id ?? null;
  const defaultService = useMemo(
    () => initialServiceType || inferDefaultCareServiceType(garment),
    [initialServiceType, garment]
  );

  const [serviceType, setServiceType] = useState(defaultService);
  const [mapsApiKey, setMapsApiKey] = useState(null);
  const [keyLoading, setKeyLoading] = useState(true);
  const [keyRetryCount, setKeyRetryCount] = useState(0);
  const [center, setCenter] = useState(() => {
    const storedPlace = getStoredSelectedPlace();
    if (storedPlace) return { lat: storedPlace.lat, lng: storedPlace.lng };
    return DEFAULT_SEOUL_CENTER;
  });
  const [customCenterLabel, setCustomCenterLabel] = useState(() => {
    const storedPlace = getStoredSelectedPlace();
    return storedPlace?.name || '';
  });
  const centerLabel = customCenterLabel || tx(lang, '서울 중심 기준', 'Seoul Center');
  const [locating, setLocating] = useState(false);
  const [shops, setShops] = useState([]);
  const [loadingShops, setLoadingShops] = useState(false);
  const [requestFailed, setRequestFailed] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [locationNotice, setLocationNotice] = useState('');
  const [selectedShopId, setSelectedShopId] = useState(null);

  const openRef = useRef(Boolean(open));
  const locationSeqRef = useRef(0);

  useEffect(() => {
    openRef.current = Boolean(open);
    if (!open) {
      locationSeqRef.current += 1;
      setLocating(false);
      return undefined;
    }
    setServiceType(defaultService);
    setLocationNotice('');
    return () => {
      openRef.current = false;
      locationSeqRef.current += 1;
    };
  }, [open, defaultService]);

  useEffect(() => {
    if (!open) return undefined;
    if (isSampleAccount) {
      setMapsApiKey(null);
      setKeyLoading(false);
      return undefined;
    }
    let cancelled = false;
    setKeyLoading(true);
    fetchGoogleMapsBrowserKey({ retry: keyRetryCount > 0 })
      .then((key) => {
        if (!cancelled) {
          setMapsApiKey(key);
          setKeyLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMapsApiKey(null);
          setKeyLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, authUserId, isSampleAccount, keyRetryCount]);

  const handleRetryMapKey = useCallback(() => {
    if (keyLoading) return;
    triggerHaptic('selection');
    setKeyRetryCount((prev) => prev + 1);
  }, [keyLoading]);

  const requestSeqRef = useRef(0);
  const loadShops = useCallback(
    async (coords, targetService) => {
      const seq = ++requestSeqRef.current;
      setLoadingShops(true);
      setRequestFailed(false);
      setErrorMsg('');
      try {
        const res = await fetchNearbyCareShops({
          lat: coords.lat,
          lng: coords.lng,
          serviceType: targetService,
          lang,
          radiusMeters: 3000,
        });
        if (seq !== requestSeqRef.current) return;
        setShops(res.shops || []);
        setSelectedShopId(res.shops?.[0]?.placeId || null);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setShops([]);
        setSelectedShopId(null);
        setRequestFailed(true);
        setErrorMsg(
          resolveNearbyCareErrorMessage({
            rawMessage: err?.message,
            isSampleAccount,
            lang,
          })
        );
      } finally {
        if (seq === requestSeqRef.current) setLoadingShops(false);
      }
    },
    [isSampleAccount, lang]
  );

  useEffect(() => {
    if (!open) return;
    if (isSampleAccount) {
      requestSeqRef.current += 1;
      setShops([]);
      setSelectedShopId(null);
      setLoadingShops(false);
      setRequestFailed(false);
      setErrorMsg('');
      return undefined;
    }
    void loadShops(center, serviceType);
    return () => {
      requestSeqRef.current += 1;
    };
  }, [open, isSampleAccount, center, serviceType, loadShops]);

  const handleUseCurrentLocation = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationNotice(
        tx(lang, '브라우저에서 현재 위치를 지원하지 않습니다.', 'Geolocation is not supported.')
      );
      return;
    }
    triggerHaptic('selection');
    const locSeq = ++locationSeqRef.current;
    const isActiveLocation = () => openRef.current && locationSeqRef.current === locSeq;
    setLocating(true);
    setLocationNotice('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!isActiveLocation()) return;
        const next = {
          lat: roundApproxCoord(pos.coords.latitude),
          lng: roundApproxCoord(pos.coords.longitude),
        };
        setCenter(next);
        setCustomCenterLabel(tx(lang, '현재 내 위치 기준', 'Near Current Location'));
        setLocating(false);
      },
      (err) => {
        if (!isActiveLocation()) return;
        setLocating(false);
        const code = Number(err?.code);
        if (code === 1) {
          setLocationNotice(
            tx(
              lang,
              '위치 권한이 꺼져 있어요. 기본 위치 기준으로 보여 드릴게요.',
              'Location permission is off. Showing results near the default area.'
            )
          );
          return;
        }
        if (code === 3) {
          setLocationNotice(
            tx(
              lang,
              '위치를 찾는 데 시간이 오래 걸렸어요. 잠시 후 다시 시도해 주세요.',
              'Finding your location took too long. Please try again in a moment.'
            )
          );
          return;
        }
        setLocationNotice(
          tx(
            lang,
            '현재 위치를 확인하지 못했어요. 기본 위치 기준으로 보여 드릴게요.',
            'Could not get your current location. Showing results near the default area.'
          )
        );
      },
      { enableHighAccuracy: false, timeout: 6000, maximumAge: 180000 }
    );
  }, [lang]);

  const activeShop = useMemo(
    () => shops.find((s) => s.placeId === selectedShopId) || shops[0] || null,
    [shops, selectedShopId]
  );

  const mapCenter = activeShop
    ? { lat: activeShop.lat, lng: activeShop.lng }
    : center;

  return (
    <ResponsiveSheetModal
      open={open}
      onClose={onClose}
      lang={lang}
      title={tx(lang, '주변 세탁 · 수선소 찾기', 'Nearby Laundry & Tailors')}
      subtitle={
        garment?.name
          ? `${localizeGarmentName(garment.name, lang)} · ${centerLabel}`
          : centerLabel
      }
      maxWidth={620}
    >
      <div className="space-y-4">
        {/* Service Filter Segmented Bar */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div
            className="flex items-center gap-1 p-1 rounded-xl bg-black/5 dark:bg-white/10 overflow-x-auto max-w-full"
            role="tablist"
            aria-label={tx(lang, '케어 서비스 선택', 'Select Care Service')}
          >
            {CARE_SERVICE_TABS.map((tab) => {
              const active = serviceType === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    triggerHaptic('selection');
                    setServiceType(tab.key);
                  }}
                  className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-950 shadow-sm'
                      : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
                  }`}
                >
                  {lang === 'en' ? tab.en : tab.ko}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleUseCurrentLocation}
            disabled={locating}
            className="min-h-[40px] px-3 py-1.5 rounded-xl border border-black/10 dark:border-white/15 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            {locating ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <LocateFixed size={14} />
            )}
            <span>{tx(lang, '내 위치', 'My Location')}</span>
          </button>
        </div>

        {/* 지도 영역: 요청 실패나 키 미설정 시 빈 검은 화면 대신 차분한 플레이스홀더를 표시합니다. */}
        <div
          className="relative w-full rounded-2xl overflow-hidden border border-black/10 dark:border-white/10"
          style={{
            height: 260,
            background: 'var(--bg-surface, #f5f5f7)',
          }}
        >
          {requestFailed || (!keyLoading && !mapsApiKey) ? (
            <div
              data-nearby-map-placeholder="true"
              className="w-full h-full flex flex-col items-center justify-center p-6 text-center gap-2.5"
              style={{
                background:
                  'radial-gradient(circle at 50% 42%, rgba(128, 128, 134, 0.14) 0%, transparent 68%)',
              }}
            >
              <div
                className="w-11 h-11 rounded-full flex items-center justify-center border border-black/10 dark:border-white/15 bg-white/80 dark:bg-white/10 text-neutral-500 dark:text-neutral-300"
                aria-hidden="true"
              >
                <MapPin size={20} />
              </div>
              <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                {centerLabel}
              </span>
              {isSampleAccount && (
                <span className="text-xs text-neutral-500 dark:text-neutral-400 max-w-[260px] leading-relaxed break-keep">
                  {resolveNearbyCareErrorMessage({ isSampleAccount: true, lang })}
                </span>
              )}
              {!isSampleAccount && !requestFailed && (
                <>
                  <p className="text-xs text-neutral-600 dark:text-neutral-300 m-0 break-keep">
                    {tx(
                      lang,
                      '지도를 불러오지 못했어요. 아래 목록에서 매장을 확인해 주세요.',
                      'Could not load the map. You can still browse the list below.'
                    )}
                  </p>
                  <button
                    type="button"
                    data-nearby-map-retry="true"
                    disabled={keyLoading}
                    onClick={handleRetryMapKey}
                    className="min-h-[32px] px-3 rounded-lg bg-black/10 dark:bg-white/10 text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1"
                  >
                    <RefreshCw size={12} />
                    <span>{tx(lang, '다시 시도', 'Retry')}</span>
                  </button>
                </>
              )}
            </div>
          ) : keyLoading ? (
            <div className="w-full h-full flex items-center justify-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
              <Loader2 size={16} className="animate-spin" />
              <span>{tx(lang, '지도를 준비하는 중…', 'Loading map…')}</span>
            </div>
          ) : (
            <APIProvider
              apiKey={mapsApiKey}
              libraries={['marker']}
              language={lang === 'en' ? 'en' : 'ko'}
              region="KR"
            >
              <GoogleMap
                style={{ width: '100%', height: '100%' }}
                {...(GOOGLE_MAPS_MAP_ID ? { mapId: GOOGLE_MAPS_MAP_ID } : {})}
                defaultZoom={14}
                defaultCenter={mapCenter}
                gestureHandling="greedy"
                disableDefaultUI={false}
                streetViewControl={false}
                mapTypeControl={false}
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              >
                <SyncMapCenter center={mapCenter} />
                <AdvancedMarker
                  position={center}
                  title={centerLabel}
                >
                  <div
                    className="w-3.5 h-3.5 rounded-full bg-neutral-900 dark:bg-white border-2 border-white dark:border-neutral-900 shadow-md"
                    aria-label={centerLabel}
                  />
                </AdvancedMarker>

                {shops.map((shop, idx) => {
                  const isSelected = activeShop?.placeId === shop.placeId;
                  return (
                    <AdvancedMarker
                      key={shop.placeId || `${shop.lat}-${shop.lng}-${idx}`}
                      position={{ lat: shop.lat, lng: shop.lng }}
                      title={shop.name}
                      onClick={() => {
                        triggerHaptic('selection');
                        setSelectedShopId(shop.placeId);
                      }}
                    >
                      <Pin
                        background={isSelected ? '#111111' : '#52525B'}
                        borderColor={isSelected ? '#FFFFFF' : '#E4E4E7'}
                        glyphColor="#FFFFFF"
                        scale={isSelected ? 1.15 : 0.95}
                      />
                    </AdvancedMarker>
                  );
                })}
              </GoogleMap>
            </APIProvider>
          )}
        </div>

        {/* 요청 실패 시 단일 안내 문구만 표시합니다. */}
        {requestFailed && errorMsg && (
          <div
            role="status"
            data-nearby-care-error="true"
            className="flex items-center justify-between gap-3 px-4 py-3.5 rounded-2xl border border-black/10 dark:border-white/12 bg-black/[0.03] dark:bg-white/[0.05] text-xs text-neutral-700 dark:text-neutral-200"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle size={15} className="shrink-0 text-neutral-500 dark:text-neutral-400" />
              <span className="leading-relaxed break-keep">{errorMsg}</span>
            </div>
            {!isSampleAccount && (
              <button
                type="button"
                onClick={() => loadShops(center, serviceType)}
                className="min-h-[32px] px-2.5 rounded-lg bg-black/10 dark:bg-white/10 font-semibold whitespace-nowrap shrink-0 flex items-center gap-1"
              >
                <RefreshCw size={12} />
                <span>{tx(lang, '재시도', 'Retry')}</span>
              </button>
            )}
          </div>
        )}

        {!requestFailed && locationNotice && (
          <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200">
            <AlertCircle size={15} className="shrink-0" />
            <span>{locationNotice}</span>
          </div>
        )}

        {/* 검색 실패 시에는 빈 결과 문구와 실시간 지도 표기를 숨깁니다. */}
        {!requestFailed && !isSampleAccount && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400 px-0.5 tabular-nums">
            <span>
              {loadingShops
                ? tx(lang, '주변 매장을 검색하는 중…', 'Searching nearby shops…')
                : tx(lang, `검색된 매장 ${shops.length}곳`, `${shops.length} places found`)}
            </span>
            <span>{tx(lang, '실시간 Google 지도 데이터', 'Live Google Maps data')}</span>
          </div>

          {loadingShops ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-neutral-500">
              <Loader2 size={16} className="animate-spin" />
              <span>{tx(lang, '거리순으로 불러오는 중…', 'Sorting by distance…')}</span>
            </div>
          ) : shops.length === 0 ? (
            <div className="py-8 text-center text-xs text-neutral-500 dark:text-neutral-400 border border-black/8 dark:border-white/10 rounded-2xl">
              {tx(
                lang,
                '반경 3km 내 검색된 매장이 없습니다. 다른 서비스 탭을 선택해 보세요.',
                'No matching places found within 3km. Try another care category.'
              )}
            </div>
          ) : (
            <div className="max-h-[260px] overflow-y-auto divide-y divide-black/8 dark:divide-white/10 border border-black/10 dark:border-white/10 rounded-2xl">
              {shops.map((shop) => {
                const isSelected = activeShop?.placeId === shop.placeId;
                return (
                  <div
                    key={shop.placeId}
                    className={`w-full flex items-center justify-between gap-3 transition-colors ${
                      shop.googleMapsUri ? 'pr-3.5' : ''
                    } ${
                      isSelected
                        ? 'bg-black/[0.04] dark:bg-white/[0.08]'
                        : 'hover:bg-black/[0.02] dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => {
                        triggerHaptic('selection');
                        setSelectedShopId(shop.placeId);
                      }}
                      className={`min-w-0 flex-1 py-3 pl-3.5 ${
                        shop.googleMapsUri ? '' : 'pr-3.5'
                      } space-y-0.5 text-left bg-transparent border-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-neutral-500/60`}
                    >
                      <span className="block text-sm font-semibold truncate">{shop.name}</span>
                      <span className="block text-xs text-neutral-500 dark:text-neutral-400 truncate">
                        {shop.address}
                      </span>
                      <span className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-neutral-600 dark:text-neutral-300 tabular-nums">
                        <span className="font-semibold">
                          {formatDistanceMeters(shop.distanceMeters)}
                        </span>
                        {shop.rating !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-0.5">
                              <Star size={11} className="fill-current" />
                              {shop.rating.toFixed(1)}
                              {shop.userRatingCount > 0 ? ` (${shop.userRatingCount})` : ''}
                            </span>
                          </>
                        )}
                        {shop.openNow !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                shop.openNow
                                  ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                  : 'text-neutral-500'
                              }
                            >
                              {shop.openNow
                                ? tx(lang, '영업 중', 'Open now')
                                : tx(lang, '영업 종료', 'Closed')}
                            </span>
                          </>
                        )}
                      </span>
                    </button>

                    {shop.googleMapsUri && (
                      <a
                        href={shop.googleMapsUri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[40px] px-3 rounded-xl border border-black/12 dark:border-white/15 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 hover:bg-neutral-900 hover:text-white dark:hover:bg-white dark:hover:text-neutral-950 transition-colors"
                      >
                        <Navigation size={12} />
                        <span>{tx(lang, '길찾기', 'Directions')}</span>
                        <ExternalLink size={11} />
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        )}
      </div>
    </ResponsiveSheetModal>
  );
}

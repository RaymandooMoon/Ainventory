import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarPlus,
  Check,
  ChevronRight,
  Cloud,
  CloudRain,
  CloudSun,
  Coins,
  Download,
  Flame,
  Luggage,
  Plus,
  Snowflake,
  Sun,
  Wind,
} from 'lucide-react';
import {
  ApiError,
  apiFetch,
  getConfiguredApiBaseUrl,
  getStoredToken,
  isEffectivelyOffline,
  isSiteDemoUser,
  isStaticStandaloneWithoutApi,
} from '../utils/api.ts';
import { buildExpectedFromStoredLog } from '../services/calendarLogExpect.ts';
import {
  buildDemoOutfitItemsMap,
  deleteDemoCalendarLog,
  listDemoCalendarLogs,
  saveDemoCalendarLogWithResult,
  hasDemoOutfitOnlyWearLogs,
  withDemoWearLogs,
} from '../services/demoCalendarStore.ts';
import { isWishlistClosetKey } from '../services/closetService.ts';
import { guardUserPermission } from '../utils/accessControl.ts';
import {
  localizeApiMessage,
  localizeCalendarNote,
  localizeGarmentName,
  localizeOutfitTitle,
  tx,
} from '../utils/i18n.ts';
import { triggerHaptic } from '../utils/nativeBridge.ts';
import { trackProductEvent } from '../utils/productTelemetry.ts';
import {
  ATTENDANCE_DAILY_REWARD_I,
  ATTENDANCE_STREAK_30_BONUS_I,
  ATTENDANCE_STREAK_7_BONUS_I,
  ECONOMY_STATE_EVENT,
  claimDailyAttendance,
  computeAttendanceStreakFromDates,
  hasOwnedStoredEconomyState,
  loadStoredEconomyState,
  saveStoredEconomyState,
} from '../utils/stageBackgroundCatalog.ts';
import {
  getCurrentDeviceMemberId,
  matchesExpectedDeviceOwner,
  normalizeDeviceMemberId,
} from '../services/deviceOwner.ts';
import {
  countAndBytes,
  findRemembered,
  getLatestLookForDay,
  listLookDaysInRange,
  readLookAlbumOwnerState,
  subscribeLookAlbumClosed,
} from '../services/lookAlbum/lookAlbumStore.ts';
import {
  buildLookDayKeySet,
  formatLookDateWithWeekday,
  formatLookPhotoAlt,
  formatLookWeatherLabel,
  formatMissingGarmentsNotice,
  formatQuietRowText,
  getLookAlbumCopy,
  getRememberedLookTitle,
  resolveLookWeatherIconKind,
  resolveRewearGarments,
} from '../services/lookAlbum/lookAlbumView.ts';
import { lazyWithChunkRetry } from '../utils/lazyWithChunkRetry.ts';
import { useLookObjectUrl } from './lookAlbum/useLookObjectUrl.ts';
import { syncLiveWeatherSurface } from '../utils/weatherSurfaceTheme.ts';
import {
  buildEconomyCloudPayload,
  createEconomyTxId,
  isOfflineEconomyResponse,
  mergeRemoteEconomyState,
  shouldPushMergedEconomyToCloud,
} from '../services/economyCloudSync.ts';
import {
  FUTURE_WORN_ERROR_EN,
  FUTURE_WORN_ERROR_KO,
  isFutureWornDisallowed,
} from '../shared/calendarDateRules.js';
import { filterActiveClosetGarments, isActiveClosetGarment } from '../shared/garmentStatus.js';
import { getSeoulTodayIso } from '../shared/garmentLifePolicy.js';
import {
  applyCalendarTodayChange,
  flushDeferredCalendarRollover,
  getMsUntilNextKstMidnight,
  resolveCalendarRolloverDate,
} from '../shared/kstDateTime.js';
import {
  buildGoogleCalendarUrl,
  selectPrimaryCalendarEntry,
} from '../shared/googleCalendarLink.js';
import { hasPremiumFeatureAccess } from '../shared/premiumFeatures.js';
import CalendarLookbookGrid from './calendar/CalendarLookbookGrid.jsx';
import {
  ALL_INACTIVE_OUTFIT_EN,
  ALL_INACTIVE_OUTFIT_KO,
  buildCalendarGarmentMap,
  fetchCalendarRangePages,
  getCalendarMonthRangeByKey,
  getHiddenItemCount,
  getVisibleCalendarRange,
  isHiddenOutfit,
  isUsableLiveWeather,
  mergeCalendarLogsById,
  mergeReloadedCalendarLogs,
  resolveEntryItems,
  shouldFetchOlderCalendarRange,
  shiftIsoDate,
  shiftIsoMonth,
  resolveEntryTitle,
  splitOutfitWishlistItemIds,
} from './calendar/calendarHelpers.js';
import CalendarSlideOverDrawer from './calendar/CalendarSlideOverDrawer.jsx';
import TravelPackingSheet from './TravelPackingSheet.tsx';
import AppHeaderBrand from './common/AppHeaderBrand.tsx';
import { TopRightUtilityActions } from './common/AppUI.jsx';
import './calendar/calendarEditorial.css';

const LookAlbumView = lazyWithChunkRetry(() => import('./lookAlbum/LookAlbumView.jsx'));
const EMPTY_ALBUM_SUMMARY = { count: 0, bytes: 0 };
const EMPTY_PHOTO_DAY_KEYS = new Set();

function RememberedLookWeatherIcon({ weather }) {
  const kind = resolveLookWeatherIconKind(weather);
  if (kind === 'snow') return <Snowflake size={14} aria-hidden="true" />;
  if (kind === 'rain') return <CloudRain size={14} aria-hidden="true" />;
  if (kind === 'wind') return <Wind size={14} aria-hidden="true" />;
  if (kind === 'partly') return <CloudSun size={14} aria-hidden="true" />;
  if (kind === 'cloud') return <Cloud size={14} aria-hidden="true" />;
  if (kind === 'sun') return <Sun size={14} aria-hidden="true" />;
  return null;
}

function RememberedLookCard({ remembered, lang, onOpenAlbum, onRewear }) {
  const url = useLookObjectUrl(remembered?.entry?.picture);
  const copy = getLookAlbumCopy(lang);
  if (!remembered?.entry) return null;
  const { kind, entry } = remembered;
  const title = getRememberedLookTitle(kind, lang);
  const dateLabel = formatLookDateWithWeekday(entry.dayKey, lang);
  const weatherLabel = formatLookWeatherLabel(entry.weather, lang);
  const photoAlt = formatLookPhotoAlt(entry.dayKey, lang);

  return (
    <article
      className="look-memory-card"
      data-testid="look-remembered-card"
      aria-label={`${title}, ${dateLabel}`}
    >
      <button
        type="button"
        className="look-memory-card-open-hit"
        aria-label={`${title}, ${photoAlt}`}
        onClick={(ev) => onOpenAlbum(entry.key, ev.currentTarget)}
      />
      <div className="look-memory-card-head">
        <h2 className="look-memory-card-title">{title}</h2>
        <span className="look-memory-card-date">{dateLabel}</span>
      </div>
      <div className="look-memory-card-body">
        <div className="look-memory-photo">
          {url ? <img src={url} alt={photoAlt} /> : null}
        </div>
        <div className="look-memory-details">
          <div>
            {entry.garments.length > 0 ? (
              <ul className="look-memory-garment-list" aria-label={copy.garmentsAria}>
                {entry.garments.slice(0, 4).map((g) => (
                  <li key={String(g.id)} className="look-memory-garment-item">
                    {localizeGarmentName(g.name, lang)}
                  </li>
                ))}
              </ul>
            ) : null}
            {weatherLabel ? (
              <div className="look-memory-weather-line" style={{ marginTop: 8 }}>
                <RememberedLookWeatherIcon weather={entry.weather} />
                <span>{weatherLabel}</span>
              </div>
            ) : null}
          </div>
          <button
            type="button"
            className="look-memory-rewear-btn"
            onClick={() => onRewear(entry)}
          >
            {copy.rewearBtn}
          </button>
        </div>
      </div>
    </article>
  );
}

function escapeIcsField(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function buildIcsText(logs, outfits, lang = 'ko') {
  const dtStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//A inventory//Wardrobe Calendar//${lang === 'en' ? 'EN' : 'KO'}`,
    'CALSCALE:GREGORIAN',
  ];
  for (const entry of logs) {
    const rawDate = String(entry.worn_date || '').replace(/-/g, '');
    if (rawDate.length !== 8) continue;
    // Same title the calendar shows for this entry.
    const title = resolveEntryTitle(entry, outfits, lang);
    lines.push(
      'BEGIN:VEVENT',
      `UID:ainventory-${entry.id}@ainventory.local`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;VALUE=DATE:${rawDate}`,
      `SUMMARY:${escapeIcsField(title)}`,
      'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

async function hydrateCalendarEconomyFromCloud({
  isCancelled,
  expectedOwnerId,
  setEconomyState,
  requestApi = apiFetch,
  loadState = loadStoredEconomyState,
  saveState = saveStoredEconomyState,
  hasOwnedState = hasOwnedStoredEconomyState,
}) {
  const isStale = () => isCancelled() || !matchesExpectedDeviceOwner(expectedOwnerId);
  if (isStale()) return;
  try {
    /** @type {any} */
    const res = await requestApi('/user/economy');
    if (isStale() || isOfflineEconomyResponse(res)) return;
    const remote = res?.state || res?.economy;
    if (!remote) return;
    const hasOwnedLocal = hasOwnedState();
    const local = loadState();
    const merged = mergeRemoteEconomyState(local, remote);
    const shouldSeed = shouldPushMergedEconomyToCloud(merged, remote) && hasOwnedLocal;
    if (!remote.synced && !shouldSeed) {
      setEconomyState(merged);
      return;
    }
    const saved = saveState(merged, { expectedOwnerId });
    if (!saved || isStale()) return;
    setEconomyState(saved);
    if (shouldSeed) {
      const seeded = await requestApi('/user/economy', {
        method: 'PUT',
        headers: { 'X-Silent-Permission-Check': '1' },
        body: JSON.stringify(buildEconomyCloudPayload(saved, false)),
      }).catch(() => null);
      if (isStale() || isOfflineEconomyResponse(seeded)) return;
      const seededRemote = seeded?.state || seeded?.economy;
      if (!seededRemote) return;
      const reconciled = saveState(
        mergeRemoteEconomyState(loadState(), seededRemote),
        { expectedOwnerId }
      );
      if (!reconciled || isStale()) return;
      setEconomyState(reconciled);
    }
  } catch {
    // Offline fallback keeps localStorage state
  }
}

async function claimCalendarAttendanceForMember({
  expectedOwnerId,
  todayStr,
  waitForHydration,
  setEconomyState,
  showAttendanceToast,
  lang,
  showToast,
  requestApi = apiFetch,
  loadState = loadStoredEconomyState,
  saveState = saveStoredEconomyState,
}) {
  const isStale = () => !matchesExpectedDeviceOwner(expectedOwnerId);
  const showUnconfirmedReward = () => {
    triggerHaptic('warning');
    showToast?.(
      tx(
        lang,
        '보상을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.',
        'Could not confirm the reward. Please try again shortly.'
      )
    );
  };
  try {
    await waitForHydration;
    if (isStale()) return;
    const latestLocal = loadState();
    if (latestLocal.attendanceDates.includes(todayStr)) {
      triggerHaptic('warning');
      showToast?.(tx(lang, '오늘의 출석 체크를 이미 완료했습니다.', 'Already checked in today.'));
      return;
    }
    const res = await requestApi('/user/economy/tx', {
      method: 'POST',
      body: JSON.stringify({
        txId: createEconomyTxId('attendance'),
        txType: 'attendance_claim',
        eventDate: todayStr,
        baseVersion: latestLocal.version,
      }),
    });
    if (isStale()) return;
    if (isOfflineEconomyResponse(res)) {
      showUnconfirmedReward();
      return;
    }
    const remote = res?.state || res?.economy;
    if (res?.ok !== true || !remote) {
      showUnconfirmedReward();
      return;
    }
    if (res.alreadyClaimed) {
      const reconciled = saveState(
        mergeRemoteEconomyState(loadState(), remote),
        { expectedOwnerId }
      );
      if (!reconciled || isStale()) return;
      setEconomyState(reconciled);
      triggerHaptic('warning');
      showToast?.(tx(lang, '오늘의 출석 체크를 이미 완료했습니다.', 'Already checked in today.'));
      return;
    }
    if (
      typeof res.totalAwardedI !== 'number' ||
      !Number.isFinite(res.totalAwardedI) ||
      res.totalAwardedI <= 0
    ) {
      showUnconfirmedReward();
      return;
    }
    const reconciled = saveState(
      mergeRemoteEconomyState(loadState(), remote),
      { expectedOwnerId }
    );
    if (!reconciled || isStale()) return;
    setEconomyState(reconciled);
    showAttendanceToast({
      dailyRewardI:
        typeof res.dailyRewardI === 'number' && Number.isFinite(res.dailyRewardI)
          ? res.dailyRewardI
          : 0,
      streak7BonusI:
        typeof res.streak7BonusI === 'number' && Number.isFinite(res.streak7BonusI)
          ? res.streak7BonusI
          : 0,
      streak30BonusI:
        typeof res.streak30BonusI === 'number' && Number.isFinite(res.streak30BonusI)
          ? res.streak30BonusI
          : 0,
      totalAwardedI: res.totalAwardedI,
      newStreak:
        typeof res.newStreak === 'number' && Number.isFinite(res.newStreak)
          ? res.newStreak
          : reconciled.attendanceStreak,
    });
  } catch (err) {
    if (isStale()) return;
    const conflictRemote = !isOfflineEconomyResponse(err?.data)
      ? err?.data?.state || err?.data?.economy
      : null;
    if (conflictRemote) {
      const reconciled = saveState(
        mergeRemoteEconomyState(loadState(), conflictRemote),
        { expectedOwnerId }
      );
      if (!reconciled || isStale()) return;
      setEconomyState(reconciled);
    }
    triggerHaptic('warning');
    showToast?.(
      tx(
        lang,
        '네트워크 연결 후 출석 체크를 다시 시도해 주세요.',
        'Please reconnect and try checking in again.'
      )
    );
  }
}

export default function CalendarView({
  user,
  activeCloset,
  garments = [],
  garmentsCloset,
  theme = 'light',
  lang = 'ko',
  skinProfile,
  onOpenProfile,
  onOpenAccount,
  refreshKey,
  onClosetUpdated,
  onRequestPremiumFeature,
  showToast,
  openTodayDrawerNonce = 0,
  consumedOpenTodayDrawerNonce = 0,
  onConsumedOpenTodayDrawer,
  onEntrySaved,
  onTryLookInOutfits,
  preferredLookItemIds = null,
}) {
  const [logs, setLogs] = useState([]);
  const [outfits, setOutfits] = useState([]);
  const [ownGarmentsState, setOwnGarmentsState] = useState({ closet: '', list: [] });
  // 코디 목록을 서버에서 확인한 옷장. 기기에 남은 옛 목록이나 실패는 넣지 않습니다.
  const [outfitsCheckedCloset, setOutfitsCheckedCloset] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [baseMeta, setBaseMeta] = useState(
    /** @type {{ scopeKey: string, truncated: boolean, oldestDate: string | null }} */ ({
      scopeKey: '',
      truncated: false,
      oldestDate: null,
    })
  );
  const [rangeLoading, setRangeLoading] = useState(
    /** @type {{ scopeKey: string, monthKey: string } | null} */ (null)
  );
  const [rangeError, setRangeError] = useState(
    /** @type {{ scopeKey: string, monthKey: string } | null} */ (null)
  );
  const [rangeTruncated, setRangeTruncated] = useState(
    /** @type {{ scopeKey: string, monthKey: string } | null} */ (null)
  );
  const [rangeRetryNonce, setRangeRetryNonce] = useState(0);
  // 저장 창이 열려 있으면 알림 캡슐이 창 뒤에 가려집니다. 실패는 창 안에 적습니다.
  const [drawerError, setDrawerError] = useState('');

  const [todayStr, setTodayStr] = useState(() => getSeoulTodayIso());
  const [viewMode, setViewMode] = useState('month');
  const [cursorDate, setCursorDate] = useState(todayStr);
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [drawerEntryId, setDrawerEntryId] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const todayStrRef = useRef(todayStr);
  const cursorDateRef = useRef(cursorDate);
  const selectedDateRef = useRef(selectedDate);
  const drawerOpenRef = useRef(drawerOpen);
  const prevDrawerOpenRef = useRef(drawerOpen);
  const pendingRolloverRef = useRef(
    /** @type {{ fromToday: string, toToday: string } | null} */ (null)
  );
  useEffect(() => {
    todayStrRef.current = todayStr;
  }, [todayStr]);
  useEffect(() => {
    cursorDateRef.current = cursorDate;
  }, [cursorDate]);
  useEffect(() => {
    selectedDateRef.current = selectedDate;
  }, [selectedDate]);
  useEffect(() => {
    const wasOpen = prevDrawerOpenRef.current;
    prevDrawerOpenRef.current = drawerOpen;
    drawerOpenRef.current = drawerOpen;
    if (wasOpen && !drawerOpen && pendingRolloverRef.current) {
      const flushed = flushDeferredCalendarRollover({
        cursorDate: cursorDateRef.current,
        selectedDate: selectedDateRef.current,
        pendingRollover: pendingRolloverRef.current,
      });
      pendingRolloverRef.current = flushed.pendingRollover;
      if (flushed.cursorDate !== cursorDateRef.current) {
        cursorDateRef.current = flushed.cursorDate;
        setCursorDate(flushed.cursorDate);
      }
      if (flushed.selectedDate !== selectedDateRef.current) {
        selectedDateRef.current = flushed.selectedDate;
        setSelectedDate(flushed.selectedDate);
      }
    }
  }, [drawerOpen]);

  const syncCalendarToday = useCallback(() => {
    const nextToday = getSeoulTodayIso();
    const currentToday = todayStrRef.current;
    if (nextToday === currentToday) return nextToday;
    const prevToday = pendingRolloverRef.current
      ? pendingRolloverRef.current.fromToday
      : currentToday;
    const next = applyCalendarTodayChange({
      todayStr: currentToday,
      cursorDate: cursorDateRef.current,
      selectedDate: selectedDateRef.current,
      pendingRollover: pendingRolloverRef.current,
      nextToday,
      editorOpen: drawerOpenRef.current,
    });
    pendingRolloverRef.current = next.pendingRollover;
    todayStrRef.current = next.todayStr;
    setTodayStr(next.todayStr);
    if (!drawerOpenRef.current) {
      cursorDateRef.current = next.cursorDate;
      selectedDateRef.current = next.selectedDate;
      setCursorDate((prev) => resolveCalendarRolloverDate(prev, prevToday, nextToday));
      setSelectedDate((prev) => resolveCalendarRolloverDate(prev, prevToday, nextToday));
    }
    return next.todayStr;
  }, []);

  useEffect(() => {
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timerId = null;
    const scheduleNextMidnight = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
      }
      // Small buffer avoids firing just before 00:00:00 KST due to timer jitter.
      const delayMs = getMsUntilNextKstMidnight(Date.now()) + 50;
      timerId = setTimeout(() => {
        syncCalendarToday();
        scheduleNextMidnight();
      }, delayMs);
    };
    const handleReturn = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      syncCalendarToday();
      scheduleNextMidnight();
    };
    scheduleNextMidnight();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleReturn);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleReturn);
    }
    return () => {
      if (timerId !== null) {
        clearTimeout(timerId);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleReturn);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleReturn);
      }
    };
  }, [syncCalendarToday]);
  useEffect(() => {
    setDrawerError('');
  }, [drawerOpen, selectedDate, drawerEntryId]);
  const [packingOpen, setPackingOpen] = useState(false);
  const [includeGoogleCalendarDetails, setIncludeGoogleCalendarDetails] = useState(false);
  const [liveWeather, setLiveWeather] = useState(null);
  const [economyState, setEconomyState] = useState(() => loadStoredEconomyState());
  const [albumSummaryState, setAlbumSummaryState] = useState({
    ownerId: '',
    value: EMPTY_ALBUM_SUMMARY,
  });
  const [rememberedLookState, setRememberedLookState] = useState({
    ownerId: '',
    value: null,
  });
  const [photoDayKeysState, setPhotoDayKeysState] = useState({
    ownerId: '',
    value: EMPTY_PHOTO_DAY_KEYS,
  });
  const [drawerLookEntryState, setDrawerLookEntryState] = useState({
    ownerId: '',
    value: null,
  });
  const [albumOpenState, setAlbumOpenState] = useState({
    ownerId: '',
    open: false,
    initialFocusKey: null,
  });
  const [albumRefreshNonce, setAlbumRefreshNonce] = useState(0);
  const [closedAlbumOwnerId, setClosedAlbumOwnerId] = useState('');
  const albumOwnerRef = useRef('');
  const albumLoadGenRef = useRef(0);
  const albumOpenerRef = useRef(null);
  const albumHistoryActiveRef = useRef(false);
  const prevAlbumOpenRef = useRef(false);

  const reloadSeqRef = useRef(0);
  const scopeEpochRef = useRef(0);
  const activeScopeKeyRef = useRef('');
  const logsScopeKeyRef = useRef('');
  const logsRef = useRef(/** @type {any[]} */ ([]));
  const loadedMonthsByScopeRef = useRef(/** @type {Map<string, Set<string>>} */ (new Map()));
  const inFlightRangesRef = useRef(/** @type {Map<string, number>} */ (new Map()));
  const rangeSeqRef = useRef(0);
  const icsRevokeTimerRef = useRef(null);
  const attendanceClaimPendingRef = useRef(false);
  const attendanceClaimRunRef = useRef(0);
  const economyHydrationRef = useRef(Promise.resolve());
  const lastHandledOpenTodayNonceRef = useRef(0);

  useEffect(() => {
    if (
      openTodayDrawerNonce <= 0 ||
      openTodayDrawerNonce <= consumedOpenTodayDrawerNonce ||
      openTodayDrawerNonce <= lastHandledOpenTodayNonceRef.current
    ) {
      return;
    }
    lastHandledOpenTodayNonceRef.current = openTodayDrawerNonce;
    pendingRolloverRef.current = null;
    cursorDateRef.current = todayStr;
    selectedDateRef.current = todayStr;
    drawerOpenRef.current = true;
    setCursorDate(todayStr);
    setSelectedDate(todayStr);
    setDrawerEntryId('new');
    setDrawerOpen(true);
    onConsumedOpenTodayDrawer?.(openTodayDrawerNonce);
  }, [
    openTodayDrawerNonce,
    consumedOpenTodayDrawerNonce,
    todayStr,
    onConsumedOpenTodayDrawer,
  ]);
  const isMemberAccount = Boolean(
    user &&
      Number(user.id) > 0 &&
      !user.isSampleDemo &&
      !user.isSiteDemo &&
      user.role !== 'site_demo'
  );
  const memberKey = `${isMemberAccount}:${String(user?.id ?? '')}`;
  const albumOwnerId = isMemberAccount ? normalizeDeviceMemberId(user?.id) : '';
  const isCurrentAlbumOwner = Boolean(
    albumOwnerId &&
      matchesExpectedDeviceOwner(albumOwnerId) &&
      closedAlbumOwnerId !== albumOwnerId
  );
  const albumSummary =
    isCurrentAlbumOwner && albumSummaryState.ownerId === albumOwnerId
      ? albumSummaryState.value
      : EMPTY_ALBUM_SUMMARY;
  const rememberedLook =
    isCurrentAlbumOwner && rememberedLookState.ownerId === albumOwnerId
      ? rememberedLookState.value
      : null;
  const photoDayKeys =
    isCurrentAlbumOwner && photoDayKeysState.ownerId === albumOwnerId
      ? photoDayKeysState.value
      : EMPTY_PHOTO_DAY_KEYS;
  const drawerLookEntry =
    isCurrentAlbumOwner && drawerLookEntryState.ownerId === albumOwnerId
      ? drawerLookEntryState.value
      : null;
  const albumOpen = Boolean(
    isCurrentAlbumOwner && albumOpenState.ownerId === albumOwnerId && albumOpenState.open
  );
  const albumInitialFocusKey =
    albumOpen && albumOpenState.ownerId === albumOwnerId
      ? albumOpenState.initialFocusKey
      : null;
  const [trackedMemberKey, setTrackedMemberKey] = useState(memberKey);
  if (trackedMemberKey !== memberKey) {
    setTrackedMemberKey(memberKey);
    setEconomyState(loadStoredEconomyState());
    setAlbumSummaryState({ ownerId: '', value: EMPTY_ALBUM_SUMMARY });
    setRememberedLookState({ ownerId: '', value: null });
    setPhotoDayKeysState({ ownerId: '', value: EMPTY_PHOTO_DAY_KEYS });
    setDrawerLookEntryState({ ownerId: '', value: null });
    setAlbumOpenState({ ownerId: '', open: false, initialFocusKey: null });
    setClosedAlbumOwnerId('');
  }

  useEffect(() => {
    const syncEconomy = (ev) => {
      if (ev?.detail) {
        setEconomyState(ev.detail);
      } else {
        setEconomyState(loadStoredEconomyState());
      }
    };
    window.addEventListener(ECONOMY_STATE_EVENT, syncEconomy);
    window.addEventListener('storage', syncEconomy);
    return () => {
      window.removeEventListener(ECONOMY_STATE_EVENT, syncEconomy);
      window.removeEventListener('storage', syncEconomy);
      if (icsRevokeTimerRef.current) {
        clearTimeout(icsRevokeTimerRef.current);
      }
    };
  }, []);

  // Cloud-sync user economy state (i balance, streak, attendance dates, stacks & prisms) on mount and member change
  useEffect(() => {
    setEconomyState(loadStoredEconomyState());
    attendanceClaimRunRef.current += 1;
    attendanceClaimPendingRef.current = false;
    if (!isMemberAccount) {
      economyHydrationRef.current = Promise.resolve();
      return undefined;
    }
    const expectedOwnerId = getCurrentDeviceMemberId();
    let cancelled = false;
    const job = hydrateCalendarEconomyFromCloud({
      isCancelled: () => cancelled,
      expectedOwnerId,
      setEconomyState,
    });
    economyHydrationRef.current = job;
    return () => {
      cancelled = true;
    };
  }, [isMemberAccount, user?.id]);

  const attendanceClaimedToday = economyState.attendanceDates.includes(todayStr);
  const currentAttendanceStreak = computeAttendanceStreakFromDates(economyState.attendanceDates);

  const showAttendanceToast = useCallback(
    (reward) => {
      triggerHaptic(reward.streak7BonusI > 0 || reward.streak30BonusI > 0 ? 'heavy' : 'medium');
      if (reward.streak30BonusI > 0) {
        showToast?.(
          tx(
            lang,
            `30일 연속 출석 달성! +${reward.totalAwardedI} i (기본 ${reward.dailyRewardI} + 한 달 보너스 ${reward.streak30BonusI})`,
            `30-Day Streak! +${reward.totalAwardedI} i awarded`
          )
        );
      } else if (reward.streak7BonusI > 0) {
        showToast?.(
          tx(
            lang,
            `7일 연속 출석 달성! +${reward.totalAwardedI} i (기본 ${reward.dailyRewardI} + 주간 보너스 ${reward.streak7BonusI})`,
            `7-Day Streak! +${reward.totalAwardedI} i awarded`
          )
        );
      } else {
        showToast?.(
          tx(
            lang,
            `출석 체크 완료! +${reward.totalAwardedI} i 지급 (연속 ${reward.newStreak}일)`,
            `Check-In Complete! +${reward.totalAwardedI} i (Streak ${reward.newStreak}d)`
          )
        );
      }
    },
    [lang, showToast]
  );

  const handleClaimAttendance = useCallback(async () => {
    if (!guardUserPermission(user, 'btn:calendar:attendance')) return;
    if (attendanceClaimPendingRef.current) return;

    if (!isMemberAccount) {
      const expectedOwnerId = getCurrentDeviceMemberId();
      const res = claimDailyAttendance(economyState, todayStr);
      if (!res.ok) {
        triggerHaptic('warning');
        showToast?.(tx(lang, '오늘의 출석 체크를 이미 완료했습니다.', 'Already checked in today.'));
        return;
      }
      const saved = saveStoredEconomyState(res.nextState, { expectedOwnerId });
      if (!saved || !matchesExpectedDeviceOwner(expectedOwnerId)) return;
      setEconomyState(saved);
      showAttendanceToast(res);
      return;
    }

    const expectedOwnerId = getCurrentDeviceMemberId();
    const claimRunId = ++attendanceClaimRunRef.current;
    attendanceClaimPendingRef.current = true;
    try {
      await claimCalendarAttendanceForMember({
        expectedOwnerId,
        todayStr,
        waitForHydration: economyHydrationRef.current,
        setEconomyState,
        showAttendanceToast,
        lang,
        showToast,
      });
    } finally {
      if (attendanceClaimRunRef.current === claimRunId) {
        attendanceClaimPendingRef.current = false;
      }
    }
  }, [economyState, todayStr, lang, showToast, user, isMemberAccount, showAttendanceToast]);

  // The shared site demo account keeps its wear calendar in this browser only.
  const browserOnlyCalendar = isSiteDemoUser(user);
  const memberScope = isMemberAccount
    ? String(user?.id ?? '').trim()
    : browserOnlyCalendar
      ? 'site_demo'
      : 'sample';
  const calendarScopeKey = `${memberScope}:${activeCloset || 'sample'}`;
  const visibleRange = useMemo(
    () => getVisibleCalendarRange(cursorDate, 'month'),
    [cursorDate]
  );

  useEffect(() => {
    activeScopeKeyRef.current = calendarScopeKey;
    if (logsScopeKeyRef.current !== calendarScopeKey) {
      scopeEpochRef.current += 1;
      logsScopeKeyRef.current = calendarScopeKey;
      logsRef.current = [];
      setLogs([]);
      setRangeLoading(null);
      setRangeError(null);
      setRangeTruncated(null);
      inFlightRangesRef.current.clear();
    }
  }, [calendarScopeKey]);

  const fetchCalendarData = useCallback(
    async ({ deletedLogId = null } = {}) => {
      const targetCloset = activeCloset || 'sample';
      const scopeKey = calendarScopeKey;
      const q = encodeURIComponent(targetCloset);
      const loadedSet = browserOnlyCalendar
        ? null
        : loadedMonthsByScopeRef.current.get(scopeKey);
      const openRanges = loadedSet
        ? Array.from(loadedSet)
            .map((key) => getCalendarMonthRangeByKey(key))
            .filter(Boolean)
        : [];

      const [calRes, outRes, weatherRes, rangeResults] = await Promise.all([
        browserOnlyCalendar
          ? Promise.resolve({
              logs: listDemoCalendarLogs(targetCloset),
              truncated: false,
              oldestDate: null,
            })
          : apiFetch(`/calendar?closet=${q}`),
        apiFetch(`/outfits?closet=${q}`),
        apiFetch(`/weather/recommendations?closet=${q}&day_target=today&weather_only=1`).catch(
          () => null
        ),
        openRanges.length > 0
          ? Promise.all(
              openRanges.map((range) =>
                fetchCalendarRangePages({
                  fetchPage: ({ from, to }) =>
                    apiFetch(`/calendar?closet=${q}&from=${from}&to=${to}`),
                  from: range.from,
                  to: range.to,
                  expectedCloset: targetCloset,
                })
                  .then((result) => ({
                    monthKey: range.monthKey,
                    from: range.from,
                    to: range.to,
                    ...result,
                  }))
                  .catch(() => ({
                    monthKey: range.monthKey,
                    from: range.from,
                    to: range.to,
                    ok: false,
                    logs: [],
                    truncated: false,
                    fromOfflineCache: false,
                    markLoaded: false,
                  }))
              )
            )
          : Promise.resolve([]),
      ]);

      const rawBaseLogs = Array.isArray(calRes?.logs) ? calRes.logs : [];
      const nextTruncated = !browserOnlyCalendar && calRes?.truncated === true;
      const nextOldestDate =
        !browserOnlyCalendar && typeof calRes?.oldestDate === 'string' && calRes.oldestDate
          ? calRes.oldestDate.slice(0, 10)
          : null;
      const isBaseFromOfflineCache = Boolean(
        calRes && '_fromOfflineCache' in calRes && calRes._fromOfflineCache
      );
      // The 120 limit can cut inside its oldest day, so the list is complete only from the day after.
      const baseCoversFrom = isBaseFromOfflineCache
        ? null
        : nextTruncated
          ? nextOldestDate
            ? shiftIsoDate(nextOldestDate, 1)
            : null
          : '';
      return {
        scopeKey,
        targetCloset,
        deletedLogId,
        rawBaseLogs,
        rangeResults,
        baseCoversFrom,
        nextTruncated,
        nextOldestDate,
        shouldClearLoadedMonths:
          !browserOnlyCalendar && !isBaseFromOfflineCache && calRes?.truncated === false,
        nextOutfits: outRes.outfits || [],
        nextOutfitsCheckedCloset:
          Array.isArray(outRes?.outfits) && !outRes?._fromOfflineCache ? targetCloset : '',
        nextWeather: weatherRes?.weather || null,
      };
    },
    [activeCloset, browserOnlyCalendar, calendarScopeKey]
  );

  const commitReloadedCalendar = useCallback(
    (payload) => {
      const {
        scopeKey,
        targetCloset,
        deletedLogId,
        rawBaseLogs,
        rangeResults,
        baseCoversFrom,
        nextTruncated,
        nextOldestDate,
        shouldClearLoadedMonths,
        nextOutfits,
        nextOutfitsCheckedCloset,
      } = payload;
      const currentLoaded = loadedMonthsByScopeRef.current.get(scopeKey);
      let truncatedMonthKey = '';
      if (!browserOnlyCalendar && currentLoaded) {
        for (const result of rangeResults) {
          if (result.ok && result.truncated && !result.fromOfflineCache) {
            currentLoaded.delete(result.monthKey);
            truncatedMonthKey = result.monthKey;
          }
        }
      }
      if (shouldClearLoadedMonths) {
        loadedMonthsByScopeRef.current.delete(scopeKey);
      }
      if (truncatedMonthKey) {
        setRangeTruncated({ scopeKey, monthKey: truncatedMonthKey });
      }
      // Merge against the live list so months that finished loading during the reload stay intact.
      const prevLogsForScope =
        logsScopeKeyRef.current === scopeKey ? logsRef.current : [];
      const nextLogs = browserOnlyCalendar
        ? rawBaseLogs
        : mergeReloadedCalendarLogs({
            baseLogs: rawBaseLogs,
            rangeResults,
            previousLogs: prevLogsForScope,
            deletedLogId,
            expectedCloset: targetCloset,
            baseCoversFrom,
          });
      logsScopeKeyRef.current = scopeKey;
      logsRef.current = nextLogs;
      setLogs(nextLogs);
      setBaseMeta({ scopeKey, truncated: nextTruncated, oldestDate: nextOldestDate });
      setOutfits(nextOutfits);
      setOutfitsCheckedCloset(nextOutfitsCheckedCloset);
      return nextLogs;
    },
    [browserOnlyCalendar]
  );

  const reloadCalendar = useCallback(
    async ({ deletedLogId = null } = {}) => {
      const seq = ++reloadSeqRef.current;
      try {
        const payload = await fetchCalendarData({ deletedLogId });
        if (seq === reloadSeqRef.current && activeScopeKeyRef.current === payload.scopeKey) {
          const nextLogs = commitReloadedCalendar(payload);
          const usableWeather = isUsableLiveWeather(payload.nextWeather)
            ? payload.nextWeather
            : null;
          setLiveWeather(usableWeather);
          if (usableWeather) {
            syncLiveWeatherSurface(usableWeather);
          }
          return nextLogs;
        }
        return [];
      } catch (err) {
        if (seq === reloadSeqRef.current) {
          showToast?.(
            localizeApiMessage(err?.message, lang) ||
              tx(lang, '캘린더를 불러오지 못했습니다.', 'Failed to load calendar.')
          );
        }
        return [];
      } finally {
        if (seq === reloadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [commitReloadedCalendar, fetchCalendarData, lang, showToast]
  );

  useEffect(() => {
    let cancelled = false;
    activeScopeKeyRef.current = calendarScopeKey;
    const seq = ++reloadSeqRef.current;
    (async () => {
      try {
        const payload = await fetchCalendarData();
        if (
          cancelled ||
          seq !== reloadSeqRef.current ||
          activeScopeKeyRef.current !== payload.scopeKey
        ) {
          return;
        }
        commitReloadedCalendar(payload);
        setLiveWeather(isUsableLiveWeather(payload.nextWeather) ? payload.nextWeather : null);
      } catch (err) {
        if (!cancelled && seq === reloadSeqRef.current) {
          showToast?.(
            localizeApiMessage(err?.message, lang) ||
              tx(lang, '캘린더를 불러오지 못했습니다.', 'Failed to load calendar.')
          );
        }
      } finally {
        if (!cancelled && seq === reloadSeqRef.current) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [commitReloadedCalendar, fetchCalendarData, calendarScopeKey, refreshKey, lang, showToast]);

  useEffect(() => {
    if (browserOnlyCalendar || loading) return;
    const scopeKey = calendarScopeKey;
    const targetCloset = activeCloset || 'sample';
    if (baseMeta.scopeKey !== scopeKey) return;
    if (
      (rangeError &&
        rangeError.scopeKey === scopeKey &&
        rangeError.monthKey === visibleRange.monthKey) ||
      (rangeTruncated &&
        rangeTruncated.scopeKey === scopeKey &&
        rangeTruncated.monthKey === visibleRange.monthKey)
    ) {
      return;
    }
    const loadedSet = loadedMonthsByScopeRef.current.get(scopeKey);
    if (
      !shouldFetchOlderCalendarRange({
        browserOnly: browserOnlyCalendar,
        loading,
        truncated: baseMeta.truncated,
        oldestDate: baseMeta.oldestDate,
        rangeFrom: visibleRange.from,
        monthKey: visibleRange.monthKey,
        loadedMonthKeys: loadedSet,
      })
    ) {
      return;
    }
    const inFlightKey = `${scopeKey}:${visibleRange.monthKey}`;
    if (inFlightRangesRef.current.has(inFlightKey)) return;

    const reqScopeEpoch = scopeEpochRef.current;
    const reqReloadSeq = reloadSeqRef.current;
    const reqSeq = ++rangeSeqRef.current;
    const reqMonthKey = visibleRange.monthKey;
    const reqFrom = visibleRange.from;
    const reqTo = visibleRange.to;
    inFlightRangesRef.current.set(inFlightKey, reqSeq);
    setRangeError((prev) =>
      prev && prev.scopeKey === scopeKey && prev.monthKey === reqMonthKey ? null : prev
    );
    setRangeTruncated((prev) =>
      prev && prev.scopeKey === scopeKey && prev.monthKey === reqMonthKey ? null : prev
    );
    setRangeLoading({ scopeKey, monthKey: reqMonthKey });

    const q = encodeURIComponent(targetCloset);
    fetchCalendarRangePages({
      fetchPage: ({ from, to }) => apiFetch(`/calendar?closet=${q}&from=${from}&to=${to}`),
      from: reqFrom,
      to: reqTo,
      expectedCloset: targetCloset,
    })
      .then((result) => {
        if (
          activeScopeKeyRef.current !== scopeKey ||
          scopeEpochRef.current !== reqScopeEpoch
        ) {
          return;
        }
        if (reloadSeqRef.current !== reqReloadSeq) {
          // A save, move, delete or refresh ran meanwhile: these rows may be older than that. Ask again.
          inFlightRangesRef.current.delete(inFlightKey);
          setRangeRetryNonce((n) => n + 1);
          return;
        }
        if (!result.ok) {
          setRangeError({ scopeKey, monthKey: reqMonthKey });
          return;
        }
        const merged = mergeCalendarLogsById(logsRef.current, result.logs);
        logsScopeKeyRef.current = scopeKey;
        logsRef.current = merged;
        setLogs(merged);
        if (result.markLoaded) {
          let nextLoaded = loadedMonthsByScopeRef.current.get(scopeKey);
          if (!nextLoaded) {
            nextLoaded = new Set();
            loadedMonthsByScopeRef.current.set(scopeKey, nextLoaded);
          }
          nextLoaded.add(reqMonthKey);
        } else if (result.truncated && !result.fromOfflineCache) {
          setRangeTruncated({ scopeKey, monthKey: reqMonthKey });
        }
      })
      .catch(() => {
        if (
          activeScopeKeyRef.current !== scopeKey ||
          scopeEpochRef.current !== reqScopeEpoch
        ) {
          return;
        }
        if (reloadSeqRef.current !== reqReloadSeq) {
          inFlightRangesRef.current.delete(inFlightKey);
          setRangeRetryNonce((n) => n + 1);
          return;
        }
        setRangeError({ scopeKey, monthKey: reqMonthKey });
      })
      .finally(() => {
        if (inFlightRangesRef.current.get(inFlightKey) === reqSeq) {
          inFlightRangesRef.current.delete(inFlightKey);
        }
        if (
          activeScopeKeyRef.current === scopeKey &&
          scopeEpochRef.current === reqScopeEpoch
        ) {
          setRangeLoading((prev) =>
            prev && prev.scopeKey === scopeKey && prev.monthKey === reqMonthKey ? null : prev
          );
        }
      });
  }, [
    browserOnlyCalendar,
    loading,
    calendarScopeKey,
    activeCloset,
    baseMeta,
    visibleRange.monthKey,
    visibleRange.from,
    visibleRange.to,
    rangeError,
    rangeTruncated,
    rangeRetryNonce,
  ]);

  const needsOwnGarments = Boolean(
    garmentsCloset && activeCloset && garmentsCloset !== activeCloset
  );

  useEffect(() => {
    if (!needsOwnGarments) return undefined;
    let cancelled = false;
    const targetCloset = activeCloset;
    const q = encodeURIComponent(targetCloset);
    apiFetch(`/garments?closet=${q}`)
      .then((res) => {
        if (cancelled) return;
        setOwnGarmentsState({
          closet: targetCloset,
          list: Array.isArray(res?.garments) ? res.garments : [],
        });
      })
      .catch(() => {
        if (!cancelled) {
          setOwnGarmentsState({ closet: targetCloset, list: [] });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [needsOwnGarments, activeCloset, refreshKey]);

  const resolvedGarments = useMemo(() => {
    if (!needsOwnGarments) return garments;
    const ownList = ownGarmentsState.closet === activeCloset ? ownGarmentsState.list : [];
    if (!garmentsCloset || garmentsCloset === 'sample' || isWishlistClosetKey(garmentsCloset)) {
      return ownList;
    }
    const merged = [...ownList];
    const seenIds = new Set(
      ownList
        .map((g) => Number(g?.id))
        .filter((id) => Number.isFinite(id) && id > 0)
    );
    for (const item of Array.isArray(garments) ? garments : []) {
      if (!item || item.is_wishlist) continue;
      const owner = String(item.closet_owner || garmentsCloset).trim();
      if (!owner || owner === 'sample' || isWishlistClosetKey(owner)) continue;
      const id = Number(item.id);
      if (Number.isFinite(id) && id > 0) {
        if (seenIds.has(id)) continue;
        seenIds.add(id);
      }
      merged.push(item);
    }
    return merged;
  }, [needsOwnGarments, garments, ownGarmentsState, activeCloset, garmentsCloset]);

  const activeGarments = useMemo(
    () => filterActiveClosetGarments(resolvedGarments),
    [resolvedGarments]
  );

  useEffect(() => {
    if (!albumOwnerId) return undefined;
    return subscribeLookAlbumClosed(albumOwnerId, () => {
      albumLoadGenRef.current += 1;
      setClosedAlbumOwnerId(albumOwnerId);
      setAlbumSummaryState({ ownerId: '', value: EMPTY_ALBUM_SUMMARY });
      setRememberedLookState({ ownerId: '', value: null });
      setPhotoDayKeysState({ ownerId: '', value: EMPTY_PHOTO_DAY_KEYS });
      setDrawerLookEntryState({ ownerId: '', value: null });
      albumHistoryActiveRef.current = false;
      setAlbumOpenState({ ownerId: '', open: false, initialFocusKey: null });
    });
  }, [albumOwnerId]);

  // Load look-album metadata only after CalendarView mounts for a real signed-in member.
  useEffect(() => {
    const reqOwnerId = albumOwnerId;
    albumOwnerRef.current = reqOwnerId;
    if (!reqOwnerId || !matchesExpectedDeviceOwner(reqOwnerId)) {
      setAlbumSummaryState({ ownerId: '', value: EMPTY_ALBUM_SUMMARY });
      setRememberedLookState({ ownerId: '', value: null });
      setPhotoDayKeysState({ ownerId: '', value: EMPTY_PHOTO_DAY_KEYS });
      return undefined;
    }
    let cancelled = false;
    const reqLoadGen = albumLoadGenRef.current;
    Promise.all([
      readLookAlbumOwnerState(reqOwnerId),
      countAndBytes(reqOwnerId),
      findRemembered(reqOwnerId, todayStr),
      listLookDaysInRange(reqOwnerId, visibleRange.from, visibleRange.to),
    ])
      .then(([ownerState, summary, remembered, days]) => {
        if (
          cancelled ||
          albumOwnerRef.current !== reqOwnerId ||
          albumLoadGenRef.current !== reqLoadGen ||
          !matchesExpectedDeviceOwner(reqOwnerId)
        ) {
          return;
        }
        if (!ownerState) {
          setAlbumSummaryState({ ownerId: '', value: EMPTY_ALBUM_SUMMARY });
          setRememberedLookState({ ownerId: '', value: null });
          setPhotoDayKeysState({ ownerId: '', value: EMPTY_PHOTO_DAY_KEYS });
          setDrawerLookEntryState({ ownerId: '', value: null });
          albumHistoryActiveRef.current = false;
          setAlbumOpenState({ ownerId: '', open: false, initialFocusKey: null });
          return;
        }
        if (ownerState.closed) {
          albumLoadGenRef.current += 1;
          setClosedAlbumOwnerId(reqOwnerId);
          setAlbumSummaryState({ ownerId: '', value: EMPTY_ALBUM_SUMMARY });
          setRememberedLookState({ ownerId: '', value: null });
          setPhotoDayKeysState({ ownerId: '', value: EMPTY_PHOTO_DAY_KEYS });
          setDrawerLookEntryState({ ownerId: '', value: null });
          albumHistoryActiveRef.current = false;
          setAlbumOpenState({ ownerId: '', open: false, initialFocusKey: null });
          return;
        }
        setClosedAlbumOwnerId((prev) => (prev === reqOwnerId ? '' : prev));
        setAlbumSummaryState({ ownerId: reqOwnerId, value: summary });
        setRememberedLookState({ ownerId: reqOwnerId, value: remembered });
        setPhotoDayKeysState({ ownerId: reqOwnerId, value: buildLookDayKeySet(days) });
      })
      .catch(() => {
        if (
          cancelled ||
          albumOwnerRef.current !== reqOwnerId ||
          albumLoadGenRef.current !== reqLoadGen ||
          !matchesExpectedDeviceOwner(reqOwnerId)
        ) {
          return;
        }
        setAlbumSummaryState({ ownerId: '', value: EMPTY_ALBUM_SUMMARY });
        setRememberedLookState({ ownerId: '', value: null });
        setPhotoDayKeysState({ ownerId: '', value: EMPTY_PHOTO_DAY_KEYS });
        setDrawerLookEntryState({ ownerId: '', value: null });
        albumHistoryActiveRef.current = false;
        setAlbumOpenState({ ownerId: '', open: false, initialFocusKey: null });
      });
    return () => {
      cancelled = true;
    };
  }, [albumOwnerId, todayStr, visibleRange.from, visibleRange.to, refreshKey, albumRefreshNonce]);

  useEffect(() => {
    const reqOwnerId = albumOwnerId;
    if (
      !drawerOpen ||
      !reqOwnerId ||
      !matchesExpectedDeviceOwner(reqOwnerId) ||
      closedAlbumOwnerId === reqOwnerId
    ) {
      setDrawerLookEntryState({ ownerId: '', value: null });
      return undefined;
    }
    let cancelled = false;
    const reqLoadGen = albumLoadGenRef.current;
    Promise.all([
      readLookAlbumOwnerState(reqOwnerId),
      getLatestLookForDay(reqOwnerId, selectedDate),
    ])
      .then(([ownerState, entry]) => {
        if (
          cancelled ||
          albumOwnerRef.current !== reqOwnerId ||
          albumLoadGenRef.current !== reqLoadGen ||
          !matchesExpectedDeviceOwner(reqOwnerId)
        ) {
          return;
        }
        if (!ownerState) {
          setDrawerLookEntryState({ ownerId: '', value: null });
          return;
        }
        if (ownerState.closed) {
          albumLoadGenRef.current += 1;
          setClosedAlbumOwnerId(reqOwnerId);
          setDrawerLookEntryState({ ownerId: '', value: null });
          albumHistoryActiveRef.current = false;
          setAlbumOpenState({ ownerId: '', open: false, initialFocusKey: null });
          return;
        }
        setDrawerLookEntryState({ ownerId: reqOwnerId, value: entry });
      })
      .catch(() => {
        if (
          cancelled ||
          albumOwnerRef.current !== reqOwnerId ||
          albumLoadGenRef.current !== reqLoadGen ||
          !matchesExpectedDeviceOwner(reqOwnerId)
        ) {
          return;
        }
        setDrawerLookEntryState({ ownerId: reqOwnerId, value: null });
      });
    return () => {
      cancelled = true;
    };
  }, [drawerOpen, albumOwnerId, closedAlbumOwnerId, selectedDate, albumRefreshNonce]);

  useEffect(() => {
    if ((!isCurrentAlbumOwner || albumOpenState.ownerId !== albumOwnerId) && albumOpenState.open) {
      albumHistoryActiveRef.current = false;
      setAlbumOpenState({ ownerId: '', open: false, initialFocusKey: null });
    }
  }, [isCurrentAlbumOwner, albumOwnerId, albumOpenState.ownerId, albumOpenState.open]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onPopState = (ev) => {
      if (!albumHistoryActiveRef.current) return;
      if (ev?.state && ev.state.lookAlbumOpen) return;
      albumHistoryActiveRef.current = false;
      setAlbumOpenState({ ownerId: '', open: false, initialFocusKey: null });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (prevAlbumOpenRef.current && !albumOpen) {
      const opener = albumOpenerRef.current;
      albumOpenerRef.current = null;
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    }
    prevAlbumOpenRef.current = albumOpen;
  }, [albumOpen]);

  const handleOpenLookAlbum = useCallback((focusKey = null, triggerEl = null) => {
    if (!isCurrentAlbumOwner || !matchesExpectedDeviceOwner(albumOwnerId)) return;
    albumOpenerRef.current =
      triggerEl ||
      (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    if (typeof window !== 'undefined' && window.history && !albumHistoryActiveRef.current) {
      const nextState = { ...(window.history.state || {}), lookAlbumOpen: true };
      window.history.pushState(nextState, '');
      albumHistoryActiveRef.current = true;
    }
    setAlbumOpenState({
      ownerId: albumOwnerId,
      open: true,
      initialFocusKey: focusKey || null,
    });
  }, [albumOwnerId]);

  const handleCloseLookAlbum = useCallback(() => {
    if (typeof window !== 'undefined' && albumHistoryActiveRef.current) {
      albumHistoryActiveRef.current = false;
      window.history.back();
      return;
    }
    setAlbumOpenState({ ownerId: '', open: false, initialFocusKey: null });
  }, []);

  const handleOpenLookAlbumFromDrawer = useCallback(
    (entryKey) => {
      const dayCell =
        typeof document !== 'undefined'
          ? document.querySelector(`[data-calendar-date="${selectedDate}"]`)
          : null;
      setDrawerOpen(false);
      handleOpenLookAlbum(
        entryKey,
        dayCell instanceof HTMLElement ? dayCell : albumOpenerRef.current
      );
    },
    [handleOpenLookAlbum, selectedDate]
  );

  const handleRewearLookEntry = useCallback(
    (entry) => {
      if (!entry) return;
      const copy = getLookAlbumCopy(lang);
      const resolved = resolveRewearGarments(entry.garments, activeGarments);
      if (resolved.matchedIds.length === 0) {
        triggerHaptic('warning');
        showToast?.(copy.allMissingNotice);
        return;
      }
      if (typeof window !== 'undefined' && albumHistoryActiveRef.current) {
        albumHistoryActiveRef.current = false;
        const cleanState = { ...(window.history.state || {}) };
        delete cleanState.lookAlbumOpen;
        window.history.replaceState(cleanState, '');
      }
      setAlbumOpenState({ ownerId: '', open: false, initialFocusKey: null });
      const missingNotice = formatMissingGarmentsNotice(resolved.missingCount, lang);
      onTryLookInOutfits?.(resolved.matchedIds, entry.outfitLabel || '', {
        fallbackGarments: resolved.matchedGarments,
        customToast: missingNotice || undefined,
        emptyToast: copy.allMissingNotice,
      });
    },
    [activeGarments, lang, onTryLookInOutfits, showToast]
  );

  const handleAlbumChanged = useCallback(() => {
    setAlbumRefreshNonce((n) => n + 1);
  }, []);

  const garmentMap = useMemo(
    () => buildCalendarGarmentMap({ garments: resolvedGarments, logs, outfits }),
    [resolvedGarments, logs, outfits]
  );

  const primaryCalendarEntry = useMemo(
    () =>
      selectPrimaryCalendarEntry(logs, {
        selectedDate,
        preferredEntryId: drawerEntryId,
        todayStr,
      }),
    [logs, selectedDate, drawerEntryId, todayStr]
  );

  const buildPrimaryGoogleCalendarUrl = () => {
    if (!primaryCalendarEntry) return '';
    const date = String(primaryCalendarEntry.worn_date || '').slice(0, 10);
    const defaultTitle = tx(lang, 'iNVTRY 코디', 'iNVTRY outfit');
    if (!includeGoogleCalendarDetails) {
      return buildGoogleCalendarUrl({
        title: defaultTitle,
        date,
      });
    }
    // With details on, use the same title the calendar shows for this entry.
    const title = resolveEntryTitle(primaryCalendarEntry, outfits, lang) || defaultTitle;
    const itemNames = resolveEntryItems(primaryCalendarEntry, outfits, garmentMap)
      .map((item) => localizeGarmentName(item?.name, lang))
      .filter(Boolean);
    return buildGoogleCalendarUrl({
      title,
      date,
      itemNames,
    });
  };

  const handleNavigatePeriod = useCallback(
    (direction) => {
      setCursorDate((prev) =>
        viewMode === 'week' ? shiftIsoDate(prev, direction * 7) : shiftIsoMonth(prev, direction)
      );
    },
    [viewMode]
  );

  const handleJumpToday = useCallback(() => {
    pendingRolloverRef.current = null;
    cursorDateRef.current = todayStr;
    selectedDateRef.current = todayStr;
    setCursorDate(todayStr);
    setSelectedDate(todayStr);
  }, [todayStr]);

  const handleSelectDate = useCallback((dateStr, entryId = null) => {
    pendingRolloverRef.current = null;
    selectedDateRef.current = dateStr;
    cursorDateRef.current = dateStr;
    drawerOpenRef.current = true;
    setSelectedDate(dateStr);
    setCursorDate(dateStr);
    setDrawerEntryId(entryId);
    setDrawerOpen(true);
  }, []);

  const handleDrawerChangeDate = useCallback((nextDate) => {
    pendingRolloverRef.current = null;
    selectedDateRef.current = nextDate;
    cursorDateRef.current = nextDate;
    setSelectedDate(nextDate);
    setCursorDate(nextDate);
    setDrawerEntryId(null);
  }, []);

  const handleSaveDrawerEntry = async ({
    existingEntry,
    worn_date,
    outfit_id,
    item_ids,
    selectionChanged = true,
    outfitChanged = true,
    keepUnreadableItems = false,
    unreadableItemCount = 0,
    hiddenItemCount = 0,
    status,
    weather_summary,
    temp_c,
    note,
  }) => {
    if (!guardUserPermission(user, 'btn:calendar:log_wear')) return;
    const rawSelectedItemIds = Array.isArray(item_ids)
      ? Array.from(new Set(item_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)))
      : [];
    const hasOutfit = Number.isFinite(Number(outfit_id)) && Number(outfit_id) > 0;
    const hasSelectionChanged = existingEntry ? Boolean(selectionChanged) : true;
    const hasOutfitChanged = existingEntry ? Boolean(outfitChanged) : true;
    const entryHiddenItemCount = Math.max(
      Number(hiddenItemCount) || 0,
      getHiddenItemCount(existingEntry)
    );
    const hasHiddenOutfit = Boolean(existingEntry && isHiddenOutfit(existingEntry));
    const hasPreservedUnreadable = Boolean(
      existingEntry &&
        ((keepUnreadableItems && unreadableItemCount > 0) || entryHiddenItemCount > 0)
    );
    if (
      rawSelectedItemIds.length === 0 &&
      !hasOutfit &&
      !hasPreservedUnreadable &&
      !hasHiddenOutfit &&
      !(existingEntry && !hasSelectionChanged && !hasOutfitChanged)
    ) {
      setDrawerError(
        tx(
          lang,
          '착용한 옷이나 코디를 1개 이상 선택해 주세요.',
          'Please select at least one item or outfit.'
        )
      );
      return;
    }
    const matchedOutfit = hasOutfit
      ? outfits.find((o) => Number(o.id) === Number(outfit_id)) || null
      : null;
    const keepInactive = Boolean(existingEntry);
    const outfitSplit = matchedOutfit
      ? splitOutfitWishlistItemIds(matchedOutfit, garmentMap, { keepInactive })
      : { ownedIds: [], wishlistIds: [], inactiveIds: [] };
    const wishlistSelectedIds = rawSelectedItemIds.filter((id) =>
      Boolean(garmentMap.get(id)?.is_wishlist)
    );
    const inactiveSelectedIds = keepInactive
      ? []
      : rawSelectedItemIds.filter((id) => {
          const item = garmentMap.get(id);
          return Boolean(item && !item.is_wishlist && !isActiveClosetGarment(item));
        });
    let selectedItemIds = rawSelectedItemIds.filter((id) => {
      const item = garmentMap.get(id);
      if (item?.is_wishlist) return false;
      if (!keepInactive && item && !isActiveClosetGarment(item)) return false;
      return true;
    });
    const outfitIdSet = new Set([
      ...outfitSplit.ownedIds,
      ...outfitSplit.wishlistIds,
      ...outfitSplit.inactiveIds,
    ]);
    const outfitContributed =
      Boolean(matchedOutfit) &&
      (rawSelectedItemIds.length === 0 || rawSelectedItemIds.some((id) => outfitIdSet.has(id)));
    const clientSkippedInactiveIds = keepInactive
      ? []
      : Array.from(
          new Set([
            ...inactiveSelectedIds,
            ...(outfitContributed ? outfitSplit.inactiveIds : []),
          ])
        );
    if (selectedItemIds.length === 0 && wishlistSelectedIds.length > 0) {
      setDrawerError(
        tx(
          lang,
          '사고 싶은 옷은 착용 캘린더에 기록할 수 없습니다.',
          'Wishlist items cannot be logged on your wear calendar.'
        )
      );
      return;
    }
    if (selectedItemIds.length === 0 && inactiveSelectedIds.length > 0) {
      setDrawerError(tx(lang, ALL_INACTIVE_OUTFIT_KO, ALL_INACTIVE_OUTFIT_EN));
      return;
    }
    if (selectedItemIds.length === 0 && matchedOutfit) {
      if (outfitSplit.ownedIds.length === 0 && outfitSplit.wishlistIds.length > 0) {
        setDrawerError(
          tx(
            lang,
            '사고 싶은 옷은 착용 캘린더에 기록할 수 없습니다.',
            'Wishlist items cannot be logged on your wear calendar.'
          )
        );
        return;
      }
      if (outfitSplit.ownedIds.length === 0 && outfitSplit.inactiveIds.length > 0) {
        setDrawerError(tx(lang, ALL_INACTIVE_OUTFIT_KO, ALL_INACTIVE_OUTFIT_EN));
        return;
      }
      if (outfitSplit.wishlistIds.length > 0 || outfitSplit.inactiveIds.length > 0) {
        selectedItemIds = outfitSplit.ownedIds;
      }
    }
    const savedIsSample = Boolean(!user || user.isSampleDemo || isSiteDemoUser(user));
    const savedMemberId = savedIsSample ? 'sample' : String(user?.id ?? '').trim();
    const savedClosetOwner = String(activeCloset || 'sample').trim() || 'sample';
    const savedIsBrowserOnly = browserOnlyCalendar;
    const savedStatus = status === 'planned' ? 'planned' : 'worn';
    const savedIsEdit = keepInactive;
    const savedWornDate = String(worn_date || '').slice(0, 10);
    const savedTodayDate = String(todayStr || '').slice(0, 10);

    setSaving(true);
    setDrawerError('');
    let didSave = false;
    let serverSkippedInactiveIds = [];
    let beforeGarmentsSnapshot = activeGarments;
    let afterGarmentsSnapshot = null;
    const resolvedSavedItemIds =
      selectedItemIds.length > 0 ? selectedItemIds : outfitSplit.ownedIds;
    try {
      if (savedIsBrowserOnly) {
        const dateChanged =
          !existingEntry || savedWornDate !== String(existingEntry.worn_date || '').slice(0, 10);
        const statusChanged =
          !existingEntry || savedStatus !== String(existingEntry.status || 'worn');
        if (
          (dateChanged || statusChanged) &&
          isFutureWornDisallowed(savedWornDate, savedStatus, savedTodayDate)
        ) {
          triggerHaptic('warning');
          setDrawerError(tx(lang, FUTURE_WORN_ERROR_KO, FUTURE_WORN_ERROR_EN));
          return;
        }
        const outfitItemsMap = buildDemoOutfitItemsMap(outfits);
        beforeGarmentsSnapshot = withDemoWearLogs(
          activeGarments,
          savedClosetOwner,
          outfitItemsMap
        );
        const preservedDemoItemIds =
          existingEntry && !hasSelectionChanged
            ? Array.isArray(existingEntry.item_ids)
              ? existingEntry.item_ids
              : []
            : existingEntry && hasPreservedUnreadable
              ? Array.from(
                  new Set([
                    ...resolvedSavedItemIds,
                    ...(Array.isArray(existingEntry.item_ids)
                      ? existingEntry.item_ids.filter((id) => !garmentMap.has(Number(id)))
                      : []),
                  ])
                )
              : resolvedSavedItemIds;
        /** @type {{ ok: boolean; code?: string; skipped_inactive_ids: number[] }} */
        const demoSave = saveDemoCalendarLogWithResult(
          {
            id: existingEntry ? existingEntry.id : null,
            closet_owner: savedClosetOwner,
            worn_date: savedWornDate,
            outfit_id:
              existingEntry && !hasOutfitChanged
                ? existingEntry.outfit_id ?? null
                : hasOutfit
                  ? Number(outfit_id)
                  : null,
            item_ids: preservedDemoItemIds,
            status: savedStatus,
            weather_summary,
            temp_c,
            note,
          },
          { garmentMap, outfitItemsById: outfitItemsMap }
        );
        if (!demoSave.ok) {
          triggerHaptic('warning');
          setDrawerError(
            demoSave.code === 'GARMENT_INACTIVE'
              ? tx(lang, ALL_INACTIVE_OUTFIT_KO, ALL_INACTIVE_OUTFIT_EN)
              : demoSave.code === 'FUTURE_WORN'
                ? tx(lang, FUTURE_WORN_ERROR_KO, FUTURE_WORN_ERROR_EN)
                : demoSave.code === 'WISHLIST'
                  ? tx(
                      lang,
                      '사고 싶은 옷은 착용 캘린더에 기록할 수 없습니다.',
                      'Wishlist items cannot be logged on your wear calendar.'
                    )
                  : tx(
                      lang,
                      '이 브라우저에 저장하지 못했어요. 저장 공간이나 사생활 보호 설정을 확인해 주세요.',
                      'Could not save in this browser. Check storage space or privacy settings.'
                    )
          );
          return;
        }
        serverSkippedInactiveIds = demoSave.skipped_inactive_ids;
        // 코디 번호만 있는 옛 기록은 코디 목록 없이는 셀 수 없습니다. 그때는 전후 숫자를 말하지 않습니다.
        const wearCountsKnown =
          outfitsCheckedCloset === savedClosetOwner || !hasDemoOutfitOnlyWearLogs(savedClosetOwner);
        afterGarmentsSnapshot = wearCountsKnown
          ? withDemoWearLogs(activeGarments, savedClosetOwner, outfitItemsMap)
          : null;
      } else if (existingEntry) {
        /** @type {Record<string, any>} */
        const patchRes = await apiFetch(`/calendar/${existingEntry.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            worn_date: savedWornDate,
            status: savedStatus,
            weather_summary,
            temp_c,
            note,
            ...(hasOutfitChanged ? { outfit_id: hasOutfit ? Number(outfit_id) : null } : {}),
            ...(hasSelectionChanged ? { item_ids: selectedItemIds } : {}),
            ...(hasPreservedUnreadable ? { keep_unreadable_items: true } : {}),
          }),
        });
        if (Array.isArray(patchRes?.skipped_inactive_ids)) {
          serverSkippedInactiveIds = patchRes.skipped_inactive_ids;
        }
      } else {
        /** @type {Record<string, any>} */
        const postRes = await apiFetch('/calendar', {
          method: 'POST',
          body: JSON.stringify({
            closet_owner: savedClosetOwner,
            worn_date: savedWornDate,
            outfit_id: hasOutfit ? Number(outfit_id) : null,
            item_ids: selectedItemIds,
            status: savedStatus,
            weather_summary,
            temp_c,
            note,
          }),
        });
        if (Array.isArray(postRes?.skipped_inactive_ids)) {
          serverSkippedInactiveIds = postRes.skipped_inactive_ids;
        }
        if (savedStatus === 'worn') {
          trackProductEvent('wear_logged', { status: savedStatus, source: 'calendar' });
        }
      }
      didSave = true;

      triggerHaptic('selection');
      await reloadCalendar();
      onClosetUpdated?.();
      if (savedWornDate && savedWornDate !== selectedDate) {
        pendingRolloverRef.current = null;
        selectedDateRef.current = savedWornDate;
        cursorDateRef.current = savedWornDate;
        setSelectedDate(savedWornDate);
        setCursorDate(savedWornDate);
      }
      setDrawerOpen(false);
    } catch (err) {
      setDrawerError(
        err?.data?.code === 'GARMENT_INACTIVE'
          ? tx(lang, ALL_INACTIVE_OUTFIT_KO, ALL_INACTIVE_OUTFIT_EN)
          : localizeApiMessage(err?.message, lang) ||
              tx(lang, '일정 저장에 실패했습니다.', 'Failed to save calendar entry.')
      );
    } finally {
      setSaving(false);
    }

    if (didSave) {
      const skippedInactiveCount = new Set(
        [...clientSkippedInactiveIds, ...serverSkippedInactiveIds]
          .map(Number)
          .filter((n) => Number.isFinite(n) && n > 0)
      ).size;
      if (skippedInactiveCount > 0) {
        showToast?.(
          tx(
            lang,
            `기부하거나 정리한 옷 ${skippedInactiveCount}벌은 빼고 저장했어요.`,
            `Saved without ${skippedInactiveCount} ${skippedInactiveCount === 1 ? 'item' : 'items'} you donated, sold or archived.`
          )
        );
      }
      void onEntrySaved?.({
        memberId: savedMemberId,
        isSample: savedIsSample,
        status: savedStatus,
        itemIds: resolvedSavedItemIds,
        wornDate: savedWornDate,
        todayDate: savedTodayDate,
        outfitId: hasOutfit ? Number(outfit_id) : null,
        isEdit: savedIsEdit,
        closetOwner: savedClosetOwner,
        garmentsSnapshot: beforeGarmentsSnapshot,
        afterGarmentsSnapshot,
      });
    }
  };

  const handleDeleteDrawerEntry = async (logId) => {
    if (!guardUserPermission(user, 'btn:calendar:log_wear')) return;
    setSaving(true);
    setDrawerError('');
    try {
      if (browserOnlyCalendar) {
        const deleted = deleteDemoCalendarLog(logId);
        if (!deleted) {
          triggerHaptic('warning');
          setDrawerError(
            tx(
              lang,
              '이 브라우저에 저장하지 못했어요. 저장 공간이나 사생활 보호 설정을 확인해 주세요.',
              'Could not save in this browser. Check storage space or privacy settings.'
            )
          );
          return;
        }
      } else {
        // Read raw rows at press time so a retry after LOG_CHANGED sends the reloaded values.
        const storedRow = logsRef.current.find((l) => Number(l?.id) === Number(logId)) || null;
        // Offline, or for an entry the server doesn't have yet, nothing can be compared: the plain
        // delete goes to the queue. Any other delete carries the comparison, and one that fails on
        // the way is never sent again without it.
        const comparable = Number(logId) > 0 && !isEffectivelyOffline();
        if (comparable && !storedRow) {
          throw new ApiError('LOG_CHANGED', { status: 409, data: { error: 'LOG_CHANGED' } });
        }
        await apiFetch(`/calendar/${logId}`, {
          method: 'DELETE',
          ...(comparable
            ? { body: JSON.stringify({ expect: buildExpectedFromStoredLog(storedRow) }) }
            : {}),
        });
      }
      triggerHaptic('selection');
      const nextLogs = await reloadCalendar({ deletedLogId: logId });
      onClosetUpdated?.();
      const remainingForDay = nextLogs.filter(
        (l) => String(l.worn_date || '').slice(0, 10) === selectedDate
      );
      if (remainingForDay.length === 0) {
        setDrawerOpen(false);
      } else {
        setDrawerEntryId(remainingForDay[0].id);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.data?.error === 'LOG_CHANGED') {
        triggerHaptic('warning');
        const beforeReloadSeq = reloadSeqRef.current;
        const nextLogs = await reloadCalendar();
        // reloadCalendar returns [] on error or when superseded; treat it as gone only if committed.
        const reloadCommitted =
          nextLogs === logsRef.current || reloadSeqRef.current > beforeReloadSeq + 1;
        if (reloadCommitted) {
          const effectiveLogs = logsRef.current;
          if (!effectiveLogs.some((l) => Number(l?.id) === Number(logId))) {
            const remainingForDay = effectiveLogs.filter(
              (l) => String(l.worn_date || '').slice(0, 10) === selectedDate
            );
            if (remainingForDay.length === 0) {
              setDrawerOpen(false);
            } else {
              setDrawerEntryId(remainingForDay[0].id);
            }
            return;
          }
        }
        setDrawerError(
          tx(
            lang,
            '다른 곳에서 이 기록이 바뀌었어요. 바뀐 내용을 확인하고 다시 지워 주세요.',
            'This entry was changed somewhere else. Check it and delete it again.'
          )
        );
        return;
      }
      if (err instanceof ApiError && err.isBackendUnavailable) {
        setDrawerError(
          tx(
            lang,
            '지워졌는지 확인하지 못했어요. 연결을 확인하고 다시 지워 주세요.',
            'Could not confirm the delete. Check your connection and delete it again.'
          )
        );
        return;
      }
      setDrawerError(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '삭제에 실패했습니다.', 'Failed to delete entry.')
      );
    } finally {
      setSaving(false);
    }
  };

  const handleExportIcs = async () => {
    if (!guardUserPermission(user, 'btn:calendar:export_ics')) return;
    let ics = '';
    const token = getStoredToken();
    if (token && !browserOnlyCalendar && lang !== 'en' && !isStaticStandaloneWithoutApi()) {
      try {
        const res = await fetch(
          `${getConfiguredApiBaseUrl()}/calendar/ics?closet=${encodeURIComponent(activeCloset)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        if (res.ok) ics = await res.text();
      } catch {
        // Fallback to local ICS synthesis
      }
    }
    if (!ics) {
      ics = buildIcsText(logs, outfits, lang);
    }
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'wardrobe-calendar.ics';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    if (icsRevokeTimerRef.current) {
      clearTimeout(icsRevokeTimerRef.current);
    }
    icsRevokeTimerRef.current = setTimeout(() => {
      URL.revokeObjectURL(url);
      icsRevokeTimerRef.current = null;
    }, 800);
  };

  const googleCalendarLabel = tx(lang, 'Google 캘린더에 추가', 'Add to Google Calendar');
  const googleCalendarDetailsLabel = tx(lang, '코디 정보 포함', 'Include outfit details');

  const handleGoogleCalendarClick = () => {
    if (!primaryCalendarEntry) return;
    if (!guardUserPermission(user, 'btn:calendar:export_ics')) return;
    if (!hasPremiumFeatureAccess(user)) {
      if (typeof onRequestPremiumFeature === 'function') {
        onRequestPremiumFeature('calendar_export');
      }
      return;
    }
    const url = buildPrimaryGoogleCalendarUrl();
    if (!url) return;
    triggerHaptic('selection');
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <section className="hig-screen-container" aria-label="Calendar">
      <header className="hig-top-bar">
        <div className="hig-top-bar-left ui-nav-utility-group">
          <button
            type="button"
            className="hig-circle-icon-btn is-subtle"
            data-calendar-packing-btn="true"
            onClick={() => {
              triggerHaptic('selection');
              setPackingOpen(true);
            }}
            aria-label={tx(lang, '여행 짐 싸기', 'Travel Packing')}
            title={tx(lang, '여행 짐 싸기', 'Travel Packing')}
          >
            <Luggage size={18} />
          </button>
          <button
            type="button"
            className="hig-circle-icon-btn"
            onClick={() => {
              if (!guardUserPermission(user, 'btn:calendar:log_wear')) return;
              triggerHaptic('selection');
              setDrawerEntryId(null);
              setDrawerOpen(true);
            }}
            aria-label={tx(lang, '착용 일정 추가', 'Add Outfit Entry')}
          >
            <Plus size={20} strokeWidth={2.2} />
          </button>
        </div>
        <div className="hig-top-bar-titles">
          <AppHeaderBrand effectiveTheme={theme} lang={lang} />
        </div>
        <div className="hig-top-bar-actions">
          <TopRightUtilityActions
            skinProfile={skinProfile}
            lang={lang}
            onOpenProfile={onOpenProfile}
            onOpenAccount={onOpenAccount}
          />
        </div>
      </header>

      <div className="hig-sub-header-row">
        <h1 className="hig-screen-title hig-sub-screen-title">CALENDAR</h1>
        <span className="hig-item-count tabular-nums">
          {tx(
            lang,
            `${logs.length}건 기록`,
            `${logs.length} ${logs.length === 1 ? 'ENTRY' : 'ENTRIES'}`
          )}
        </span>
      </div>

      {logs.length > 0 && (
        <div className="cal-ed-export-row" data-calendar-export-row="true">
          <button
            type="button"
            className="cal-ed-export-btn"
            onClick={() => {
              if (onRequestPremiumFeature) {
                onRequestPremiumFeature('calendar_export', handleExportIcs);
                return;
              }
              handleExportIcs();
            }}
            aria-label={tx(lang, '캘린더 내보내기', 'Export Calendar (.ics)')}
          >
            <Download size={16} aria-hidden="true" />
            <span>{tx(lang, '내보내기', 'Export')}</span>
          </button>
          {primaryCalendarEntry && (
            <>
              <button
                type="button"
                className="cal-ed-export-btn"
                data-calendar-google-link="true"
                onClick={handleGoogleCalendarClick}
                aria-label={googleCalendarLabel}
              >
                <CalendarPlus size={16} aria-hidden="true" />
                <span>{tx(lang, 'Google 캘린더', 'Google Calendar')}</span>
              </button>
              <label className="cal-ed-gcal-details-toggle">
                <input
                  type="checkbox"
                  data-calendar-google-details-toggle="true"
                  checked={includeGoogleCalendarDetails}
                  onChange={(e) => setIncludeGoogleCalendarDetails(e.target.checked)}
                />
                <span>{googleCalendarDetailsLabel}</span>
              </label>
            </>
          )}
        </div>
      )}

      {/* Daily Attendance Check-In & i Coin Economy Banner */}
      <section
        className="cal-ed-attendance-card"
        data-calendar-attendance-card="true"
        aria-label={tx(lang, '출석 체크 리워드', 'Daily Attendance Rewards')}
      >
        <div className="cal-ed-attendance-info">
          <div className="cal-ed-attendance-top-row">
            <span className="cal-ed-attendance-balance tabular-nums" data-calendar-i-balance="true">
              <Coins size={14} aria-hidden="true" />
              <strong>{economyState.iBalance} i</strong>
            </span>
            <span className="cal-ed-attendance-streak tabular-nums" data-calendar-streak="true">
              <Flame size={13} aria-hidden="true" />
              <span>
                {tx(lang, `연속 ${currentAttendanceStreak}일`, `${currentAttendanceStreak}d Streak`)}
              </span>
            </span>
          </div>
          <div className="cal-ed-attendance-milestones tabular-nums">
            <span>
              {tx(
                lang,
                `매일 +${ATTENDANCE_DAILY_REWARD_I} i · 7일 연속 +${ATTENDANCE_STREAK_7_BONUS_I} i · 30일 연속 +${ATTENDANCE_STREAK_30_BONUS_I} i`,
                `Daily +${ATTENDANCE_DAILY_REWARD_I} i · 7d +${ATTENDANCE_STREAK_7_BONUS_I} i · 30d +${ATTENDANCE_STREAK_30_BONUS_I} i`
              )}
            </span>
          </div>
        </div>

        <button
          type="button"
          data-calendar-attendance-btn="true"
          disabled={attendanceClaimedToday}
          className={`cal-ed-attendance-btn tabular-nums ${
            attendanceClaimedToday ? 'is-claimed' : ''
          }`.trim()}
          onClick={handleClaimAttendance}
        >
          {attendanceClaimedToday ? (
            <>
              <Check size={15} strokeWidth={2.6} aria-hidden="true" />
              <span>{tx(lang, '오늘 출석 완료', 'Checked In')}</span>
            </>
          ) : (
            <>
              <Plus size={15} strokeWidth={2.6} aria-hidden="true" />
              <span>
                {tx(lang, `출석 체크 (+${ATTENDANCE_DAILY_REWARD_I} i)`, `Check In (+${ATTENDANCE_DAILY_REWARD_I} i)`)}
              </span>
            </>
          )}
        </button>
      </section>

      {loading ? (
        <div className="hig-wardrobe-grid">
          {[1, 2, 3, 4].map((k) => (
            <div key={k} className="hig-squircle-skeleton" />
          ))}
        </div>
      ) : (
        <>
          {!browserOnlyCalendar &&
            rangeLoading &&
            rangeLoading.scopeKey === calendarScopeKey &&
            rangeLoading.monthKey === visibleRange.monthKey && (
              <p
                className="cal-ed-future-hint"
                role="status"
                data-calendar-range-loading="true"
                style={{ marginBottom: 8 }}
              >
                {tx(lang, '이 달의 기록을 불러오는 중이에요.', "Loading this month's records...")}
              </p>
            )}
          {!browserOnlyCalendar &&
            rangeError &&
            rangeError.scopeKey === calendarScopeKey &&
            rangeError.monthKey === visibleRange.monthKey && (
              <div
                role="status"
                data-calendar-range-error="true"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                  marginBottom: 8,
                }}
              >
                <p className="cal-ed-future-hint" style={{ margin: 0 }}>
                  {tx(lang, '이 달의 기록을 불러오지 못했어요.', "Could not load this month's records.")}{' '}
                </p>
                <button
                  type="button"
                  className="cal-ed-export-btn"
                  onClick={() => {
                    setRangeError(null);
                    setRangeRetryNonce((n) => n + 1);
                  }}
                >
                  {tx(lang, '다시 시도', 'Try again')}
                </button>
              </div>
            )}
          {!browserOnlyCalendar &&
            rangeTruncated &&
            rangeTruncated.scopeKey === calendarScopeKey &&
            rangeTruncated.monthKey === visibleRange.monthKey && (
              <p
                className="cal-ed-future-hint"
                role="status"
                data-calendar-range-truncated="true"
                style={{ marginBottom: 8 }}
              >
                {tx(
                  lang,
                  '이 달의 기록이 많아 일부만 보여요',
                  'This month has too many records to show them all'
                )}
              </p>
            )}
          {isCurrentAlbumOwner && rememberedLook ? (
            <RememberedLookCard
              remembered={rememberedLook}
              lang={lang}
              onOpenAlbum={handleOpenLookAlbum}
              onRewear={handleRewearLookEntry}
            />
          ) : null}
          <CalendarLookbookGrid
            logs={logs}
            outfits={outfits}
            garmentMap={garmentMap}
            lang={lang}
            viewMode={viewMode}
            onChangeViewMode={setViewMode}
            cursorDate={cursorDate}
            selectedDate={selectedDate}
            todayStr={todayStr}
            attendanceDates={economyState.attendanceDates}
            photoDayKeys={photoDayKeys}
            belowGridSlot={
              isCurrentAlbumOwner ? (
                <button
                  type="button"
                  data-testid="look-album-open"
                  className={`look-quiet-row ${albumSummary.count === 0 ? 'is-empty' : ''}`.trim()}
                  onClick={(ev) => {
                    triggerHaptic('selection');
                    handleOpenLookAlbum(null, ev.currentTarget);
                  }}
                >
                  <span>{formatQuietRowText(albumSummary.count, lang)}</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              ) : null
            }
            onNavigatePeriod={handleNavigatePeriod}
            onJumpToday={handleJumpToday}
            onSelectDate={handleSelectDate}
          />
        </>
      )}

      <CalendarSlideOverDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        selectedDate={selectedDate}
        initialEntryId={drawerEntryId}
        onChangeDate={handleDrawerChangeDate}
        todayStr={todayStr}
        activeCloset={activeCloset || 'sample'}
        logs={logs}
        outfits={outfits}
        garments={activeGarments}
        garmentMap={garmentMap}
        liveWeather={liveWeather}
        preferredLookItemIds={preferredLookItemIds}
        dayLookEntry={drawerLookEntry}
        onOpenLookAlbumAt={handleOpenLookAlbumFromDrawer}
        lang={lang}
        saving={saving}
        saveError={drawerError}
        onSaveEntry={handleSaveDrawerEntry}
        onDeleteEntry={handleDeleteDrawerEntry}
      />

      <TravelPackingSheet
        open={packingOpen}
        onClose={() => setPackingOpen(false)}
        activeCloset={activeCloset}
        garments={activeGarments}
        lang={lang}
        showToast={showToast}
      />

      {albumOpen && albumOwnerId ? (
        <Suspense fallback={null}>
          <LookAlbumView
            key={albumOwnerId}
            ownerId={albumOwnerId}
            todayStr={todayStr}
            lang={lang}
            initialFocusKey={albumInitialFocusKey}
            onClose={handleCloseLookAlbum}
            onRewearEntry={handleRewearLookEntry}
            onAlbumChanged={handleAlbumChanged}
          />
        </Suspense>
      ) : null}
    </section>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarPlus, Check, Coins, Download, Flame, Luggage, Plus } from 'lucide-react';
import {
  apiFetch,
  getConfiguredApiBaseUrl,
  getStoredToken,
  isSiteDemoUser,
  isStaticStandaloneWithoutApi,
} from '../utils/api.ts';
import {
  buildDemoOutfitItemsMap,
  deleteDemoCalendarLog,
  listDemoCalendarLogs,
  saveDemoCalendarLogWithResult,
  hasDemoOutfitOnlyWearLogs,
  withDemoWearLogs,
} from '../services/demoCalendarStore.ts';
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
  hasOwnedStoredEconomyState,
  loadStoredEconomyState,
  saveStoredEconomyState,
} from '../utils/stageBackgroundCatalog.ts';
import {
  getCurrentDeviceMemberId,
  matchesExpectedDeviceOwner,
} from '../services/deviceOwner.ts';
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
  formatIsoDateLocal,
  isUsableLiveWeather,
  resolveEntryItems,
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
  preferredLookItemIds = null,
}) {
  const [logs, setLogs] = useState([]);
  const [outfits, setOutfits] = useState([]);
  const [ownGarmentsState, setOwnGarmentsState] = useState({ closet: '', list: [] });
  // 코디 목록을 서버에서 확인한 옷장. 기기에 남은 옛 목록이나 실패는 넣지 않습니다.
  const [outfitsCheckedCloset, setOutfitsCheckedCloset] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // 저장 창이 열려 있으면 알림 캡슐이 창 뒤에 가려집니다. 실패는 창 안에 적습니다.
  const [drawerError, setDrawerError] = useState('');

  const [todayStr] = useState(() => formatIsoDateLocal(new Date()));
  const [viewMode, setViewMode] = useState('month');
  const [cursorDate, setCursorDate] = useState(todayStr);
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [drawerEntryId, setDrawerEntryId] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => {
    setDrawerError('');
  }, [drawerOpen, selectedDate, drawerEntryId]);
  const [packingOpen, setPackingOpen] = useState(false);
  const [includeGoogleCalendarDetails, setIncludeGoogleCalendarDetails] = useState(false);
  const [liveWeather, setLiveWeather] = useState(null);
  const [economyState, setEconomyState] = useState(() => loadStoredEconomyState());

  const reloadSeqRef = useRef(0);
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
  const [trackedMemberKey, setTrackedMemberKey] = useState(memberKey);
  if (trackedMemberKey !== memberKey) {
    setTrackedMemberKey(memberKey);
    setEconomyState(loadStoredEconomyState());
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

  const fetchCalendarData = useCallback(async () => {
    const q = encodeURIComponent(activeCloset || 'sample');
    const [calRes, outRes, weatherRes] = await Promise.all([
      browserOnlyCalendar
        ? Promise.resolve({ logs: listDemoCalendarLogs(activeCloset || 'sample') })
        : apiFetch(`/calendar?closet=${q}`),
      apiFetch(`/outfits?closet=${q}`),
      apiFetch(`/weather/recommendations?closet=${q}&day_target=today&weather_only=1`).catch(() => null),
    ]);
    return {
      nextLogs: calRes.logs || [],
      nextOutfits: outRes.outfits || [],
      nextOutfitsCheckedCloset:
        Array.isArray(outRes?.outfits) && !outRes?._fromOfflineCache ? activeCloset || 'sample' : '',
      nextWeather: weatherRes?.weather || null,
    };
  }, [activeCloset, browserOnlyCalendar]);

  const reloadCalendar = useCallback(async () => {
    const seq = ++reloadSeqRef.current;
    try {
      const { nextLogs, nextOutfits, nextOutfitsCheckedCloset, nextWeather } = await fetchCalendarData();
      if (seq === reloadSeqRef.current) {
        setLogs(nextLogs);
        setOutfits(nextOutfits);
        setOutfitsCheckedCloset(nextOutfitsCheckedCloset);
        const usableWeather = isUsableLiveWeather(nextWeather) ? nextWeather : null;
        setLiveWeather(usableWeather);
        if (usableWeather) {
          syncLiveWeatherSurface(usableWeather);
        }
      }
      return nextLogs;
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
  }, [fetchCalendarData, lang, showToast]);

  useEffect(() => {
    let cancelled = false;
    const seq = ++reloadSeqRef.current;
    (async () => {
      try {
        const { nextLogs, nextOutfits, nextOutfitsCheckedCloset, nextWeather } = await fetchCalendarData();
        if (cancelled || seq !== reloadSeqRef.current) return;
        setLogs(nextLogs);
        setOutfits(nextOutfits);
        setOutfitsCheckedCloset(nextOutfitsCheckedCloset);
        setLiveWeather(isUsableLiveWeather(nextWeather) ? nextWeather : null);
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
  }, [fetchCalendarData, refreshKey, lang, showToast]);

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
    return ownGarmentsState.closet === activeCloset ? ownGarmentsState.list : [];
  }, [needsOwnGarments, garments, ownGarmentsState, activeCloset]);

  const activeGarments = useMemo(
    () => filterActiveClosetGarments(resolvedGarments),
    [resolvedGarments]
  );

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
    setCursorDate(todayStr);
    setSelectedDate(todayStr);
  }, [todayStr]);

  const handleSelectDate = useCallback((dateStr, entryId = null) => {
    setSelectedDate(dateStr);
    setCursorDate(dateStr);
    setDrawerEntryId(entryId);
    setDrawerOpen(true);
  }, []);

  const handleDrawerChangeDate = useCallback((nextDate) => {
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
    const hasPreservedUnreadable = Boolean(
      existingEntry && keepUnreadableItems && unreadableItemCount > 0
    );
    if (
      rawSelectedItemIds.length === 0 &&
      !hasOutfit &&
      !hasPreservedUnreadable &&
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
            ...(hasSelectionChanged
              ? {
                  item_ids: selectedItemIds,
                  ...(hasPreservedUnreadable ? { keep_unreadable_items: true } : {}),
                }
              : {}),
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
        await apiFetch(`/calendar/${logId}`, { method: 'DELETE' });
      }
      triggerHaptic('selection');
      const nextLogs = await reloadCalendar();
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
          {tx(lang, `${logs.length}건 기록`, `${logs.length} ENTRIES`)}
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
                {tx(lang, `연속 ${economyState.attendanceStreak}일`, `${economyState.attendanceStreak}d Streak`)}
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
          onNavigatePeriod={handleNavigatePeriod}
          onJumpToday={handleJumpToday}
          onSelectDate={handleSelectDate}
        />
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
    </section>
  );
}

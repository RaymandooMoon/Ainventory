import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  CloudRain,
  CloudSun,
  RotateCcw,
  Snowflake,
  Sun,
  X,
} from 'lucide-react';
import { useModalA11y } from '../../hooks/useModalA11y.ts';
import { deleteDemoCalendarLog, listDemoCalendarLogs, saveDemoCalendarLog } from '../../services/demoCalendarStore.ts';
import {
  pickHeadlineItems,
  readMorningAutoOpen,
  writeMorningAutoOpen,
  type MorningLook,
  type MorningLookGarment,
  type MorningWeatherView,
} from '../../services/morningLook.ts';
import { ApiError, apiFetch } from '../../utils/api.ts';
import {
  localizeBrandName,
  localizeGarmentName,
  localizeOutfitTitle,
  tx,
} from '../../utils/i18n.ts';
import { pushBackHandler, triggerHaptic } from '../../utils/nativeBridge.ts';
import { getLocalDateKey } from '../../utils/tomorrowPromptPolicy.ts';
import { parseIsoDateLocal } from '../calendar/calendarHelpers.js';
import StudioGarmentImage from '../StudioGarmentImage.jsx';
import './MorningLookSheet.css';

interface StudioGarmentImageAdapterProps {
  readonly item: MorningLookGarment;
  readonly alt: string;
  readonly eager?: boolean;
  readonly fetchPriority?: string;
}

const StudioGarmentImageAdapter =
  StudioGarmentImage as unknown as ComponentType<StudioGarmentImageAdapterProps>;

interface CalendarLogRow {
  id?: number | string;
  worn_date?: string;
  status?: string;
  item_ids?: (number | string)[];
  items?: MorningLookGarment[];
  weather_summary?: string;
  temp_c?: number | string | null;
  note?: string;
}

interface SavedLogSnapshot {
  readonly id: number;
  readonly wornDate: string;
  readonly itemIds: number[];
}

function normalizeItemIdSet(rawIds: unknown): string {
  if (!Array.isArray(rawIds)) return '';
  return Array.from(
    new Set(rawIds.map(Number).filter((n) => Number.isFinite(n) && n > 0))
  )
    .sort((a, b) => a - b)
    .join(',');
}

function doesStoredLogMatchSnapshot(
  stored: CalendarLogRow,
  snapshot: SavedLogSnapshot
): boolean {
  const storedId = Number(stored.id);
  const storedDate = String(stored.worn_date || '').slice(0, 10);
  const storedStatus = String(stored.status || 'worn');
  if (!Number.isFinite(storedId) || storedId !== snapshot.id) return false;
  if (storedDate !== snapshot.wornDate) return false;
  if (storedStatus !== 'worn') return false;
  return normalizeItemIdSet(stored.item_ids) === normalizeItemIdSet(snapshot.itemIds);
}

export interface MorningLookSheetProps {
  readonly lang?: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly looks: readonly MorningLook[];
  readonly weatherView: MorningWeatherView;
  readonly closetOwner: string;
  readonly isBrowserOnly: boolean;
  readonly todayKey: string;
  readonly garments?: readonly MorningLookGarment[];
  readonly onUseLook: (look: MorningLook) => void;
  readonly onOpenCalendar: () => void;
  readonly onOpenCloset?: () => void;
  readonly onSaved?: () => void;
  readonly showToast?: (message: string) => void;
}

const KO_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function formatMorningDate(dateKey: string, lang: string, withWeekday: boolean): string {
  const dt = parseIsoDateLocal(dateKey);
  const month = dt.getMonth();
  const day = dt.getDate();
  const dow = dt.getDay();
  if (lang === 'en') {
    const base = `${EN_MONTHS[month] ?? ''} ${day}`;
    return withWeekday ? `${EN_WEEKDAYS[dow] ?? ''}, ${base}` : base;
  }
  return withWeekday ? `${month + 1}월 ${day}일 ${KO_WEEKDAYS[dow] ?? ''}` : `${month + 1}월 ${day}일`;
}

function resolveCategoryLabel(item: MorningLookGarment, lang: string): string {
  const cat = String(item.category || '').trim().toLowerCase();
  const sub = String(item.subcategory || '').trim().toLowerCase();
  if (cat === 'outer' || cat === 'outerwear') return tx(lang, '아우터', 'Outer');
  if (cat === 'dress' || cat === 'onepiece' || sub === 'dress' || sub === 'onepiece') {
    return tx(lang, '원피스', 'Dress');
  }
  if (cat === 'top' || cat === 'tops') return tx(lang, '상의', 'Top');
  if (cat === 'bottom' || cat === 'bottoms') return tx(lang, '하의', 'Bottom');
  if (cat === 'shoes' || cat === 'footwear') return tx(lang, '신발', 'Shoes');
  if (cat === 'bag' || cat === 'bags' || sub === 'bag' || sub === 'tote' || sub === 'briefcase') {
    return tx(lang, '가방', 'Bag');
  }
  if (cat === 'socks' || sub === 'socks') return tx(lang, '양말', 'Socks');
  if (cat === 'underwear') return tx(lang, '언더웨어', 'Underwear');
  if (cat === 'jewelry') return tx(lang, '주얼리', 'Jewelry');
  return tx(lang, '액세서리', 'Accessory');
}

function resolveItemName(item: MorningLookGarment, lang: string): string {
  if (lang === 'en' && typeof item.name_en === 'string' && item.name_en.trim()) {
    return item.name_en.trim();
  }
  return localizeGarmentName(item.name, lang) || tx(lang, '옷', 'Item');
}

function resolveLookName(look: MorningLook, lang: string): string {
  if (lang === 'en' && look.titleEn) return look.titleEn;
  return localizeOutfitTitle(look.title, lang) || tx(lang, '오늘의 코디', 'Today Look');
}

function parseTempInt(tempText: string): number | null {
  const match = String(tempText || '').match(/-?\d+/);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isFinite(num) ? Math.round(num) : null;
}

function resolveExistingLogItems(
  log: CalendarLogRow,
  garments: readonly MorningLookGarment[],
  snapshotLooks: readonly MorningLook[]
): MorningLookGarment[] {
  if (Array.isArray(log.items) && log.items.length > 0) {
    return log.items.filter((item): item is MorningLookGarment => Boolean(item && typeof item === 'object'));
  }
  const rawIds = Array.isArray(log.item_ids) ? log.item_ids : [];
  if (rawIds.length === 0) return [];
  const byId = new Map<number, MorningLookGarment>();
  for (const look of snapshotLooks) {
    for (const item of look.items) {
      const id = Number(item.id);
      if (Number.isFinite(id) && id > 0) byId.set(id, item);
    }
  }
  for (const item of garments) {
    const id = Number(item.id);
    if (Number.isFinite(id) && id > 0) byId.set(id, item);
  }
  const resolved: MorningLookGarment[] = [];
  for (const rawId of rawIds) {
    const found = byId.get(Number(rawId));
    if (found) resolved.push(found);
  }
  return resolved;
}

function MorningWeatherIcon({ condition }: { readonly condition: string }) {
  if (/비|소나기|뇌우|rain|shower|thunder/i.test(condition)) {
    return <CloudRain size={16} aria-hidden="true" />;
  }
  if (/눈|진눈깨비|snow|sleet/i.test(condition)) {
    return <Snowflake size={16} aria-hidden="true" />;
  }
  if (/구름|partly/i.test(condition)) {
    return <CloudSun size={16} aria-hidden="true" />;
  }
  if (/흐림|안개|cloud|fog/i.test(condition)) {
    return <Cloud size={16} aria-hidden="true" />;
  }
  return <Sun size={16} aria-hidden="true" />;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export default function MorningLookSheet({
  lang = 'ko',
  open,
  onClose,
  looks,
  weatherView,
  closetOwner,
  isBrowserOnly,
  todayKey,
  garments = [],
  onUseLook,
  onOpenCalendar,
  onOpenCloset,
  onSaved,
  showToast,
}: MorningLookSheetProps) {
  const headingId = useId();
  const dialogRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Array<HTMLElement | null>>([]);
  const savingRef = useRef(false);
  const undoingRef = useRef(false);
  const wasOpenRef = useRef(false);
  const openRef = useRef(open);
  const checkSeqRef = useRef(0);
  const onCloseRef = useRef(onClose);
  const looksRef = useRef(looks);
  const garmentsRef = useRef(garments);
  const closetOwnerRef = useRef(closetOwner);
  const isBrowserOnlyRef = useRef(isBrowserOnly);
  const todayKeyRef = useRef(todayKey);
  const dayKeyRef = useRef(todayKey);
  const langRef = useRef(lang);

  useEffect(() => {
    openRef.current = open;
    looksRef.current = looks;
    garmentsRef.current = garments;
    closetOwnerRef.current = closetOwner;
    isBrowserOnlyRef.current = isBrowserOnly;
    todayKeyRef.current = todayKey;
    langRef.current = lang;
  }, [open, looks, garments, closetOwner, isBrowserOnly, todayKey, lang]);

  useEffect(() => {
    return () => {
      openRef.current = false;
    };
  }, []);

  const [dayKey, setDayKey] = useState(todayKey);
  const [snapshotLooks, setSnapshotLooks] = useState<MorningLook[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [phase, setPhase] = useState<'before' | 'saved' | 'existing' | 'undo_queued'>('before');
  const [recordedItems, setRecordedItems] = useState<MorningLookGarment[]>([]);
  const [recordedCount, setRecordedCount] = useState(0);
  const [recordedTitle, setRecordedTitle] = useState('');
  const [recordedWeatherMeta, setRecordedWeatherMeta] = useState('');
  const [savedLogSnapshot, setSavedLogSnapshot] = useState<SavedLogSnapshot | null>(null);
  const [queuedOffline, setQueuedOffline] = useState(false);
  const [undoBlocked, setUndoBlocked] = useState(false);
  const [undoNotice, setUndoNotice] = useState('');
  const [dayChangedNotice, setDayChangedNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [undoError, setUndoError] = useState('');
  const [checkError, setCheckError] = useState('');
  const [checkingToday, setCheckingToday] = useState(false);
  const [autoOpen, setAutoOpen] = useState(readMorningAutoOpen);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useModalA11y({
    open,
    containerRef: dialogRef,
    onClose,
    initialFocusRef: closeBtnRef,
  });

  // Body scroll lock & hardware back handler
  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const removeBack = pushBackHandler(() => {
      onCloseRef.current();
      return true;
    });
    return () => {
      document.body.style.overflow = prevOverflow;
      removeBack();
    };
  }, [open]);

  const applyExistingLog = useCallback(
    (
      existing: CalendarLogRow,
      activeGarments: readonly MorningLookGarment[],
      activeLooks: readonly MorningLook[],
      activeLang: string
    ) => {
      const resolvedItems = resolveExistingLogItems(existing, activeGarments, activeLooks);
      const count =
        resolvedItems.length > 0
          ? resolvedItems.length
          : Array.isArray(existing.item_ids)
            ? existing.item_ids.length
            : 0;
      const existingTemp =
        existing.temp_c !== null &&
        existing.temp_c !== undefined &&
        existing.temp_c !== '' &&
        Number.isFinite(Number(existing.temp_c))
          ? `${Math.round(Number(existing.temp_c))}°`
          : '';
      const existingWeather = existingTemp || String(existing.weather_summary || '').trim();
      setSavedLogSnapshot(null);
      setQueuedOffline(false);
      setUndoBlocked(false);
      setUndoNotice('');
      setCheckError('');
      setRecordedItems(resolvedItems);
      setRecordedCount(count);
      setRecordedTitle(
        localizeOutfitTitle(String(existing.note || '').trim(), activeLang) ||
          tx(activeLang, '오늘 기록', 'Today Log')
      );
      setRecordedWeatherMeta(existingWeather);
      setPhase('existing');
    },
    []
  );

  const startForDay = useCallback(
    (nextDayKey: string, notice = '') => {
      const activeLang = langRef.current;
      const activeOwner = closetOwnerRef.current || 'sample';
      const browserOnly = isBrowserOnlyRef.current;
      const activeGarments = garmentsRef.current;
      const initialLooks = looksRef.current.map((look) => ({
        ...look,
        items: [...look.items],
        itemIds: [...look.itemIds],
      }));

      dayKeyRef.current = nextDayKey;
      setDayKey(nextDayKey);
      setSnapshotLooks(initialLooks);
      setActiveIdx(0);
      setPhase('before');
      setRecordedItems([]);
      setRecordedCount(0);
      setRecordedTitle('');
      setRecordedWeatherMeta('');
      setSavedLogSnapshot(null);
      setQueuedOffline(false);
      setUndoBlocked(false);
      setUndoNotice('');
      setDayChangedNotice(notice);
      setSaving(false);
      setUndoing(false);
      savingRef.current = false;
      undoingRef.current = false;
      setErrorText('');
      setUndoError('');
      setCheckError('');

      const seq = ++checkSeqRef.current;

      if (browserOnly) {
        setCheckingToday(false);
        try {
          const logs = listDemoCalendarLogs(activeOwner);
          const existing = logs.find(
            (row) =>
              String(row.worn_date || '').slice(0, 10) === nextDayKey && row.status === 'worn'
          );
          if (existing) applyExistingLog(existing, activeGarments, initialLooks, activeLang);
        } catch {
          setCheckError(
            tx(
              activeLang,
              '오늘 기록이 있는지 확인하지 못했어요.',
              'Could not check if today is already logged.'
            )
          );
        }
        return;
      }

      setCheckingToday(true);
      apiFetch<{ logs?: CalendarLogRow[] }>(`/calendar?closet=${encodeURIComponent(activeOwner)}`)
        .then((res) => {
          if (!openRef.current || seq !== checkSeqRef.current || savingRef.current) return;
          const rows = Array.isArray(res?.logs) ? res.logs : [];
          const existing = rows.find(
            (row) =>
              row &&
              String(row.worn_date || '').slice(0, 10) === nextDayKey &&
              row.status === 'worn'
          );
          if (existing) applyExistingLog(existing, activeGarments, initialLooks, activeLang);
        })
        .catch(() => {
          if (!openRef.current || seq !== checkSeqRef.current || savingRef.current) return;
          setCheckError(
            tx(
              activeLang,
              '오늘 기록이 있는지 확인하지 못했어요.',
              'Could not check if today is already logged.'
            )
          );
        })
        .finally(() => {
          if (openRef.current && seq === checkSeqRef.current) setCheckingToday(false);
        });
    },
    [applyExistingLog]
  );

  // Snapshot looks & inspect today's existing wear log when the sheet opens
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      checkSeqRef.current += 1;
      return undefined;
    }
    if (wasOpenRef.current) return undefined;
    wasOpenRef.current = true;
    startForDay(todayKeyRef.current, '');
    return undefined;
  }, [open, startForDay]);

  // Reset to the new day when the page returns to view after midnight
  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (savingRef.current || undoingRef.current) return;
      const nowKey = getLocalDateKey();
      if (nowKey !== dayKeyRef.current) {
        startForDay(
          nowKey,
          tx(
            langRef.current,
            '날짜가 바뀌어 오늘 기록을 다시 확인했어요.',
            'The date changed, so today was checked again.'
          )
        );
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [open, startForDay]);

  const scrollToLook = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(snapshotLooks.length - 1, nextIdx));
      setActiveIdx(clamped);
      const card = cardRefs.current[clamped];
      if (card && typeof card.scrollIntoView === 'function') {
        card.scrollIntoView({
          inline: 'center',
          block: 'nearest',
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        });
      }
    },
    [snapshotLooks.length]
  );

  const handleCarouselScroll = useCallback(() => {
    const scroller = carouselRef.current;
    if (!scroller || snapshotLooks.length <= 1) return;
    const center = scroller.scrollLeft + scroller.clientWidth / 2;
    let bestIdx = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < snapshotLooks.length; i += 1) {
      const card = cardRefs.current[i];
      if (!card) continue;
      const cardCenter = card.offsetLeft + card.offsetWidth / 2;
      const dist = Math.abs(cardCenter - center);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    setActiveIdx((prev) => (prev === bestIdx ? prev : bestIdx));
  }, [snapshotLooks.length]);

  const handleCarouselKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (snapshotLooks.length <= 1) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        scrollToLook(activeIdx + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        scrollToLook(activeIdx - 1);
      }
    },
    [snapshotLooks.length, activeIdx, scrollToLook]
  );

  const currentLook = snapshotLooks[activeIdx] || null;

  const handleSaveWornToday = useCallback(async () => {
    if (savingRef.current || saving || checkingToday || !currentLook || currentLook.itemIds.length === 0) return;

    const nowKey = getLocalDateKey();
    if (nowKey !== dayKeyRef.current) {
      startForDay(
        nowKey,
        tx(
          lang,
          '날짜가 바뀌어 오늘 기록을 다시 확인했어요.',
          'The date changed, so today was checked again.'
        )
      );
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setErrorText('');
    setUndoError('');
    setUndoNotice('');
    setUndoBlocked(false);
    setCheckError('');
    setDayChangedNotice('');
    checkSeqRef.current += 1;

    const activeDayKey = dayKeyRef.current;
    const noteTitle = resolveLookName(currentLook, lang);
    const owner = closetOwner || 'sample';
    const weatherSummary = weatherView.known ? weatherView.condition : '';
    const tempC = weatherView.known ? parseTempInt(weatherView.temp) : null;
    const metaWeather = weatherView.known
      ? [lang === 'en' ? localizeOutfitTitle(weatherView.place, 'en') : weatherView.place, weatherView.temp].filter(Boolean).join(' ')
      : '';
    const itemIdsToSave = [...currentLook.itemIds];

    try {
      if (isBrowserOnly) {
        // Read and write in one synchronous step so another tab's entry is detected immediately.
        const latestLogs = listDemoCalendarLogs(owner);
        const existing = latestLogs.find(
          (row) =>
            String(row.worn_date || '').slice(0, 10) === activeDayKey && row.status === 'worn'
        );
        if (existing) {
          applyExistingLog(existing, garmentsRef.current, snapshotLooks, lang);
          return;
        }
        const savedRow = saveDemoCalendarLog({
          closet_owner: owner,
          worn_date: activeDayKey,
          outfit_id: null,
          status: 'worn',
          item_ids: itemIdsToSave,
          weather_summary: weatherSummary,
          temp_c: tempC,
          note: noteTitle,
        });
        if (!savedRow) {
          triggerHaptic('warning');
          setErrorText(
            tx(lang, '기록하지 못했어요. 다시 눌러 주세요.', 'Could not save this log. Please try again.')
          );
          return;
        }
        setSavedLogSnapshot({
          id: savedRow.id,
          wornDate: String(savedRow.worn_date || activeDayKey).slice(0, 10),
          itemIds: [...savedRow.item_ids],
        });
        setQueuedOffline(false);
        setRecordedItems([...currentLook.items]);
        setRecordedCount(itemIdsToSave.length || currentLook.items.length);
        setRecordedTitle(noteTitle);
        setRecordedWeatherMeta(metaWeather);
        setPhase('saved');
        triggerHaptic('medium');
        onSaved?.();
        return;
      }

      const res = await apiFetch<{ ok?: boolean; id?: number; offlineQueued?: boolean }>(
        '/calendar',
        {
          method: 'POST',
          body: JSON.stringify({
            closet_owner: owner,
            worn_date: activeDayKey,
            outfit_id: null,
            item_ids: itemIdsToSave,
            status: 'worn',
            weather_summary: weatherSummary,
            temp_c: tempC,
            note: noteTitle,
            only_if_no_worn_log: true,
          }),
        }
      );

      const isQueued = Boolean(res?.offlineQueued);
      const returnedId =
        !isQueued && res?.id != null && Number.isFinite(Number(res.id)) ? Number(res.id) : null;

      setSavedLogSnapshot(
        returnedId !== null
          ? { id: returnedId, wornDate: activeDayKey, itemIds: itemIdsToSave }
          : null
      );
      setQueuedOffline(isQueued);
      setRecordedItems([...currentLook.items]);
      setRecordedCount(itemIdsToSave.length || currentLook.items.length);
      setRecordedTitle(noteTitle);
      setRecordedWeatherMeta(metaWeather);
      setPhase('saved');
      triggerHaptic('medium');
      onSaved?.();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.data?.error === 'ALREADY_LOGGED') {
        const serverLog = err.data.log;
        if (serverLog && typeof serverLog === 'object') {
          applyExistingLog(serverLog as CalendarLogRow, garmentsRef.current, snapshotLooks, lang);
          return;
        }
        try {
          const refreshed = await apiFetch<{ logs?: CalendarLogRow[] }>(
            `/calendar?closet=${encodeURIComponent(owner)}`
          );
          const rows = Array.isArray(refreshed?.logs) ? refreshed.logs : [];
          const existing = rows.find(
            (row) =>
              row &&
              String(row.worn_date || '').slice(0, 10) === activeDayKey &&
              row.status === 'worn'
          );
          if (existing) {
            applyExistingLog(existing, garmentsRef.current, snapshotLooks, lang);
            return;
          }
        } catch {
          // Fall through to retry message below
        }
      }
      triggerHaptic('warning');
      setErrorText(
        tx(lang, '기록하지 못했어요. 다시 눌러 주세요.', 'Could not save this log. Please try again.')
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [
    saving,
    checkingToday,
    currentLook,
    lang,
    closetOwner,
    weatherView,
    isBrowserOnly,
    snapshotLooks,
    applyExistingLog,
    startForDay,
    onSaved,
  ]);

  const handleUndo = useCallback(async () => {
    if (undoingRef.current || undoing || queuedOffline || undoBlocked || !savedLogSnapshot) return;
    undoingRef.current = true;
    let undoQueued = false;
    setUndoing(true);
    setUndoError('');
    setUndoNotice('');

    const owner = closetOwner || 'sample';
    const snapshot = savedLogSnapshot;
    const resetToBefore = (notice = '') => {
      setSavedLogSnapshot(null);
      setQueuedOffline(false);
      setUndoBlocked(false);
      setUndoNotice('');
      setRecordedItems([]);
      setRecordedCount(0);
      setRecordedTitle('');
      setRecordedWeatherMeta('');
      setCheckError(notice);
      setPhase('before');
    };
    const blockUndoAsChanged = () => {
      setUndoBlocked(true);
      setUndoNotice(
        tx(
          lang,
          '다른 화면에서 고친 기록이라 여기서는 되돌리지 않아요. 캘린더에서 고쳐 주세요.',
          'This log was edited on another screen, so it will not be undone here. Please edit it in Calendar.'
        )
      );
      triggerHaptic('warning');
    };
    const goneNotice = tx(lang, '이미 지워진 기록이에요.', 'This log was already deleted.');

    try {
      if (isBrowserOnly) {
        const latestLogs = listDemoCalendarLogs(owner);
        const stored = latestLogs.find((row) => Number(row.id) === snapshot.id);
        if (!stored) {
          resetToBefore(goneNotice);
          onSaved?.();
          return;
        }
        if (!doesStoredLogMatchSnapshot(stored, snapshot)) {
          blockUndoAsChanged();
          return;
        }
        const deleted = deleteDemoCalendarLog(snapshot.id);
        if (!deleted) {
          triggerHaptic('warning');
          setUndoError(
            tx(lang, '되돌리지 못했어요. 다시 눌러 주세요.', 'Could not undo this log. Please try again.')
          );
          return;
        }
      } else {
        const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
        if (isOnline) {
          const latestRes = await apiFetch<{
            logs?: CalendarLogRow[];
            _fromOfflineCache?: boolean;
          }>(`/calendar?closet=${encodeURIComponent(owner)}`);
          if (!latestRes?._fromOfflineCache) {
            const rows = Array.isArray(latestRes?.logs) ? latestRes.logs : [];
            const stored = rows.find((row) => row && Number(row.id) === snapshot.id);
            if (!stored) {
              resetToBefore(goneNotice);
              onSaved?.();
              return;
            }
            if (!doesStoredLogMatchSnapshot(stored, snapshot)) {
              blockUndoAsChanged();
              return;
            }
          }
        }
        const res = await apiFetch<{ offlineQueued?: boolean }>(`/calendar/${snapshot.id}`, {
          method: 'DELETE',
        });
        undoQueued = Boolean(res?.offlineQueued);
      }

      if (undoQueued) {
        setSavedLogSnapshot(null);
        setQueuedOffline(false);
        setUndoBlocked(false);
        setUndoNotice('');
        setPhase('undo_queued');
        triggerHaptic('selection');
        onSaved?.();
        showToast?.(
          tx(lang, '연결되면 기록을 되돌릴게요.', 'The log will be removed once you are back online.')
        );
        return;
      }

      resetToBefore('');
      triggerHaptic('selection');
      onSaved?.();
      showToast?.(tx(lang, '기록을 되돌렸어요.', 'Wear log removed.'));
    } catch {
      triggerHaptic('warning');
      setUndoError(
        tx(lang, '되돌리지 못했어요. 다시 눌러 주세요.', 'Could not undo this log. Please try again.')
      );
    } finally {
      undoingRef.current = false;
      setUndoing(false);
    }
  }, [undoing, queuedOffline, undoBlocked, savedLogSnapshot, closetOwner, isBrowserOnly, onSaved, showToast, lang]);

  if (!open || typeof document === 'undefined') return null;

  const isUndoQueued = phase === 'undo_queued';
  const isQueuedSave = phase === 'saved' && queuedOffline;
  const isPendingState = isQueuedSave || isUndoQueued;
  const isAfterState = phase === 'saved' || phase === 'existing' || isUndoQueued;
  const showUndo = phase === 'saved' && !queuedOffline && !undoBlocked && savedLogSnapshot !== null;
  const headerDateLabel = formatMorningDate(dayKey, lang, true);
  const shortDateLabel = formatMorningDate(dayKey, lang, false);
  const placeLabel = lang === 'en' ? localizeOutfitTitle(weatherView.place, 'en') : weatherView.place;
  const weatherLeftText = [
    [placeLabel, weatherView.temp].filter(Boolean).join(' '),
    weatherView.condition,
  ].filter(Boolean);

  return createPortal(
    <div
      className="morning-look-backdrop"
      data-morning-look-backdrop="true"
      onClick={onClose}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        data-morning-look-sheet="true"
        className="morning-look-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="morning-look-header">
          <div className="morning-look-header-titles">
            <h2 id={headingId} className="morning-look-title">
              {tx(lang, '오늘 아침', 'This Morning')}
            </h2>
            <span className="morning-look-date tabular-nums">{headerDateLabel}</span>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="morning-look-close-btn"
            aria-label={tx(lang, '닫기', 'Close')}
            onClick={() => {
              triggerHaptic('selection');
              onClose();
            }}
          >
            <X size={20} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </header>

        <div className="morning-look-body">
          <div className="morning-weather-wrap">
            {weatherView.known ? (
              <div className="morning-weather-line" >
                <span className="morning-weather-left tabular-nums">
                  <MorningWeatherIcon condition={weatherView.condition} />
                  <span className="morning-weather-left-text">
                    {weatherLeftText.map((part, idx) => (
                      <span key={`${part}-${idx}`}>
                        {idx > 0 && (
                          <span className="morning-weather-sep" aria-hidden="true">
                            {' · '}
                          </span>
                        )}
                        {part}
                      </span>
                    ))}
                  </span>
                </span>
                {weatherView.range ? (
                  <span className="morning-weather-right tabular-nums">{weatherView.range}</span>
                ) : null}
              </div>
            ) : (
              <div className="morning-weather-line is-unknown" data-morning-weather-unknown="true">
                <span className="morning-weather-unknown-text">
                  {tx(
                    lang,
                    '날씨를 읽지 못했어요. 기본 기온으로 고른 코디예요.',
                    'Weather could not be loaded. Picks use a default temperature.'
                  )}
                </span>
              </div>
            )}
          </div>

          {dayChangedNotice && (
            <p className="morning-inline-notice" role="status" data-morning-day-changed="true">
              {dayChangedNotice}
            </p>
          )}

          {!isAfterState && checkError && (
            <p className="morning-inline-notice" role="status">
              {checkError}
            </p>
          )}

          {!isAfterState && snapshotLooks.length === 0 && (
            <div className="morning-empty-card" data-morning-look-empty="true">
              <p className="morning-empty-text">
                {tx(
                  lang,
                  '옷장에 옷을 더하면 아침 코디를 골라 드려요.',
                  'Add clothes to your closet to get morning outfit picks.'
                )}
              </p>
              <button
                type="button"
                className="morning-look-primary-btn"
                onClick={() => {
                  triggerHaptic('selection');
                  onClose();
                  onOpenCloset?.();
                }}
              >
                {tx(lang, '옷장으로 가기', 'Go to Closet')}
              </button>
            </div>
          )}

          {!isAfterState && snapshotLooks.length > 0 && (
            <>
              <div
                ref={carouselRef}
                className={`morning-look-carousel${snapshotLooks.length === 1 ? ' is-single' : ''}`}
                role="region"
                aria-label={tx(lang, '오늘 아침 추천 코디', 'Morning outfit picks')}
                onScroll={handleCarouselScroll}
                onKeyDown={handleCarouselKeyDown}
              >
                {snapshotLooks.map((look, idx) => {
                  const headline = pickHeadlineItems(look.items);
                  const isActive = idx === activeIdx;
                  const lookTitle = resolveLookName(look, lang);
                  const occasion = lang === 'en' ? look.occasionLabelEn : look.occasionLabel;
                  const kicker = [tx(lang, `추천 ${idx + 1}`, `Pick ${idx + 1}`), occasion]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <article
                      key={look.key}
                      ref={(el) => {
                        cardRefs.current[idx] = el;
                      }}
                      className={`morning-look-card${isActive ? ' is-active' : ' is-peek'}`}
                      aria-label={`${kicker} ${lookTitle}`}
                      data-morning-look-card={idx + 1}
                    >
                      <div className="morning-look-card-head">
                        <div className="morning-look-card-titles">
                          <span className="morning-look-card-kicker">{kicker}</span>
                          <h3 className="morning-look-card-title">{lookTitle}</h3>
                        </div>
                        {weatherView.known && weatherView.temp ? (
                          <span className="morning-look-temp-pill tabular-nums">
                            {weatherView.temp}
                          </span>
                        ) : null}
                      </div>

                      <div className="morning-garment-grid">
                        {headline.items.map((item, itemIdx) => {
                          const displayName = resolveItemName(item, lang);
                          const catLabel = resolveCategoryLabel(item, lang);
                          return (
                            <div
                              key={`${look.key}-item-${String(item.id ?? itemIdx)}`}
                              className="morning-garment-tile"
                            >
                              <div className="morning-garment-media">
                                <StudioGarmentImageAdapter
                                  item={item}
                                  alt={displayName}
                                  eager={idx === 0}
                                  fetchPriority={idx === 0 ? 'high' : undefined}
                                />
                              </div>
                              <div className="morning-garment-info">
                                <span className="morning-garment-cat">{catLabel}</span>
                                <span className="morning-garment-name">{displayName}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {headline.moreCount > 0 && (
                        <p className="morning-look-more-line tabular-nums">
                          {tx(
                            lang,
                            `외 ${headline.moreCount}벌 함께 기록돼요`,
                            `${headline.moreCount} more logged too`
                          )}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>

              <div className="morning-pager-section">
                {snapshotLooks.length > 1 && (
                  <div
                    className="morning-pager-bar"
                    aria-label={tx(
                      lang,
                      `${snapshotLooks.length}개 추천 코디 중 ${activeIdx + 1}번째`,
                      `Look ${activeIdx + 1} of ${snapshotLooks.length}`
                    )}
                  >
                    <button
                      type="button"
                      className="morning-look-arrow-btn"
                      disabled={activeIdx <= 0}
                      aria-label={tx(lang, '이전 코디', 'Previous look')}
                      onClick={() => scrollToLook(activeIdx - 1)}
                    >
                      <ChevronLeft size={18} strokeWidth={2.2} aria-hidden="true" />
                    </button>

                    <span className="morning-pager-dots">
                      {snapshotLooks.map((look, dotIdx) => (
                        <button
                          key={`dot-${look.key}`}
                          type="button"
                          className={`morning-look-dot-btn${dotIdx === activeIdx ? ' is-active' : ''}`}
                          aria-label={tx(lang, `추천 ${dotIdx + 1} 보기`, `Show pick ${dotIdx + 1}`)}
                          aria-current={dotIdx === activeIdx ? 'true' : undefined}
                          onClick={() => scrollToLook(dotIdx)}
                        >
                          <span className="morning-pager-dot-pill" aria-hidden="true" />
                        </button>
                      ))}
                    </span>

                    <button
                      type="button"
                      className="morning-look-arrow-btn"
                      disabled={activeIdx >= snapshotLooks.length - 1}
                      aria-label={tx(lang, '다음 코디', 'Next look')}
                      onClick={() => scrollToLook(activeIdx + 1)}
                    >
                      <ChevronRight size={18} strokeWidth={2.2} aria-hidden="true" />
                    </button>

                    <span className="morning-pager-count tabular-nums">
                      {`${activeIdx + 1} / ${snapshotLooks.length}`}
                    </span>
                  </div>
                )}

                <button
                  type="button"
                  className="morning-look-link-btn"
                  onClick={() => {
                    triggerHaptic('selection');
                    if (currentLook) onUseLook(currentLook);
                  }}
                >
                  <span className="morning-look-link-label">
                    {tx(lang, '다른 옷으로 바꾸기', 'Swap in studio')}
                  </span>
                  <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
            </>
          )}

          {isAfterState && (
            <div
              className="morning-recorded-wrap"
              data-morning-look-recorded={isUndoQueued ? undefined : 'true'}
              data-morning-look-undo-queued={isUndoQueued ? 'true' : undefined}
            >
              <section
                className="morning-recorded-card"
                aria-label={tx(lang, '오늘 착용 기록', 'Today wear log')}
              >
                <div className="morning-recorded-head">
                  <span className="morning-recorded-check" aria-hidden="true">
                    {isPendingState ? (
                      <Clock size={17} strokeWidth={2.2} />
                    ) : (
                      <Check size={17} strokeWidth={2.6} />
                    )}
                  </span>
                  <div className="morning-recorded-head-text">
                    <h3 className="morning-recorded-title">
                      {isUndoQueued
                        ? tx(lang, '연결되면 기록을 되돌릴게요', 'Will undo once connected')
                        : phase === 'existing'
                          ? tx(lang, '오늘 기록이 있어요', 'Logged for today')
                          : isQueuedSave
                            ? tx(lang, '연결되면 기록할게요', 'Will log once connected')
                            : tx(lang, '오늘 입은 옷으로 기록했어요', 'Logged as worn today')}
                    </h3>
                    <span className="morning-recorded-meta tabular-nums">
                      {[shortDateLabel, recordedWeatherMeta].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                  <span className="morning-recorded-status-pill">
                    {isPendingState ? tx(lang, '대기', 'Pending') : tx(lang, '착용', 'Worn')}
                  </span>
                </div>

                <div className="morning-recorded-divider" />

                <div className="morning-recorded-look-row">
                  <span className="morning-recorded-look-name">
                    {recordedTitle || tx(lang, '오늘의 코디', 'Today Look')}
                  </span>
                  <span className="morning-recorded-look-count tabular-nums">
                    {isUndoQueued
                      ? tx(lang, `${recordedCount}벌 되돌리기 대기`, `${recordedCount} waiting to undo`)
                      : isQueuedSave
                        ? tx(lang, `${recordedCount}벌 저장 대기`, `${recordedCount} waiting to save`)
                        : tx(lang, `${recordedCount}벌 기록됨`, `${recordedCount} logged`)}
                  </span>
                </div>

                {recordedItems.length > 0 && (
                  <div className="morning-recorded-item-list">
                    {recordedItems.map((item, idx) => {
                      const displayName = resolveItemName(item, lang);
                      const brandLabel = item.brand ? localizeBrandName(String(item.brand), lang) : '';
                      const catLabel = resolveCategoryLabel(item, lang);
                      return (
                        <div
                          key={`rec-${String(item.id ?? idx)}-${idx}`}
                          className="morning-recorded-item-row"
                        >
                          <div className="morning-recorded-thumb">
                            <StudioGarmentImageAdapter
                              item={item}
                              alt={displayName}
                              eager
                            />
                          </div>
                          <div className="morning-recorded-item-info">
                            <span className="morning-recorded-item-name">{displayName}</span>
                            {brandLabel ? (
                              <span className="morning-recorded-item-brand">{brandLabel}</span>
                            ) : null}
                          </div>
                          <span className="morning-recorded-item-cat">{catLabel}</span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {isQueuedSave && (
                  <p className="morning-inline-notice is-flush" role="status">
                    {tx(
                      lang,
                      '아직 저장되지 않았어요. 연결되면 이 기기에서 보내요.',
                      'Not saved yet. This device will send it when connected.'
                    )}
                  </p>
                )}

                {isUndoQueued && (
                  <p className="morning-inline-notice is-flush" role="status">
                    {tx(
                      lang,
                      '아직 되돌리지 않았어요. 연결되면 이 기기에서 보내요.',
                      'Not removed yet. This device will send the undo when connected.'
                    )}
                  </p>
                )}

                {undoNotice && (
                  <p className="morning-inline-notice is-flush" role="status">
                    {undoNotice}
                  </p>
                )}

                <button
                  type="button"
                  className="morning-look-calendar-btn"
                  onClick={() => {
                    triggerHaptic('selection');
                    onOpenCalendar();
                  }}
                >
                  <span className="morning-look-calendar-left">
                    <Calendar size={16} strokeWidth={1.9} aria-hidden="true" />
                    <span>
                      {phase === 'existing'
                        ? tx(lang, '캘린더에서 고치기', 'Edit in Calendar')
                        : tx(lang, '캘린더에서 보기', 'View in Calendar')}
                    </span>
                  </span>
                  <ChevronRight size={15} strokeWidth={2} aria-hidden="true" />
                </button>
              </section>

              {isBrowserOnly && (
                <p className="morning-browser-only-note">
                  {tx(
                    lang,
                    '이 브라우저에만 남아요. 계정에는 저장되지 않아요.',
                    'Saved only in this browser, not in an account.'
                  )}
                </p>
              )}
            </div>
          )}

          {!isBrowserOnly && (
            <label className="morning-auto-open-row">
              <span>{tx(lang, '아침마다 저절로 열기', 'Open by itself each morning')}</span>
              <input
                type="checkbox"
                checked={autoOpen}
                onChange={(e) => {
                  const next = e.target.checked;
                  if (writeMorningAutoOpen(next)) setAutoOpen(next);
                }}
              />
            </label>
          )}
        </div>

        {!isAfterState && snapshotLooks.length > 0 && (
          <footer className="morning-look-footer">
            {errorText && (
              <p className="morning-footer-error" role="alert">
                {errorText}
              </p>
            )}
            <button
              type="button"
              className="morning-look-primary-btn"
              disabled={saving || checkingToday || !currentLook || currentLook.itemIds.length === 0}
              onClick={handleSaveWornToday}
            >
              <Check size={18} strokeWidth={2.4} aria-hidden="true" />
              <span>
                {saving
                  ? tx(lang, '기록하는 중...', 'Saving...')
                  : checkingToday
                    ? tx(lang, '오늘 기록 확인 중...', 'Checking today...')
                    : tx(lang, '오늘 입었어요', 'Wore this today')}
              </span>
            </button>
          </footer>
        )}

        {showUndo && (
          <footer className="morning-look-footer">
            {undoError && (
              <p className="morning-footer-error" role="alert">
                {undoError}
              </p>
            )}
            <button
              type="button"
              className="morning-look-undo-btn"
              disabled={undoing}
              onClick={handleUndo}
            >
              <RotateCcw size={17} strokeWidth={2} aria-hidden="true" />
              <span>
                {undoing
                  ? tx(lang, '되돌리는 중...', 'Undoing...')
                  : tx(lang, '되돌리기', 'Undo')}
              </span>
            </button>
          </footer>
        )}
      </section>
    </div>,
    document.body
  );
}

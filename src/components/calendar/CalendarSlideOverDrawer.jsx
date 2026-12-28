import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudRain,
  CloudSun,
  Layers,
  Plus,
  Shirt,
  Snowflake,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { normalizeWardrobeCategoryKey } from '../../contracts/carbonDesignContract.ts';
import { isFutureCalendarDate } from '../../shared/calendarDateRules.js';
import { filterActiveClosetGarments } from '../../shared/garmentStatus.js';
import {
  localizeBrandName,
  localizeCalendarNote,
  localizeGarmentName,
  localizeOutfitTitle,
  tx,
} from '../../utils/i18n.ts';
import { pushBackHandler, triggerHaptic } from '../../utils/nativeBridge.ts';
import {
  formatLookDateWithWeekday,
  formatLookPhotoAlt,
  formatLookWeatherLabel,
  getLookAlbumCopy,
} from '../../services/lookAlbum/lookAlbumView.ts';
import { useLookObjectUrl } from '../lookAlbum/useLookObjectUrl.ts';
import GarmentObject25D from '../GarmentObject25D.jsx';
import { StackedGarmentPreview } from './CalendarLookbookGrid.jsx';
import {
  ALL_INACTIVE_OUTFIT_EN,
  ALL_INACTIVE_OUTFIT_KO,
  buildCalendarDrawerInitialState,
  buildCalendarGarmentMap,
  buildCalendarPickerGarments,
  getHiddenItemCount,
  inferWeatherKey,
  isHiddenOutfit,
  parseIsoDateLocal,
  resolveDefaultWeatherFields,
  resolveEntryItems,
  resolveNewCalendarEntrySelection,
  resolveUnreadableEntryItemIds,
  shiftIsoDate,
  splitOutfitWishlistItemIds,
} from './calendarHelpers.js';

const WEATHER_PRESETS = [
  { key: 'clear', ko: '맑음', en: 'Clear', Icon: Sun },
  { key: 'partly', ko: '구름 조금', en: 'Partly Cloudy', Icon: CloudSun },
  { key: 'cloudy', ko: '흐림', en: 'Cloudy', Icon: Cloud },
  { key: 'rain', ko: '비', en: 'Rain', Icon: CloudRain },
  { key: 'snow', ko: '눈', en: 'Snow', Icon: Snowflake },
];

const DOW_FULL_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DOW_FULL_KO = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];

function getCategoryDisplayLabel(rawCategory, lang = 'ko') {
  const key = normalizeWardrobeCategoryKey(rawCategory);
  if (lang === 'en') {
    if (key === 'top') return 'Tops';
    if (key === 'bottom') return 'Bottoms';
    if (key === 'outer') return 'Outerwear';
    if (key === 'shoes') return 'Shoes';
    return 'Accessories';
  }
  if (key === 'top') return '상의';
  if (key === 'bottom') return '하의';
  if (key === 'outer') return '아우터';
  if (key === 'shoes') return '슈즈';
  return '액세서리';
}

function buildInitialDrawerState({
  selectedDate,
  initialEntryId,
  dateEntries,
  outfits,
  garments,
  garmentMap,
  lang,
  todayStr,
  liveWeather,
  closetKey,
  preferredLookItemIds,
}) {
  return buildCalendarDrawerInitialState({
    selectedDate,
    initialEntryId,
    dateEntries,
    outfits,
    garments,
    garmentMap,
    lang,
    todayStr,
    liveWeather,
    closetKey,
    currentLookItemIds: preferredLookItemIds,
  });
}

function DrawerKeptLookThumb({ entry, lang, onOpenAlbumAt }) {
  const url = useLookObjectUrl(entry?.picture);
  const copy = getLookAlbumCopy(lang);
  if (!entry || !url) return null;
  const dateLabel = formatLookDateWithWeekday(entry.dayKey, lang);
  const weatherLabel = formatLookWeatherLabel(entry.weather, lang);
  return (
    <button
      type="button"
      className="cal-ed-drawer-look-card"
      onClick={() => {
        triggerHaptic('selection');
        onOpenAlbumAt?.(entry.key);
      }}
      aria-label={`${copy.dayPictureLabel}, ${dateLabel}`}
    >
      <span className="cal-ed-drawer-look-thumb">
        <img src={url} alt={formatLookPhotoAlt(entry.dayKey, lang)} />
      </span>
      <span className="cal-ed-drawer-look-meta">
        <span className="cal-ed-drawer-look-title">{copy.dayPictureLabel}</span>
        <span className="cal-ed-drawer-look-sub">
          {[dateLabel, weatherLabel].filter(Boolean).join(' · ')}
        </span>
      </span>
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );
}

function SlideOverDrawerSession({
  headingId,
  onClose,
  selectedDate,
  initialEntryId,
  onChangeDate,
  todayStr,
  activeCloset,
  dateEntries,
  outfits,
  garments,
  garmentMap,
  liveWeather,
  preferredLookItemIds = null,
  dayLookEntry = null,
  onOpenLookAlbumAt = null,
  lang,
  saving,
  onSaveEntry,
  onDeleteEntry,
  saveError = '',
  draftWeatherOverride,
  onDraftWeatherChange,
}) {
  const futureHintId = useId();
  const closetKey = activeCloset || 'sample';
  const [draftDate, setDraftDate] = useState(selectedDate);
  const isFutureDate = isFutureCalendarDate(draftDate, todayStr);

  const resolvedGarmentMap = useMemo(
    () =>
      buildCalendarGarmentMap({
        garments,
        logs: dateEntries,
        outfits,
        baseMap: garmentMap,
      }),
    [dateEntries, garmentMap, garments, outfits]
  );

  const activeGarments = useMemo(
    () => /** @type {any[]} */ (filterActiveClosetGarments(garments)),
    [garments]
  );

  const initialState = useMemo(
    () =>
      buildInitialDrawerState({
        selectedDate,
        initialEntryId,
        dateEntries,
        outfits,
        garments: activeGarments,
        garmentMap: resolvedGarmentMap,
        lang,
        todayStr,
        liveWeather,
        closetKey,
        preferredLookItemIds,
      }),
    [
      selectedDate,
      initialEntryId,
      dateEntries,
      outfits,
      activeGarments,
      resolvedGarmentMap,
      lang,
      todayStr,
      liveWeather,
      closetKey,
      preferredLookItemIds,
    ]
  );

  const isNewInitialEntry = initialState.activeEntryKey === 'new';
  const initialWeather =
    isNewInitialEntry && draftWeatherOverride?.touched
      ? {
          weatherKey: draftWeatherOverride.weatherKey,
          tempInput: draftWeatherOverride.tempInput,
        }
      : {
          weatherKey: initialState.weatherKey,
          tempInput: initialState.tempInput,
        };

  const [activeEntryKey, setActiveEntryKey] = useState(initialState.activeEntryKey);
  const [status, setStatus] = useState(isFutureDate ? 'planned' : initialState.status);
  const [weatherKey, setWeatherKey] = useState(initialWeather.weatherKey);
  const [tempInput, setTempInput] = useState(initialWeather.tempInput);
  const [draftWeatherTouched, setDraftWeatherTouched] = useState(
    Boolean(isNewInitialEntry && draftWeatherOverride?.touched)
  );
  const [noteInput, setNoteInput] = useState(initialState.noteInput);
  const [selectedOutfitId, setSelectedOutfitId] = useState(initialState.selectedOutfitId);
  const [selectedItemIds, setSelectedItemIds] = useState(initialState.selectedItemIds);
  const [unreadableItemIds, setUnreadableItemIds] = useState(initialState.unreadableItemIds);
  const [hiddenItemCount, setHiddenItemCount] = useState(initialState.hiddenItemCount || 0);
  const [hiddenOutfit, setHiddenOutfit] = useState(Boolean(initialState.hiddenOutfit));
  const [keepUnreadableItems, setKeepUnreadableItems] = useState(
    initialState.unreadableItemIds.length > 0 || (initialState.hiddenItemCount || 0) > 0
  );
  const [selectionChanged, setSelectionChanged] = useState(false);
  const [outfitChanged, setOutfitChanged] = useState(false);
  const [pickerTab, setPickerTab] = useState(initialState.pickerTab);
  const [isStudioLookPreselection, setIsStudioLookPreselection] = useState(
    Boolean(initialState.fromStudioLook)
  );
  const effectiveStatus = isFutureDate ? 'planned' : status;

  useEffect(() => {
    if (isFutureDate && status !== 'planned') {
      setStatus('planned');
    }
  }, [isFutureDate, status]);

  useEffect(() => {
    if (activeEntryKey !== 'new' || draftWeatherTouched) return;
    const nextWeather = resolveDefaultWeatherFields(liveWeather, draftDate, todayStr);
    setWeatherKey(nextWeather.weatherKey);
    setTempInput(nextWeather.tempInput);
  }, [activeEntryKey, draftWeatherTouched, liveWeather, draftDate, todayStr]);

  const activeEntry = useMemo(() => {
    if (activeEntryKey === 'new') return null;
    return dateEntries.find((e) => String(e.id) === String(activeEntryKey)) || null;
  }, [activeEntryKey, dateEntries]);

  const selectExistingTab = (entry) => {
    triggerHaptic('selection');
    setDraftDate(selectedDate);
    setActiveEntryKey(String(entry.id));
    setStatus(
      isFutureCalendarDate(selectedDate, todayStr) || entry.status === 'planned' ? 'planned' : 'worn'
    );
    setWeatherKey(inferWeatherKey(entry.weather_summary));
    setTempInput(
      entry.temp_c !== null && entry.temp_c !== undefined && entry.temp_c !== ''
        ? String(Math.round(Number(entry.temp_c)))
        : ''
    );
    setNoteInput(localizeCalendarNote(entry.note || '', lang));
    const outId = entry.outfit_id ? String(entry.outfit_id) : '';
    setSelectedOutfitId(outId);
    const resolvedItems = resolveEntryItems(entry, outfits, resolvedGarmentMap);
    const nextUnreadable = resolveUnreadableEntryItemIds(entry, outfits, resolvedGarmentMap);
    const nextHiddenCount = getHiddenItemCount(entry);
    setSelectedItemIds(resolvedItems.map((g) => Number(g.id)));
    setUnreadableItemIds(nextUnreadable);
    setHiddenItemCount(nextHiddenCount);
    setHiddenOutfit(isHiddenOutfit(entry));
    setKeepUnreadableItems(nextUnreadable.length > 0 || nextHiddenCount > 0);
    setSelectionChanged(false);
    setOutfitChanged(false);
    setIsStudioLookPreselection(false);
  };

  const selectNewTab = () => {
    triggerHaptic('selection');
    setDraftDate(selectedDate);
    setDraftWeatherTouched(false);
    onDraftWeatherChange?.({ touched: false, weatherKey: '', tempInput: '' });
    const defaultWeather = resolveDefaultWeatherFields(liveWeather, selectedDate, todayStr);
    const selection = resolveNewCalendarEntrySelection({
      selectedDate,
      todayStr,
      closetKey,
      activeGarments,
      outfits,
      garmentMap: resolvedGarmentMap,
      currentLookItemIds: preferredLookItemIds,
    });
    setActiveEntryKey('new');
    setStatus(isFutureCalendarDate(selectedDate, todayStr) ? 'planned' : 'worn');
    setWeatherKey(defaultWeather.weatherKey);
    setTempInput(defaultWeather.tempInput);
    setNoteInput('');
    setSelectedOutfitId(selection.selectedOutfitId);
    setSelectedItemIds(selection.selectedItemIds);
    setUnreadableItemIds([]);
    setHiddenItemCount(0);
    setHiddenOutfit(false);
    setKeepUnreadableItems(false);
    setSelectionChanged(false);
    setOutfitChanged(false);
    setPickerTab(selection.pickerTab);
    setIsStudioLookPreselection(selection.fromStudioLook);
  };

  const handleChooseOutfit = (outfit) => {
    triggerHaptic('selection');
    setSelectedOutfitId(String(outfit.id));
    const { ownedIds } = splitOutfitWishlistItemIds(outfit, resolvedGarmentMap, {
      keepInactive: Boolean(activeEntry),
    });
    setSelectedItemIds(ownedIds);
    setHiddenOutfit(false);
    setSelectionChanged(true);
    setOutfitChanged(true);
    setIsStudioLookPreselection(false);
  };

  const selectedOutfitSplitInfo = useMemo(() => {
    if (!selectedOutfitId) return { ownedCount: 0, wishlistCount: 0, inactiveCount: 0 };
    const matched = outfits.find((o) => String(o.id) === String(selectedOutfitId));
    if (!matched) return { ownedCount: 0, wishlistCount: 0, inactiveCount: 0 };
    const { ownedIds, wishlistIds, inactiveIds } = splitOutfitWishlistItemIds(
      matched,
      resolvedGarmentMap,
      { keepInactive: Boolean(activeEntry) }
    );
    return {
      ownedCount: ownedIds.length,
      wishlistCount: wishlistIds.length,
      inactiveCount: inactiveIds.length,
    };
  }, [activeEntry, outfits, resolvedGarmentMap, selectedOutfitId]);

  const handleToggleGarmentPiece = (garmentId) => {
    triggerHaptic('selection');
    const numId = Number(garmentId);
    setSelectedOutfitId('');
    setSelectedItemIds((prev) =>
      prev.includes(numId) ? prev.filter((id) => id !== numId) : [...prev, numId]
    );
    setSelectionChanged(true);
    setOutfitChanged(!hiddenOutfit);
    setIsStudioLookPreselection(false);
  };

  const curatedGarments = useMemo(
    () => selectedItemIds.map((id) => resolvedGarmentMap.get(Number(id))).filter(Boolean),
    [resolvedGarmentMap, selectedItemIds]
  );

  const pickerGarments = useMemo(
    () =>
      buildCalendarPickerGarments({
        garments: activeGarments,
        activeEntry,
        selectedItemIds,
        outfits,
        garmentMap: resolvedGarmentMap,
      }),
    [activeEntry, activeGarments, outfits, resolvedGarmentMap, selectedItemIds]
  );

  const dateLabelFull = useMemo(() => {
    const dt = parseIsoDateLocal(draftDate);
    const dow = lang === 'en' ? DOW_FULL_EN[dt.getDay()] : DOW_FULL_KO[dt.getDay()];
    return `${draftDate.replace(/-/g, '. ')} · ${dow}`;
  }, [lang, draftDate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (
      !activeEntry &&
      selectedOutfitId &&
      selectedItemIds.length === 0 &&
      selectedOutfitSplitInfo.inactiveCount > 0
    ) {
      return;
    }
    const chosenPreset = WEATHER_PRESETS.find((w) => w.key === weatherKey);
    const weatherSummary = chosenPreset ? (lang === 'en' ? chosenPreset.en : chosenPreset.ko) : '';
    const parsedTemp =
      tempInput.trim() !== '' && Number.isFinite(Number(tempInput))
        ? Math.round(Number(tempInput))
        : null;
    const trimmedNote = noteInput.trim();
    const noteToSave =
      activeEntry && trimmedNote === localizeCalendarNote(activeEntry.note || '', lang).trim()
        ? activeEntry.note || ''
        : trimmedNote;

    const keptClientUnreadableCount = keepUnreadableItems ? unreadableItemIds.length : 0;
    await onSaveEntry?.({
      existingEntry: activeEntry,
      worn_date: draftDate,
      outfit_id: selectedOutfitId ? Number(selectedOutfitId) : null,
      item_ids: selectedItemIds,
      selectionChanged,
      outfitChanged,
      keepUnreadableItems: keptClientUnreadableCount > 0 || hiddenItemCount > 0,
      unreadableItemCount: keptClientUnreadableCount + hiddenItemCount,
      hiddenItemCount,
      status: effectiveStatus,
      weather_summary: weatherSummary,
      temp_c: parsedTemp,
      note: noteToSave,
    });
  };

  const lineupPieceCount =
    curatedGarments.length +
    hiddenItemCount +
    (keepUnreadableItems ? unreadableItemIds.length : 0);

  return (
    <aside
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      className="cal-ed-drawer-panel"
      onClick={(e) => e.stopPropagation()}
    >
      <header className="cal-ed-drawer-header">
        <div className="cal-ed-drawer-title-group">
          <span className="cal-ed-eyebrow">
            {tx(lang, '데일리 룩북 드로어', 'LOOKBOOK DETAIL DRAWER')}
          </span>
          <h2 id={headingId} className="cal-ed-drawer-date-heading">
            {dateLabelFull}
          </h2>
        </div>

        <div className="cal-ed-nav-controls">
          <button
            type="button"
            className="cal-ed-icon-pill"
            onClick={() => {
              triggerHaptic('selection');
              const nextDate = shiftIsoDate(draftDate, -1);
              setDraftDate(nextDate);
              onChangeDate?.(nextDate);
            }}
            aria-label={tx(lang, '이전 날짜', 'Previous Day')}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="cal-ed-icon-pill"
            onClick={() => {
              triggerHaptic('selection');
              const nextDate = shiftIsoDate(draftDate, 1);
              setDraftDate(nextDate);
              onChangeDate?.(nextDate);
            }}
            aria-label={tx(lang, '다음 날짜', 'Next Day')}
          >
            <ChevronRight size={16} />
          </button>
          <button
            type="button"
            className="cal-ed-icon-pill"
            onClick={() => onClose?.()}
            aria-label={tx(lang, '드로어 닫기', 'Close Drawer')}
          >
            <X size={17} />
          </button>
        </div>
      </header>

      <form id="calendar-drawer-form" onSubmit={handleSubmit} className="cal-ed-drawer-body">
        {dayLookEntry && dayLookEntry.dayKey === draftDate && (
          <DrawerKeptLookThumb
            entry={dayLookEntry}
            lang={lang}
            onOpenAlbumAt={onOpenLookAlbumAt}
          />
        )}

        {dateEntries.length > 0 && (
          <div className="cal-ed-entry-tabs">
            {dateEntries.map((entry, idx) => {
              const isSelected = String(activeEntryKey) === String(entry.id);
              return (
                <button
                  key={entry.id}
                  type="button"
                  className={`cal-ed-entry-tab ${isSelected ? 'is-active' : ''}`}
                  onClick={() => selectExistingTab(entry)}
                >
                  <span>{tx(lang, `룩 #${idx + 1}`, `Look 0${idx + 1}`)}</span>
                </button>
              );
            })}
            <button
              type="button"
              className={`cal-ed-entry-tab ${activeEntryKey === 'new' ? 'is-active' : ''}`}
              onClick={selectNewTab}
            >
              <Plus size={13} />
              <span>{tx(lang, '새 착장 추가', 'Add New')}</span>
            </button>
          </div>
        )}

        {/* 1. Curated Garment Breakdown */}
        <div className="cal-ed-drawer-section">
          <div className="cal-ed-section-head">
            <span className="cal-ed-section-label">
              {tx(lang, '당일 착장 상세 구성', 'CURATED GARMENT LINEUP')}
            </span>
            <span className="cal-ed-eyebrow tabular-nums">
              {tx(
                lang,
                `${lineupPieceCount}개 아이템`,
                `${lineupPieceCount} ${lineupPieceCount === 1 ? 'PIECE' : 'PIECES'}`
              )}
            </span>
          </div>

          {hiddenOutfit && (
            <div className="cal-ed-future-hint" data-calendar-hidden-outfit="true">
              <span>
                {tx(
                  lang,
                  '보이지 않는 코디가 함께 연결되어 있어요',
                  'A hidden outfit is linked to this entry'
                )}
              </span>
            </div>
          )}

          {hiddenItemCount > 0 && (
            <div className="cal-ed-future-hint" data-calendar-hidden-items="true">
              <span>
                {tx(
                  lang,
                  `보이지 않는 옷 ${hiddenItemCount}벌이 함께 있어요`,
                  hiddenItemCount === 1
                    ? '1 hidden item is saved with this entry'
                    : `${hiddenItemCount} hidden items are saved with this entry`
                )}
              </span>
            </div>
          )}

          {unreadableItemIds.length > 0 && keepUnreadableItems && (
            <div
              className="cal-ed-future-hint"
              data-calendar-unreadable-items="true"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <span>
                {tx(
                  lang,
                  `볼 수 없는 옷 ${unreadableItemIds.length}벌`,
                  unreadableItemIds.length === 1
                    ? '1 item you can no longer open'
                    : `${unreadableItemIds.length} items you can no longer open`
                )}
              </span>
              <button
                type="button"
                className="cal-ed-entry-tab"
                data-calendar-remove-unreadable-btn="true"
                onClick={() => {
                  triggerHaptic('selection');
                  setKeepUnreadableItems(false);
                  setSelectionChanged(true);
                }}
              >
                {tx(lang, '볼 수 없는 옷 빼기', 'Remove unreadable items')}
              </button>
            </div>
          )}

          {isStudioLookPreselection && curatedGarments.length > 0 && (
            <span className="cal-ed-lineup-cat" data-calendar-studio-look-hint="true">
              {tx(lang, '코디 화면에 입혀 둔 옷이에요', 'From the look shown in Outfits')}
            </span>
          )}
          {selectedOutfitSplitInfo.wishlistCount > 0 && (
            <span className="cal-ed-future-hint" data-calendar-wishlist-excluded-hint="true">
              {selectedOutfitSplitInfo.ownedCount > 0
                ? tx(
                    lang,
                    `위시리스트 옷 ${selectedOutfitSplitInfo.wishlistCount}벌은 캘린더 기록에서 제외했어요.`,
                    `Excluded ${selectedOutfitSplitInfo.wishlistCount} wishlist ${selectedOutfitSplitInfo.wishlistCount === 1 ? 'item' : 'items'} from the calendar entry.`
                  )
                : tx(
                    lang,
                    '위시리스트 옷만 있는 코디는 캘린더에 기록할 수 없어요.',
                    "Outfits with only wishlist items can't be logged on your wear calendar."
                  )}
            </span>
          )}
          {selectedOutfitSplitInfo.inactiveCount > 0 && (
            <span
              className="cal-ed-future-hint"
              role={
                selectedOutfitSplitInfo.ownedCount === 0 &&
                selectedOutfitSplitInfo.wishlistCount === 0
                  ? 'alert'
                  : undefined
              }
              data-calendar-inactive-excluded-hint="true"
            >
              {selectedOutfitSplitInfo.ownedCount === 0 &&
              selectedOutfitSplitInfo.wishlistCount === 0
                ? tx(lang, ALL_INACTIVE_OUTFIT_KO, ALL_INACTIVE_OUTFIT_EN)
                : tx(
                    lang,
                    `기부하거나 정리한 옷 ${selectedOutfitSplitInfo.inactiveCount}벌은 빼고 저장해요.`,
                    `${selectedOutfitSplitInfo.inactiveCount} ${selectedOutfitSplitInfo.inactiveCount === 1 ? 'item' : 'items'} you donated, sold or archived will be left out.`
                  )}
            </span>
          )}

          <div className="cal-ed-lineup-card">
            {curatedGarments.length > 0 ? (
              <>
                <StackedGarmentPreview items={curatedGarments} lang={lang} large />
                <div className="cal-ed-lineup-list">
                  {curatedGarments.map((item) => (
                    <div key={item.id} className="cal-ed-lineup-item">
                      <div className="cal-ed-lineup-thumb">
                        <GarmentObject25D
                          item={item}
                          alt={localizeGarmentName(item.name, lang)}
                          padding="10%"
                        />
                      </div>
                      <div className="cal-ed-lineup-text">
                        <span className="cal-ed-lineup-name">
                          {localizeGarmentName(item.name, lang)}
                        </span>
                        <span className="cal-ed-lineup-cat">
                          {localizeBrandName(item.brand, lang) ||
                            getCategoryDisplayLabel(item.category, lang)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="cal-ed-week-empty-frame" style={{ height: 96 }}>
                <Shirt size={18} />
                <span>
                  {tx(
                    lang,
                    '아래에서 저장된 코디나 개별 의류를 선택하세요',
                    'Select a saved outfit or closet pieces below'
                  )}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* 2. Date & Status Segmented Switch */}
        <div className="cal-ed-drawer-section">
          <span className="cal-ed-section-label">
            {tx(lang, '일정 날짜 · 착용 상태', 'SCHEDULE & STATUS')}
          </span>
          <div className="cal-ed-inline-inputs">
            <input
              id="calendar-date-input"
              type="date"
              className="hig-native-input tabular-nums"
              value={draftDate}
              onChange={(e) => {
                if (e.target.value) setDraftDate(e.target.value);
              }}
              aria-label={tx(lang, '날짜', 'Date')}
              required
            />
            <div
              className="cal-ed-seg-track"
              style={{ '--seg-idx': effectiveStatus === 'worn' ? 0 : 1, minWidth: 0 }}
            >
              <span className="cal-ed-seg-thumb" aria-hidden="true" />
              <button
                type="button"
                className={`cal-ed-seg-btn ${effectiveStatus === 'worn' ? 'is-active' : ''}`}
                disabled={isFutureDate}
                aria-describedby={isFutureDate ? futureHintId : undefined}
                data-calendar-status-worn-btn="true"
                onClick={() => {
                  if (isFutureDate) return;
                  triggerHaptic('selection');
                  setStatus('worn');
                }}
              >
                {tx(lang, '착용', 'Worn')}
              </button>
              <button
                type="button"
                className={`cal-ed-seg-btn ${effectiveStatus === 'planned' ? 'is-active' : ''}`}
                onClick={() => {
                  triggerHaptic('selection');
                  setStatus('planned');
                }}
              >
                {tx(lang, '예정', 'Planned')}
              </button>
            </div>
          </div>
          {isFutureDate && (
            <p
              id={futureHintId}
              className="cal-ed-future-hint"
              data-calendar-future-worn-hint="true"
            >
              {tx(
                lang,
                '미래 날짜는 예정으로만 기록할 수 있어요.',
                'Future dates can only be saved as planned.'
              )}
            </p>
          )}
        </div>

        {/* 3. Weather Badge & Temperature */}
        <div className="cal-ed-drawer-section">
          <span className="cal-ed-section-label">
            {tx(lang, '날씨 · 기온 기록', 'WEATHER & TEMPERATURE')}
          </span>
          <div className="cal-ed-weather-row">
            {WEATHER_PRESETS.map((preset) => {
              const Icon = preset.Icon;
              const active = weatherKey === preset.key;
              return (
                <button
                  key={preset.key}
                  type="button"
                  className={`cal-ed-weather-chip ${active ? 'is-active' : ''}`}
                  onClick={() => {
                    triggerHaptic('selection');
                    const nextKey = weatherKey === preset.key ? '' : preset.key;
                    setWeatherKey(nextKey);
                    if (activeEntryKey === 'new') {
                      setDraftWeatherTouched(true);
                      onDraftWeatherChange?.({ touched: true, weatherKey: nextKey, tempInput });
                    }
                  }}
                >
                  <Icon size={13} />
                  <span>{lang === 'en' ? preset.en : preset.ko}</span>
                </button>
              );
            })}
          </div>

          <div className="cal-ed-inline-inputs" style={{ marginTop: 4 }}>
            <input
              id="calendar-note-input"
              type="text"
              className="hig-native-input"
              placeholder={tx(
                lang,
                '착용 메모 (예: 출근룩 / 전시 관람)',
                'Wear memo (e.g. Office / Gallery)'
              )}
              aria-label={tx(lang, '착용 메모', 'Wear Memo')}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              maxLength={140}
            />
            <input
              id="calendar-temp-input"
              type="number"
              className="hig-native-input tabular-nums"
              placeholder={tx(lang, '기온 (°C)', 'Temp (°C)')}
              aria-label={tx(lang, '기온 섭씨', 'Temperature Celsius')}
              value={tempInput}
              onChange={(e) => {
                const nextTemp = e.target.value;
                setTempInput(nextTemp);
                if (activeEntryKey === 'new') {
                  setDraftWeatherTouched(true);
                  onDraftWeatherChange?.({ touched: true, weatherKey, tempInput: nextTemp });
                }
              }}
              min={-30}
              max={48}
            />
          </div>
        </div>

        {/* 4. Seamless Outfit Changer */}
        <div className="cal-ed-drawer-section">
          <div className="cal-ed-section-head">
            <span className="cal-ed-section-label">
              {tx(lang, '코디 변경 · 아이템 조합', 'CHANGE OUTFIT OR PIECES')}
            </span>
          </div>

          <div
            className="cal-ed-seg-track"
            style={{ '--seg-idx': pickerTab === 'outfits' ? 0 : 1, width: '100%' }}
          >
            <span className="cal-ed-seg-thumb" aria-hidden="true" />
            <button
              type="button"
              className={`cal-ed-seg-btn ${pickerTab === 'outfits' ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setPickerTab('outfits');
              }}
            >
              <Layers size={13} />
              <span>
                {tx(lang, '저장된 코디', 'Saved Outfits')} ({outfits.length})
              </span>
            </button>
            <button
              type="button"
              className={`cal-ed-seg-btn ${pickerTab === 'pieces' ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setPickerTab('pieces');
              }}
            >
              <Shirt size={13} />
              <span>
                {tx(lang, '옷장 직접 선택', 'Closet Pieces')} ({pickerGarments.length})
              </span>
            </button>
          </div>

          {pickerTab === 'outfits' ? (
            outfits.length > 0 ? (
              <div className="cal-ed-outfit-grid">
                {outfits.map((outfit) => {
                  const isSelected = String(selectedOutfitId) === String(outfit.id);
                  const outfitItems = (Array.isArray(outfit.item_ids) ? outfit.item_ids : [])
                    .map((id) => resolvedGarmentMap.get(Number(id)))
                    .filter(Boolean)
                    .slice(0, 4);
                  return (
                    <button
                      key={outfit.id}
                      type="button"
                      className={`cal-ed-outfit-option ${isSelected ? 'is-selected' : ''}`}
                      onClick={() => handleChooseOutfit(outfit)}
                    >
                      <div className="cal-ed-archive-meta">
                        <strong className="cal-ed-archive-name">
                          {localizeOutfitTitle(outfit.title, lang)}
                        </strong>
                        <span className="cal-ed-archive-date">
                          {tx(
                            lang,
                            `${outfitItems.length}개 아이템 구성`,
                            `${outfitItems.length} ${outfitItems.length === 1 ? 'piece' : 'pieces'}`
                          )}
                        </span>
                      </div>
                      <div className="cal-ed-outfit-option-thumbs">
                        {outfitItems.map((g) => (
                          <div key={g.id} className="cal-ed-outfit-mini-thumb">
                            <GarmentObject25D
                              item={g}
                              alt={localizeGarmentName(g.name, lang)}
                              padding="10%"
                            />
                          </div>
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="cal-ed-week-empty-frame" style={{ height: 84 }}>
                <span>
                  {tx(
                    lang,
                    '저장된 코디가 없습니다. 우측 [옷장 직접 선택] 탭에서 의류를 조합하세요.',
                    'No saved outfits yet. Switch to Closet Pieces to curate items directly.'
                  )}
                </span>
              </div>
            )
          ) : pickerGarments.length > 0 ? (
            <div className="cal-ed-garment-picker-grid">
              {pickerGarments.map((item) => {
                const picked = selectedItemIds.includes(Number(item.id));
                const name = localizeGarmentName(item.name, lang);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`cal-ed-garment-pick-tile ${picked ? 'is-selected' : ''}`}
                    onClick={() => handleToggleGarmentPiece(item.id)}
                  >
                    {picked && (
                      <span className="cal-ed-pick-check" aria-hidden="true">
                        <Check size={11} strokeWidth={2.8} />
                      </span>
                    )}
                    <div className="cal-ed-garment-pick-thumb">
                      <GarmentObject25D item={item} alt={name} padding="11%" />
                    </div>
                    <span className="cal-ed-garment-pick-name">{name}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="cal-ed-week-empty-frame" style={{ height: 84 }}>
              <span>
                {tx(lang, '옷장에 등록된 아이템이 없습니다.', 'No garments in your closet yet.')}
              </span>
            </div>
          )}
        </div>
      </form>

      {saveError && (
        <p className="cal-ed-drawer-error" role="alert">
          {saveError}
        </p>
      )}

      <footer className="cal-ed-drawer-footer">
        {activeEntry && (
          <button
            type="button"
            className="cal-ed-delete-btn"
            disabled={saving}
            onClick={() => onDeleteEntry?.(activeEntry.id)}
            aria-label={tx(lang, '일정 삭제', 'Delete Entry')}
          >
            <Trash2 size={16} />
            <span>{tx(lang, '삭제', 'Delete')}</span>
          </button>
        )}
        <button
          type="submit"
          form="calendar-drawer-form"
          className="cal-ed-save-btn"
          disabled={saving}
        >
          <Check size={17} />
          <span>
            {activeEntry
              ? tx(lang, '착장 업데이트', 'Update Look')
              : tx(lang, '룩북 일정 저장', 'Save Lookbook Entry')}
          </span>
        </button>
      </footer>
    </aside>
  );
}

export default function CalendarSlideOverDrawer({
  open,
  onClose,
  selectedDate,
  initialEntryId = null,
  onChangeDate,
  todayStr,
  activeCloset = 'sample',
  logs = [],
  outfits = [],
  garments = [],
  garmentMap,
  liveWeather = null,
  preferredLookItemIds = null,
  dayLookEntry = null,
  onOpenLookAlbumAt = null,
  lang = 'ko',
  saving = false,
  onSaveEntry,
  onDeleteEntry,
  saveError = '',
}) {
  const headingId = useId();
  const onCloseRef = useRef(onClose);
  const dialogRef = useRef(null);
  const previousFocusRef = useRef(null);
  const [draftWeatherOverride, setDraftWeatherOverride] = useState({
    touched: false,
    weatherKey: '',
    tempInput: '',
  });

  useEffect(() => {
    if (!open) {
      setDraftWeatherOverride((prev) =>
        prev.touched || prev.weatherKey || prev.tempInput
          ? { touched: false, weatherKey: '', tempInput: '' }
          : prev
      );
    }
  }, [open]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return undefined;
    previousFocusRef.current =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const focusTimer = setTimeout(() => {
      const container = dialogRef.current;
      if (!container) return;
      if (!container.contains(document.activeElement)) {
        const firstFocusable = container.querySelector(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (firstFocusable instanceof HTMLElement) {
          firstFocusable.focus({ preventScroll: true });
        } else {
          container.focus({ preventScroll: true });
        }
      }
    }, 0);

    const popBack = pushBackHandler(() => {
      onCloseRef.current?.();
      return true;
    });
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current?.();
        return;
      }
      if (e.key === 'Tab') {
        const container = dialogRef.current;
        if (!container) return;
        const focusable = Array.from(
          container.querySelectorAll(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter(
          (el) =>
            el instanceof HTMLElement &&
            (el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0)
        );
        if (focusable.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !container.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !container.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      popBack();
      const prev = previousFocusRef.current;
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
        prev.focus({ preventScroll: true });
      }
    };
  }, [open]);

  const dateEntries = useMemo(
    () => logs.filter((l) => String(l.worn_date || '').slice(0, 10) === selectedDate),
    [logs, selectedDate]
  );

  if (!open) return null;

  const sessionKey = `${activeCloset || 'sample'}::${selectedDate}::${initialEntryId ?? 'auto'}::${dateEntries.map((e) => e.id).join(',')}`;

  const drawerNode = (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="cal-ed-drawer-backdrop"
      onClick={() => onClose?.()}
      data-testid="calendar-slideover-backdrop"
    >
      <SlideOverDrawerSession
        key={sessionKey}
        headingId={headingId}
        onClose={onClose}
        selectedDate={selectedDate}
        initialEntryId={initialEntryId}
        onChangeDate={onChangeDate}
        todayStr={todayStr}
        activeCloset={activeCloset}
        dateEntries={dateEntries}
        outfits={outfits}
        garments={garments}
        garmentMap={garmentMap}
        liveWeather={liveWeather}
        preferredLookItemIds={preferredLookItemIds}
        dayLookEntry={dayLookEntry}
        onOpenLookAlbumAt={onOpenLookAlbumAt}
        lang={lang}
        saving={saving}
        onSaveEntry={onSaveEntry}
        onDeleteEntry={onDeleteEntry}
        saveError={saveError}
        draftWeatherOverride={draftWeatherOverride}
        onDraftWeatherChange={setDraftWeatherOverride}
      />
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(drawerNode, document.body);
  }
  return drawerNode;
}

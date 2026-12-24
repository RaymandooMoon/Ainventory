import {
  localizeBrandName,
  localizeColorName,
  localizeGarmentName,
  localizeMaterialLabel,
  tx,
} from '../utils/i18n.ts';

export type GarmentLifeEventKind = 'wash' | 'repair';
export type GarmentWashMethod = 'home' | 'dry_clean' | 'hand' | 'other' | '';
export type GarmentLifeViewStatus = 'ready' | 'failed' | 'sample';
export type GarmentLifeRowKey = 'purchase' | 'wear' | 'wash' | 'repair' | 'handover';
export type GarmentLifeRowState = 'recorded' | 'missing' | 'current' | 'failed';

export interface GarmentLifeEventItem {
  id: string;
  garmentId?: number;
  kind: GarmentLifeEventKind;
  eventDate: string;
  method?: string | null;
  note?: string | null;
  cost?: number | null;
  mine?: boolean;
  createdAt?: string | null;
}

export interface GarmentLifeWearSummary {
  days: number;
  logs?: number;
  firstDate: string | null;
  lastDate: string | null;
}

export interface GarmentLifeApiPayload {
  garmentId?: number;
  events: GarmentLifeEventItem[];
  wear: GarmentLifeWearSummary;
  lastWashedDate: string | null;
  canWrite?: boolean;
  readOnly?: boolean;
}

export interface GarmentLifeGarmentInput {
  id?: number | string | null;
  name?: string | null;
  name_en?: string | null;
  brand?: string | null;
  color_name?: string | null;
  color_hex?: string | null;
  fabric?: string | null;
  price?: number | string | null;
  purchase_price?: number | string | null;
  purchase_date?: string | null;
  purchase_store?: string | null;
  ownership_proof_method?: string | null;
  created_at?: string | null;
  wear_count?: number | string | null;
  last_worn_date?: string | null;
  status?: string | null;
  sold_at?: string | null;
  donated_at?: string | null;
  archived_at?: string | null;
  handover_date?: string | null;
  status_changed_at?: string | null;
  closet_owner?: string | null;
  image_url?: string | null;
}

export interface GarmentLifeOwnedDays {
  days: number;
  basis: 'purchase_date' | 'created_at';
  label: string;
}

export interface GarmentLifeWashEntry {
  id: string | null;
  source: 'event' | 'basket';
  eventDate: string;
  displayDate: string;
  method: GarmentWashMethod;
  methodLabel: string;
  note: string;
  cost: number | null;
  mine?: boolean;
  deletable: boolean;
}

export interface GarmentLifeRepairEntry {
  id: string;
  source: 'event';
  eventDate: string;
  displayDate: string;
  note: string;
  cost: number | null;
  mine?: boolean;
  deletable: boolean;
}

export interface GarmentLifeRow {
  key: GarmentLifeRowKey;
  label: string;
  state: GarmentLifeRowState;
  dateText: string;
  figureText: string;
  subText: string;
  extraLines: string[];
}

export interface GarmentLifeView {
  todayKey: string;
  todayDisplay: string;
  status: GarmentLifeViewStatus;
  ownedDays: GarmentLifeOwnedDays | null;
  purchase: {
    hasData: boolean;
    date: string | null;
    month: string | null;
    displayDate: string | null;
    price: number | null;
    store: string | null;
    hasReceipt: boolean;
  };
  wear: {
    status: GarmentLifeViewStatus;
    days: number | null;
    logs: number | null;
    wearCount: number;
    undatedCountHigher: boolean;
    effectiveCountForCpw: number | null;
    lastDate: string | null;
    displayLastDate: string | null;
    costPerWear: number | null;
    formulaText: string | null;
  };
  wash: {
    status: GarmentLifeViewStatus;
    count: number | null;
    lastDate: string | null;
    displayLastDate: string | null;
    items: GarmentLifeWashEntry[];
  };
  repair: {
    status: GarmentLifeViewStatus;
    count: number | null;
    lastDate: string | null;
    displayLastDate: string | null;
    items: GarmentLifeRepairEntry[];
  };
  handover: {
    statusKey: string;
    label: string;
    date: string | null;
    displayDate: string | null;
    isCurrent: boolean;
  };
  rows: GarmentLifeRow[];
}

export interface BuildGarmentLifeViewInput {
  garment: GarmentLifeGarmentInput | null | undefined;
  life: GarmentLifeApiPayload | null | undefined;
  todayKey: string;
  lang?: 'ko' | 'en' | string;
  status?: GarmentLifeViewStatus;
}

const DAY_MS = 86_400_000;
const FULL_DATE_RE = /^(\d{4})[-./](0[1-9]|1[0-2])[-./](0[1-9]|[12]\d|3[01])(?:$|[T\s])/;
const YEAR_MONTH_RE = /^(\d{4})[-./](0[1-9]|1[0-2])(?:$|[-./])/;

export const GARMENT_WASH_METHOD_OPTIONS: ReadonlyArray<{
  key: Exclude<GarmentWashMethod, ''>;
  ko: string;
  en: string;
}> = Object.freeze([
  { key: 'home', ko: '집에서 세탁', en: 'Home wash' },
  { key: 'dry_clean', ko: '드라이클리닝', en: 'Dry clean' },
  { key: 'hand', ko: '손세탁', en: 'Hand wash' },
  { key: 'other', ko: '기타', en: 'Other' },
]);

function isRealCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() + 1 === month &&
    parsed.getUTCDate() === day
  );
}

export function normalizeIsoDateKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = FULL_DATE_RE.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isRealCalendarDate(year, month, day)) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function normalizeYearMonthKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const full = normalizeIsoDateKey(trimmed);
  if (full) return full.slice(0, 7);
  const match = YEAR_MONTH_RE.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year < 1900 || year > 2200 || month < 1 || month > 12) return null;
  return `${match[1]}-${match[2]}`;
}

function formatDisplayDate(isoOrMonth: string | null): string | null {
  if (!isoOrMonth) return null;
  return isoOrMonth.replace(/-/g, '.');
}

function dateKeyToUtcMs(isoDate: string): number {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const day = Number(isoDate.slice(8, 10));
  return Date.UTC(year, month - 1, day);
}

function calendarDaysBetween(startIso: string, endIso: string): number {
  return Math.floor((dateKeyToUtcMs(endIso) - dateKeyToUtcMs(startIso)) / DAY_MS);
}

function safePositivePrice(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

function safeNonNegativeInt(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

function formatKrwText(amount: number, lang: string): string {
  if (lang === 'en') return `₩${amount.toLocaleString('en-US')}`;
  return `${amount.toLocaleString('ko-KR')}원`;
}

function normalizeWashMethod(raw: unknown): GarmentWashMethod {
  const token = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (token === 'home' || token === 'dry_clean' || token === 'hand' || token === 'other') {
    return token;
  }
  return '';
}

export function getWashMethodLabel(method: unknown, lang: string = 'ko'): string {
  const normalized = normalizeWashMethod(method);
  if (!normalized) return tx(lang, '세탁', 'Wash');
  const match = GARMENT_WASH_METHOD_OPTIONS.find((item) => item.key === normalized);
  return match ? tx(lang, match.ko, match.en) : tx(lang, '세탁', 'Wash');
}

function resolveOwnedDays(
  purchaseFullDate: string | null,
  createdAtRaw: unknown,
  todayKey: string,
  lang: string
): GarmentLifeOwnedDays | null {
  if (purchaseFullDate) {
    const diff = calendarDaysBetween(purchaseFullDate, todayKey);
    if (diff >= 0) {
      return {
        days: diff,
        basis: 'purchase_date',
        label:
          diff === 0
            ? tx(lang, '오늘 구매', 'Bought today')
            : tx(lang, `보유 ${diff.toLocaleString('ko-KR')}일`, `Owned ${diff.toLocaleString('en-US')}d`),
      };
    }
  }
  const createdFullDate = normalizeIsoDateKey(createdAtRaw);
  if (createdFullDate) {
    const diff = calendarDaysBetween(createdFullDate, todayKey);
    if (diff >= 0) {
      return {
        days: diff,
        basis: 'created_at',
        label:
          diff === 0
            ? tx(lang, '오늘 옷장에 넣음', 'Added today')
            : tx(
                lang,
                `옷장에 넣은 지 ${diff.toLocaleString('ko-KR')}일`,
                `In closet ${diff.toLocaleString('en-US')}d`
              ),
      };
    }
  }
  return null;
}

function compareEventsNewestFirst(a: GarmentLifeEventItem, b: GarmentLifeEventItem): number {
  const dateDiff = String(b.eventDate || '').localeCompare(String(a.eventDate || ''));
  if (dateDiff !== 0) return dateDiff;
  const createdDiff = String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  if (createdDiff !== 0) return createdDiff;
  return String(b.id || '').localeCompare(String(a.id || ''));
}

export function getLocalTodayKey(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isValidGarmentLifeResponse(raw: unknown): raw is GarmentLifeApiPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const candidate = raw as Record<string, unknown>;
  if (!Array.isArray(candidate.events)) return false;
  if (!candidate.wear || typeof candidate.wear !== 'object' || Array.isArray(candidate.wear)) {
    return false;
  }
  const wear = candidate.wear as Record<string, unknown>;
  return typeof wear.days === 'number' && Number.isFinite(wear.days);
}

/**
 * Builds the pure view model for "이 옷의 시작과 끝" from garment metadata and life API response.
 * When `status` is `'failed'` (or `life === null` without an explicit status), wear, wash, and
 * repair rows report load failure without inventing zeros or empty-record states.
 */
export function buildGarmentLifeView({
  garment,
  life,
  todayKey,
  lang = 'ko',
  status,
}: BuildGarmentLifeViewInput): GarmentLifeView {
  const g = garment ?? {};
  const safeTodayKey = normalizeIsoDateKey(todayKey) || getLocalTodayKey();
  const todayDisplay = formatDisplayDate(safeTodayKey) || safeTodayKey;
  const resolvedStatus: GarmentLifeViewStatus =
    status ?? (life === null ? 'failed' : 'ready');
  const noRecordText = tx(lang, '기록 없음', 'No record');
  const loadFailedText = tx(lang, '읽지 못했어요', 'Could not load');

  // 1. Purchase row (always derived from garment metadata)
  const purchaseFullDate = normalizeIsoDateKey(g.purchase_date);
  const purchaseMonth = purchaseFullDate
    ? purchaseFullDate.slice(0, 7)
    : normalizeYearMonthKey(g.purchase_date);
  const purchaseDisplayDate = formatDisplayDate(purchaseFullDate || purchaseMonth);
  const price = safePositivePrice(g.price) ?? safePositivePrice(g.purchase_price);
  const store = typeof g.purchase_store === 'string' ? g.purchase_store.trim() || null : null;
  const hasReceipt =
    String(g.ownership_proof_method || '').trim().toLowerCase() === 'receipt';
  const purchaseHasData = Boolean(purchaseDisplayDate || price !== null || store || hasReceipt);

  const ownedDays = resolveOwnedDays(purchaseFullDate, g.created_at, safeTodayKey, lang);

  const purchaseSubParts: string[] = [];
  if (hasReceipt) purchaseSubParts.push(tx(lang, '영수증 보관됨', 'Receipt attached'));
  if (store) purchaseSubParts.push(store);

  const purchaseRow: GarmentLifeRow = {
    key: 'purchase',
    label: tx(lang, '구매', 'Purchase'),
    state: purchaseHasData ? 'recorded' : 'missing',
    dateText: purchaseDisplayDate || '',
    figureText: price !== null ? formatKrwText(price, lang) : '',
    subText: purchaseHasData ? purchaseSubParts.join(' · ') : noRecordText,
    extraLines: [],
  };

  // 2. Wear row
  const garmentWearCount = safeNonNegativeInt(g.wear_count);
  let wearSection: GarmentLifeView['wear'];
  let wearRow: GarmentLifeRow;

  if (resolvedStatus === 'failed') {
    wearSection = {
      status: 'failed',
      days: null,
      logs: null,
      wearCount: garmentWearCount,
      undatedCountHigher: false,
      effectiveCountForCpw: null,
      lastDate: null,
      displayLastDate: null,
      costPerWear: null,
      formulaText: null,
    };
    wearRow = {
      key: 'wear',
      label: tx(lang, '착용', 'Wear'),
      state: 'failed',
      dateText: '',
      figureText: '',
      subText: loadFailedText,
      extraLines: [],
    };
  } else if (resolvedStatus === 'sample') {
    const sampleLastDate = normalizeIsoDateKey(g.last_worn_date);
    const displayLastDate = formatDisplayDate(sampleLastDate);
    const hasSampleWear = garmentWearCount > 0;
    const costPerWear =
      price !== null && garmentWearCount > 0 ? Math.round(price / garmentWearCount) : null;
    const formulaText =
      costPerWear !== null && price !== null
        ? `(${price.toLocaleString('en-US')} ÷ ${garmentWearCount.toLocaleString('en-US')})`
        : null;
    const cpwLine =
      costPerWear !== null && formulaText
        ? tx(
            lang,
            `1회당 ${formatKrwText(costPerWear, lang)} ${formulaText}`,
            `${formatKrwText(costPerWear, lang)} per wear ${formulaText}`
          )
        : '';

    wearSection = {
      status: 'sample',
      days: null,
      logs: null,
      wearCount: garmentWearCount,
      undatedCountHigher: false,
      effectiveCountForCpw: hasSampleWear ? garmentWearCount : null,
      lastDate: sampleLastDate,
      displayLastDate,
      costPerWear,
      formulaText,
    };
    wearRow = {
      key: 'wear',
      label: tx(lang, '착용', 'Wear'),
      state: hasSampleWear ? 'recorded' : 'missing',
      dateText:
        hasSampleWear && displayLastDate
          ? tx(lang, `최근 ${displayLastDate}`, `Last ${displayLastDate}`)
          : '',
      figureText: hasSampleWear
        ? tx(
            lang,
            `${garmentWearCount.toLocaleString('ko-KR')}회`,
            `${garmentWearCount.toLocaleString('en-US')}×`
          )
        : '',
      subText: hasSampleWear ? cpwLine : noRecordText,
      extraLines: [],
    };
  } else {
    const wearDays = safeNonNegativeInt(life?.wear?.days);
    const rawWearLogs =
      typeof life?.wear?.logs === 'number' && Number.isFinite(life.wear.logs)
        ? safeNonNegativeInt(life.wear.logs)
        : wearDays;
    const wearLogs = Math.max(wearDays, rawWearLogs);
    const lastDate = wearDays > 0 ? normalizeIsoDateKey(life?.wear?.lastDate) : null;
    const displayLastDate = formatDisplayDate(lastDate);
    const undatedCountHigher = garmentWearCount > wearLogs;
    const maxWearCount = Math.max(garmentWearCount, wearLogs);
    const effectiveCountForCpw = maxWearCount > 0 ? maxWearCount : null;
    const costPerWear =
      price !== null && effectiveCountForCpw !== null && effectiveCountForCpw > 0
        ? Math.round(price / effectiveCountForCpw)
        : null;
    const formulaText =
      costPerWear !== null && price !== null && effectiveCountForCpw !== null
        ? `(${price.toLocaleString('en-US')} ÷ ${effectiveCountForCpw.toLocaleString('en-US')})`
        : null;

    const wearExtraLines: string[] = [];
    if (undatedCountHigher) {
      wearExtraLines.push(
        wearDays > 0
          ? tx(
              lang,
              `날짜 없는 기록 포함 ${garmentWearCount.toLocaleString('ko-KR')}회`,
              `Includes undated records: ${garmentWearCount.toLocaleString('en-US')} wears`
            )
          : tx(
              lang,
              `${garmentWearCount.toLocaleString('ko-KR')}회 · 날짜는 기록되지 않았어요`,
              `${garmentWearCount.toLocaleString('en-US')} wears, dates not recorded`
            )
      );
    }

    const cpwLine =
      costPerWear !== null && formulaText
        ? undatedCountHigher
          ? tx(
              lang,
              `1회당 ${formatKrwText(costPerWear, lang)} ${formulaText} · 날짜 없는 기록 포함`,
              `${formatKrwText(costPerWear, lang)} per wear ${formulaText}, incl. undated`
            )
          : tx(
              lang,
              `1회당 ${formatKrwText(costPerWear, lang)} ${formulaText}`,
              `${formatKrwText(costPerWear, lang)} per wear ${formulaText}`
            )
        : '';

    const hasAnyWear = wearDays > 0 || undatedCountHigher;
    wearSection = {
      status: 'ready',
      days: wearDays,
      logs: wearLogs,
      wearCount: garmentWearCount,
      undatedCountHigher,
      effectiveCountForCpw,
      lastDate,
      displayLastDate,
      costPerWear,
      formulaText,
    };
    wearRow = {
      key: 'wear',
      label: tx(lang, '착용', 'Wear'),
      state: hasAnyWear ? 'recorded' : 'missing',
      dateText:
        wearDays > 0 && displayLastDate
          ? tx(lang, `최근 ${displayLastDate}`, `Last ${displayLastDate}`)
          : '',
      figureText:
        wearDays > 0
          ? tx(
              lang,
              `${wearDays.toLocaleString('ko-KR')}일`,
              `${wearDays.toLocaleString('en-US')}d`
            )
          : '',
      subText: hasAnyWear ? cpwLine : noRecordText,
      extraLines: hasAnyWear ? wearExtraLines : [],
    };
  }

  // 3. Wash row
  const allEvents = Array.isArray(life?.events) ? life.events : [];
  let washSection: GarmentLifeView['wash'];
  let washRow: GarmentLifeRow;

  if (resolvedStatus === 'failed') {
    washSection = {
      status: 'failed',
      count: null,
      lastDate: null,
      displayLastDate: null,
      items: [],
    };
    washRow = {
      key: 'wash',
      label: tx(lang, '세탁', 'Wash'),
      state: 'failed',
      dateText: '',
      figureText: '',
      subText: loadFailedText,
      extraLines: [],
    };
  } else if (resolvedStatus === 'sample') {
    washSection = {
      status: 'sample',
      count: 0,
      lastDate: null,
      displayLastDate: null,
      items: [],
    };
    washRow = {
      key: 'wash',
      label: tx(lang, '세탁', 'Wash'),
      state: 'missing',
      dateText: '',
      figureText: '',
      subText: noRecordText,
      extraLines: [],
    };
  } else {
    const washEvents = allEvents
      .filter((ev) => ev && ev.kind === 'wash' && normalizeIsoDateKey(ev.eventDate))
      .slice()
      .sort(compareEventsNewestFirst);
    const washEventDates = new Set<string>();
    const mergedWashItems: GarmentLifeWashEntry[] = [];

    for (const ev of washEvents) {
      const iso = normalizeIsoDateKey(ev.eventDate);
      if (!iso) continue;
      washEventDates.add(iso);
      const method = normalizeWashMethod(ev.method);
      const mine = ev.mine !== false;
      mergedWashItems.push({
        id: String(ev.id),
        source: 'event',
        eventDate: iso,
        displayDate: formatDisplayDate(iso) || iso,
        method,
        methodLabel: getWashMethodLabel(method, lang),
        note: mine && typeof ev.note === 'string' ? ev.note.trim() : '',
        cost:
          mine && typeof ev.cost === 'number' && Number.isFinite(ev.cost) && ev.cost >= 0
            ? Math.round(ev.cost)
            : null,
        mine,
        deletable: Boolean(ev.id),
      });
    }

    const basketDate = normalizeIsoDateKey(life?.lastWashedDate);
    if (basketDate && !washEventDates.has(basketDate)) {
      mergedWashItems.push({
        id: null,
        source: 'basket',
        eventDate: basketDate,
        displayDate: formatDisplayDate(basketDate) || basketDate,
        method: '',
        methodLabel: tx(lang, '세탁 바구니에서 완료 표시', 'Marked done in laundry basket'),
        note: '',
        cost: null,
        deletable: false,
      });
    }

    mergedWashItems.sort((a, b) => {
      const dateDiff = b.eventDate.localeCompare(a.eventDate);
      if (dateDiff !== 0) return dateDiff;
      if (a.source !== b.source) return a.source === 'event' ? -1 : 1;
      return 0;
    });

    const washCount = mergedWashItems.length;
    const latestWash = washCount > 0 ? mergedWashItems[0] : null;
    washSection = {
      status: 'ready',
      count: washCount,
      lastDate: latestWash?.eventDate ?? null,
      displayLastDate: latestWash?.displayDate ?? null,
      items: mergedWashItems,
    };
    washRow = {
      key: 'wash',
      label: tx(lang, '세탁', 'Wash'),
      state: washCount > 0 ? 'recorded' : 'missing',
      dateText: latestWash
        ? washCount === 1
          ? latestWash.displayDate
          : tx(lang, `최근 ${latestWash.displayDate}`, `Last ${latestWash.displayDate}`)
        : '',
      figureText:
        washCount > 0
          ? tx(lang, `${washCount.toLocaleString('ko-KR')}회`, `${washCount.toLocaleString('en-US')}×`)
          : '',
      subText:
        washCount > 0
          ? mergedWashItems.map((it) => `${it.methodLabel} · ${it.displayDate}`).join(' / ')
          : noRecordText,
      extraLines: [],
    };
  }

  // 4. Repair row
  let repairSection: GarmentLifeView['repair'];
  let repairRow: GarmentLifeRow;

  if (resolvedStatus === 'failed') {
    repairSection = {
      status: 'failed',
      count: null,
      lastDate: null,
      displayLastDate: null,
      items: [],
    };
    repairRow = {
      key: 'repair',
      label: tx(lang, '수선', 'Repair'),
      state: 'failed',
      dateText: '',
      figureText: '',
      subText: loadFailedText,
      extraLines: [],
    };
  } else if (resolvedStatus === 'sample') {
    repairSection = {
      status: 'sample',
      count: 0,
      lastDate: null,
      displayLastDate: null,
      items: [],
    };
    repairRow = {
      key: 'repair',
      label: tx(lang, '수선', 'Repair'),
      state: 'missing',
      dateText: '',
      figureText: '',
      subText: noRecordText,
      extraLines: [],
    };
  } else {
    const repairEvents = allEvents
      .filter((ev) => ev && ev.kind === 'repair' && normalizeIsoDateKey(ev.eventDate))
      .slice()
      .sort(compareEventsNewestFirst);
    const repairItems: GarmentLifeRepairEntry[] = repairEvents.map((ev) => {
      const iso = normalizeIsoDateKey(ev.eventDate)!;
      const mine = ev.mine !== false;
      return {
        id: String(ev.id),
        source: 'event',
        eventDate: iso,
        displayDate: formatDisplayDate(iso) || iso,
        note: mine && typeof ev.note === 'string' ? ev.note.trim() : '',
        cost:
          mine && typeof ev.cost === 'number' && Number.isFinite(ev.cost) && ev.cost >= 0
            ? Math.round(ev.cost)
            : null,
        mine,
        deletable: Boolean(ev.id),
      };
    });
    const repairCount = repairItems.length;
    const latestRepair = repairCount > 0 ? repairItems[0] : null;
    repairSection = {
      status: 'ready',
      count: repairCount,
      lastDate: latestRepair?.eventDate ?? null,
      displayLastDate: latestRepair?.displayDate ?? null,
      items: repairItems,
    };
    repairRow = {
      key: 'repair',
      label: tx(lang, '수선', 'Repair'),
      state: repairCount > 0 ? 'recorded' : 'missing',
      dateText: latestRepair
        ? repairCount === 1
          ? latestRepair.displayDate
          : tx(lang, `최근 ${latestRepair.displayDate}`, `Last ${latestRepair.displayDate}`)
        : '',
      figureText:
        repairCount > 0
          ? tx(
              lang,
              `${repairCount.toLocaleString('ko-KR')}회`,
              `${repairCount.toLocaleString('en-US')}×`
            )
          : '',
      subText:
        repairCount > 0
          ? repairItems
              .map((it) => {
                const costText = it.cost !== null ? formatKrwText(it.cost, lang) : '';
                return [it.displayDate, it.note, costText].filter(Boolean).join(' · ');
              })
              .join(' / ')
          : noRecordText,
      extraLines: [],
    };
  }

  // 5. Hand-over row
  const rawStatus = String(g.status || 'active').trim().toLowerCase() || 'active';
  let handoverLabel = tx(lang, '아직 전', 'Not yet');
  let handoverDate: string | null = null;
  let handoverCurrent = false;

  if (rawStatus === 'sold') {
    handoverLabel = tx(lang, '판매됨', 'Sold');
    handoverDate =
      normalizeIsoDateKey(g.sold_at) ||
      normalizeIsoDateKey(g.handover_date) ||
      normalizeIsoDateKey(g.status_changed_at);
  } else if (rawStatus === 'donated') {
    handoverLabel = tx(lang, '기부됨', 'Donated');
    handoverDate =
      normalizeIsoDateKey(g.donated_at) ||
      normalizeIsoDateKey(g.handover_date) ||
      normalizeIsoDateKey(g.status_changed_at);
  } else if (rawStatus === 'archived') {
    handoverLabel = tx(lang, '보관됨', 'Archived');
    handoverDate =
      normalizeIsoDateKey(g.archived_at) ||
      normalizeIsoDateKey(g.handover_date) ||
      normalizeIsoDateKey(g.status_changed_at);
  } else {
    handoverCurrent = true;
  }

  const handoverDisplayDate = formatDisplayDate(handoverDate);
  const handoverRow: GarmentLifeRow = {
    key: 'handover',
    label: tx(lang, '넘겨주기', 'Hand-over'),
    state: handoverCurrent ? 'current' : 'recorded',
    dateText: handoverCurrent ? tx(lang, '현재', 'Current') : handoverDisplayDate || '',
    figureText: handoverLabel,
    subText: handoverCurrent
      ? tx(
          lang,
          '중고 판매 · 기부 · 보관 중 선택할 수 있어요',
          'Choose resale, donation, or archive when ready'
        )
      : '',
    extraLines: [],
  };

  return {
    todayKey: safeTodayKey,
    todayDisplay,
    status: resolvedStatus,
    ownedDays,
    purchase: {
      hasData: purchaseHasData,
      date: purchaseFullDate,
      month: purchaseMonth,
      displayDate: purchaseDisplayDate,
      price,
      store,
      hasReceipt,
    },
    wear: wearSection,
    wash: washSection,
    repair: repairSection,
    handover: {
      statusKey: rawStatus,
      label: handoverLabel,
      date: handoverDate,
      displayDate: handoverDisplayDate,
      isCurrent: handoverCurrent,
    },
    rows: [purchaseRow, wearRow, washRow, repairRow, handoverRow],
  };
}

export interface BuildGarmentLifeExportOptions {
  includeNameAndBrand?: boolean;
}

/**
 * Builds plain text for sharing. When `includeNameAndBrand` is true (the
 * default), includes name, brand, color, and material as stored; when false,
 * leaves all four out. Also includes purchase month (YYYY-MM), purchase price,
 * wear days, wash count and methods, and repair count. Omits account details,
 * store name, notes, and wash or repair costs.
 */
export function buildGarmentLifeExport(
  view: GarmentLifeView,
  garment: GarmentLifeGarmentInput | null | undefined,
  lang: string = 'ko',
  options: BuildGarmentLifeExportOptions = {}
): string {
  const { includeNameAndBrand = true } = options;
  const g = garment ?? {};
  const displayName = includeNameAndBrand
    ? lang === 'en' && typeof g.name_en === 'string' && g.name_en.trim()
      ? g.name_en.trim()
      : localizeGarmentName(g.name || '', lang)
    : '';
  const brand = includeNameAndBrand && g.brand ? localizeBrandName(g.brand, lang) : '';
  const color = includeNameAndBrand && g.color_name ? localizeColorName(g.color_name, lang) : '';
  const hasFabric =
    includeNameAndBrand && typeof g.fabric === 'string' && g.fabric.trim().length > 0;
  const material = hasFabric ? localizeMaterialLabel(g.fabric, lang) : '';

  const lines: string[] = [];
  if (displayName) lines.push(displayName);

  const metaParts = [brand, color, material].filter(Boolean);
  if (metaParts.length > 0) lines.push(metaParts.join(' · '));

  const recordParts: string[] = [];
  if (view.purchase.month) {
    recordParts.push(
      tx(lang, `${view.purchase.month} 구매`, `Purchased ${view.purchase.month}`)
    );
  }
  if (view.purchase.price !== null && view.purchase.price > 0) {
    recordParts.push(formatKrwText(view.purchase.price, lang));
  }
  if (view.wear.status === 'ready' && view.wear.days !== null && view.wear.days > 0) {
    recordParts.push(
      tx(
        lang,
        `착용 ${view.wear.days.toLocaleString('ko-KR')}일`,
        `Worn ${view.wear.days.toLocaleString('en-US')}d`
      )
    );
  } else if (view.wear.status === 'sample' && view.wear.wearCount > 0) {
    recordParts.push(
      tx(
        lang,
        `착용 ${view.wear.wearCount.toLocaleString('ko-KR')}회`,
        `Worn ${view.wear.wearCount.toLocaleString('en-US')}×`
      )
    );
  }

  if (view.wash.status === 'ready' && view.wash.count !== null && view.wash.count > 0) {
    const methodCounts = new Map<string, number>();
    for (const item of view.wash.items) {
      if (item.source === 'event' && item.method) {
        methodCounts.set(item.method, (methodCounts.get(item.method) || 0) + 1);
      }
    }
    const methodSummary = Array.from(methodCounts.entries())
      .map(([method, cnt]) => {
        const label = getWashMethodLabel(method, lang);
        return tx(lang, `${label} ${cnt}회`, `${label} ${cnt}`);
      })
      .join(', ');
    const baseWash = tx(
      lang,
      `세탁 ${view.wash.count.toLocaleString('ko-KR')}회`,
      `Washes ${view.wash.count.toLocaleString('en-US')}`
    );
    recordParts.push(methodSummary ? `${baseWash} (${methodSummary})` : baseWash);
  }

  if (view.repair.status === 'ready' && view.repair.count !== null && view.repair.count > 0) {
    recordParts.push(
      tx(
        lang,
        `수선 ${view.repair.count.toLocaleString('ko-KR')}회`,
        `Repairs ${view.repair.count.toLocaleString('en-US')}`
      )
    );
  }

  if (recordParts.length > 0) {
    lines.push(recordParts.join(' · '));
  }

  return lines.join('\n');
}

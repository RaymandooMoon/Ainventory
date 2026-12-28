/**
 * lookAlbum/lookAlbumView.ts - Pure formatting, copy, grouping, and rewear resolution
 * helpers for the Calendar remembered card and the Look Album screen.
 */
import { isValidIsoCalendarDate } from '../../shared/calendarDateRules.js';
import { isActiveClosetGarment } from '../../shared/garmentStatus.js';
import { tx } from '../../utils/i18n.ts';
import type {
  LookAlbumEntry,
  LookAlbumGarment,
  LookAlbumWeather,
  RememberedLookKind,
} from './lookAlbumStore.ts';

export const LOOK_ALBUM_PAGE_SIZE = 24;
const ALBUM_STORAGE_BAR_SCALE_BYTES = 100 * 1024 * 1024;

const DOW_FULL_KO = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
const DOW_SHORT_KO = ['일', '월', '화', '수', '목', '금', '토'];
const DOW_FULL_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DOW_SHORT_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_SHORT_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const MONTH_FULL_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export type LookWeatherIconKind = 'sun' | 'partly' | 'cloud' | 'rain' | 'snow' | 'wind' | 'none';

export interface LookAlbumViewCopy {
  readonly albumTitle: string;
  readonly backAria: string;
  readonly rewearBtn: string;
  readonly deleteBtn: string;
  readonly cancelBtn: string;
  readonly deleteConfirm: string;
  readonly keepRowTitle: string;
  readonly keepAfterSignOutTitle: string;
  readonly keepAfterSignOutNote: string;
  readonly loadMoreBtn: string;
  readonly emptyAlbumTitle: string;
  readonly emptyAlbumText: string;
  readonly closeViewerAria: string;
  readonly hasPhotoAria: string;
  readonly allMissingNotice: string;
  readonly garmentsAria: string;
  readonly storageAria: string;
  readonly settingsAria: string;
  readonly dayPictureLabel: string;
}

export interface LookAlbumMonthGroup {
  readonly monthKey: string;
  readonly entries: LookAlbumEntry[];
}

export interface RewearGarmentCandidate {
  readonly id?: number | string | null;
  readonly status?: string | null;
  readonly is_archived?: boolean | number | null;
  readonly archived?: boolean | null;
  readonly is_wishlist?: boolean | number | null;
  readonly [key: string]: unknown;
}

export interface ResolvedRewearResult<T extends RewearGarmentCandidate = RewearGarmentCandidate> {
  readonly matchedGarments: T[];
  readonly matchedIds: Array<number | string>;
  readonly missingCount: number;
}

function parseDayKeyUtc(dayKey: string): { year: number; month: number; day: number; dow: number } | null {
  const clean = String(dayKey ?? '').trim();
  if (!isValidIsoCalendarDate(clean)) return null;
  const [year, month, day] = clean.split('-').map(Number);
  const dt = new Date(0);
  dt.setUTCFullYear(year, month - 1, day);
  dt.setUTCHours(0, 0, 0, 0);
  return { year, month, day, dow: dt.getUTCDay() };
}

/**
 * Formats 'YYYY-MM-DD' with its weekday using pure UTC calendar arithmetic
 * so the weekday never shifts across timezones.
 */
export function formatLookDateWithWeekday(
  dayKey: string,
  lang: string = 'ko',
  options?: { readonly short?: boolean }
): string {
  const parts = parseDayKeyUtc(dayKey);
  if (!parts) return String(dayKey ?? '');
  const short = options?.short === true;
  if (lang === 'en') {
    const mon = MONTH_SHORT_EN[parts.month - 1];
    if (short) return `${mon} ${parts.day}, ${DOW_SHORT_EN[parts.dow]}`;
    return `${DOW_FULL_EN[parts.dow]}, ${mon} ${parts.day}, ${parts.year}`;
  }
  if (short) return `${parts.month}월 ${parts.day}일 ${DOW_SHORT_KO[parts.dow]}`;
  return `${parts.year}년 ${parts.month}월 ${parts.day}일 ${DOW_FULL_KO[parts.dow]}`;
}

export function formatLookMonthHeading(yearMonth: string, lang: string = 'ko'): string {
  const match = String(yearMonth ?? '').trim().match(/^(\d{4})-(\d{2})$/);
  if (!match) return String(yearMonth ?? '');
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return String(yearMonth ?? '');
  if (lang === 'en') return `${MONTH_FULL_EN[month - 1]} ${year}`;
  return `${year}년 ${month}월`;
}

export function formatLookBytes(bytes: number, lang: string = 'ko'): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : 0;
  if (safe < 1024) return `${safe}B`;
  if (safe < 1024 * 1024) return `${Math.max(1, Math.round(safe / 1024))}KB`;
  const mb = safe / (1024 * 1024);
  if (mb >= 10) return `${Math.round(mb)}MB`;
  const rounded = Math.round(mb * 10) / 10;
  return `${Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)}MB`;
}

export function resolveLookWeatherIconKind(
  weather: LookAlbumWeather | null | undefined
): LookWeatherIconKind {
  const key = String(weather?.conditionKey ?? '').trim().toLowerCase();
  if (!key) return 'none';
  if (/snow|sleet|눈/.test(key)) return 'snow';
  if (/rain|shower|drizzle|storm|비|소나기/.test(key)) return 'rain';
  if (/wind|breeze|바람/.test(key)) return 'wind';
  if (/partly|구름\s*조금|구름조금/.test(key)) return 'partly';
  if (/cloud|overcast|fog|mist|흐림|구름|안개/.test(key)) return 'cloud';
  if (/clear|sun|맑음|쾌청/.test(key)) return 'sun';
  return 'none';
}

export function formatLookWeatherLabel(
  weather: LookAlbumWeather | null | undefined,
  lang: string = 'ko'
): string {
  if (!weather || typeof weather !== 'object') return '';
  const iconKind = resolveLookWeatherIconKind(weather);
  const rawCondition = String(weather.conditionKey ?? '').trim();
  let condition = '';
  if (iconKind === 'snow') condition = tx(lang, '눈', 'Snow');
  else if (iconKind === 'rain') condition = tx(lang, '비', 'Rain');
  else if (iconKind === 'wind') condition = tx(lang, '바람', 'Windy');
  else if (iconKind === 'partly') condition = tx(lang, '구름 조금', 'Partly Cloudy');
  else if (iconKind === 'cloud') condition = tx(lang, '흐림', 'Cloudy');
  else if (iconKind === 'sun') condition = tx(lang, '맑음', 'Clear');
  else if (rawCondition) condition = rawCondition;

  const hasTemp = typeof weather.tempC === 'number' && Number.isFinite(weather.tempC);
  const temp = hasTemp
    ? lang === 'en'
      ? `${Math.round(weather.tempC as number)}°C`
      : `${Math.round(weather.tempC as number)}도`
    : '';
  return [condition, temp].filter(Boolean).join(' ');
}

export function getRememberedLookTitle(kind: RememberedLookKind, lang: string = 'ko'): string {
  if (kind === 'year') return tx(lang, '1년 전 오늘', 'One year ago today');
  if (kind === 'month') return tx(lang, '한 달 전 오늘', 'One month ago today');
  return tx(lang, '지난 계절 이맘때', 'Around this time last season');
}

export function getLookAlbumCopy(lang: string = 'ko'): LookAlbumViewCopy {
  return {
    albumTitle: tx(lang, '입었던 날', 'Days worn'),
    backAria: tx(lang, '뒤로 가기', 'Back'),
    rewearBtn: tx(lang, '이 코디 다시 입기', 'Wear this look again'),
    deleteBtn: tx(lang, '지우기', 'Delete'),
    cancelBtn: tx(lang, '취소', 'Cancel'),
    deleteConfirm: tx(
      lang,
      '이 사진을 지울까요? 되돌릴 수 없어요.',
      'Delete this photo? This cannot be undone.'
    ),
    keepRowTitle: tx(lang, '사진 남기기', 'Keep fitting photos'),
    keepAfterSignOutTitle: tx(lang, '로그아웃해도 남기기', 'Keep after signing out'),
    keepAfterSignOutNote: tx(
      lang,
      '같은 계정으로 다시 로그인해야 보여요. 암호로 잠기는 것은 아니니, 함께 쓰는 기기에서는 끄세요.',
      "You'll need to sign back in to the same account to see them. They aren't locked with a password, so turn this off on a shared device."
    ),
    loadMoreBtn: tx(lang, '더 보기', 'Show more'),
    emptyAlbumTitle: tx(lang, '아직 남긴 사진이 없어요', 'No saved photos yet'),
    emptyAlbumText: tx(
      lang,
      '피팅 사진을 남기면 남아 있는 동안 지난날의 코디를 다시 보여 드려요.',
      "Keep a fitting photo and we'll show past looks again while they remain on this device."
    ),
    closeViewerAria: tx(lang, '사진 닫기', 'Close photo'),
    hasPhotoAria: tx(lang, '사진 있음', 'Has photo'),
    allMissingNotice: tx(
      lang,
      '지금 옷장에 남아 있는 옷이 없어 다시 입힐 수 없어요.',
      'None of these pieces are still in your closet.'
    ),
    garmentsAria: tx(lang, '입은 옷', 'Garments worn'),
    storageAria: tx(lang, '사진 보관 공간', 'Photo storage on this device'),
    settingsAria: tx(lang, '사진 남기기 설정', 'Photo saving settings'),
    dayPictureLabel: tx(lang, '이 날의 피팅 사진 보기', 'View fitting photo from this day'),
  };
}

export function formatQuietRowText(count: number, lang: string = 'ko'): string {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  if (safeCount <= 0) {
    return tx(
      lang,
      '피팅 사진을 남기면 남아 있는 동안 지난날의 코디를 다시 보여 드려요.',
      "Keep a fitting photo and we'll show past looks again while they remain on this device."
    );
  }
  return tx(
    lang,
    `사진 ${safeCount}장 · 이 기기에만 있어요`,
    `${safeCount} ${safeCount === 1 ? 'photo' : 'photos'} · Only on this device`
  );
}

export function formatAlbumStorageText(
  count: number,
  bytes: number,
  lang: string = 'ko'
): string {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  const size = formatLookBytes(bytes, lang);
  return tx(
    lang,
    `이 기기에 ${safeCount}장 · ${size}`,
    `${safeCount} ${safeCount === 1 ? 'photo' : 'photos'} on this device · ${size}`
  );
}

export function formatAlbumCountPill(count: number, lang: string = 'ko'): string {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  return tx(lang, `${safeCount}장`, `${safeCount}`);
}

export function formatMissingGarmentsNotice(missingCount: number, lang: string = 'ko'): string {
  const safe = Number.isFinite(missingCount) && missingCount > 0 ? Math.floor(missingCount) : 0;
  if (safe <= 0) return '';
  return tx(
    lang,
    `지금 옷장에 없는 옷 ${safe}벌은 빼고 입혔어요.`,
    `Dressed without ${safe} ${safe === 1 ? 'item' : 'items'} no longer in your closet.`
  );
}

export function formatLookPhotoAlt(dayKey: string, lang: string = 'ko'): string {
  const dateLabel = formatLookDateWithWeekday(dayKey, lang);
  return `${dateLabel} ${tx(lang, '피팅 사진', 'fitting photo')}`.trim();
}

export function computeStorageBarPercent(count: number, bytes: number): number {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  if (safeCount <= 0) return 0;
  const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  const rawPct = Math.round((safeBytes / ALBUM_STORAGE_BAR_SCALE_BYTES) * 100);
  return Math.max(4, Math.min(100, rawPct));
}

export function buildLookDayKeySet(dayKeys: readonly string[] | null | undefined): Set<string> {
  const result = new Set<string>();
  if (!Array.isArray(dayKeys)) return result;
  for (const key of dayKeys) {
    const clean = String(key ?? '').trim();
    if (isValidIsoCalendarDate(clean)) {
      result.add(clean);
    }
  }
  return result;
}

function compareEntriesNewestFirst(a: LookAlbumEntry, b: LookAlbumEntry): number {
  if (a.dayKey !== b.dayKey) return a.dayKey > b.dayKey ? -1 : 1;
  const timeDiff = (b.createdAt || 0) - (a.createdAt || 0);
  if (timeDiff !== 0) return timeDiff;
  return a.key > b.key ? -1 : a.key < b.key ? 1 : 0;
}

export function groupLooksByMonth(
  entries: readonly LookAlbumEntry[] | null | undefined
): LookAlbumMonthGroup[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const sorted = [...entries].filter((e) => e && isValidIsoCalendarDate(e.dayKey)).sort(compareEntriesNewestFirst);
  const buckets = new Map<string, LookAlbumEntry[]>();
  for (const entry of sorted) {
    const monthKey = entry.dayKey.slice(0, 7);
    const list = buckets.get(monthKey);
    if (list) list.push(entry);
    else buckets.set(monthKey, [entry]);
  }
  return [...buckets.entries()]
    .sort((a, b) => (a[0] > b[0] ? -1 : a[0] < b[0] ? 1 : 0))
    .map(([monthKey, list]) => ({ monthKey, entries: list }));
}

/**
 * Merges a freshly fetched page with already loaded entries, keeping existing
 * object references for unchanged items so object URLs stay stable.
 */
export function mergeLoadedLookPages(
  existing: readonly LookAlbumEntry[],
  incoming: readonly LookAlbumEntry[]
): LookAlbumEntry[] {
  const byKey = new Map<string, LookAlbumEntry>();
  for (const item of existing) {
    if (item?.key) byKey.set(item.key, item);
  }
  for (const item of incoming) {
    if (!item?.key) continue;
    const prev = byKey.get(item.key);
    if (
      prev &&
      prev.createdAt === item.createdAt &&
      prev.bytes === item.bytes &&
      prev.worn === item.worn &&
      prev.dayKey === item.dayKey
    ) {
      continue;
    }
    byKey.set(item.key, item);
  }
  return [...byKey.values()].sort(compareEntriesNewestFirst);
}

/**
 * Resolves saved garments against the member's current active closet list.
 * Missing, archived, donated, sold, or wishlist garments count toward missingCount.
 */
export function resolveRewearGarments<T extends RewearGarmentCandidate>(
  savedGarments: readonly LookAlbumGarment[] | null | undefined,
  currentGarments: readonly T[] | null | undefined
): ResolvedRewearResult<T> {
  if (!Array.isArray(savedGarments) || savedGarments.length === 0) {
    return { matchedGarments: [], matchedIds: [], missingCount: 0 };
  }
  const activeById = new Map<string, T>();
  if (Array.isArray(currentGarments)) {
    for (const item of currentGarments) {
      if (!item || item.id === null || item.id === undefined || item.id === '') continue;
      if (item.is_wishlist) continue;
      if (!isActiveClosetGarment(item)) continue;
      activeById.set(String(item.id), item);
    }
  }

  const seenIds = new Set<string>();
  const matchedGarments: T[] = [];
  const matchedIds: Array<number | string> = [];
  let missingCount = 0;

  for (const saved of savedGarments) {
    if (!saved || saved.id === null || saved.id === undefined || saved.id === '') continue;
    const key = String(saved.id);
    if (seenIds.has(key)) continue;
    seenIds.add(key);
    const found = activeById.get(key);
    if (found && found.id !== null && found.id !== undefined) {
      matchedGarments.push(found);
      matchedIds.push(found.id);
    } else {
      missingCount += 1;
    }
  }

  return { matchedGarments, matchedIds, missingCount };
}

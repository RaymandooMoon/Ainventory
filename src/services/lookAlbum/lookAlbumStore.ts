/**
 * lookAlbum/lookAlbumStore.ts - On-device "1 year ago today" fitting look album store.
 * Uses its own IndexedDB database so clearAllCachedAiVtonSlices never removes saved memories.
 */
import { isValidIsoCalendarDate } from '../../shared/calendarDateRules.js';
import {
  isOwnedByCurrentDeviceMember,
  matchesExpectedDeviceOwner,
  normalizeDeviceMemberId,
  readStoredDeviceOwnerId,
} from '../deviceOwner.ts';
import type { VtonStyleMode } from '../vton2d/types.ts';

export const LOOK_ALBUM_DB_NAME = 'ainventory_look_album_v1';
export const LOOK_ALBUM_DB_VERSION = 2;
export const LOOK_ALBUM_STORE = 'looks';
export const LOOK_ALBUM_META_STORE = 'meta';
export const LOOK_ALBUM_OWNER_DAY_INDEX = 'ownerId_dayKey';
const LOOK_ALBUM_GLOBAL_META_KEY = '__all__';
export const LOOK_ALBUM_CHANNEL_NAME = 'ainventory-look-album';
export const LOOK_ALBUM_CLOSED_EVENT_STORAGE_KEY = 'ainventory_look_album_closed_event_v1';
export const LOOK_ALBUM_MAX_EDGE = 1024;
export const LOOK_ALBUM_WEBP_QUALITY = 0.85;
export const LOOK_ALBUM_JPEG_QUALITY = 0.85;
export const LOOK_ALBUM_SETTINGS_STORAGE_PREFIX = 'ainventory_look_album_settings_v1:';

const DEFAULT_LIST_LIMIT = 50;
const SEASON_WINDOW_DAYS = 3;
const MS_PER_DAY = 86_400_000;

export type LookAlbumKeepMode = 'ask' | 'on' | 'off';

export interface LookAlbumSettings {
  keep: LookAlbumKeepMode;
  keepAfterSignOut: boolean;
}

export const DEFAULT_LOOK_ALBUM_SETTINGS: Readonly<LookAlbumSettings> = Object.freeze({
  keep: 'ask',
  keepAfterSignOut: false,
});

export interface LookAlbumGarment {
  id: number | string;
  name: string;
  category: string;
  brand: string;
}

export interface LookAlbumWeather {
  conditionKey: string;
  tempC: number | null;
  city: string;
}

export interface LookAlbumEntry {
  key: string;
  ownerId: string;
  dayKey: string;
  createdAt: number;
  picture: Blob;
  bytes: number;
  garments: LookAlbumGarment[];
  weather: LookAlbumWeather | null;
  styleMode: VtonStyleMode;
  avatarConfigHash: string;
  outfitComboId: string;
  outfitLabel: string;
  bodyEstimated: boolean;
  worn: boolean;
}

export interface LookAlbumGeneration {
  owner: number;
  global: number;
}

export interface LookAlbumOwnerState extends LookAlbumGeneration {
  closed: boolean;
}

export interface DeleteAllLooksOptions {
  ignoreActiveOwnerCheck?: boolean;
  closeOwner?: boolean;
  closedRef?: string | null;
}

export interface DeleteLooksResult {
  ok: boolean;
  deleted: number;
}

export interface PutLookInput {
  ownerId: string | number;
  dayKey: string;
  createdAt?: number;
  picture: Blob;
  garments: readonly LookAlbumGarment[];
  weather?: LookAlbumWeather | null;
  styleMode: VtonStyleMode;
  avatarConfigHash: string;
  outfitComboId: string;
  outfitLabel: string;
  bodyEstimated: boolean;
  worn: boolean;
  expectedGeneration?: LookAlbumGeneration;
}

export type PutLookFailureReason = 'full' | 'unavailable' | 'cleared';

export type PutLookResult =
  | { ok: true; entry: LookAlbumEntry }
  | { ok: false; reason: PutLookFailureReason };

export interface ListLooksOptions {
  beforeDay?: string | null;
  limit?: number;
}

export interface LookAlbumCountAndBytes {
  count: number;
  bytes: number;
}

export type RememberedLookKind = 'year' | 'month' | 'season';

export interface RememberedLookResult {
  kind: RememberedLookKind;
  targetDay: string;
  dayOffset: number;
  entry: LookAlbumEntry;
}

export interface ScaledPictureSize {
  width: number;
  height: number;
  scaled: boolean;
}

export interface EncodeLookAlbumPictureOptions {
  maxEdge?: number;
  quality?: number;
  backgroundColor?: string;
}

let lookAlbumDbPromise: Promise<IDBDatabase | null> | null = null;
let lookAlbumDbOwnerIndexedDb: IDBFactory | null = null;
let persistentStorageRequested = false;
let persistentStorageOwnerStorage: StorageManager | null = null;

function parseDayKeyParts(
  dayKey: string
): { year: number; month: number; day: number } | null {
  const clean = String(dayKey ?? '').trim();
  if (!isValidIsoCalendarDate(clean)) return null;
  const [year, month, day] = clean.split('-').map(Number);
  return { year, month, day };
}

function formatUtcDateParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function dayKeyToUtcMidnightMs(dayKey: string): number | null {
  const parts = parseDayKeyParts(dayKey);
  if (!parts) return null;
  const dt = new Date(0);
  dt.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  dt.setUTCHours(0, 0, 0, 0);
  return dt.getTime();
}

export function buildLookAlbumKey(
  ownerId: string,
  dayKey: string,
  outfitComboId: string
): string {
  return `${ownerId}:${dayKey}:${outfitComboId}`;
}

/**
 * Formats a Date as the member's local calendar day ('YYYY-MM-DD'), independent of timezone.
 */
export function formatLocalDayKey(date: Date = new Date()): string {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return '';
  return formatUtcDateParts(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

export function daysInMonth(year: number, month: number): number {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return 0;
  }
  const dt = new Date(0);
  dt.setUTCFullYear(year, month, 0);
  dt.setUTCHours(0, 0, 0, 0);
  return dt.getUTCDate();
}

/**
 * Subtracts whole calendar months, clamping to the target month's last day
 * (e.g. 2026-03-31 minus 1 -> 2026-02-28, 2024-02-29 minus 12 -> 2023-02-28).
 */
export function subtractMonthsFromDayKey(dayKey: string, months: number): string | null {
  const parts = parseDayKeyParts(dayKey);
  if (!parts || !Number.isInteger(months)) return null;
  const totalMonths = parts.year * 12 + (parts.month - 1) - months;
  const targetYear = Math.floor(totalMonths / 12);
  if (targetYear < 1 || targetYear > 9999) return null;
  const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
  const targetDay = Math.min(parts.day, daysInMonth(targetYear, targetMonth));
  return formatUtcDateParts(targetYear, targetMonth, targetDay);
}

export function subtractYearsFromDayKey(dayKey: string, years: number): string | null {
  if (!Number.isInteger(years)) return null;
  return subtractMonthsFromDayKey(dayKey, years * 12);
}

export function addDaysToDayKey(dayKey: string, deltaDays: number): string | null {
  const parts = parseDayKeyParts(dayKey);
  if (!parts || !Number.isInteger(deltaDays)) return null;
  const dt = new Date(0);
  dt.setUTCFullYear(parts.year, parts.month - 1, parts.day + deltaDays);
  dt.setUTCHours(0, 0, 0, 0);
  const year = dt.getUTCFullYear();
  if (year < 1 || year > 9999) return null;
  return formatUtcDateParts(year, dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Returns whole calendar days from b to a (positive when a is after b).
 */
export function dayKeyDiffDays(a: string, b: string): number | null {
  const msA = dayKeyToUtcMidnightMs(a);
  const msB = dayKeyToUtcMidnightMs(b);
  if (msA === null || msB === null) return null;
  return Math.round((msA - msB) / MS_PER_DAY);
}

function compareEntriesOnSameDay(a: LookAlbumEntry, b: LookAlbumEntry): number {
  if (a.worn !== b.worn) return a.worn ? -1 : 1;
  const timeDiff = (b.createdAt || 0) - (a.createdAt || 0);
  if (timeDiff !== 0) return timeDiff;
  return a.key > b.key ? -1 : a.key < b.key ? 1 : 0;
}

function pickBestEntryOnDay(entries: readonly LookAlbumEntry[]): LookAlbumEntry | null {
  if (entries.length === 0) return null;
  let best = entries[0];
  for (let i = 1; i < entries.length; i += 1) {
    if (compareEntriesOnSameDay(entries[i], best) < 0) {
      best = entries[i];
    }
  }
  return best;
}

function compareLooksNewestFirst(a: LookAlbumEntry, b: LookAlbumEntry): number {
  if (a.dayKey !== b.dayKey) return a.dayKey > b.dayKey ? -1 : 1;
  const timeDiff = (b.createdAt || 0) - (a.createdAt || 0);
  if (timeDiff !== 0) return timeDiff;
  return a.key > b.key ? -1 : a.key < b.key ? 1 : 0;
}

/**
 * Pure selector for "1 year ago today":
 * exact 1 year ago -> 'year'; else exact 1 month ago -> 'month';
 * else nearest day within 3 days of 3 months ago -> 'season'; else null.
 * On the same day, worn entries beat unworn ones, then the newest wins.
 */
export function pickRememberedLook(
  entries: readonly LookAlbumEntry[],
  today: string
): RememberedLookResult | null {
  if (!isValidIsoCalendarDate(today) || !Array.isArray(entries) || entries.length === 0) {
    return null;
  }

  const byDay = new Map<string, LookAlbumEntry[]>();
  for (const entry of entries) {
    if (!entry || !isValidIsoCalendarDate(entry.dayKey)) continue;
    const bucket = byDay.get(entry.dayKey);
    if (bucket) bucket.push(entry);
    else byDay.set(entry.dayKey, [entry]);
  }

  const yearTarget = subtractYearsFromDayKey(today, 1);
  if (yearTarget) {
    const yearEntries = byDay.get(yearTarget);
    const best = yearEntries ? pickBestEntryOnDay(yearEntries) : null;
    if (best) {
      return { kind: 'year', targetDay: yearTarget, dayOffset: 0, entry: best };
    }
  }

  const monthTarget = subtractMonthsFromDayKey(today, 1);
  if (monthTarget) {
    const monthEntries = byDay.get(monthTarget);
    const best = monthEntries ? pickBestEntryOnDay(monthEntries) : null;
    if (best) {
      return { kind: 'month', targetDay: monthTarget, dayOffset: 0, entry: best };
    }
  }

  const seasonTarget = subtractMonthsFromDayKey(today, 3);
  if (seasonTarget) {
    let bestDay: string | null = null;
    let bestOffset = 0;
    for (const dayKey of byDay.keys()) {
      const offset = dayKeyDiffDays(dayKey, seasonTarget);
      if (offset === null || Math.abs(offset) > SEASON_WINDOW_DAYS) continue;
      if (
        bestDay === null ||
        Math.abs(offset) < Math.abs(bestOffset) ||
        (Math.abs(offset) === Math.abs(bestOffset) && offset > bestOffset)
      ) {
        bestDay = dayKey;
        bestOffset = offset;
      }
    }
    if (bestDay !== null) {
      const best = pickBestEntryOnDay(byDay.get(bestDay) ?? []);
      if (best) {
        return { kind: 'season', targetDay: seasonTarget, dayOffset: bestOffset, entry: best };
      }
    }
  }

  return null;
}

/**
 * Computes target dimensions so the longest side never exceeds maxEdge (default 1024 px).
 */
export function computeLookAlbumPictureSize(
  width: number,
  height: number,
  maxEdge: number = LOOK_ALBUM_MAX_EDGE
): ScaledPictureSize {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0, scaled: false };
  }
  const limit =
    Number.isFinite(maxEdge) && maxEdge > 0 ? Math.floor(maxEdge) : LOOK_ALBUM_MAX_EDGE;
  const longest = Math.max(width, height);
  if (longest <= limit) {
    return { width: Math.round(width), height: Math.round(height), scaled: false };
  }
  if (width >= height) {
    return {
      width: limit,
      height: Math.max(1, Math.round((height * limit) / width)),
      scaled: true,
    };
  }
  return {
    width: Math.max(1, Math.round((width * limit) / height)),
    height: limit,
    scaled: true,
  };
}

function isNonEmptyBlob(value: unknown): value is Blob {
  return Boolean(
    value &&
      typeof value === 'object' &&
      typeof (value as Blob).size === 'number' &&
      (value as Blob).size > 0 &&
      typeof (value as Blob).slice === 'function'
  );
}

/**
 * Resolves the JPEG fallback backdrop from the app's active theme (`--bg-canvas` or dark/light default).
 */
export function resolveLookAlbumJpegBackground(overrideColor?: string): string {
  if (typeof overrideColor === 'string' && overrideColor.trim()) {
    return overrideColor.trim();
  }
  if (typeof document === 'undefined' || !document.documentElement) {
    return '#FFFFFF';
  }
  const root = document.documentElement;
  const themeAttr = root.getAttribute?.('data-theme') || root.dataset?.theme || '';
  const isDark = themeAttr === 'dark';
  try {
    if (typeof getComputedStyle === 'function') {
      const cssCanvas = getComputedStyle(root).getPropertyValue('--bg-canvas').trim();
      if (cssCanvas) return cssCanvas;
    }
  } catch {
    // Fall back to static light/dark canvas color when computed styles are unavailable.
  }
  return isDark ? '#000000' : '#FFFFFF';
}

function canvasHasTransparentPixels(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): boolean {
  if (typeof ctx.getImageData !== 'function') {
    // Fitting cutouts are RGBA images with transparent areas; default to filling when unreadable.
    return true;
  }
  try {
    const data = ctx.getImageData(0, 0, width, height).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 255) return true;
    }
    return false;
  } catch {
    return true;
  }
}

/**
 * Scales a front fitting image down to at most 1024 px on its longest side
 * and encodes it as WebP (quality 0.85). Browsers without WebP encoding return
 * image/png from toBlob, so we re-encode as JPEG (0.85) over the active theme
 * background whenever transparent pixels are present.
 */
export async function encodeLookAlbumFrontPicture(
  source: Blob,
  options?: EncodeLookAlbumPictureOptions
): Promise<Blob | null> {
  if (
    !isNonEmptyBlob(source) ||
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return null;
  }
  const maxEdge = options?.maxEdge ?? LOOK_ALBUM_MAX_EDGE;
  const quality =
    typeof options?.quality === 'number' && Number.isFinite(options.quality)
      ? Math.max(0, Math.min(1, options.quality))
      : LOOK_ALBUM_WEBP_QUALITY;

  const objectUrl = URL.createObjectURL(source);
  try {
    return await new Promise<Blob | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        let canvas: HTMLCanvasElement | null = null;
        const releaseCanvas = () => {
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
            canvas = null;
          }
        };
        try {
          const nw = img.naturalWidth || img.width;
          const nh = img.naturalHeight || img.height;
          const target = computeLookAlbumPictureSize(nw, nh, maxEdge);
          if (target.width <= 0 || target.height <= 0) {
            resolve(null);
            return;
          }
          canvas = document.createElement('canvas');
          canvas.width = target.width;
          canvas.height = target.height;
          const ctx = canvas.getContext('2d');
          if (!ctx || typeof canvas.toBlob !== 'function') {
            releaseCanvas();
            resolve(null);
            return;
          }
          ctx.drawImage(img, 0, 0, target.width, target.height);
          // Browsers without WebP encoding return image/png from toBlob, which is much larger.
          canvas.toBlob(
            (blob) => {
              const mime = String(blob?.type ?? '').trim().toLowerCase();
              if (blob && blob.size > 0 && mime === 'image/webp') {
                releaseCanvas();
                resolve(blob);
                return;
              }
              if (!canvas || !ctx) {
                releaseCanvas();
                resolve(blob && blob.size > 0 ? blob : null);
                return;
              }
              try {
                if (canvasHasTransparentPixels(ctx, target.width, target.height)) {
                  const bg = resolveLookAlbumJpegBackground(options?.backgroundColor);
                  if (typeof ctx.clearRect === 'function') {
                    ctx.clearRect(0, 0, target.width, target.height);
                  }
                  ctx.fillStyle = bg;
                  ctx.fillRect(0, 0, target.width, target.height);
                  ctx.drawImage(img, 0, 0, target.width, target.height);
                }
                const jpegQuality =
                  typeof options?.quality === 'number' && Number.isFinite(options.quality)
                    ? quality
                    : LOOK_ALBUM_JPEG_QUALITY;
                canvas.toBlob(
                  (jpegBlob) => {
                    releaseCanvas();
                    if (jpegBlob && jpegBlob.size > 0) {
                      resolve(jpegBlob);
                    } else {
                      resolve(blob && blob.size > 0 ? blob : null);
                    }
                  },
                  'image/jpeg',
                  jpegQuality
                );
              } catch {
                releaseCanvas();
                resolve(blob && blob.size > 0 ? blob : null);
              }
            },
            'image/webp',
            quality
          );
        } catch {
          releaseCanvas();
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: unknown; code?: unknown };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}

function readEventError(ev?: Event): unknown {
  if (!ev || typeof ev !== 'object') return null;
  const target = (ev as { target?: { error?: unknown } | null }).target;
  return target?.error ?? null;
}

function abortTransactionSafely(tx: IDBTransaction): void {
  try {
    tx.abort();
  } catch {
    // Transaction may already be aborting or finished.
  }
}

function cloneGarments(garments: readonly LookAlbumGarment[]): LookAlbumGarment[] {
  if (!Array.isArray(garments)) return [];
  return garments.map((g) => ({
    id: typeof g.id === 'number' && Number.isFinite(g.id) ? g.id : String(g.id ?? ''),
    name: String(g.name ?? ''),
    category: String(g.category ?? ''),
    brand: String(g.brand ?? ''),
  }));
}

function cloneWeather(weather?: LookAlbumWeather | null): LookAlbumWeather | null {
  if (!weather || typeof weather !== 'object') return null;
  const tempC =
    typeof weather.tempC === 'number' && Number.isFinite(weather.tempC) ? weather.tempC : null;
  return {
    conditionKey: String(weather.conditionKey ?? ''),
    tempC,
    city: String(weather.city ?? ''),
  };
}

function ownsLookRecord(
  rec: Partial<LookAlbumEntry> | null | undefined,
  expectedOwnerId: string
): rec is LookAlbumEntry {
  if (!rec || typeof rec !== 'object') return false;
  const storedOwnerId = readStoredDeviceOwnerId(rec.ownerId);
  // 앨범 기록은 항상 소유자가 명시되어 있어야 하며, 미귀속 레코드도 허용하지 않는다.
  if (!storedOwnerId || storedOwnerId !== expectedOwnerId) return false;
  if (!matchesExpectedDeviceOwner(expectedOwnerId)) return false;
  if (!isOwnedByCurrentDeviceMember(storedOwnerId, expectedOwnerId)) return false;
  return (
    typeof rec.key === 'string' &&
    typeof rec.dayKey === 'string' &&
    isValidIsoCalendarDate(rec.dayKey) &&
    isNonEmptyBlob(rec.picture)
  );
}

function parseGenerationValue(record: unknown): number {
  if (!record || typeof record !== 'object') return 0;
  const gen = (record as { generation?: unknown }).generation;
  return typeof gen === 'number' && Number.isSafeInteger(gen) && gen >= 0 ? gen : 0;
}

function parseClosedValue(record: unknown): boolean {
  if (!record || typeof record !== 'object') return false;
  return (record as { closed?: unknown }).closed === true;
}

const MAX_CLOSED_REFS = 8;

function parseClosedAtValue(record: unknown): number {
  if (!record || typeof record !== 'object') return 0;
  const closedAt = (record as { closedAt?: unknown }).closedAt;
  return typeof closedAt === 'number' && Number.isFinite(closedAt) && closedAt >= 0
    ? closedAt
    : 0;
}

function normalizeSessionRef(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

function parseClosedRefsValue(record: unknown): string[] {
  if (!record || typeof record !== 'object') return [];
  const rawList = (record as { closedRefs?: unknown }).closedRefs;
  if (!Array.isArray(rawList)) return [];
  const result: string[] = [];
  for (const item of rawList) {
    const ref = normalizeSessionRef(item);
    if (!ref) continue;
    const existingIdx = result.indexOf(ref);
    if (existingIdx !== -1) result.splice(existingIdx, 1);
    result.push(ref);
  }
  return result.slice(-MAX_CLOSED_REFS);
}

function appendClosedRef(existing: readonly string[], rawRef: unknown): string[] {
  const next = [...existing];
  const ref = normalizeSessionRef(rawRef);
  if (ref) {
    const existingIdx = next.indexOf(ref);
    if (existingIdx !== -1) next.splice(existingIdx, 1);
    next.push(ref);
  }
  return next.slice(-MAX_CLOSED_REFS);
}

const localClosedListeners = new Set<(ownerId: string) => void>();
const closedOwnersByIdb = new WeakMap<IDBFactory, Set<string>>();
const LOOK_ALBUM_TAB_ID = Math.random().toString(36).slice(2);

function markOwnerClosedInMemory(ownerId: string): void {
  if (!ownerId || typeof indexedDB === 'undefined' || !indexedDB) return;
  let owners = closedOwnersByIdb.get(indexedDB);
  if (!owners) {
    owners = new Set<string>();
    closedOwnersByIdb.set(indexedDB, owners);
  }
  owners.add(ownerId);
}

function markOwnerOpenInMemory(ownerId: string): void {
  if (!ownerId || typeof indexedDB === 'undefined' || !indexedDB) return;
  closedOwnersByIdb.get(indexedDB)?.delete(ownerId);
}

function isOwnerClosedInMemory(ownerId: string): boolean {
  if (!ownerId || typeof indexedDB === 'undefined' || !indexedDB) return false;
  return Boolean(closedOwnersByIdb.get(indexedDB)?.has(ownerId));
}

function notifyLocalClosedListeners(ownerId: string): void {
  for (const listener of localClosedListeners) {
    try {
      listener(ownerId);
    } catch {
      // Ignore individual subscriber errors.
    }
  }
}

/**
 * Tells this tab and other tabs that an owner's look album was closed at sign-out.
 * Uses BroadcastChannel('ainventory-look-album') when available, else a localStorage key.
 */
export function publishLookAlbumClosed(ownerId: string | number): void {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  if (!normalizedOwnerId) return;
  markOwnerClosedInMemory(normalizedOwnerId);
  notifyLocalClosedListeners(normalizedOwnerId);

  const ts = Date.now();
  let sentViaChannel = false;
  if (typeof BroadcastChannel === 'function') {
    try {
      const ch = new BroadcastChannel(LOOK_ALBUM_CHANNEL_NAME);
      ch.postMessage({
        type: 'closed',
        ownerId: normalizedOwnerId,
        ts,
        sourceId: LOOK_ALBUM_TAB_ID,
      });
      if (typeof ch.close === 'function') ch.close();
      sentViaChannel = true;
    } catch {
      sentViaChannel = false;
    }
  }
  if (!sentViaChannel && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(
        LOOK_ALBUM_CLOSED_EVENT_STORAGE_KEY,
        JSON.stringify({
          type: 'closed',
          ownerId: normalizedOwnerId,
          ts,
          nonce: Math.random().toString(36).slice(2),
        })
      );
    } catch {
      // Ignore storage write errors.
    }
  }
}

/**
 * Subscribes to sign-out close notices for one owner across tabs.
 */
export function subscribeLookAlbumClosed(
  ownerId: string | number | null | undefined,
  onClosed: () => void
): () => void {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  if (!normalizedOwnerId || typeof onClosed !== 'function') {
    return () => {};
  }
  const onLocal = (closedOwnerId: string) => {
    if (closedOwnerId === normalizedOwnerId) {
      onClosed();
    }
  };
  localClosedListeners.add(onLocal);

  let channel: BroadcastChannel | null = null;
  let onStorage: ((ev: StorageEvent) => void) | null = null;

  if (typeof BroadcastChannel === 'function') {
    try {
      channel = new BroadcastChannel(LOOK_ALBUM_CHANNEL_NAME);
      channel.onmessage = (ev: MessageEvent) => {
        const data = ev?.data as { type?: unknown; ownerId?: unknown; sourceId?: unknown } | null;
        if (
          data?.type === 'closed' &&
          data.sourceId !== LOOK_ALBUM_TAB_ID &&
          normalizeDeviceMemberId(String(data.ownerId ?? '')) === normalizedOwnerId
        ) {
          markOwnerClosedInMemory(normalizedOwnerId);
          onClosed();
        }
      };
    } catch {
      channel = null;
    }
  }
  if (!channel && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    onStorage = (ev: StorageEvent) => {
      if (!ev || ev.key !== LOOK_ALBUM_CLOSED_EVENT_STORAGE_KEY || !ev.newValue) return;
      try {
        const data = JSON.parse(ev.newValue) as { type?: unknown; ownerId?: unknown } | null;
        if (data?.type === 'closed' && normalizeDeviceMemberId(String(data.ownerId ?? '')) === normalizedOwnerId) {
          markOwnerClosedInMemory(normalizedOwnerId);
          onClosed();
        }
      } catch {
        // Ignore malformed event payloads.
      }
    };
    window.addEventListener('storage', onStorage);
  }

  return () => {
    localClosedListeners.delete(onLocal);
    if (channel) {
      channel.onmessage = null;
      try {
        if (typeof channel.close === 'function') channel.close();
      } catch {
        // Ignore close errors.
      }
      channel = null;
    }
    if (onStorage && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('storage', onStorage);
      onStorage = null;
    }
  };
}

function isValidGeneration(value: unknown): value is LookAlbumGeneration {
  if (!value || typeof value !== 'object') return false;
  const g = value as { owner?: unknown; global?: unknown };
  return (
    typeof g.owner === 'number' &&
    Number.isSafeInteger(g.owner) &&
    g.owner >= 0 &&
    typeof g.global === 'number' &&
    Number.isSafeInteger(g.global) &&
    g.global >= 0
  );
}

function openLookAlbumIndexedDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined' || !indexedDB) return Promise.resolve(null);
  if (lookAlbumDbPromise && lookAlbumDbOwnerIndexedDb === indexedDB) return lookAlbumDbPromise;

  const currentIdb = indexedDB;
  lookAlbumDbOwnerIndexedDb = currentIdb;
  const resetIfCurrent = () => {
    if (lookAlbumDbOwnerIndexedDb === currentIdb) {
      lookAlbumDbPromise = null;
      lookAlbumDbOwnerIndexedDb = null;
    }
  };

  lookAlbumDbPromise = new Promise((resolve) => {
    try {
      const req = currentIdb.open(LOOK_ALBUM_DB_NAME, LOOK_ALBUM_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LOOK_ALBUM_STORE)) {
          const store = db.createObjectStore(LOOK_ALBUM_STORE, { keyPath: 'key' });
          store.createIndex(LOOK_ALBUM_OWNER_DAY_INDEX, ['ownerId', 'dayKey'], {
            unique: false,
          });
        }
        if (!db.objectStoreNames.contains(LOOK_ALBUM_META_STORE)) {
          db.createObjectStore(LOOK_ALBUM_META_STORE, { keyPath: 'ownerId' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (db && typeof db === 'object' && 'onclose' in db) {
          db.onclose = resetIfCurrent;
        }
        resolve(db);
      };
      req.onerror = () => {
        resetIfCurrent();
        resolve(null);
      };
      req.onblocked = () => {
        resetIfCurrent();
        resolve(null);
      };
    } catch {
      resetIfCurrent();
      resolve(null);
    }
  });
  return lookAlbumDbPromise;
}

function buildOwnerDayRange(
  ownerId: string,
  beforeDay?: string | null
): IDBKeyRange | null {
  if (typeof IDBKeyRange === 'undefined') return null;
  if (beforeDay) {
    return IDBKeyRange.bound([ownerId, ''], [ownerId, beforeDay], false, true);
  }
  return IDBKeyRange.bound([ownerId, ''], [ownerId, '\uffff'], false, false);
}

/**
 * Calls navigator.storage.persist() at most once for the active StorageManager.
 */
export function requestPersistentStorage(): Promise<boolean> {
  try {
    const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!storage || typeof storage.persist !== 'function') {
      return Promise.resolve(false);
    }
    if (persistentStorageRequested && persistentStorageOwnerStorage === storage) {
      return Promise.resolve(false);
    }
    persistentStorageRequested = true;
    persistentStorageOwnerStorage = storage;
    return Promise.resolve(storage.persist()).then(
      (granted) => Boolean(granted),
      () => false
    );
  } catch {
    return Promise.resolve(false);
  }
}

export async function readLookAlbumOwnerState(
  ownerId: string | number
): Promise<LookAlbumOwnerState | null> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  if (!normalizedOwnerId || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return null;
  }

  const db = await openLookAlbumIndexedDb();
  if (!db || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return null;
  }

  const state = await new Promise<LookAlbumOwnerState | null>((resolve) => {
    let settled = false;
    let ownerGen = 0;
    let globalGen = 0;
    let ownerClosed = false;
    const finish = (value: LookAlbumOwnerState | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const tx = db.transaction(LOOK_ALBUM_META_STORE, 'readonly');
      const metaStore = tx.objectStore(LOOK_ALBUM_META_STORE);
      const ownerReq = metaStore.get(normalizedOwnerId);
      const globalReq = metaStore.get(LOOK_ALBUM_GLOBAL_META_KEY);
      ownerReq.onerror = () => finish(null);
      globalReq.onerror = () => finish(null);
      ownerReq.onsuccess = () => {
        ownerGen = parseGenerationValue(ownerReq.result);
        ownerClosed = parseClosedValue(ownerReq.result);
      };
      globalReq.onsuccess = () => {
        globalGen = parseGenerationValue(globalReq.result);
      };
      tx.oncomplete = () => finish({ owner: ownerGen, global: globalGen, closed: ownerClosed });
      tx.onerror = () => finish(null);
      tx.onabort = () => finish(null);
    } catch {
      finish(null);
    }
  });

  if (!state || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return null;
  }
  if (state.closed) {
    markOwnerClosedInMemory(normalizedOwnerId);
  } else {
    markOwnerOpenInMemory(normalizedOwnerId);
  }
  return state;
}

export async function readLookAlbumGeneration(
  ownerId: string | number
): Promise<LookAlbumGeneration | null> {
  const state = await readLookAlbumOwnerState(ownerId);
  if (!state) return null;
  return { owner: state.owner, global: state.global };
}

export interface CloseLookAlbumOwnerOptions {
  closedRef?: string | null;
}

/**
 * Marks an owner closed (generation + 1, closed: true) without deleting photos,
 * used when signing out with "keep" so no tab shows or saves until the next sign-in.
 */
export async function closeLookAlbumOwner(
  ownerId: string | number,
  options?: CloseLookAlbumOwnerOptions
): Promise<boolean> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  if (!normalizedOwnerId) return false;

  const db = await openLookAlbumIndexedDb();
  if (!db) return false;

  const closed = await new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      const tx = db.transaction(LOOK_ALBUM_META_STORE, 'readwrite');
      const metaStore = tx.objectStore(LOOK_ALBUM_META_STORE);
      const metaGetReq = metaStore.get(normalizedOwnerId);
      metaGetReq.onerror = () => {
        abortTransactionSafely(tx);
        finish(false);
      };
      metaGetReq.onsuccess = () => {
        const nextGen = parseGenerationValue(metaGetReq.result) + 1;
        const nextClosedRefs = appendClosedRef(
          parseClosedRefsValue(metaGetReq.result),
          options?.closedRef
        );
        try {
          const metaPutReq = metaStore.put({
            ownerId: normalizedOwnerId,
            generation: nextGen,
            closed: true,
            closedAt: Date.now(),
            closedRefs: nextClosedRefs,
          });
          metaPutReq.onerror = () => {
            abortTransactionSafely(tx);
            finish(false);
          };
        } catch {
          abortTransactionSafely(tx);
          finish(false);
        }
      };
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });

  if (closed) {
    publishLookAlbumClosed(normalizedOwnerId);
  }
  return closed;
}

export type ReopenLookAlbumOwnerKind = 'signin' | 'session';

export interface ReopenLookAlbumOwnerOptions {
  askedAt?: number;
  sessionRef?: string | null;
  kind?: ReopenLookAlbumOwnerKind;
  /** When the session of a /auth/me answer began, by this device's clock (from the server's session age). */
  sessionStartedAt?: number | null;
}

/** The server rounds a session's age down and the answer takes time to arrive. */
const SESSION_START_MARGIN_MS = 3_000;

/**
 * Reopens an owner (closed: false) while keeping its generation counter and closedRefs.
 * For a closed owner:
 * - kind 'signin' reopens when askedAt > closedAt and sessionRef is not in closedRefs.
 * - kind 'session' reopens only when sessionRef is non-empty, closedRefs has at least one entry,
 *   sessionRef is not in closedRefs, askedAt > closedAt, and the session is known to have begun
 *   after the closing (another session that was already there proves no new sign-in).
 * Legacy meta without closedAt counts as closedAt 0.
 */
export async function reopenLookAlbumOwner(
  ownerId: string | number,
  options?: ReopenLookAlbumOwnerOptions
): Promise<boolean> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  if (!normalizedOwnerId || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return false;
  }

  const db = await openLookAlbumIndexedDb();
  if (!db || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return false;
  }

  const askedAt =
    typeof options?.askedAt === 'number' && Number.isFinite(options.askedAt)
      ? options.askedAt
      : null;
  const sessionRef = normalizeSessionRef(options?.sessionRef);
  const sessionStartedAt =
    typeof options?.sessionStartedAt === 'number' && Number.isFinite(options.sessionStartedAt)
      ? options.sessionStartedAt
      : null;
  const kind =
    options?.kind === 'signin' || options?.kind === 'session' ? options.kind : null;

  const reopened = await new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      const tx = db.transaction(LOOK_ALBUM_META_STORE, 'readwrite');
      const metaStore = tx.objectStore(LOOK_ALBUM_META_STORE);
      const metaGetReq = metaStore.get(normalizedOwnerId);
      metaGetReq.onerror = () => {
        abortTransactionSafely(tx);
        finish(false);
      };
      metaGetReq.onsuccess = () => {
        if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
          abortTransactionSafely(tx);
          finish(false);
          return;
        }
        const existing: unknown = metaGetReq.result;
        const currentGen = parseGenerationValue(existing);
        const isClosed = parseClosedValue(existing);
        const closedAt = parseClosedAtValue(existing);
        const closedRefs = parseClosedRefsValue(existing);
        if (!isClosed) {
          if (existing !== undefined) {
            return;
          }
        } else {
          const canReopen =
            askedAt !== null &&
            closedAt < askedAt &&
            (kind === 'signin'
              ? sessionRef === null || !closedRefs.includes(sessionRef)
              : kind === 'session'
                ? sessionRef !== null &&
                  closedRefs.length > 0 &&
                  !closedRefs.includes(sessionRef) &&
                  sessionStartedAt !== null &&
                  sessionStartedAt - SESSION_START_MARGIN_MS > closedAt
                : false);
          if (!canReopen) {
            abortTransactionSafely(tx);
            finish(false);
            return;
          }
        }
        try {
          const metaPutReq = metaStore.put({
            ownerId: normalizedOwnerId,
            generation: currentGen,
            closed: false,
            ...(closedRefs.length > 0 ? { closedRefs } : {}),
          });
          metaPutReq.onerror = () => {
            abortTransactionSafely(tx);
            finish(false);
          };
        } catch {
          abortTransactionSafely(tx);
          finish(false);
        }
      };
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });

  if (!reopened || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return false;
  }
  markOwnerOpenInMemory(normalizedOwnerId);
  return true;
}

export async function putLook(input: PutLookInput): Promise<PutLookResult> {
  const normalizedOwnerId = normalizeDeviceMemberId(input?.ownerId);
  const dayKey = String(input?.dayKey ?? '').trim();
  const outfitComboId = String(input?.outfitComboId ?? '').trim();
  const expectedGeneration =
    input?.expectedGeneration !== undefined ? input.expectedGeneration : null;
  if (
    !normalizedOwnerId ||
    !matchesExpectedDeviceOwner(normalizedOwnerId) ||
    !isValidIsoCalendarDate(dayKey) ||
    !outfitComboId ||
    !isNonEmptyBlob(input.picture) ||
    (expectedGeneration !== null && !isValidGeneration(expectedGeneration))
  ) {
    return { ok: false, reason: 'unavailable' };
  }

  const key = buildLookAlbumKey(normalizedOwnerId, dayKey, outfitComboId);
  const entry: LookAlbumEntry = {
    key,
    ownerId: normalizedOwnerId,
    dayKey,
    createdAt:
      typeof input.createdAt === 'number' && Number.isFinite(input.createdAt)
        ? input.createdAt
        : Date.now(),
    picture: input.picture,
    bytes: input.picture.size,
    garments: cloneGarments(input.garments),
    weather: cloneWeather(input.weather),
    styleMode: input.styleMode,
    avatarConfigHash: String(input.avatarConfigHash ?? ''),
    outfitComboId,
    outfitLabel: String(input.outfitLabel ?? ''),
    bodyEstimated: Boolean(input.bodyEstimated),
    worn: Boolean(input.worn),
  };

  const db = await openLookAlbumIndexedDb();
  // DB가 열린 뒤에도 현재 탭 회원이 바뀌지 않았는지 다시 확인한다.
  if (!db || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return { ok: false, reason: 'unavailable' };
  }

  const result = await new Promise<PutLookResult>((resolve) => {
    let settled = false;
    let sawQuotaError = false;
    let sawCleared = false;
    let savedEntry: LookAlbumEntry = entry;
    const finish = (outcome: PutLookResult) => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };
    try {
      if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
        finish({ ok: false, reason: 'unavailable' });
        return;
      }
      const tx = db.transaction([LOOK_ALBUM_STORE, LOOK_ALBUM_META_STORE], 'readwrite');
      const handleTxFailure = (ev?: Event) => {
        if (sawCleared) {
          finish({ ok: false, reason: 'cleared' });
          return;
        }
        if (isQuotaExceededError(tx.error) || isQuotaExceededError(readEventError(ev))) {
          sawQuotaError = true;
        }
        finish({ ok: false, reason: sawQuotaError ? 'full' : 'unavailable' });
      };
      tx.oncomplete = () => finish({ ok: true, entry: savedEntry });
      tx.onerror = handleTxFailure;
      tx.onabort = handleTxFailure;

      const store = tx.objectStore(LOOK_ALBUM_STORE);
      const metaStore = tx.objectStore(LOOK_ALBUM_META_STORE);
      let existingReady = false;
      let existing: Partial<LookAlbumEntry> | undefined;
      let ownerGenReady = false;
      let globalGenReady = expectedGeneration === null;
      let currentOwnerGen = 0;
      let currentOwnerClosed = false;
      let currentGlobalGen = 0;

      const failRead = (ev?: Event, err?: unknown) => {
        if (isQuotaExceededError(err) || isQuotaExceededError(readEventError(ev))) {
          sawQuotaError = true;
        }
        abortTransactionSafely(tx);
        finish({ ok: false, reason: sawQuotaError ? 'full' : 'unavailable' });
      };

      const maybeCommit = () => {
        if (settled || !existingReady || !ownerGenReady || !globalGenReady) return;
        // 실제 put 직전에 현재 탭 회원과 정리 세대·로그아웃 닫힘 여부를 다시 확인한다.
        if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
          abortTransactionSafely(tx);
          finish({ ok: false, reason: 'unavailable' });
          return;
        }
        if (
          currentOwnerClosed ||
          (expectedGeneration !== null &&
            (currentOwnerGen !== expectedGeneration.owner ||
              currentGlobalGen !== expectedGeneration.global))
        ) {
          sawCleared = true;
          abortTransactionSafely(tx);
          finish({ ok: false, reason: 'cleared' });
          return;
        }
        if (existing && readStoredDeviceOwnerId(existing.ownerId) !== normalizedOwnerId) {
          abortTransactionSafely(tx);
          finish({ ok: false, reason: 'unavailable' });
          return;
        }
        // Keep worn: true if an entry for the same day and outfit was already marked worn.
        savedEntry =
          existing && existing.worn === true && !entry.worn
            ? { ...entry, worn: true }
            : entry;
        try {
          const putReq = store.put(savedEntry);
          putReq.onerror = (ev) => {
            if (isQuotaExceededError(putReq.error) || isQuotaExceededError(readEventError(ev))) {
              sawQuotaError = true;
            }
            finish({ ok: false, reason: sawQuotaError ? 'full' : 'unavailable' });
          };
        } catch (err) {
          if (isQuotaExceededError(err)) {
            sawQuotaError = true;
          }
          abortTransactionSafely(tx);
          finish({ ok: false, reason: sawQuotaError ? 'full' : 'unavailable' });
        }
      };

      const getReq = store.get(key);
      getReq.onerror = (ev) => failRead(ev, getReq.error);
      getReq.onsuccess = () => {
        existing = getReq.result as Partial<LookAlbumEntry> | undefined;
        existingReady = true;
        maybeCommit();
      };

      const ownerGenReq = metaStore.get(normalizedOwnerId);
      ownerGenReq.onerror = (ev) => failRead(ev, ownerGenReq.error);
      ownerGenReq.onsuccess = () => {
        currentOwnerGen = parseGenerationValue(ownerGenReq.result);
        currentOwnerClosed = parseClosedValue(ownerGenReq.result);
        ownerGenReady = true;
        maybeCommit();
      };

      if (expectedGeneration !== null) {
        const globalGenReq = metaStore.get(LOOK_ALBUM_GLOBAL_META_KEY);
        globalGenReq.onerror = (ev) => failRead(ev, globalGenReq.error);
        globalGenReq.onsuccess = () => {
          currentGlobalGen = parseGenerationValue(globalGenReq.result);
          globalGenReady = true;
          maybeCommit();
        };
      }
    } catch (err) {
      finish({ ok: false, reason: isQuotaExceededError(err) ? 'full' : 'unavailable' });
    }
  });

  if (!result.ok) return result;
  if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return { ok: false, reason: 'unavailable' };
  }
  void requestPersistentStorage();
  return result;
}

export async function listLooks(
  ownerId: string | number,
  options?: ListLooksOptions
): Promise<LookAlbumEntry[]> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  if (!normalizedOwnerId || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return [];
  }

  const rawLimit = options?.limit;
  const limit =
    rawLimit === undefined
      ? DEFAULT_LIST_LIMIT
      : Number.isFinite(rawLimit)
        ? Math.max(0, Math.floor(rawLimit))
        : DEFAULT_LIST_LIMIT;
  if (limit === 0) return [];

  const rawBeforeDay =
    typeof options?.beforeDay === 'string' ? options.beforeDay.trim() : '';
  if (rawBeforeDay && !isValidIsoCalendarDate(rawBeforeDay)) {
    return [];
  }
  const beforeDay = rawBeforeDay || null;

  const db = await openLookAlbumIndexedDb();
  if (!db || !matchesExpectedDeviceOwner(normalizedOwnerId)) return [];

  const collected = await new Promise<LookAlbumEntry[]>((resolve) => {
    let settled = false;
    const finish = (rows: LookAlbumEntry[]) => {
      if (settled) return;
      settled = true;
      resolve(rows);
    };
    try {
      const range = buildOwnerDayRange(normalizedOwnerId, beforeDay);
      if (!range || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
        finish([]);
        return;
      }
      const tx = db.transaction(LOOK_ALBUM_STORE, 'readonly');
      const index = tx.objectStore(LOOK_ALBUM_STORE).index(LOOK_ALBUM_OWNER_DAY_INDEX);
      const rows: LookAlbumEntry[] = [];
      let boundaryDay: string | null = null;

      const cursorReq = index.openCursor(range, 'prev');
      cursorReq.onerror = () => finish([]);
      cursorReq.onsuccess = () => {
        if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
          finish([]);
          return;
        }
        const cursor = cursorReq.result;
        if (!cursor) {
          finish(rows);
          return;
        }
        const rec = cursor.value as Partial<LookAlbumEntry> | undefined;
        if (ownsLookRecord(rec, normalizedOwnerId) && (!beforeDay || rec.dayKey < beforeDay)) {
          if (boundaryDay !== null && rec.dayKey < boundaryDay) {
            // boundaryDay의 모든 항목을 읽은 뒤 멈춰 같은 날 createdAt 순서를 지킨다.
            finish(rows);
            return;
          }
          rows.push(rec);
          if (rows.length === limit && boundaryDay === null) {
            boundaryDay = rec.dayKey;
          }
        }
        cursor.continue();
      };
      tx.onerror = () => finish([]);
      tx.onabort = () => finish([]);
    } catch {
      finish([]);
    }
  });

  if (!matchesExpectedDeviceOwner(normalizedOwnerId)) return [];
  return collected.sort(compareLooksNewestFirst).slice(0, limit);
}

export async function listMonths(ownerId: string | number): Promise<string[]> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  if (!normalizedOwnerId || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return [];
  }

  const db = await openLookAlbumIndexedDb();
  if (!db || !matchesExpectedDeviceOwner(normalizedOwnerId)) return [];

  const months = await new Promise<string[]>((resolve) => {
    let settled = false;
    const finish = (list: string[]) => {
      if (settled) return;
      settled = true;
      resolve(list);
    };
    try {
      const range = buildOwnerDayRange(normalizedOwnerId);
      if (!range || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
        finish([]);
        return;
      }
      const tx = db.transaction(LOOK_ALBUM_STORE, 'readonly');
      const index = tx.objectStore(LOOK_ALBUM_STORE).index(LOOK_ALBUM_OWNER_DAY_INDEX);
      const found = new Set<string>();
      const cursorReq = index.openCursor(range, 'prev');
      cursorReq.onerror = () => finish([]);
      cursorReq.onsuccess = () => {
        if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
          finish([]);
          return;
        }
        const cursor = cursorReq.result;
        if (!cursor) {
          finish([...found]);
          return;
        }
        const rec = cursor.value as Partial<LookAlbumEntry> | undefined;
        if (ownsLookRecord(rec, normalizedOwnerId)) {
          found.add(rec.dayKey.slice(0, 7));
        }
        cursor.continue();
      };
      tx.onerror = () => finish([]);
      tx.onabort = () => finish([]);
    } catch {
      finish([]);
    }
  });

  if (!matchesExpectedDeviceOwner(normalizedOwnerId)) return [];
  return months.sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
}

export async function listLookDaysInRange(
  ownerId: string | number,
  fromDay: string,
  toDay: string
): Promise<string[]> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  const start = String(fromDay ?? '').trim();
  const end = String(toDay ?? '').trim();
  if (
    !normalizedOwnerId ||
    !isValidIsoCalendarDate(start) ||
    !isValidIsoCalendarDate(end) ||
    start > end ||
    !matchesExpectedDeviceOwner(normalizedOwnerId)
  ) {
    return [];
  }

  const db = await openLookAlbumIndexedDb();
  if (!db || !matchesExpectedDeviceOwner(normalizedOwnerId)) return [];

  const days = await new Promise<string[]>((resolve) => {
    let settled = false;
    const finish = (list: string[]) => {
      if (settled) return;
      settled = true;
      resolve(list);
    };
    try {
      if (typeof IDBKeyRange === 'undefined' || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
        finish([]);
        return;
      }
      const range = IDBKeyRange.bound([normalizedOwnerId, start], [normalizedOwnerId, end], false, false);
      const tx = db.transaction(LOOK_ALBUM_STORE, 'readonly');
      const index = tx.objectStore(LOOK_ALBUM_STORE).index(LOOK_ALBUM_OWNER_DAY_INDEX);
      const found = new Set<string>();
      const cursorReq = index.openCursor(range);
      cursorReq.onerror = () => finish([]);
      cursorReq.onsuccess = () => {
        if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
          finish([]);
          return;
        }
        const cursor = cursorReq.result;
        if (!cursor) {
          finish([...found]);
          return;
        }
        const rec = cursor.value as Partial<LookAlbumEntry> | undefined;
        if (ownsLookRecord(rec, normalizedOwnerId)) {
          found.add(rec.dayKey);
        }
        cursor.continue();
      };
      tx.onerror = () => finish([]);
      tx.onabort = () => finish([]);
    } catch {
      finish([]);
    }
  });

  if (!matchesExpectedDeviceOwner(normalizedOwnerId)) return [];
  return days.sort();
}

export async function getLatestLookForDay(
  ownerId: string | number,
  dayKey: string
): Promise<LookAlbumEntry | null> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  const cleanDay = String(dayKey ?? '').trim();
  if (
    !normalizedOwnerId ||
    !isValidIsoCalendarDate(cleanDay) ||
    !matchesExpectedDeviceOwner(normalizedOwnerId)
  ) {
    return null;
  }

  const db = await openLookAlbumIndexedDb();
  if (!db || !matchesExpectedDeviceOwner(normalizedOwnerId)) return null;

  const bucket = await new Promise<LookAlbumEntry[]>((resolve) => {
    let settled = false;
    const finish = (rows: LookAlbumEntry[]) => {
      if (settled) return;
      settled = true;
      resolve(rows);
    };
    try {
      if (typeof IDBKeyRange === 'undefined' || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
        finish([]);
        return;
      }
      const range = IDBKeyRange.only([normalizedOwnerId, cleanDay]);
      const tx = db.transaction(LOOK_ALBUM_STORE, 'readonly');
      const index = tx.objectStore(LOOK_ALBUM_STORE).index(LOOK_ALBUM_OWNER_DAY_INDEX);
      const req = index.getAll(range);
      let matched: LookAlbumEntry[] = [];
      req.onerror = () => finish([]);
      req.onsuccess = () => {
        if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
          finish([]);
          return;
        }
        if (!Array.isArray(req.result)) return;
        matched = req.result.filter((item): item is LookAlbumEntry =>
          ownsLookRecord(item as Partial<LookAlbumEntry> | undefined, normalizedOwnerId)
        );
      };
      tx.oncomplete = () => finish(matched);
      tx.onerror = () => finish([]);
      tx.onabort = () => finish([]);
    } catch {
      finish([]);
    }
  });

  if (!matchesExpectedDeviceOwner(normalizedOwnerId)) return null;
  return pickBestEntryOnDay(bucket);
}

export async function getLook(
  ownerId: string | number,
  key: string
): Promise<LookAlbumEntry | null> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  const cleanKey = String(key ?? '');
  if (!normalizedOwnerId || !cleanKey || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return null;
  }

  const db = await openLookAlbumIndexedDb();
  if (!db || !matchesExpectedDeviceOwner(normalizedOwnerId)) return null;

  const entry = await new Promise<LookAlbumEntry | null>((resolve) => {
    let settled = false;
    const finish = (row: LookAlbumEntry | null) => {
      if (settled) return;
      settled = true;
      resolve(row);
    };
    try {
      if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
        finish(null);
        return;
      }
      const tx = db.transaction(LOOK_ALBUM_STORE, 'readonly');
      const req = tx.objectStore(LOOK_ALBUM_STORE).get(cleanKey);
      let matched: LookAlbumEntry | null = null;
      req.onsuccess = () => {
        const rec = req.result as Partial<LookAlbumEntry> | undefined;
        if (ownsLookRecord(rec, normalizedOwnerId)) {
          matched = rec;
        }
      };
      req.onerror = () => finish(null);
      tx.oncomplete = () => finish(matched);
      tx.onerror = () => finish(null);
      tx.onabort = () => finish(null);
    } catch {
      finish(null);
    }
  });

  if (!matchesExpectedDeviceOwner(normalizedOwnerId)) return null;
  return entry;
}

export async function deleteLook(ownerId: string | number, key: string): Promise<boolean> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  const cleanKey = String(key ?? '');
  if (!normalizedOwnerId || !cleanKey || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return false;
  }

  const db = await openLookAlbumIndexedDb();
  if (!db || !matchesExpectedDeviceOwner(normalizedOwnerId)) return false;

  const deleted = await new Promise<boolean>((resolve) => {
    let settled = false;
    let didDelete = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
        finish(false);
        return;
      }
      const tx = db.transaction(LOOK_ALBUM_STORE, 'readwrite');
      const store = tx.objectStore(LOOK_ALBUM_STORE);
      const getReq = store.get(cleanKey);
      getReq.onerror = () => finish(false);
      getReq.onsuccess = () => {
        if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
          abortTransactionSafely(tx);
          finish(false);
          return;
        }
        const existing = getReq.result as Partial<LookAlbumEntry> | undefined;
        if (existing && ownsLookRecord(existing, normalizedOwnerId)) {
          store.delete(cleanKey);
          didDelete = true;
        }
      };
      tx.oncomplete = () => finish(didDelete);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });

  if (!matchesExpectedDeviceOwner(normalizedOwnerId)) return false;
  return deleted;
}

export async function countAndBytes(
  ownerId: string | number
): Promise<LookAlbumCountAndBytes> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  if (!normalizedOwnerId || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return { count: 0, bytes: 0 };
  }

  const db = await openLookAlbumIndexedDb();
  if (!db || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return { count: 0, bytes: 0 };
  }

  const summary = await new Promise<LookAlbumCountAndBytes>((resolve) => {
    let settled = false;
    const finish = (value: LookAlbumCountAndBytes) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const range = buildOwnerDayRange(normalizedOwnerId);
      if (!range || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
        finish({ count: 0, bytes: 0 });
        return;
      }
      const tx = db.transaction(LOOK_ALBUM_STORE, 'readonly');
      const index = tx.objectStore(LOOK_ALBUM_STORE).index(LOOK_ALBUM_OWNER_DAY_INDEX);
      let count = 0;
      let bytes = 0;
      const cursorReq = index.openCursor(range);
      cursorReq.onerror = () => finish({ count: 0, bytes: 0 });
      cursorReq.onsuccess = () => {
        if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
          finish({ count: 0, bytes: 0 });
          return;
        }
        const cursor = cursorReq.result;
        if (!cursor) {
          finish({ count, bytes });
          return;
        }
        const rec = cursor.value as Partial<LookAlbumEntry> | undefined;
        if (ownsLookRecord(rec, normalizedOwnerId)) {
          count += 1;
          bytes +=
            typeof rec.bytes === 'number' && Number.isFinite(rec.bytes) && rec.bytes >= 0
              ? rec.bytes
              : rec.picture.size;
        }
        cursor.continue();
      };
      tx.onerror = () => finish({ count: 0, bytes: 0 });
      tx.onabort = () => finish({ count: 0, bytes: 0 });
    } catch {
      finish({ count: 0, bytes: 0 });
    }
  });

  if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return { count: 0, bytes: 0 };
  }
  return summary;
}

export async function deleteAllLooks(
  ownerId: string | number,
  options?: DeleteAllLooksOptions
): Promise<DeleteLooksResult> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  const ignoreActiveOwnerCheck = options?.ignoreActiveOwnerCheck === true;
  const closeOwner = options?.closeOwner === true;
  const canAccessOwner = () =>
    ignoreActiveOwnerCheck || matchesExpectedDeviceOwner(normalizedOwnerId);
  const matchesOwnerForDelete = (
    rec: Partial<LookAlbumEntry> | undefined
  ): rec is LookAlbumEntry => {
    if (!ignoreActiveOwnerCheck) {
      return ownsLookRecord(rec, normalizedOwnerId);
    }
    if (!rec || typeof rec !== 'object') return false;
    return (
      readStoredDeviceOwnerId(rec.ownerId) === normalizedOwnerId &&
      typeof rec.key === 'string' &&
      typeof rec.dayKey === 'string' &&
      isValidIsoCalendarDate(rec.dayKey) &&
      isNonEmptyBlob(rec.picture)
    );
  };

  if (!normalizedOwnerId || !canAccessOwner()) {
    return { ok: false, deleted: 0 };
  }

  const db = await openLookAlbumIndexedDb();
  if (!db || !canAccessOwner()) {
    return { ok: false, deleted: 0 };
  }

  const result = await new Promise<DeleteLooksResult>((resolve) => {
    let settled = false;
    let deleted = 0;
    const finish = (outcome: DeleteLooksResult) => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };
    try {
      const range = buildOwnerDayRange(normalizedOwnerId);
      if (!range || !canAccessOwner()) {
        finish({ ok: false, deleted: 0 });
        return;
      }
      const tx = db.transaction([LOOK_ALBUM_STORE, LOOK_ALBUM_META_STORE], 'readwrite');
      const metaStore = tx.objectStore(LOOK_ALBUM_META_STORE);
      const index = tx.objectStore(LOOK_ALBUM_STORE).index(LOOK_ALBUM_OWNER_DAY_INDEX);
      const metaGetReq = metaStore.get(normalizedOwnerId);
      metaGetReq.onerror = () => {
        abortTransactionSafely(tx);
        finish({ ok: false, deleted: 0 });
      };
      metaGetReq.onsuccess = () => {
        if (!canAccessOwner()) {
          abortTransactionSafely(tx);
          finish({ ok: false, deleted: 0 });
          return;
        }
        const existing: unknown = metaGetReq.result;
        const nextGen = parseGenerationValue(existing) + 1;
        const existingClosedRefs = parseClosedRefsValue(existing);
        const nextClosed = closeOwner ? true : parseClosedValue(existing);
        const nextClosedAt = closeOwner ? Date.now() : parseClosedAtValue(existing);
        const nextClosedRefs = closeOwner
          ? appendClosedRef(existingClosedRefs, options?.closedRef)
          : existingClosedRefs;
        try {
          const metaPutReq = metaStore.put({
            ownerId: normalizedOwnerId,
            generation: nextGen,
            closed: nextClosed,
            ...(nextClosed ? { closedAt: nextClosedAt } : {}),
            ...(closeOwner || nextClosedRefs.length > 0 ? { closedRefs: nextClosedRefs } : {}),
          });
          metaPutReq.onerror = () => {
            abortTransactionSafely(tx);
            finish({ ok: false, deleted: 0 });
          };
        } catch {
          abortTransactionSafely(tx);
          finish({ ok: false, deleted: 0 });
        }
      };
      const cursorReq = index.openCursor(range);
      cursorReq.onerror = () => {
        abortTransactionSafely(tx);
        finish({ ok: false, deleted: 0 });
      };
      cursorReq.onsuccess = () => {
        if (!canAccessOwner()) {
          abortTransactionSafely(tx);
          finish({ ok: false, deleted: 0 });
          return;
        }
        const cursor = cursorReq.result;
        if (!cursor) {
          return;
        }
        const rec = cursor.value as Partial<LookAlbumEntry> | undefined;
        if (matchesOwnerForDelete(rec)) {
          cursor.delete();
          deleted += 1;
        }
        cursor.continue();
      };
      tx.oncomplete = () => finish({ ok: true, deleted });
      tx.onerror = () => finish({ ok: false, deleted: 0 });
      tx.onabort = () => finish({ ok: false, deleted: 0 });
    } catch {
      finish({ ok: false, deleted: 0 });
    }
  });

  if (!canAccessOwner()) {
    return { ok: false, deleted: 0 };
  }
  if (result.ok && closeOwner) {
    publishLookAlbumClosed(normalizedOwnerId);
  }
  return result;
}

export async function deleteAllLooksOnDevice(): Promise<boolean> {
  const db = await openLookAlbumIndexedDb();
  if (!db) return false;

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      if (db.objectStoreNames && !db.objectStoreNames.contains(LOOK_ALBUM_STORE)) {
        finish(true);
        return;
      }
      const tx = db.transaction([LOOK_ALBUM_STORE, LOOK_ALBUM_META_STORE], 'readwrite');
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
      const metaStore = tx.objectStore(LOOK_ALBUM_META_STORE);
      const metaGetReq = metaStore.get(LOOK_ALBUM_GLOBAL_META_KEY);
      metaGetReq.onerror = () => {
        abortTransactionSafely(tx);
        finish(false);
      };
      metaGetReq.onsuccess = () => {
        const nextGen = parseGenerationValue(metaGetReq.result) + 1;
        try {
          const metaPutReq = metaStore.put({
            ownerId: LOOK_ALBUM_GLOBAL_META_KEY,
            generation: nextGen,
          });
          metaPutReq.onerror = () => {
            abortTransactionSafely(tx);
            finish(false);
          };
        } catch {
          abortTransactionSafely(tx);
          finish(false);
        }
      };
      const req = tx.objectStore(LOOK_ALBUM_STORE).clear();
      if (req && typeof req === 'object') {
        req.onerror = () => {
          abortTransactionSafely(tx);
          finish(false);
        };
      }
    } catch {
      lookAlbumDbPromise = null;
      lookAlbumDbOwnerIndexedDb = null;
      finish(false);
    }
  });
}

export async function findRemembered(
  ownerId: string | number,
  today: string = formatLocalDayKey()
): Promise<RememberedLookResult | null> {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  if (
    !normalizedOwnerId ||
    !isValidIsoCalendarDate(today) ||
    !matchesExpectedDeviceOwner(normalizedOwnerId)
  ) {
    return null;
  }

  const yearTarget = subtractYearsFromDayKey(today, 1);
  const monthTarget = subtractMonthsFromDayKey(today, 1);
  const seasonTarget = subtractMonthsFromDayKey(today, 3);
  const seasonMin = seasonTarget ? addDaysToDayKey(seasonTarget, -SEASON_WINDOW_DAYS) : null;
  const seasonMax = seasonTarget ? addDaysToDayKey(seasonTarget, SEASON_WINDOW_DAYS) : null;

  const db = await openLookAlbumIndexedDb();
  if (!db || !matchesExpectedDeviceOwner(normalizedOwnerId)) return null;

  const candidates = await new Promise<LookAlbumEntry[]>((resolve) => {
    let settled = false;
    const finish = (rows: LookAlbumEntry[]) => {
      if (settled) return;
      settled = true;
      resolve(rows);
    };
    try {
      if (typeof IDBKeyRange === 'undefined' || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
        finish([]);
        return;
      }
      const ranges: IDBKeyRange[] = [];
      if (yearTarget) ranges.push(IDBKeyRange.only([normalizedOwnerId, yearTarget]));
      if (monthTarget) ranges.push(IDBKeyRange.only([normalizedOwnerId, monthTarget]));
      if (seasonMin && seasonMax) {
        ranges.push(
          IDBKeyRange.bound([normalizedOwnerId, seasonMin], [normalizedOwnerId, seasonMax])
        );
      }
      if (ranges.length === 0) {
        finish([]);
        return;
      }

      const tx = db.transaction(LOOK_ALBUM_STORE, 'readonly');
      const index = tx.objectStore(LOOK_ALBUM_STORE).index(LOOK_ALBUM_OWNER_DAY_INDEX);
      const collected: LookAlbumEntry[] = [];

      for (const range of ranges) {
        const req = index.getAll(range);
        req.onerror = () => finish([]);
        req.onsuccess = () => {
          if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
            finish([]);
            return;
          }
          if (!Array.isArray(req.result)) return;
          for (const item of req.result) {
            const rec = item as Partial<LookAlbumEntry> | undefined;
            if (ownsLookRecord(rec, normalizedOwnerId)) {
              collected.push(rec);
            }
          }
        };
      }
      tx.oncomplete = () => finish(collected);
      tx.onerror = () => finish([]);
      tx.onabort = () => finish([]);
    } catch {
      finish([]);
    }
  });

  if (!matchesExpectedDeviceOwner(normalizedOwnerId)) return null;
  return pickRememberedLook(candidates, today);
}

export function buildLookAlbumSettingsKey(ownerId: string | number): string {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  return `${LOOK_ALBUM_SETTINGS_STORAGE_PREFIX}${encodeURIComponent(normalizedOwnerId)}`;
}

function normalizeKeepMode(raw: unknown): LookAlbumKeepMode {
  if (raw === 'on' || raw === 'off' || raw === 'ask') return raw;
  return 'ask';
}

export function readLookAlbumSettings(
  ownerId: string | number | null | undefined
): LookAlbumSettings {
  const defaults: LookAlbumSettings = {
    keep: DEFAULT_LOOK_ALBUM_SETTINGS.keep,
    keepAfterSignOut: DEFAULT_LOOK_ALBUM_SETTINGS.keepAfterSignOut,
  };
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  if (
    !normalizedOwnerId ||
    !matchesExpectedDeviceOwner(normalizedOwnerId) ||
    typeof localStorage === 'undefined'
  ) {
    return defaults;
  }
  try {
    const raw = localStorage.getItem(buildLookAlbumSettingsKey(normalizedOwnerId));
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<LookAlbumSettings> | null;
    if (!parsed || typeof parsed !== 'object') return defaults;
    return {
      keep: normalizeKeepMode(parsed.keep),
      keepAfterSignOut: parsed.keepAfterSignOut === true,
    };
  } catch {
    return defaults;
  }
}

export function writeLookAlbumSettings(
  ownerId: string | number | null | undefined,
  patch: Partial<LookAlbumSettings>
): boolean {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  if (
    !normalizedOwnerId ||
    !matchesExpectedDeviceOwner(normalizedOwnerId) ||
    typeof localStorage === 'undefined'
  ) {
    return false;
  }
  if ('keepAfterSignOut' in patch && isOwnerClosedInMemory(normalizedOwnerId)) {
    return false;
  }
  try {
    const current = readLookAlbumSettings(normalizedOwnerId);
    const next: LookAlbumSettings = {
      keep: 'keep' in patch ? normalizeKeepMode(patch.keep) : current.keep,
      keepAfterSignOut:
        'keepAfterSignOut' in patch
          ? patch.keepAfterSignOut === true
          : current.keepAfterSignOut,
    };
    localStorage.setItem(buildLookAlbumSettingsKey(normalizedOwnerId), JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

export function clearLookAlbumSettings(
  ownerId: string | number | null | undefined,
  options?: { ignoreActiveOwnerCheck?: boolean }
): boolean {
  const normalizedOwnerId = normalizeDeviceMemberId(ownerId);
  const ignoreActiveOwnerCheck = options?.ignoreActiveOwnerCheck === true;
  if (
    !normalizedOwnerId ||
    (!ignoreActiveOwnerCheck && !matchesExpectedDeviceOwner(normalizedOwnerId)) ||
    typeof localStorage === 'undefined'
  ) {
    return false;
  }
  try {
    localStorage.removeItem(buildLookAlbumSettingsKey(normalizedOwnerId));
    return true;
  } catch {
    return false;
  }
}

export type ManualSignOutLookAction =
  | 'proceed_delete'
  | 'proceed_keep'
  | 'confirm'
  | 'unconfirmed';

/**
 * Decides whether a manual sign-out needs to ask about deleting kept fitting photos.
 */
export function resolveManualSignOutAction(
  photoCount: number,
  keepAfterSignOut: boolean
): ManualSignOutLookAction {
  const safeCount = Number.isFinite(photoCount) && photoCount > 0 ? Math.floor(photoCount) : 0;
  if (safeCount <= 0) return 'proceed_delete';
  if (keepAfterSignOut === true) return 'proceed_keep';
  return 'confirm';
}

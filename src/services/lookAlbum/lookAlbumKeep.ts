/**
 * lookAlbum/lookAlbumKeep.ts - Pure decision logic, bilingual copy, shared-closet
 * garment filtering, and save/calendar sync helpers for keeping fitting pictures on device.
 */
import { resolveApiRuntimeConfig } from '../../utils/apiRuntimeConfig.ts';
import { isIosSafariRuntime, isIosTouchDevice, type NavigatorLike } from '../../utils/iosSafariCompat.ts';
import { tx } from '../../utils/i18n.ts';
import { isNativeCapacitorShellSync } from '../../utils/nativeBridge.ts';
import {
  GUEST_DEVICE_OWNER_ID,
  matchesExpectedDeviceOwner,
  normalizeDeviceMemberId,
} from '../deviceOwner.ts';
import type { VtonStyleMode } from '../vton2d/types.ts';
import {
  buildLookAlbumKey,
  encodeLookAlbumFrontPicture,
  getLook,
  putLook,
  readLookAlbumOwnerState,
  type LookAlbumGarment,
  type LookAlbumKeepMode,
  type LookAlbumWeather,
  type PutLookResult,
} from './lookAlbumStore.ts';

export interface DisplayNavigatorLike extends NavigatorLike {
  readonly standalone?: boolean;
}

export interface DisplayWindowLike {
  readonly matchMedia?: (query: string) => { readonly matches: boolean };
  readonly Capacitor?: { readonly isNativePlatform?: () => boolean };
}

export interface LookAlbumKeepCopyParams {
  readonly lang?: string;
  readonly isComputer?: boolean;
  readonly showSafariNotice?: boolean;
}

export interface LookAlbumKeepCopy {
  readonly title: string;
  readonly text: string;
  readonly keepBtn: string;
  readonly skipBtn: string;
  readonly neverAskBtn: string;
  readonly safariNotice: string;
  readonly storageFull: string;
}

export interface LookAlbumKeepEligibilityInput {
  readonly ownerId: string | number | null | undefined;
  readonly isMember: boolean;
  readonly isSample: boolean;
  readonly isDemo: boolean;
  readonly isArchivedPicture: boolean;
  readonly isFrontOnlyFailure: boolean;
  readonly isFrontPictureOnScreen: boolean;
  readonly isFittingFinished: boolean;
  readonly hasFrontPictureUrl: boolean;
  readonly stageMode: string;
  readonly fittingKey: string;
  readonly alreadyHandledKeys?: ReadonlySet<string> | readonly string[] | null;
  readonly keepSetting: LookAlbumKeepMode;
}

export interface LookAlbumGarmentSource {
  readonly id?: number | string | null;
  readonly name?: string | null;
  readonly category?: string | null;
  readonly brand?: string | null;
  readonly closet_owner?: string | null;
  readonly owner_user_id?: number | string | null;
  readonly ownership_scope?: string | null;
}

export interface OpenableGarmentContext {
  readonly currentUserId: string | number | null | undefined;
  readonly isSharedCloset: boolean;
  readonly openableClosetKeys?: ReadonlySet<string> | readonly string[] | null;
}

export interface FinishedFittingForAlbum {
  readonly fittingKey: string;
  readonly ownerId: string;
  readonly dayKey: string;
  readonly scenarioVtonKey: string;
  readonly outfitComboId: string;
  readonly styleMode: VtonStyleMode;
  readonly avatarConfigHash: string;
  readonly frontImageUrl: string | Blob;
  readonly garments: LookAlbumGarment[];
  readonly outfitLabel: string;
  readonly weather: LookAlbumWeather | null;
  readonly bodyEstimated: boolean;
  readonly isSample: boolean;
  readonly isDemo: boolean;
  readonly isArchivedPicture: boolean;
  readonly isFrontOnlyFailure: boolean;
}

const storageFullNotifiedOwners = new Set<string>();

export function isPhoneOrTabletRuntime(
  nav: DisplayNavigatorLike | null = typeof navigator === 'undefined' ? null : navigator
): boolean {
  if (!nav) return false;
  if (isIosTouchDevice(nav)) return true;
  const ua = nav.userAgent ?? '';
  return /Android|webOS|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua);
}

export function isStandaloneDisplayMode(
  win: DisplayWindowLike | null = typeof window === 'undefined' ? null : window,
  nav: DisplayNavigatorLike | null = typeof navigator === 'undefined' ? null : navigator
): boolean {
  if (nav?.standalone === true) return true;
  try {
    return Boolean(win?.matchMedia?.('(display-mode: standalone)').matches);
  } catch {
    return false;
  }
}

/**
 * True only on iPhone/iPad Safari (WebKit) opened outside the home screen and outside the native app.
 */
export function shouldShowIosSafariSevenDayNotice(params?: {
  nav?: DisplayNavigatorLike | null;
  win?: DisplayWindowLike | null;
  isNativeShell?: boolean;
}): boolean {
  const nav =
    params?.nav !== undefined ? params.nav : typeof navigator === 'undefined' ? null : navigator;
  const win =
    params?.win !== undefined ? params.win : typeof window === 'undefined' ? null : window;
  const isNative =
    params?.isNativeShell !== undefined ? params.isNativeShell : isNativeCapacitorShellSync(win);
  if (isNative) return false;
  if (!nav || !isIosSafariRuntime(nav)) return false;
  if (isStandaloneDisplayMode(win, nav)) return false;
  return true;
}

export function getLookAlbumKeepCopy(params: LookAlbumKeepCopyParams = {}): LookAlbumKeepCopy {
  const lang = params.lang === 'en' ? 'en' : 'ko';
  const isComputer = Boolean(params.isComputer);
  return {
    title: isComputer
      ? tx(
          lang,
          '완성된 피팅 사진을 이 컴퓨터에 보관할까요?',
          'Keep finished fitting photos on this computer?'
        )
      : tx(
          lang,
          '완성된 피팅 사진을 이 기기에 보관할까요?',
          'Keep finished fitting photos on this device?'
        ),
    text: isComputer
      ? tx(
          lang,
          '남기기를 누르면 이 사진부터 완성될 때마다 자동으로 보관해요. 이 컴퓨터 안에만 있고 서버로 보내지 않아요. 설정에서 언제든 끌 수 있어요. 브라우저 데이터를 지우거나 컴퓨터 공간이 부족하면 없어질 수 있어요.',
          'If you choose Keep, this photo and every finished fitting after it are kept automatically. They stay on this computer only and are not sent to our server. You can turn this off in Settings at any time. They can be lost if browser data is cleared or the computer runs low on space.'
        )
      : tx(
          lang,
          '남기기를 누르면 이 사진부터 완성될 때마다 자동으로 보관해요. 이 기기 안에만 있고 서버로 보내지 않아요. 설정에서 언제든 끌 수 있어요. 브라우저 데이터를 지우거나 휴대폰 공간이 부족하면 없어질 수 있어요.',
          'If you choose Keep, this photo and every finished fitting after it are kept automatically. They stay on this device only and are not sent to our server. You can turn this off in Settings at any time. They can be lost if browser data is cleared or the phone runs low on space.'
        ),
    keepBtn: tx(lang, '남기기', 'Keep'),
    skipBtn: tx(lang, '이번엔 안 남기기', 'Not this time'),
    neverAskBtn: tx(lang, '묻지 않기', "Don't ask again"),
    safariNotice: params.showSafariNotice
      ? tx(
          lang,
          '사파리에서는 7일 동안 열지 않으면 지워질 수 있어요. 홈 화면에 추가하면 더 오래 남아요.',
          "In Safari, it may be cleared if you don't open this site for 7 days. Adding it to your Home Screen helps it stay longer."
        )
      : '',
    storageFull: tx(
      lang,
      '이 기기에 자리가 없어 사진을 남기지 못했어요. 사진첩에서 지울 사진을 골라 주세요.',
      'Not enough space on this device to keep the picture. Please pick photos to delete in your album.'
    ),
  };
}

function isFittingAlreadyHandled(
  fittingKey: string,
  alreadyHandledKeys?: ReadonlySet<string> | readonly string[] | null
): boolean {
  if (!alreadyHandledKeys) return false;
  if (alreadyHandledKeys instanceof Set) return alreadyHandledKeys.has(fittingKey);
  if (Array.isArray(alreadyHandledKeys)) return alreadyHandledKeys.includes(fittingKey);
  return false;
}

export function isEligibleLookAlbumFitting(input: LookAlbumKeepEligibilityInput): boolean {
  const ownerId = normalizeDeviceMemberId(input?.ownerId);
  if (!ownerId || ownerId === GUEST_DEVICE_OWNER_ID) return false;
  if (input.isMember !== true) return false;
  if (input.isSample || input.isDemo || input.isArchivedPicture || input.isFrontOnlyFailure) {
    return false;
  }
  if (input.stageMode !== 'ai-vton') return false;
  if (input.isFittingFinished !== true) return false;
  if (input.isFrontPictureOnScreen !== true) return false;
  if (input.hasFrontPictureUrl !== true) return false;
  if (!input.fittingKey) return false;
  if (isFittingAlreadyHandled(input.fittingKey, input.alreadyHandledKeys)) return false;
  return true;
}

/**
 * Decides whether to show the non-modal "keep this fitting photo?" card once per finished fitting.
 */
export function shouldOfferToKeep(input: LookAlbumKeepEligibilityInput): boolean {
  return isEligibleLookAlbumFitting(input) && input.keepSetting === 'ask';
}

/**
 * Decides whether to save a finished fitting silently because the member chose 'on'.
 */
export function shouldAutoSaveLook(input: LookAlbumKeepEligibilityInput): boolean {
  return isEligibleLookAlbumFitting(input) && input.keepSetting === 'on';
}

/**
 * Keeps only garments the member can open right now; garments owned privately by another
 * member in a shared closet are excluded while the fitting picture itself is still kept.
 */
export function filterOpenableLookGarments(
  equippedGarments: readonly (LookAlbumGarmentSource | null | undefined)[] | null | undefined,
  context: OpenableGarmentContext
): LookAlbumGarment[] {
  if (!Array.isArray(equippedGarments) || equippedGarments.length === 0) return [];
  const myUid = normalizeDeviceMemberId(context?.currentUserId);
  const allowedClosets =
    context?.openableClosetKeys instanceof Set
      ? context.openableClosetKeys
      : Array.isArray(context?.openableClosetKeys)
        ? new Set(context.openableClosetKeys.map((k) => String(k).trim()).filter(Boolean))
        : null;

  const kept: LookAlbumGarment[] = [];
  for (const g of equippedGarments) {
    if (!g || typeof g !== 'object') continue;
    const closetOwner = typeof g.closet_owner === 'string' ? g.closet_owner.trim() : '';
    if (allowedClosets && closetOwner && !allowedClosets.has(closetOwner)) {
      continue;
    }
    const ownerUid = normalizeDeviceMemberId(g.owner_user_id);
    const isSharedItem = g.ownership_scope === 'shared';
    if (!isSharedItem) {
      if (ownerUid && myUid && ownerUid !== myUid) {
        continue;
      }
      // 공유 옷장에서 소유자가 비어 있는 옷은 타인 소유일 수 있어 제외한다.
      if (context?.isSharedCloset && (!ownerUid || !myUid || ownerUid !== myUid)) {
        continue;
      }
    }
    kept.push({
      id: typeof g.id === 'number' && Number.isFinite(g.id) ? g.id : String(g.id ?? ''),
      name: String(g.name ?? ''),
      category: String(g.category ?? ''),
      brand: String(g.brand ?? ''),
    });
  }
  return kept;
}

export function buildLookAlbumOutfitLabel(garments: readonly LookAlbumGarment[]): string {
  return garments
    .slice(0, 2)
    .map((g) => String(g?.name ?? '').trim())
    .filter(Boolean)
    .join(' · ');
}

export function buildLookAlbumWeather(
  weather: Record<string, unknown> | null | undefined,
  conditionKey = 'clear'
): LookAlbumWeather | null {
  if (!weather || typeof weather !== 'object') return null;
  if (weather.reading !== 'live') return null;
  const toFinite = (val: unknown): number | null =>
    typeof val === 'number' && Number.isFinite(val) ? val : null;
  const current = toFinite(weather.currentTemp);
  const min = toFinite(weather.tempMin);
  const max = toFinite(weather.tempMax);
  const avg = toFinite(weather.avgTemp);
  const tempC =
    current !== null
      ? Math.round(current)
      : avg !== null
        ? Math.round(avg)
        : min !== null && max !== null
          ? Math.round((min + max) / 2)
          : null;
  return {
    conditionKey: String(conditionKey || 'clear'),
    tempC,
    city: typeof weather.cityName === 'string' ? weather.cityName.trim() : '',
  };
}

/**
 * Ensures the storage-full notice is emitted at most once per member per session.
 */
export function claimStorageFullNotice(ownerId: string | number | null | undefined): boolean {
  const clean = normalizeDeviceMemberId(ownerId);
  if (!clean) return false;
  if (storageFullNotifiedOwners.has(clean)) return false;
  storageFullNotifiedOwners.add(clean);
  return true;
}

export function resetStorageFullNoticeForTests(): void {
  storageFullNotifiedOwners.clear();
}

function decodeDataUrlToBlob(dataUrl: string): Blob | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return null;
  const header = dataUrl.slice(0, commaIdx);
  const mimeMatch = header.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64$/i);
  if (!mimeMatch) return null;
  const mime = mimeMatch[1].toLowerCase();
  const b64 = dataUrl.slice(commaIdx + 1);
  try {
    const binary =
      typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

function isImageOrUntypedBlob(value: unknown): value is Blob {
  if (
    !value ||
    typeof value !== 'object' ||
    typeof (value as Blob).size !== 'number' ||
    (value as Blob).size <= 0 ||
    typeof (value as Blob).slice !== 'function'
  ) {
    return false;
  }
  const type = String((value as Blob).type ?? '').trim().toLowerCase();
  return !type || type.startsWith('image/');
}

function resolveAllowedBlobUrl(rawUrl: string): string | null {
  const origin =
    typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : '';
  if (origin) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'blob:' || parsed.origin !== origin) return null;
      return rawUrl;
    } catch {
      return null;
    }
  }
  // Reject explicit http(s) inner origins when window.location.origin is unavailable.
  const inner = rawUrl.slice('blob:'.length);
  if (/^https?:\/\//i.test(inner)) return null;
  return rawUrl;
}

function resolveSameOriginApiUrl(rawUrl: string): string | null {
  if (
    typeof window === 'undefined' ||
    !window.location?.origin ||
    window.location.origin === 'null' ||
    rawUrl.startsWith('//')
  ) {
    return null;
  }
  const origin = window.location.origin;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl, origin);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.origin !== origin || parsed.username || parsed.password) return null;

  const allowedPrefixes = ['/api/'];
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;
    const runtimeCfg = resolveApiRuntimeConfig(env, window.location);
    const parsedBase = new URL(runtimeCfg.apiBaseUrl, origin);
    if (parsedBase.origin === origin) {
      const cleanBasePath = parsedBase.pathname.replace(/\/+$/, '');
      if (cleanBasePath === '/api' || cleanBasePath.endsWith('/api')) {
        allowedPrefixes.push(`${cleanBasePath}/`);
      }
    }
  } catch {
    // Keep default '/api/' prefix only.
  }

  return allowedPrefixes.some((prefix) => parsed.pathname.startsWith(prefix))
    ? parsed.toString()
    : null;
}

export async function frontPictureUrlToBlob(imageUrl: string | Blob): Promise<Blob | null> {
  if (isImageOrUntypedBlob(imageUrl)) {
    return imageUrl;
  }
  if (typeof imageUrl !== 'string') return null;
  const rawUrl = imageUrl.trim();
  if (!rawUrl) return null;
  if (/^data:image\//i.test(rawUrl)) {
    return decodeDataUrlToBlob(rawUrl);
  }
  if (/^data:/i.test(rawUrl)) {
    return null;
  }
  const safeUrl = /^blob:/i.test(rawUrl)
    ? resolveAllowedBlobUrl(rawUrl)
    : resolveSameOriginApiUrl(rawUrl);
  if (!safeUrl || typeof fetch !== 'function') return null;
  try {
    const res = await fetch(safeUrl, {
      credentials: 'same-origin',
      redirect: 'error',
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    return isImageOrUntypedBlob(blob) ? blob : null;
  } catch {
    return null;
  }
}

export async function saveLookFromFinishedFitting(
  fitting: FinishedFittingForAlbum
): Promise<PutLookResult> {
  if (
    !fitting ||
    !fitting.ownerId ||
    fitting.ownerId === GUEST_DEVICE_OWNER_ID ||
    !matchesExpectedDeviceOwner(fitting.ownerId)
  ) {
    return { ok: false, reason: 'unavailable' };
  }
  const ownerState = await readLookAlbumOwnerState(fitting.ownerId);
  if (!ownerState || !matchesExpectedDeviceOwner(fitting.ownerId)) {
    return { ok: false, reason: 'unavailable' };
  }
  if (ownerState.closed) {
    return { ok: false, reason: 'cleared' };
  }
  const expectedGeneration = { owner: ownerState.owner, global: ownerState.global };
  const rawBlob = await frontPictureUrlToBlob(fitting.frontImageUrl);
  if (!rawBlob || !matchesExpectedDeviceOwner(fitting.ownerId)) {
    return { ok: false, reason: 'unavailable' };
  }
  const encoded = await encodeLookAlbumFrontPicture(rawBlob);
  if (!matchesExpectedDeviceOwner(fitting.ownerId)) {
    return { ok: false, reason: 'unavailable' };
  }
  const picture = encoded && encoded.size > 0 ? encoded : rawBlob;
  return putLook({
    ownerId: fitting.ownerId,
    dayKey: fitting.dayKey,
    picture,
    garments: fitting.garments,
    weather: fitting.weather,
    styleMode: fitting.styleMode,
    avatarConfigHash: fitting.avatarConfigHash,
    outfitComboId: fitting.outfitComboId,
    outfitLabel: fitting.outfitLabel,
    bodyEstimated: fitting.bodyEstimated,
    worn: false,
    expectedGeneration,
  });
}

export interface SyncLookOnCalendarParams {
  readonly ownerId: string | number | null | undefined;
  readonly todayKey: string;
  readonly targetDayKey: string;
  readonly outfitComboId: string;
  readonly isPlanned: boolean;
}

export type SyncLookOnCalendarResult =
  | { ok: true }
  | { ok: false; reason: 'missing' | 'full' | 'unavailable' | 'cleared' };

/**
 * When the member logs an outfit as worn today or plans it for another day,
 * updates today's kept picture (worn: true) or keeps a copy under the planned day.
 */
export async function syncLookAlbumOnCalendarSave(
  params: SyncLookOnCalendarParams
): Promise<SyncLookOnCalendarResult> {
  const normalizedOwnerId = normalizeDeviceMemberId(params?.ownerId);
  if (
    !normalizedOwnerId ||
    normalizedOwnerId === GUEST_DEVICE_OWNER_ID ||
    !params.outfitComboId ||
    !matchesExpectedDeviceOwner(normalizedOwnerId)
  ) {
    return { ok: false, reason: 'unavailable' };
  }

  const todayKey = String(params.todayKey ?? '').trim();
  const targetDayKey = String(params.targetDayKey ?? '').trim();
  const ownerState = await readLookAlbumOwnerState(normalizedOwnerId);
  if (!ownerState || !matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return { ok: false, reason: 'unavailable' };
  }
  if (ownerState.closed) {
    return { ok: false, reason: 'cleared' };
  }
  const expectedGeneration = { owner: ownerState.owner, global: ownerState.global };
  const existing = await getLook(
    normalizedOwnerId,
    buildLookAlbumKey(normalizedOwnerId, todayKey, params.outfitComboId)
  );
  if (!existing) {
    return { ok: false, reason: 'missing' };
  }
  if (!matchesExpectedDeviceOwner(normalizedOwnerId)) {
    return { ok: false, reason: 'unavailable' };
  }

  const saved = await putLook({
    ownerId: existing.ownerId,
    dayKey: params.isPlanned ? targetDayKey : todayKey,
    createdAt: existing.createdAt,
    picture: existing.picture,
    garments: existing.garments,
    weather: existing.weather,
    styleMode: existing.styleMode,
    avatarConfigHash: existing.avatarConfigHash,
    outfitComboId: existing.outfitComboId,
    outfitLabel: existing.outfitLabel,
    bodyEstimated: existing.bodyEstimated,
    worn: true,
    expectedGeneration,
  });
  if (saved.ok === false) {
    return { ok: false, reason: saved.reason };
  }
  return { ok: true };
}

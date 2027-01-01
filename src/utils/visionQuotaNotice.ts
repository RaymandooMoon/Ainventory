import { tx } from './i18n.ts';
import { formatKstClock } from '../shared/kstDateTime.js';

export const VISION_QUOTA_EXCEEDED_CODE = 'VISION_QUOTA_EXCEEDED';
export const ANALYSIS_IN_PROGRESS_CODE = 'ANALYSIS_IN_PROGRESS';
export const AI_QUOTA_UPDATED_EVENT = 'ainventory:ai-quota-updated';

export interface VisionAllowanceQuota {
  tier?: string;
  isAdmin?: boolean;
  _fromOfflineCache?: boolean;
  startAllowance?: { total: number; used: number; remaining: number } | null;
}

export function formatVisionStartAllowance(
  quota: VisionAllowanceQuota | null | undefined,
  lang: string
): string {
  if (quota?.tier !== 'free' || quota.isAdmin || quota._fromOfflineCache || !quota.startAllowance) return '';
  const { total, used, remaining } = quota.startAllowance;
  if (
    ![total, used, remaining].every(Number.isSafeInteger) ||
    remaining <= 0 || used < 0 || used + remaining !== total
  ) return '';
  return tx(
    lang,
    `옷 등록 분석은 처음 ${total}회까지 하루 한도에 포함되지 않아요 · ${remaining}회 남음`,
    total === 1
      ? `Your first registration analysis doesn’t count toward the daily limit · ${remaining} left`
      : `Your first ${total} registration analyses don’t count toward the daily limit · ${remaining} left`
  );
}

interface VisionQuotaErrorPayload {
  code?: unknown;
  error?: unknown;
  message?: unknown;
  messageEn?: unknown;
  limit?: unknown;
  period?: unknown;
  resetAtIso?: unknown;
}

interface VisionQuotaErrorLike {
  status?: unknown;
  code?: unknown;
  data?: VisionQuotaErrorPayload | null;
}

export function isAnalysisInProgressError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as VisionQuotaErrorLike;
  if (Number(e.status || 0) !== 409) return false;
  const data = e.data && typeof e.data === 'object' ? e.data : null;
  return (
    e.code === ANALYSIS_IN_PROGRESS_CODE ||
    data?.code === ANALYSIS_IN_PROGRESS_CODE ||
    data?.error === ANALYSIS_IN_PROGRESS_CODE
  );
}

export function isVisionQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as VisionQuotaErrorLike;
  const status = Number(e.status || 0);
  if (status !== 429) return false;
  const data = e.data && typeof e.data === 'object' ? e.data : null;
  return (
    e.code === VISION_QUOTA_EXCEEDED_CODE ||
    data?.code === VISION_QUOTA_EXCEEDED_CODE ||
    data?.error === VISION_QUOTA_EXCEEDED_CODE
  );
}

export function getVisionQuotaExceededMessage(
  err: unknown,
  lang: string | null | undefined = 'ko'
): string {
  const e = err && typeof err === 'object' ? (err as VisionQuotaErrorLike) : null;
  const data = e?.data && typeof e.data === 'object' ? e.data : null;
  if (lang === 'en' && typeof data?.messageEn === 'string' && data.messageEn.trim()) {
    return data.messageEn.trim();
  }
  if (lang !== 'en' && typeof data?.message === 'string' && data.message.trim()) {
    return data.message.trim();
  }
  const isMonthly = data?.period === 'monthly';
  const rawLimit = Number(data?.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : isMonthly ? 300 : 15;
  const resetText = formatKstClock(data?.resetAtIso, lang);
  if (isMonthly) {
    return resetText
      ? tx(
          lang,
          `최근 30일에 옷 사진 자동 분석 ${limit}회를 모두 썼어요. ${resetText} 이후에 다시 할 수 있고, 지금은 직접 적어서 등록할 수 있어요.`,
          `You used all ${limit} automatic garment photo analyses in the last 30 days. You can try again after ${resetText}, or enter the details by hand now.`
        )
      : tx(
          lang,
          `최근 30일에 옷 사진 자동 분석 ${limit}회를 모두 썼어요. 지금은 직접 적어서 등록할 수 있어요.`,
          `You used all ${limit} automatic garment photo analyses in the last 30 days. You can enter the details by hand now.`
        );
  }
  return resetText
    ? tx(
        lang,
        `최근 24시간에 옷 사진 자동 분석 ${limit}회를 모두 썼어요. ${resetText} 이후에 다시 할 수 있고, 지금은 직접 적어서 등록할 수 있어요.`,
        `You used all ${limit} automatic garment photo analyses in the last 24 hours. You can try again after ${resetText}, or enter the details by hand now.`
      )
    : tx(
        lang,
        `최근 24시간에 옷 사진 자동 분석 ${limit}회를 모두 썼어요. 지금은 직접 적어서 등록할 수 있어요.`,
        `You used all ${limit} automatic garment photo analyses in the last 24 hours. You can enter the details by hand now.`
      );
}

export const VISION_IN_PROGRESS_RETRY_DELAY_MS = 8_000;
export const VISION_IN_PROGRESS_RETRY_LIMIT_MS = 120_000;

const VISION_HASH_SEEDS = [0x811c9dc5, 0x9e3779b1, 0x85ebca6b, 0xc2b2ae35] as const;
const VISION_HASH_PRIMES = [0x01000193, 0x27d4eb2d, 0x165667b1, 0x9e3779b9] as const;

function mixHash32(value: number): number {
  let h = value | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Builds a stable request id for a picture set; changes when any picture changes. */
export function buildVisionRequestId(input: {
  frontImage?: string | null;
  backImage?: string | null;
  tagImages?: readonly (string | null | undefined)[] | null;
}): string {
  const parts = [
    String(input?.frontImage ?? ''),
    String(input?.backImage ?? ''),
    ...(Array.isArray(input?.tagImages) ? input.tagImages.map((img) => String(img ?? '')) : []),
  ];
  const lanes = [
    VISION_HASH_SEEDS[0] >>> 0,
    VISION_HASH_SEEDS[1] >>> 0,
    VISION_HASH_SEEDS[2] >>> 0,
    VISION_HASH_SEEDS[3] >>> 0,
  ];
  let totalLen = 0;
  const feedCodeUnit = (code: number) => {
    for (let i = 0; i < 4; i += 1) {
      lanes[i] = Math.imul((lanes[i] ^ (code + i * 31)) >>> 0, VISION_HASH_PRIMES[i]) >>> 0;
    }
  };
  for (let p = 0; p < parts.length; p += 1) {
    const part = parts[p];
    totalLen += part.length;
    const header = `${p}:${part.length}|`;
    for (let j = 0; j < header.length; j += 1) feedCodeUnit(header.charCodeAt(j));
    for (let j = 0; j < part.length; j += 1) feedCodeUnit(part.charCodeAt(j));
  }
  const hex = lanes
    .map((lane, i) => mixHash32(lane ^ (totalLen + i)).toString(16).padStart(8, '0'))
    .join('');
  return `vg-${hex}-${totalLen.toString(36)}-${parts.length}`;
}

function createAbortError(): Error {
  const err = new Error('aborted') as Error & { name: string };
  err.name = 'AbortError';
  return err;
}

function waitWithAbort(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError());
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      cb();
    };
    const timer = setTimeout(() => finish(resolve), Math.max(0, delayMs));
    const onAbort = () => {
      clearTimeout(timer);
      finish(() => reject(createAbortError()));
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export interface VisionInProgressRetryOptions {
  signal?: AbortSignal;
  delayMs?: number;
  maxWaitMs?: number;
  nowFn?: () => number;
  waitFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  shouldStop?: () => boolean;
}

/** Retries 409 ANALYSIS_IN_PROGRESS every 8 s up to 120 s from the first 409. */
export async function runVisionAnalyzeWithInProgressRetry<T>(
  runAttempt: () => Promise<T>,
  options: VisionInProgressRetryOptions = {}
): Promise<T> {
  const {
    signal,
    delayMs = VISION_IN_PROGRESS_RETRY_DELAY_MS,
    maxWaitMs = VISION_IN_PROGRESS_RETRY_LIMIT_MS,
    nowFn = () => Date.now(),
    waitFn = waitWithAbort,
    shouldStop,
  } = options;

  let firstInProgressAt: number | null = null;
  while (true) {
    if (signal?.aborted || shouldStop?.()) {
      throw createAbortError();
    }
    try {
      return await runAttempt();
    } catch (err) {
      if (!isAnalysisInProgressError(err)) {
        throw err;
      }
      if (signal?.aborted || shouldStop?.()) {
        throw createAbortError();
      }
      const nowMs = nowFn();
      if (firstInProgressAt === null) {
        firstInProgressAt = nowMs;
      }
      if (nowMs + delayMs - firstInProgressAt >= maxWaitMs) {
        throw err;
      }
      await waitFn(delayMs, signal);
    }
  }
}

export function emitAiQuotaUpdated(quota?: VisionAllowanceQuota): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(AI_QUOTA_UPDATED_EVENT, { detail: quota }));
}

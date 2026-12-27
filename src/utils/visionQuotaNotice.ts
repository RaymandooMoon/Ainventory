import { tx } from './i18n.ts';

export const VISION_QUOTA_EXCEEDED_CODE = 'VISION_QUOTA_EXCEEDED';
export const ANALYSIS_IN_PROGRESS_CODE = 'ANALYSIS_IN_PROGRESS';
export const AI_QUOTA_UPDATED_EVENT = 'ainventory:ai-quota-updated';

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

function formatVisionResetClock(resetAtIso: unknown, lang: string | null | undefined): string {
  if (typeof resetAtIso !== 'string' || !resetAtIso.trim()) return '';
  const parsed = Date.parse(resetAtIso);
  if (!Number.isFinite(parsed)) return '';
  try {
    const locale = lang === 'en' ? 'en-US' : 'ko-KR';
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'Asia/Seoul',
      month: lang === 'en' ? 'short' : 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(parsed));
  } catch {
    return '';
  }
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
  const resetText = formatVisionResetClock(data?.resetAtIso, lang);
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

export function emitAiQuotaUpdated(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(AI_QUOTA_UPDATED_EVENT));
}

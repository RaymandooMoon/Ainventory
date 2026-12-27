import { tx } from './i18n.ts';

export interface VtonQuotaNoticeFields {
  readonly quotaCharged?: unknown;
  readonly quotaRefunded?: unknown;
  readonly quotaRefundSkippedReason?: unknown;
}

export interface VtonQuotaNoticePayload extends VtonQuotaNoticeFields {
  readonly data?: VtonQuotaNoticeFields | null;
  /** The connection ended before the server could say what became of the try. */
  readonly quotaUnknown?: unknown;
}

const DAILY_REFUND_LIMIT_EXCEEDED_REASON = 'daily_refund_limit_exceeded';

function extractQuotaNoticeFields(payload: unknown): {
  quotaRefunded: boolean;
  quotaRefundSkippedReason: string | null;
} | null {
  if (!payload || typeof payload !== 'object') return null;
  const direct = payload as VtonQuotaNoticePayload;
  const source =
    typeof direct.quotaRefunded === 'boolean' || direct.quotaCharged === false
      ? direct
      : direct.data &&
          typeof direct.data === 'object' &&
          (typeof direct.data.quotaRefunded === 'boolean' ||
            direct.data.quotaCharged === false)
        ? direct.data
        : null;
  if (!source || source.quotaCharged === false || typeof source.quotaRefunded !== 'boolean') {
    return null;
  }
  const skippedReason =
    typeof source.quotaRefundSkippedReason === 'string' &&
    source.quotaRefundSkippedReason.trim()
      ? source.quotaRefundSkippedReason.trim()
      : null;
  return {
    quotaRefunded: source.quotaRefunded,
    quotaRefundSkippedReason: skippedReason,
  };
}

/**
 * Picks boolean `quotaRefunded` and optional `quotaRefundSkippedReason` from a
 * server response or `ApiError`-like object without adding undefined properties.
 */
export function extractVtonQuotaFields(
  payload: unknown
): { quotaRefunded?: boolean; quotaRefundSkippedReason?: string } {
  const fields = extractQuotaNoticeFields(payload);
  if (!fields) return {};
  return fields.quotaRefundSkippedReason
    ? {
        quotaRefunded: fields.quotaRefunded,
        quotaRefundSkippedReason: fields.quotaRefundSkippedReason,
      }
    : { quotaRefunded: fields.quotaRefunded };
}

/**
 * What a failed request tells about the try. Without an answer from the server (a timeout or a
 * broken connection) nobody knows here whether it was counted, and the member is told so.
 */
export function vtonQuotaFieldsOfFailure(
  err: unknown
): { quotaRefunded?: boolean; quotaRefundSkippedReason?: string; quotaUnknown?: true } {
  const fields = extractVtonQuotaFields(err);
  if (fields.quotaRefunded !== undefined) return fields;
  const e = err as {
    status?: number;
    name?: string;
    isTimeout?: boolean;
    isBackendUnavailable?: boolean;
    data?: unknown;
  } | null;
  // A gateway answers 502 to 504 in place of the server; the server itself always sends JSON.
  const gatewayAnswer = Number(e?.status) >= 502 && Number(e?.status) <= 504 && !e?.data;
  const cutOff =
    Boolean(e?.isTimeout) ||
    e?.name === 'AbortError' ||
    e?.name === 'TypeError' ||
    gatewayAnswer ||
    (e?.status === 0 && !e.isBackendUnavailable);
  return cutOff ? { quotaUnknown: true } : {};
}

/**
 * Builds a short notice explaining whether a failed fitting try counted against
 * the member's quota. Returns '' when `quotaRefunded` is absent.
 */
export function vtonQuotaNotice(
  payload: unknown,
  lang: string | null | undefined = 'ko'
): string {
  const fields = extractQuotaNoticeFields(payload);
  if (!fields) {
    return (payload as VtonQuotaNoticePayload | null)?.quotaUnknown === true
      ? tx(
          lang,
          '응답을 받지 못해 횟수에 포함됐는지 알 수 없어요. 남은 횟수를 확인해 주세요.',
          'No answer came back, so it is not known whether this try was counted. Please check the tries you have left.'
        )
      : '';
  }
  if (fields.quotaRefunded) {
    return tx(lang, '이번 시도는 횟수에서 빼지 않았어요.', 'This try was not counted.');
  }
  if (fields.quotaRefundSkippedReason === DAILY_REFUND_LIMIT_EXCEEDED_REASON) {
    return tx(
      lang,
      '최근 24시간 돌려드릴 수 있는 횟수를 다 써서 이번 시도는 횟수에 포함됐어요.',
      'The limit for returned tries in the last 24 hours is used up, so this try was counted.'
    );
  }
  return tx(lang, '이번 시도는 횟수에 포함됐어요.', 'This try was counted.');
}

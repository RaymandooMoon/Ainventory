/** Pure policy guards for `/dev` executive brain polling. */

const NON_RETRYABLE_BRAIN_CODES = new Set([
  'OFFICE_PLATFORM_KEYS_NOT_CONFIGURED',
  'GEMINI_API_KEY_MISSING',
]);

/**
 * Stop automatic background `/think` polling when the server write bridge is
 * intentionally fail-closed or requires operator credentials. Transient rate
 * limits (429) or upstream hiccups (502/500) stay retryable.
 */
export function shouldDisableAutoBrainPolling(status: number, code?: string): boolean {
  if (status === 401 || status === 403) return true;
  if (status === 503 && typeof code === 'string' && NON_RETRYABLE_BRAIN_CODES.has(code)) {
    return true;
  }
  return false;
}

export interface RequestOwnerToken {
  readonly gen: number;
  readonly seq: number;
}

export interface KeyedRequestOwnerToken extends RequestOwnerToken {
  readonly key: string;
}

/** Captures tenant generation and advances a single-flight sequence counter. */
export function startSingleFlightRequest(
  gen: number,
  seqRef: { current: number },
): RequestOwnerToken {
  seqRef.current += 1;
  return { gen, seq: seqRef.current };
}

export function isCurrentSingleFlightRequest(
  token: RequestOwnerToken,
  currentGen: number,
  currentSeq: number,
): boolean {
  return token.gen === currentGen && token.seq === currentSeq;
}

/** Captures tenant generation and advances a per-key sequence counter. */
export function startKeyedRequest(
  gen: number,
  key: string,
  seqByKey: Record<string, number>,
): KeyedRequestOwnerToken {
  const seq = (seqByKey[key] ?? 0) + 1;
  seqByKey[key] = seq;
  return { gen, key, seq };
}

export function isCurrentKeyedRequest(
  token: KeyedRequestOwnerToken,
  currentGen: number,
  seqByKey: Readonly<Record<string, number>>,
): boolean {
  return token.gen === currentGen && seqByKey[token.key] === token.seq;
}

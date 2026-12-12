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

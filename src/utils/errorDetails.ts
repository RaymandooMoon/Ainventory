/**
 * Safe readers for `catch (err)` values, which are `unknown` under strict TypeScript.
 */

/** The `message` of an Error-like value, or undefined. */
export function errorMessageOf(err: unknown): string | undefined {
  if (err && typeof err === 'object' && 'message' in err) {
    const { message } = err as { message?: unknown };
    return typeof message === 'string' ? message : undefined;
  }
  return undefined;
}

/** The `data` payload an ApiError carries (server error body), or undefined. */
export function errorDataOf(err: unknown): Record<string, unknown> | undefined {
  if (err && typeof err === 'object' && 'data' in err) {
    const { data } = err as { data?: unknown };
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : undefined;
  }
  return undefined;
}

/**
 * sdk/partner-vton/index.mjs
 * ---------------------------------------------------------------------------
 * Minimal zero-dependency fetch client for the iNVTRY Brand VTON Partner API (Sandbox).
 */

const DEFAULT_TIMEOUT_MS = 30_000;
const PARTNER_API_SUFFIX = '/api/partner/v1';

/**
 * Error thrown on non-2xx responses from the iNVTRY Partner VTON API.
 * Never includes the partner API key in messages or properties.
 */
export class PartnerVtonError extends Error {
  /**
   * @param {string} message
   * @param {{ status: number; code?: string | null; requestId?: string | null; retryAfterSec?: number | null }} meta
   */
  constructor(message, { status, code = null, requestId = null, retryAfterSec = null }) {
    super(message);
    this.name = 'PartnerVtonError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfterSec = retryAfterSec;
  }
}

function normalizePartnerApiRoot(baseUrl) {
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
    throw new TypeError('baseUrl must be a non-empty http(s) URL');
  }
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new TypeError('baseUrl must be a valid URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new TypeError('baseUrl must use http: or https:');
  }
  return trimmed.endsWith(PARTNER_API_SUFFIX) ? trimmed : `${trimmed}${PARTNER_API_SUFFIX}`;
}

/**
 * Creates a zero-dependency fetch client for the iNVTRY Partner VTON Sandbox API.
 *
 * @param {{
 *   baseUrl: string;
 *   apiKey: string;
 *   fetchImpl?: typeof fetch;
 *   timeoutMs?: number;
 * }} config
 */
export function createPartnerVtonClient(config) {
  const apiRoot = normalizePartnerApiRoot(config?.baseUrl);
  const bearerKey = typeof config?.apiKey === 'string' ? config.apiKey.trim() : '';
  if (!bearerKey) {
    throw new TypeError('apiKey must be a non-empty string');
  }
  const fetchFn = typeof config?.fetchImpl === 'function' ? config.fetchImpl : globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new TypeError('No fetch implementation available');
  }
  const timeoutMs =
    Number.isFinite(Number(config?.timeoutMs)) && Number(config?.timeoutMs) > 0
      ? Number(config.timeoutMs)
      : DEFAULT_TIMEOUT_MS;

  /**
   * @param {'GET' | 'POST'} method
   * @param {string} endpointPath
   * @param {unknown} [body]
   */
  async function requestJson(method, endpointPath, body) {
    /** @type {Record<string, string>} */
    const headers = {
      Accept: 'application/json',
      Authorization: `Bearer ${bearerKey}`,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const resp = await fetchFn(`${apiRoot}${endpointPath}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
    });

    const parsedBody = await resp.json().catch(() => null);
    if (!resp.ok) {
      const code = parsedBody && typeof parsedBody.error === 'string' ? parsedBody.error : null;
      const requestId =
        (parsedBody && typeof parsedBody.requestId === 'string' ? parsedBody.requestId : null) ||
        resp.headers?.get?.('x-request-id') ||
        null;
      const retryAfterRaw = resp.headers?.get?.('retry-after');
      const retryAfterNum = retryAfterRaw ? Number(retryAfterRaw) : Number.NaN;
      const retryAfterSec = Number.isFinite(retryAfterNum) ? retryAfterNum : null;
      throw new PartnerVtonError(
        `Partner VTON API request failed with HTTP ${resp.status}${code ? ` (${code})` : ''}`,
        { status: resp.status, code, requestId, retryAfterSec }
      );
    }
    return parsedBody;
  }

  return Object.freeze({
    /** Lists available sandbox sample mannequins (never includes member photos). */
    listMannequins() {
      return requestJson('GET', '/sandbox/mannequins');
    },

    /**
     * Runs a sandbox try-on request against a fixed sample mannequin.
     * @param {{
     *   mannequinId: string;
     *   garment: {
     *     category: string;
     *     imageUrl?: string;
     *     base64?: string;
     *     brand?: string;
     *     sku?: string;
     *   };
     * }} params
     */
    tryOn({ mannequinId, garment }) {
      return requestJson('POST', '/sandbox/tryon', { mannequinId, garment });
    },

    /** Fetches current month usage counters and limits for this partner key. */
    usage() {
      return requestJson('GET', '/usage');
    },
  });
}

export class PartnerVtonClient {
  /**
   * @param {{
   *   baseUrl: string;
   *   apiKey: string;
   *   fetchImpl?: typeof fetch;
   *   timeoutMs?: number;
   * }} config
   */
  constructor(config) {
    const inner = createPartnerVtonClient(config);
    this.listMannequins = inner.listMannequins;
    this.tryOn = inner.tryOn;
    this.usage = inner.usage;
  }
}

export default createPartnerVtonClient;

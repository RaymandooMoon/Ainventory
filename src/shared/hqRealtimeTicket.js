/**
 * Spatial AI HQ realtime handshake, shared by the Express server and the
 * Cloudflare Worker (workers/hq-realtime). Web Crypto only, so it runs in both.
 *
 * - WebSocket ticket: base64url(JSON claims) + "." + base64url(HMAC-SHA256).
 *   It lives 60 seconds, is single use (the room remembers its jti) and is sent
 *   as a Sec-WebSocket-Protocol value, never in the URL (masterplan G5).
 * - Server → room calls: HMAC over "hq.<scope>.v1:timestamp.workspaceId.body",
 *   5 minute skew. Scopes ("event", "revoke") and tickets ("hq.ticket.v1:")
 *   carry distinct prefixes so one signature can never stand in for another.
 */

export const HQ_REALTIME_TICKET_TTL_MS = 60_000;
export const HQ_REALTIME_EVENT_SKEW_MS = 5 * 60_000;
export const HQ_REALTIME_MIN_KEY_LENGTH = 32;
export const HQ_REALTIME_PROTOCOL = 'hq.v1';
export const HQ_REALTIME_TICKET_PREFIX = 'ticket.';
export const HQ_REALTIME_BUFFER_SIZE = 200;
export const HQ_REALTIME_RATE_PER_MIN = 120;
export const HQ_REALTIME_EVENT_MAX_BYTES = 4096;
export const HQ_REALTIME_EVENT_TYPES = Object.freeze([
  'agent.created',
  'agent.status',
  'appearance.proposed',
  'appearance.accepted',
  'approval.created',
  'approval.decided',
  'usage.updated',
  // /dev office (office-platform tenants), rooms `officeview2_<tenantId>` and `officeprivate_<tenantId>`; see server/officeRealtimeBridge.js
  'office.event',
  'office.approval',
  'office.command',
  'office.integration',
  'office.activity',
  'office.worker',
  'office.nudge',
]);

const MAX_TICKET_LENGTH = 2048;
const ROLES = new Set(['owner', 'admin', 'member', 'viewer']);
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** @param {unknown} tag @returns {tag is string} */
export function isHqSessionTag(tag) {
  return typeof tag === 'string' && /^[a-f0-9]{32}$/.test(tag);
}

/** @param {unknown} key */
export function isHqRealtimeKeyUsable(key) {
  return typeof key === 'string' && key.length >= HQ_REALTIME_MIN_KEY_LENGTH;
}

/** @param {Uint8Array} bytes */
function toBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** @param {string} text */
function fromBase64Url(text) {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  try {
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** @param {string} key */
function importKey(key) {
  return crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

const TICKET_DOMAIN = 'hq.ticket.v1:';
export const HQ_REALTIME_SIGNED_SCOPES = Object.freeze(['event', 'revoke']);

/** @param {string} key @param {string} message */
async function hmac(key, message) {
  const signature = await crypto.subtle.sign('HMAC', await importKey(key), encoder.encode(message));
  return toBase64Url(new Uint8Array(signature));
}

/** Constant-time check through crypto.subtle.verify. @param {string} key @param {string} message @param {string} signature */
async function hmacMatches(key, message, signature) {
  const bytes = fromBase64Url(signature);
  if (!bytes) return false;
  return crypto.subtle.verify('HMAC', await importKey(key), bytes, encoder.encode(message));
}

function randomJti() {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
}

/**
 * @param {string} key
 * @param {{ workspaceId: string, userId: string, role: string, sessionTag?: string }} subject
 * @param {number} [now]
 */
export async function signHqRealtimeTicket(key, subject, now = Date.now()) {
  if (!isHqRealtimeKeyUsable(key)) throw new Error('HQ_REALTIME_KEY_UNUSABLE');
  const claims = { v: 1, ws: subject.workspaceId, sub: subject.userId, role: subject.role, jti: randomJti(), exp: now + HQ_REALTIME_TICKET_TTL_MS };
  if (subject.sessionTag !== undefined) {
    if (!isHqSessionTag(subject.sessionTag)) throw new Error('HQ_SESSION_TAG_INVALID');
    claims.sessionTag = subject.sessionTag;
  }
  const body = toBase64Url(encoder.encode(JSON.stringify(claims)));
  return `${body}.${await hmac(key, TICKET_DOMAIN + body)}`;
}

/** @param {unknown} raw */
function readClaims(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const c = /** @type {Record<string, unknown>} */ (raw);
  const valid =
    c.v === 1 &&
    typeof c.ws === 'string' && c.ws.length > 0 && c.ws.length <= 128 &&
    typeof c.sub === 'string' && c.sub.length > 0 && c.sub.length <= 128 &&
    typeof c.role === 'string' && ROLES.has(c.role) &&
    typeof c.jti === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(c.jti) &&
    typeof c.exp === 'number' && Number.isFinite(c.exp);
  if (!valid || (c.sessionTag !== undefined && !isHqSessionTag(c.sessionTag))) return null;
  return {
    workspaceId: /** @type {string} */ (c.ws),
    userId: /** @type {string} */ (c.sub),
    role: /** @type {string} */ (c.role),
    jti: /** @type {string} */ (c.jti),
    exp: /** @type {number} */ (c.exp),
    ...(c.sessionTag !== undefined ? { sessionTag: c.sessionTag } : {}),
  };
}

/**
 * @param {string} key
 * @param {string} ticket
 * @param {number} [now]
 * @returns {Promise<{ ok: true, claims: { workspaceId: string, userId: string, role: string, sessionTag?: string, jti: string, exp: number }, reason?: undefined } | { ok: false, reason: string, claims?: undefined }>}
 */
export async function verifyHqRealtimeTicket(key, ticket, now = Date.now()) {
  if (!isHqRealtimeKeyUsable(key)) return { ok: false, reason: 'TICKET_KEY_UNUSABLE' };
  if (typeof ticket !== 'string' || ticket.length > MAX_TICKET_LENGTH) return { ok: false, reason: 'TICKET_MALFORMED' };
  const parts = ticket.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: 'TICKET_MALFORMED' };
  if (!(await hmacMatches(key, TICKET_DOMAIN + parts[0], parts[1]))) return { ok: false, reason: 'TICKET_BAD_SIGNATURE' };
  const bytes = fromBase64Url(parts[0]);
  let claims = null;
  try {
    claims = bytes ? readClaims(JSON.parse(decoder.decode(bytes))) : null;
  } catch {
    claims = null;
  }
  if (!claims) return { ok: false, reason: 'TICKET_MALFORMED' };
  if (claims.exp <= now) return { ok: false, reason: 'TICKET_EXPIRED' };
  if (claims.exp - now > HQ_REALTIME_TICKET_TTL_MS) return { ok: false, reason: 'TICKET_LIFETIME_TOO_LONG' };
  return { ok: true, claims };
}

/** @param {{ timestamp: number, workspaceId: string, body: string, scope?: string }} input */
function signedMessage({ timestamp, workspaceId, body, scope = 'event' }) {
  if (!HQ_REALTIME_SIGNED_SCOPES.includes(scope)) throw new Error('HQ_REALTIME_SCOPE_UNKNOWN');
  return `hq.${scope}.v1:${timestamp}.${workspaceId}.${body}`;
}

/** @param {number} timestamp @param {number} now */
export function isHqRealtimeTimestampFresh(timestamp, now = Date.now()) {
  return Number.isFinite(timestamp) && Math.abs(now - timestamp) <= HQ_REALTIME_EVENT_SKEW_MS;
}

/** @param {string} key @param {{ timestamp: number, workspaceId: string, body: string, scope?: string }} input */
export async function signHqRealtimeEvent(key, input) {
  if (!isHqRealtimeKeyUsable(key)) throw new Error('HQ_REALTIME_KEY_UNUSABLE');
  return hmac(key, signedMessage(input));
}

/**
 * @param {string} key
 * @param {{ timestamp: number, workspaceId: string, body: string, signature: string, scope?: string }} input
 * @param {number} [now]
 */
export async function verifyHqRealtimeEvent(key, input, now = Date.now()) {
  if (!isHqRealtimeKeyUsable(key)) return 'EVENT_KEY_UNUSABLE';
  if (!isHqRealtimeTimestampFresh(input.timestamp, now)) return 'EVENT_STALE';
  if (typeof input.signature !== 'string') return 'EVENT_BAD_SIGNATURE';
  return (await hmacMatches(key, signedMessage(input), input.signature)) ? 'OK' : 'EVENT_BAD_SIGNATURE';
}

/**
 * @param {unknown} raw
 * @returns {{ ok: true, event: { id: string, type: string, at: string, data: Record<string, unknown> } } | { ok: false, reason: string }}
 */
export function normalizeHqRealtimeEvent(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'EVENT_INVALID' };
  const e = /** @type {Record<string, unknown>} */ (raw);
  if (typeof e.id !== 'string' || !/^[A-Za-z0-9_:-]{1,64}$/.test(e.id)) return { ok: false, reason: 'EVENT_INVALID_ID' };
  if (typeof e.type !== 'string' || !HQ_REALTIME_EVENT_TYPES.includes(e.type)) return { ok: false, reason: 'EVENT_UNKNOWN_TYPE' };
  if (!e.data || typeof e.data !== 'object' || Array.isArray(e.data)) return { ok: false, reason: 'EVENT_INVALID_DATA' };
  if (encoder.encode(JSON.stringify(e.data)).length > HQ_REALTIME_EVENT_MAX_BYTES) return { ok: false, reason: 'EVENT_TOO_LARGE' };
  const at = typeof e.at === 'string' && !Number.isNaN(Date.parse(e.at)) ? e.at : new Date().toISOString();
  return { ok: true, event: { id: e.id, type: e.type, at, data: /** @type {Record<string, unknown>} */ (e.data) } };
}

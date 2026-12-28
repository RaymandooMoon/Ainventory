/**
 * hq-realtime worker router.
 *   GET  /health
 *   GET  /ws                                   WebSocket; ticket in Sec-WebSocket-Protocol "ticket.<t>"
 *   POST /internal/workspaces/:id/events       server → room event, HMAC-signed (x-hq-timestamp, x-hq-signature)
 *   POST /internal/workspaces/:id/revoke       server → room, closes a removed user's sockets (scope "revoke")
 * Everything is verified here before a WorkspaceRoom is touched. Browser origins
 * must be listed in HQ_REALTIME_ALLOWED_ORIGINS (fails closed when empty).
 */
import {
  HQ_REALTIME_PROTOCOL,
  HQ_REALTIME_TICKET_PREFIX,
  isHqRealtimeKeyUsable,
  isHqSessionTag,
  isHqRealtimeTimestampFresh,
  normalizeHqRealtimeEvent,
  verifyHqRealtimeEvent,
  verifyHqRealtimeTicket,
} from '../../../src/shared/hqRealtimeTicket.js';

const MAX_EVENT_BODY_BYTES = 8192;
const INTERNAL_PATH = /^\/internal\/workspaces\/([A-Za-z0-9_-]{1,128})\/(events|revoke)$/;

/** @param {unknown} body @param {number} [status] */
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** @param {Request} request */
function readTicketProtocol(request) {
  const offered = (request.headers.get('sec-websocket-protocol') || '').split(',').map((p) => p.trim());
  if (!offered.includes(HQ_REALTIME_PROTOCOL)) return null;
  const entry = offered.find((p) => p.startsWith(HQ_REALTIME_TICKET_PREFIX));
  return entry ? entry.slice(HQ_REALTIME_TICKET_PREFIX.length) : null;
}

/** @param {Request} request @param {Record<string, any>} env */
function originAllowed(request, env) {
  const allowed = String(env.HQ_REALTIME_ALLOWED_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean);
  return allowed.length > 0 && allowed.includes(request.headers.get('origin') || '');
}

/** @param {Record<string, any>} env @param {string} workspaceId */
const roomFor = (env, workspaceId) => env.WORKSPACE_ROOM.get(env.WORKSPACE_ROOM.idFromName(workspaceId));

/** @param {Request} request @param {Record<string, any>} env */
async function handleSocket(request, env) {
  if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return json({ error: 'UPGRADE_REQUIRED' }, 426);
  if (!originAllowed(request, env)) return json({ error: 'ORIGIN_NOT_ALLOWED' }, 403);
  const ticket = readTicketProtocol(request);
  if (!ticket) return json({ error: 'TICKET_MISSING' }, 401);
  const verdict = await verifyHqRealtimeTicket(env.HQ_DO_INTERNAL_SIGNING_KEY, ticket);
  if (!verdict.ok) return json({ error: verdict.reason }, 401);
  const after = new URL(request.url).searchParams.get('after') || '0';
  return roomFor(env, verdict.claims.workspaceId).fetch(
    new Request(`https://room/connect?after=${encodeURIComponent(after)}`, {
      headers: { upgrade: 'websocket', 'x-hq-claims': JSON.stringify(verdict.claims) },
    }),
  );
}

/**
 * Reads a signed internal body. Headers and size are checked before the body is
 * read, so unauthenticated callers cannot make the worker buffer large uploads.
 * @param {Request} request @param {Record<string, any>} env @param {string} workspaceId @param {'event' | 'revoke'} scope
 */
async function readSignedBody(request, env, workspaceId, scope) {
  const timestamp = Number(request.headers.get('x-hq-timestamp'));
  const signature = request.headers.get('x-hq-signature') || '';
  if (!signature || !isHqRealtimeTimestampFresh(timestamp)) return { error: json({ error: 'EVENT_STALE' }, 401) };
  const declared = Number(request.headers.get('content-length'));
  if (!Number.isFinite(declared) || declared <= 0) return { error: json({ error: 'LENGTH_REQUIRED' }, 411) };
  if (declared > MAX_EVENT_BODY_BYTES) return { error: json({ error: 'EVENT_TOO_LARGE' }, 413) };
  const body = await request.text();
  if (body.length > MAX_EVENT_BODY_BYTES) return { error: json({ error: 'EVENT_TOO_LARGE' }, 413) };
  const verdict = await verifyHqRealtimeEvent(env.HQ_DO_INTERNAL_SIGNING_KEY, { timestamp, workspaceId, body, signature, scope });
  if (verdict !== 'OK') return { error: json({ error: verdict }, 401) };
  try {
    return { value: JSON.parse(body) };
  } catch {
    return { error: json({ error: 'EVENT_INVALID' }, 400) };
  }
}

/** @param {Request} request @param {Record<string, any>} env @param {string} workspaceId */
async function handleEvent(request, env, workspaceId) {
  const read = await readSignedBody(request, env, workspaceId, 'event');
  if (read.error) return read.error;
  const normalized = normalizeHqRealtimeEvent(read.value);
  if (!normalized.ok) return json({ error: normalized.reason }, 400);
  return roomFor(env, workspaceId).fetch(
    new Request('https://room/publish', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(normalized.event) }),
  );
}

/** @param {Request} request @param {Record<string, any>} env @param {string} workspaceId */
async function handleRevoke(request, env, workspaceId) {
  const read = await readSignedBody(request, env, workspaceId, 'revoke');
  if (read.error) return read.error;
  if (read.value?.closeRoom === true) return roomFor(env, workspaceId).fetch(new Request('https://room/close', { method: 'POST' }));
  const { sessionUserId, sessionTag } = read.value ?? {};
  if ((sessionUserId !== undefined || sessionTag !== undefined) && !isHqSessionTag(sessionTag)) {
    return json({ error: 'REVOKE_INVALID' }, 400);
  }
  const userId = sessionUserId === undefined ? read.value?.userId : sessionUserId;
  if (typeof userId !== 'string' || !/^[A-Za-z0-9_:-]{1,128}$/.test(userId)) return json({ error: 'REVOKE_INVALID' }, 400);
  return roomFor(env, workspaceId).fetch(
    new Request('https://room/revoke', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId, sessionTag }) }),
  );
}

/** @param {Request} request @param {Record<string, any>} env */
export async function handleRealtimeRequest(request, env) {
  const { pathname } = new URL(request.url);
  // Health says whether the signing key is set, so a missing secret shows up before any socket is refused.
  if (pathname === '/health') return json({ ok: true, configured: isHqRealtimeKeyUsable(env.HQ_DO_INTERNAL_SIGNING_KEY) });
  if (!isHqRealtimeKeyUsable(env.HQ_DO_INTERNAL_SIGNING_KEY)) return json({ error: 'HQ_REALTIME_UNCONFIGURED' }, 503);
  if (pathname === '/ws' && request.method === 'GET') return handleSocket(request, env);
  const match = INTERNAL_PATH.exec(pathname);
  if (match && request.method === 'POST') {
    return match[2] === 'events' ? handleEvent(request, env, match[1]) : handleRevoke(request, env, match[1]);
  }
  return json({ error: 'NOT_FOUND' }, 404);
}

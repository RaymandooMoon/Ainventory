/**
 * Workstream B, server side: one-time WebSocket tickets and signed event
 * publishing to the hq-realtime worker (workers/hq-realtime).
 *
 * Off unless HQ_DO_INTERNAL_SIGNING_KEY (32+ chars) and HQ_REALTIME_ORIGIN
 * (https, or http on a non-production runtime) are both set. When off, the
 * ticket route answers 200 { realtime: false, fallback: 'poll' } (not an
 * error: the app polls instead) and publishing is a no-op.
 */
import { randomUUID } from 'node:crypto';
import {
  HQ_REALTIME_EVENT_TYPES,
  HQ_REALTIME_PROTOCOL,
  HQ_REALTIME_TICKET_PREFIX,
  isHqRealtimeKeyUsable,
  signHqRealtimeEvent,
  signHqRealtimeTicket,
} from '../../src/shared/hqRealtimeTicket.js';
import { isProductionRuntime } from '../authenticity/partnerRegistry.js';
import { hqSessionCookieName } from './hqConfig.js';
import { asyncRoute, loadWorkspace, readCookie } from './hqHttp.js';
import { hqSessionTag } from './hqUserStore.js';

const PUBLISH_TIMEOUT_MS = 3000;

/** @param {Record<string, string | undefined>} env */
export function resolveHqRealtimeConfig(env) {
  const key = env.HQ_DO_INTERNAL_SIGNING_KEY;
  if (!isHqRealtimeKeyUsable(key)) return null;
  let origin;
  try {
    origin = new URL(String(env.HQ_REALTIME_ORIGIN || ''));
  } catch {
    return null;
  }
  const secure = origin.protocol === 'https:';
  if (!secure && !(origin.protocol === 'http:' && !isProductionRuntime(env))) return null;
  return {
    key: /** @type {string} */ (key),
    httpOrigin: origin.origin,
    socketUrl: `${secure ? 'wss' : 'ws'}://${origin.host}/ws`,
  };
}

export function registerHqRealtimeRoutes(router, { db, env }) {
  router.post('/workspaces/:workspaceId/ws-ticket', asyncRoute(async (req, res) => {
    const config = resolveHqRealtimeConfig(env);
    const ws = await loadWorkspace(db, req);
    res.set('Cache-Control', 'no-store');
    if (!config) return res.json({ ok: true, realtime: false, reason: 'HQ_REALTIME_DISABLED', fallback: 'poll' });
    const sessionTag = hqSessionTag(readCookie(req, hqSessionCookieName(env)));
    const ticket = await signHqRealtimeTicket(config.key, { workspaceId: ws.id, userId: req.hqUser.id, role: ws.role, sessionTag });
    res.status(201).json({
      ok: true,
      realtime: true,
      ticket,
      url: config.socketUrl,
      protocols: [HQ_REALTIME_PROTOCOL, `${HQ_REALTIME_TICKET_PREFIX}${ticket}`],
      expiresInSeconds: 60,
    });
  }));
}

/**
 * Signed POST to the worker. Never follows redirects, so a misconfigured origin
 * cannot forward the signed body elsewhere. Never throws.
 */
async function postSigned(config, { workspaceId, scope, body, fetchImpl, logger, label }) {
  try {
    const timestamp = Date.now();
    const signature = await signHqRealtimeEvent(config.key, { timestamp, workspaceId, body, scope });
    const path = scope === 'revoke' ? 'revoke' : 'events';
    const res = await fetchImpl(`${config.httpOrigin}/internal/workspaces/${encodeURIComponent(workspaceId)}/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hq-timestamp': String(timestamp), 'x-hq-signature': signature },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      if (label === 'session-revoke' && res.status !== 400) logger.warn('[hq-realtime] session revoke failed', res.status);
    }
    return res.ok;
  } catch {
    logger.warn('[hq-realtime] call failed', label);
    return false;
  }
}

/**
 * Returns publish(workspaceId, type, data) → Promise<boolean>, with
 * publish.revokeUser(workspaceId, userId). Best effort: the database stays the
 * source of truth and nothing here throws.
 * @param {{ env: Record<string, string | undefined>, fetchImpl?: typeof fetch, logger?: { warn: (...a: unknown[]) => void } }} options
 */
export function createHqRealtimePublisher({ env, fetchImpl = fetch, logger = console }) {
  async function publish(workspaceId, type, data) {
    const config = resolveHqRealtimeConfig(env);
    if (!config || !HQ_REALTIME_EVENT_TYPES.includes(type)) return false;
    const body = JSON.stringify({ id: randomUUID(), type, at: new Date().toISOString(), data });
    return postSigned(config, { workspaceId, scope: 'event', body, fetchImpl, logger, label: type });
  }
  publish.revokeUser = async function revokeUser(workspaceId, userId) {
    const config = resolveHqRealtimeConfig(env);
    if (!config) return false;
    return postSigned(config, { workspaceId, scope: 'revoke', body: JSON.stringify({ userId }), fetchImpl, logger, label: 'revoke' });
  };
  publish.isOn = () => resolveHqRealtimeConfig(env) !== null;
  /**
   * The workspace is gone: every socket closes and the kept events go. True only when the room itself is closed.
   * A worker without this call still closes the owner's sockets, when the owner is given.
   */
  publish.closeRoom = async function closeRoom(workspaceId, ownerId = '') {
    const config = resolveHqRealtimeConfig(env);
    if (!config) return false;
    const closed = await postSigned(config, { workspaceId, scope: 'revoke', body: JSON.stringify({ closeRoom: true }), fetchImpl, logger, label: 'close-room' });
    if (!closed && ownerId) await publish.revokeUser(workspaceId, ownerId);
    return closed;
  };
  publish.revokeSession = async function revokeSession(workspaceId, userId, sessionTag) {
    const config = resolveHqRealtimeConfig(env);
    if (!config) return false;
    // Old workers require userId and reject this body before touching any socket.
    const body = JSON.stringify({ sessionUserId: userId, sessionTag });
    return postSigned(config, { workspaceId, scope: 'revoke', body, fetchImpl, logger, label: 'session-revoke' });
  };
  return publish;
}

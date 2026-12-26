/**
 * /dev office realtime on the same Durable Object layer as Mooncrew
 * (workers/hq-realtime). Two rooms per office tenant: `officeview2_<tenantId>` for
 * view-only readers and `officeprivate_<tenantId>` for readers of private rooms.
 * The former `office_<tenantId>` room replays up to 200 old events in full, so nothing
 * issues tickets for it or publishes to it any more.
 *
 * - publish(): every office SSE broadcast is also signed and sent to the room,
 *   so every Cloud Run instance and every open tab sees it (the in-memory SSE
 *   only reaches tabs connected to the same instance).
 * - issueTicket(): a 60-second single-use viewer ticket for the room, for a
 *   caller that already passed the office read check.
 *
 * Off unless HQ_DO_INTERNAL_SIGNING_KEY and HQ_REALTIME_ORIGIN are set (see
 * server/hq/hqRealtime.js). Off means publish() is a no-op and issueTicket()
 * returns null; the office keeps working on its SSE stream. Nothing here throws.
 */
import { signHqRealtimeTicket, HQ_REALTIME_PROTOCOL, HQ_REALTIME_TICKET_PREFIX } from '../src/shared/hqRealtimeTicket.js';
import { createHqRealtimePublisher, resolveHqRealtimeConfig } from './hq/hqRealtime.js';

/** Office SSE event name → room event type. Anything else is sent as a content-free nudge. */
export const OFFICE_SSE_TO_REALTIME = Object.freeze({
  office_event: 'office.event',
  approval_update: 'office.approval',
  command_update: 'office.command',
  integration_update: 'office.integration',
  activity_log: 'office.activity',
  worker_status: 'office.worker',
});

/** The room keeps events up to 4 KB; a bigger payload becomes a nudge and the page re-reads /state. */
export const OFFICE_REALTIME_MAX_DATA_BYTES = 3500;
const TENANT_RE = /^[a-z0-9][a-z0-9_-]{1,47}$/;
const encoder = new TextEncoder();

/** Room for view-only readers. Change the number whenever older events must not be replayed. */
export function officeRoomId(tenantId) {
  return `officeview2_${tenantId}`;
}

/** Room for readers who may see private rooms. It gets every event in full. */
export function officePrivateRoomId(tenantId) {
  return `officeprivate_${tenantId}`;
}

/**
 * Pure mapping from an SSE broadcast to the room event. Returns null for an invalid tenant.
 * @returns {{ roomId: string, type: string, data: Record<string, unknown> } | null}
 */
export function toOfficeRealtimeEvent(tenantId, sseName, payload) {
  if (!TENANT_RE.test(String(tenantId || ''))) return null;
  const roomId = officeRoomId(tenantId);
  const type = OFFICE_SSE_TO_REALTIME[sseName];
  const isObject = payload && typeof payload === 'object' && !Array.isArray(payload);
  if (!type || !isObject) return { roomId, type: 'office.nudge', data: { kind: String(sseName).slice(0, 48) } };
  if (encoder.encode(JSON.stringify(payload)).length > OFFICE_REALTIME_MAX_DATA_BYTES) {
    return { roomId, type: 'office.nudge', data: { kind: String(sseName).slice(0, 48), tooLarge: true } };
  }
  return { roomId, type, data: payload };
}

/**
 * @param {{ env: Record<string, string | undefined>, fetchImpl?: typeof fetch, logger?: { warn: (...a: unknown[]) => void }, publisher?: (workspaceId: string, type: string, data: object) => Promise<boolean> }} options
 */
export function createOfficeRealtimeBridge({ env, fetchImpl, logger, publisher } = { env: process.env }) {
  const send = publisher || createHqRealtimePublisher({ env, ...(fetchImpl ? { fetchImpl } : {}), ...(logger ? { logger } : {}) });
  return {
    isConfigured: () => resolveHqRealtimeConfig(env) !== null,
    /** `viewerPayload` is what the view-only room gets; null sends it nothing. */
    async publish(tenantId, sseName, payload, viewerPayload = payload) {
      if (!resolveHqRealtimeConfig(env)) return false;
      const full = toOfficeRealtimeEvent(tenantId, sseName, payload);
      if (!full) return false;
      const events = [{ ...full, roomId: officePrivateRoomId(tenantId) }];
      const forViewers = viewerPayload === null ? null : toOfficeRealtimeEvent(tenantId, sseName, viewerPayload);
      if (forViewers) events.unshift(forViewers);
      try {
        const sent = await Promise.all(events.map((event) => send(event.roomId, event.type, event.data)));
        return sent.every(Boolean);
      } catch {
        return false;
      }
    },
    /** @returns {Promise<null | { ticket: string, url: string, protocols: string[], expiresInSeconds: number }>} */
    async issueTicket(tenantId, { readerId = 'office-reader', seesPrivate = false } = {}) {
      const config = resolveHqRealtimeConfig(env);
      if (!config || !TENANT_RE.test(String(tenantId || ''))) return null;
      const ticket = await signHqRealtimeTicket(config.key, { workspaceId: seesPrivate ? officePrivateRoomId(tenantId) : officeRoomId(tenantId), userId: readerId, role: 'viewer' });
      return {
        ticket,
        url: config.socketUrl,
        protocols: [HQ_REALTIME_PROTOCOL, `${HQ_REALTIME_TICKET_PREFIX}${ticket}`],
        expiresInSeconds: 60,
      };
    },
  };
}

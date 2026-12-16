/**
 * Office Event Bus — fans SSE events out across Cloud Run instances.
 *
 * Each instance keeps its own SSE subscribers in memory. Without a shared bus, an event
 * produced on instance B (for example a worker claiming a job) never reaches a browser
 * connected to instance A. This bus publishes every event with Postgres NOTIFY and every
 * instance LISTENs, then writes the frame to its own subscribers.
 *
 * NOTIFY payloads are capped at 8000 bytes, so large events go to a short-lived outbox
 * table and only their id travels over NOTIFY.
 *
 * Without a pg pool (SQLite, tests) the bus is local-only: one process, nothing to fan out.
 */

import crypto from 'node:crypto';
import { createServerLogger } from './serverLogger.js';

export const OFFICE_EVENT_CHANNEL = 'office_platform_events';
const NOTIFY_INLINE_LIMIT_BYTES = 7000;
const OUTBOX_TTL_MS = 10 * 60 * 1000;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;

/**
 * @typedef {{ origin: string, tenantId: string, event: string, payload: unknown }} OfficeBusMessage
 * @typedef {(msg: OfficeBusMessage) => void} OfficeBusHandler
 */

/** Builds the wire message; returns the inline JSON or null when it must go through the outbox. */
export function encodeBusMessage(message, limitBytes = NOTIFY_INLINE_LIMIT_BYTES) {
  const json = JSON.stringify(message);
  return Buffer.byteLength(json, 'utf8') <= limitBytes ? json : null;
}

/** Parses a NOTIFY payload into either an inline message or an outbox reference. */
export function decodeBusPayload(raw) {
  try {
    const parsed = JSON.parse(String(raw || ''));
    if (parsed && typeof parsed.ref === 'string') return { ref: parsed.ref, origin: String(parsed.origin || '') };
    if (parsed && typeof parsed.event === 'string' && typeof parsed.tenantId === 'string') {
      return { message: parsed };
    }
  } catch {
    // fall through: malformed payloads are reported by the caller
  }
  return null;
}

/**
 * @param {{ pool?: any, db?: any, instanceId?: string, channel?: string, logger?: ReturnType<typeof createServerLogger> }} [options]
 */
export function createOfficeEventBus({
  pool = null,
  db = null,
  instanceId = `inst_${crypto.randomUUID().slice(0, 8)}`,
  channel = OFFICE_EVENT_CHANNEL,
  logger = createServerLogger('office-event-bus'),
} = {}) {
  /** @type {Set<OfficeBusHandler>} */
  const handlers = new Set();
  const distributed = Boolean(pool && typeof pool.connect === 'function' && typeof pool.query === 'function');
  let listenClient = null;
  let stopped = false;
  let reconnectAttempt = 0;
  let reconnectTimer = null;
  let outboxReady = null;
  let lastPruneMs = 0;

  function deliver(message) {
    for (const handler of handlers) {
      try {
        handler(message);
      } catch (err) {
        logger.warn('handler_failed', err, { event: message.event });
      }
    }
  }

  async function ensureOutbox() {
    if (!db || typeof db.exec !== 'function') return false;
    if (!outboxReady) {
      outboxReady = db
        .exec(
          `CREATE TABLE IF NOT EXISTS office_platform_event_outbox (
            id TEXT PRIMARY KEY,
            payload_json TEXT NOT NULL,
            created_at_ms BIGINT NOT NULL
          )`
        )
        .then(() => true)
        .catch((err) => {
          outboxReady = null;
          logger.error('outbox_schema_failed', err);
          return false;
        });
    }
    return outboxReady;
  }

  async function pruneOutbox(nowMs) {
    if (nowMs - lastPruneMs < 60_000) return;
    lastPruneMs = nowMs;
    try {
      await db.prepare('DELETE FROM office_platform_event_outbox WHERE created_at_ms < ?').run(nowMs - OUTBOX_TTL_MS);
    } catch (err) {
      logger.warn('outbox_prune_failed', err);
    }
  }

  async function resolveRef(ref) {
    if (!(await ensureOutbox())) return null;
    const row = await db.prepare('SELECT payload_json FROM office_platform_event_outbox WHERE id = ?').get(ref);
    return row?.payload_json ? JSON.parse(String(row.payload_json)) : null;
  }

  async function onNotification(msg) {
    if (msg?.channel && msg.channel !== channel) return;
    const decoded = decodeBusPayload(msg?.payload);
    if (!decoded) {
      logger.warn('notification_malformed', null, { bytes: String(msg?.payload || '').length });
      return;
    }
    if (decoded.message) {
      if (decoded.message.origin === instanceId) return;
      deliver(decoded.message);
      return;
    }
    if (decoded.origin === instanceId) return;
    try {
      const message = await resolveRef(decoded.ref);
      if (message) deliver(message);
      else logger.warn('outbox_ref_missing', null, { ref: decoded.ref });
    } catch (err) {
      logger.warn('outbox_ref_failed', err, { ref: decoded.ref });
    }
  }

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return;
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** reconnectAttempt);
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connectListener();
    }, delay);
    reconnectTimer.unref?.();
  }

  async function connectListener() {
    if (stopped || !distributed) return;
    let client = null;
    try {
      client = await pool.connect();
      client.on('notification', (msg) => void onNotification(msg));
      client.on('error', (err) => {
        logger.warn('listen_connection_error', err);
        try {
          client.release(err);
        } catch (releaseErr) {
          logger.warn('listen_release_failed', releaseErr);
        }
        if (listenClient === client) listenClient = null;
        scheduleReconnect();
      });
      await client.query(`LISTEN ${channel}`);
      listenClient = client;
      reconnectAttempt = 0;
      logger.info('listening', { channel, instanceId });
    } catch (err) {
      logger.warn('listen_connect_failed', err, { attempt: reconnectAttempt });
      if (client) {
        try {
          client.release(err);
        } catch (releaseErr) {
          logger.warn('listen_release_failed', releaseErr);
        }
      }
      scheduleReconnect();
    }
  }

  /**
   * Publishes to other instances. Local subscribers are written by the caller directly,
   * so this never echoes back to the publishing instance.
   */
  async function publish(tenantId, event, payload) {
    if (!distributed || stopped) return { ok: true, distributed: false };
    const message = { origin: instanceId, tenantId, event, payload };
    try {
      const inline = encodeBusMessage(message);
      if (inline) {
        await pool.query('SELECT pg_notify($1, $2)', [channel, inline]);
        return { ok: true, distributed: true, via: 'notify' };
      }
      if (!(await ensureOutbox())) {
        logger.warn('publish_dropped_no_outbox', null, { event, tenantId });
        return { ok: false, distributed: true, via: 'dropped' };
      }
      const ref = `evo_${crypto.randomUUID()}`;
      const nowMs = Date.now();
      await db
        .prepare('INSERT INTO office_platform_event_outbox (id, payload_json, created_at_ms) VALUES (?, ?, ?)')
        .run(ref, JSON.stringify(message), nowMs);
      await pool.query('SELECT pg_notify($1, $2)', [channel, JSON.stringify({ ref, origin: instanceId })]);
      void pruneOutbox(nowMs);
      return { ok: true, distributed: true, via: 'outbox' };
    } catch (err) {
      logger.warn('publish_failed', err, { event, tenantId });
      return { ok: false, distributed: true, via: 'error' };
    }
  }

  /** @param {OfficeBusHandler} handler */
  function subscribe(handler) {
    handlers.add(handler);
    return () => handlers.delete(handler);
  }

  async function close() {
    stopped = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    const client = listenClient;
    listenClient = null;
    if (!client) return;
    try {
      await client.query(`UNLISTEN ${channel}`);
    } catch (err) {
      logger.warn('unlisten_failed', err);
    }
    client.release();
  }

  if (distributed) void connectListener();

  return {
    instanceId,
    distributed,
    publish,
    subscribe,
    close,
    /** Test hook: feed a raw notification as if it came from Postgres. */
    _handleNotification: onNotification,
  };
}

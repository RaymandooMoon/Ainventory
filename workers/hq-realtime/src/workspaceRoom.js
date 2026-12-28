/**
 * WorkspaceRoom — one Durable Object per HQ workspace.
 *
 * - Accepts WebSockets through the Hibernation API (ctx.acceptWebSocket), so
 *   idle connections cost almost nothing.
 * - Keeps the latest 200 events in DO SQLite and replays them on connect/resume.
 * - Consumes ticket jti values once (replay protection for 60s tickets).
 * - Remembers event ids for 10 minutes, so a replayed signed request is ignored
 *   before it can use a rate slot or rebroadcast an old event.
 * - Limits: server publishes 120/min per workspace; client messages 120/min and
 *   resumes 6/min per socket; 50 sockets per room; sockets live at most 10 minutes.
 * - Revocation closes every socket of a removed user (code 4003).
 * - A deleted workspace closes its room for good: no sockets, no kept events, no new ones.
 *
 * The worker router verifies ticket and request signatures before calling this
 * object; the room is reachable only through its binding.
 */
import {
  HQ_REALTIME_BUFFER_SIZE,
  HQ_REALTIME_PROTOCOL,
  HQ_REALTIME_RATE_PER_MIN,
  HQ_REALTIME_TICKET_TTL_MS,
  isHqSessionTag,
} from '../../../src/shared/hqRealtimeTicket.js';
import { realtimeRuntime } from './runtime.js';

export const ROOM_MAX_SOCKETS = 50;
/** A socket is a short lease: after this the page asks for a new ticket, and the server checks again who may read. */
export const SOCKET_MAX_AGE_MS = 10 * 60_000;
export const RESUMES_PER_MIN = 6;
export const CLOSE_REVOKED = 4003;
export const CLOSE_RENEW_TICKET = 4001;
const SEEN_EVENT_TTL_MS = 10 * 60_000;
const REVOCATION_TTL_MS = HQ_REALTIME_TICKET_TTL_MS + 5_000; // Allow for clock skew.
const MAX_CLIENT_MESSAGE_BYTES = 1024;
const WINDOW_MS = 60_000;
const encoder = new TextEncoder();

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, at TEXT NOT NULL, data TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS seen_events (id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS used_tickets (jti TEXT PRIMARY KEY, exp INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS revoked_sessions (tag TEXT PRIMARY KEY, exp INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS room_closed (closed_at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS rate_window (name TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL)',
];

/** @param {unknown} body @param {number} [status] */
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** @param {{ seq: number, id: string, type: string, at: string, data: string }} row */
const toEvent = (row) => ({ seq: row.seq, id: row.id, type: row.type, at: row.at, data: JSON.parse(row.data) });

/** @param {string} userId */
const userTag = (userId) => `user:${userId}`;
const sessionSocketTag = (userId, tag) => `session:${userId}:${tag}`;

/**
 * Fixed-window counter. Returns a new state object (no mutation).
 * @param {{ windowStart: number, count: number } | null} state @param {number} now @param {number} [limit]
 */
export function nextRateWindow(state, now, limit = HQ_REALTIME_RATE_PER_MIN) {
  if (!state || now - state.windowStart >= WINDOW_MS) return { windowStart: now, count: 1, allowed: true };
  const count = state.count + 1;
  return { windowStart: state.windowStart, count, allowed: count <= limit };
}

/** @param {string | ArrayBuffer} message */
const byteLength = (message) => (typeof message === 'string' ? encoder.encode(message).length : message.byteLength);

export class WorkspaceRoom {
  /** @param {any} ctx @param {Record<string, unknown>} env */
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    for (const statement of SCHEMA) this.sql.exec(statement);
  }

  /** @param {Request} request */
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/connect') return this.connect(request, url);
    if (url.pathname === '/publish' && request.method === 'POST') return this.publish(await request.json());
    if (url.pathname === '/revoke' && request.method === 'POST') return this.revoke(await request.json());
    if (url.pathname === '/close' && request.method === 'POST') return this.close();
    return json({ error: 'NOT_FOUND' }, 404);
  }

  isClosed() {
    return this.sql.exec('SELECT closed_at FROM room_closed LIMIT 1').toArray().length > 0;
  }

  /** Workspace ids are never used twice, so a closed room stays closed: a late ticket or event finds the mark. */
  close() {
    if (!this.isClosed()) this.sql.exec('INSERT INTO room_closed (closed_at) VALUES (?)', Date.now());
    for (const table of ['events', 'seen_events', 'used_tickets', 'revoked_sessions']) this.sql.exec(`DELETE FROM ${table}`);
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) closeQuietly(ws, CLOSE_REVOKED, 'REVOKED');
    return json({ ok: true, closed: sockets.length });
  }

  /** @param {number} [afterSeq] */
  eventsAfter(afterSeq = 0) {
    return this.sql
      .exec('SELECT seq, id, type, at, data FROM events WHERE seq > ? ORDER BY seq LIMIT ?', afterSeq, HQ_REALTIME_BUFFER_SIZE)
      .toArray()
      .map(toEvent);
  }

  /** @param {{ jti: string, exp: number }} claims @param {number} now */
  consumeTicket(claims, now) {
    this.sql.exec('DELETE FROM used_tickets WHERE exp < ?', now);
    if (this.sql.exec('SELECT jti FROM used_tickets WHERE jti = ?', claims.jti).toArray().length > 0) return false;
    this.sql.exec('INSERT INTO used_tickets (jti, exp) VALUES (?, ?)', claims.jti, claims.exp);
    return true;
  }

  /** @param {Request} request @param {URL} url */
  connect(request, url) {
    let claims;
    try {
      claims = JSON.parse(request.headers.get('x-hq-claims') || '');
    } catch {
      return json({ error: 'TICKET_MALFORMED' }, 400);
    }
    const now = Date.now();
    // Checked at the door too: the way here may have taken longer than the ticket lives.
    if (!(Number(claims.exp) > now)) return json({ error: 'TICKET_EXPIRED' }, 401);
    if (this.isClosed()) return json({ error: 'ROOM_CLOSED' }, 401);
    const user = userTag(claims.userId);
    const session = claims.sessionTag && sessionSocketTag(claims.userId, claims.sessionTag);
    this.sql.exec('DELETE FROM revoked_sessions WHERE exp <= ?', now);
    const revoked = session
      ? this.sql.exec('SELECT tag FROM revoked_sessions WHERE tag = ? OR tag = ?', user, session).toArray()
      : this.sql.exec('SELECT tag FROM revoked_sessions WHERE tag = ?', user).toArray();
    if (revoked.length > 0) {
      return json({ error: 'SESSION_REVOKED' }, 401);
    }
    // Check capacity before consuming the ticket so a client turned away can retry.
    if (this.ctx.getWebSockets().length >= ROOM_MAX_SOCKETS) return json({ error: 'ROOM_FULL' }, 503);
    if (!this.consumeTicket(claims, now)) return json({ error: 'TICKET_REUSED' }, 401);
    const runtime = realtimeRuntime();
    const [client, server] = runtime.createPair();
    const tags = [claims.role, userTag(claims.userId)];
    if (session) tags.push(session);
    this.ctx.acceptWebSocket(server, tags);
    const events = this.eventsAfter(Math.max(0, Number.parseInt(url.searchParams.get('after') || '0', 10) || 0));
    server.serializeAttachment({ userId: claims.userId, role: claims.role, connectedAt: now, msg: null, resume: null });
    server.send(JSON.stringify({ kind: 'hello', events }));
    return runtime.upgradeResponse(client, HQ_REALTIME_PROTOCOL);
  }

  /** @param {number} now */
  takePublishSlot(now) {
    const row = this.sql.exec("SELECT window_start, count FROM rate_window WHERE name = 'publish'").toArray()[0];
    const next = nextRateWindow(row ? { windowStart: row.window_start, count: row.count } : null, now);
    this.sql.exec(
      "INSERT INTO rate_window (name, window_start, count) VALUES ('publish', ?, ?) ON CONFLICT(name) DO UPDATE SET window_start = excluded.window_start, count = excluded.count",
      next.windowStart,
      next.count,
    );
    return next.allowed;
  }

  /** @param {string} id @param {number} now */
  alreadySeen(id, now) {
    this.sql.exec('DELETE FROM seen_events WHERE seen_at < ?', now - SEEN_EVENT_TTL_MS);
    return this.sql.exec('SELECT id FROM seen_events WHERE id = ?', id).toArray().length > 0;
  }

  /** @param {{ id: string, type: string, at: string, data: Record<string, unknown> }} event */
  publish(event) {
    const now = Date.now();
    if (this.isClosed()) return json({ error: 'ROOM_CLOSED' }, 410);
    if (this.alreadySeen(event.id, now)) return json({ ok: true, duplicate: true });
    if (!this.takePublishSlot(now)) return json({ error: 'RATE_LIMITED' }, 429);
    this.sql.exec('INSERT INTO seen_events (id, seen_at) VALUES (?, ?)', event.id, now);
    this.sql.exec('INSERT INTO events (id, type, at, data) VALUES (?, ?, ?, ?)', event.id, event.type, event.at, JSON.stringify(event.data));
    const stored = this.sql.exec('SELECT seq, id, type, at, data FROM events WHERE id = ?', event.id).toArray()[0];
    this.sql.exec('DELETE FROM events WHERE seq <= ?', stored.seq - HQ_REALTIME_BUFFER_SIZE);
    this.broadcast({ kind: 'event', event: toEvent(stored) });
    return json({ ok: true, seq: stored.seq }, 202);
  }

  /** @param {{ userId?: unknown, sessionTag?: unknown }} body */
  revoke(body) {
    const userId = typeof body?.userId === 'string' ? body.userId : '';
    const tag = body?.sessionTag;
    if (!userId || (tag !== undefined && !isHqSessionTag(tag))) return json({ error: 'REVOKE_INVALID' }, 400);
    const socketTag = tag ? sessionSocketTag(userId, tag) : userTag(userId);
    const now = Date.now();
    this.sql.exec('DELETE FROM revoked_sessions WHERE exp <= ?', now);
    this.sql.exec('INSERT OR REPLACE INTO revoked_sessions (tag, exp) VALUES (?, ?)', socketTag, now + REVOCATION_TTL_MS);
    const sockets = this.ctx.getWebSockets(socketTag);
    for (const ws of sockets) {
      if (tag) closeQuietly(ws, CLOSE_RENEW_TICKET, 'RENEW_TICKET');
      else closeQuietly(ws, CLOSE_REVOKED, 'REVOKED');
    }
    return json({ ok: true, closed: sockets.length });
  }

  /** @param {unknown} message */
  broadcast(message) {
    const text = JSON.stringify(message);
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      try {
        // Checked here too: a page that sends nothing would keep reading after its lease.
        if (leaseEnded(ws.deserializeAttachment(), now)) {
          closeQuietly(ws, CLOSE_RENEW_TICKET, 'RENEW_TICKET');
          continue;
        }
        ws.send(text);
      } catch {
        // A socket that closed mid-broadcast is dropped by the runtime; others still get the event.
      }
    }
  }

  /** @param {any} ws @param {string | ArrayBuffer} message */
  async webSocketMessage(ws, message) {
    if (byteLength(message) > MAX_CLIENT_MESSAGE_BYTES) return ws.close(1009, 'MESSAGE_TOO_LARGE');
    const now = Date.now();
    const attachment = ws.deserializeAttachment() || {};
    if (leaseEnded(attachment, now)) return ws.close(CLOSE_RENEW_TICKET, 'RENEW_TICKET');
    const msg = nextRateWindow(attachment.msg, now);
    ws.serializeAttachment({ ...attachment, msg: { windowStart: msg.windowStart, count: msg.count } });
    if (!msg.allowed) return ws.close(1008, 'RATE_LIMITED');
    let parsed;
    try {
      parsed = JSON.parse(typeof message === 'string' ? message : new TextDecoder().decode(message));
    } catch {
      return ws.send(JSON.stringify({ kind: 'error', error: 'BAD_MESSAGE' }));
    }
    if (parsed?.kind === 'ping') return ws.send(JSON.stringify({ kind: 'pong' }));
    if (parsed?.kind === 'resume' && Number.isInteger(parsed.after) && parsed.after >= 0) {
      return this.resume(ws, { ...attachment, msg: { windowStart: msg.windowStart, count: msg.count } }, parsed.after, now);
    }
    return ws.send(JSON.stringify({ kind: 'error', error: 'BAD_MESSAGE' }));
  }

  /** Resume replays up to 200 events, so it has its own, much lower budget. */
  resume(ws, attachment, after, now) {
    const next = nextRateWindow(attachment.resume, now, RESUMES_PER_MIN);
    ws.serializeAttachment({ ...attachment, resume: { windowStart: next.windowStart, count: next.count } });
    if (!next.allowed) return ws.send(JSON.stringify({ kind: 'error', error: 'RESUME_LIMITED' }));
    return ws.send(JSON.stringify({ kind: 'resume', events: this.eventsAfter(after) }));
  }

  /** @param {any} ws @param {number} code @param {string} reason */
  async webSocketClose(ws, code, reason) {
    // 1005/1006 are reserved and cannot be sent back; answer those with a normal close.
    closeQuietly(ws, code === 1005 || code === 1006 ? 1000 : code, reason);
  }

  async webSocketError() {
    // The runtime removes errored sockets; nothing is kept per socket outside its attachment.
  }
}

/** @param {{ connectedAt?: number } | null} attachment @param {number} now */
function leaseEnded(attachment, now) {
  return !attachment?.connectedAt || now - attachment.connectedAt > SOCKET_MAX_AGE_MS;
}

/** @param {any} ws @param {number} code @param {string} reason */
function closeQuietly(ws, code, reason) {
  try {
    ws.close(code, reason);
  } catch {
    // Already closed by the peer.
  }
}

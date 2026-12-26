/**
 * /dev office live updates: the Durable Object room first, SSE as the fallback.
 *
 * 1. POST /tenants/:id/ws-ticket with the read token in a header.
 * 2. 201 → WebSocket to the room, ticket only in Sec-WebSocket-Protocol.
 *    Room events are turned back into the SSE event names the page already
 *    handles, so the page code does not care which path is live.
 * 3. 200 `{ realtime: false }`, an error, or a socket the room refuses →
 *    the SSE stream on a single-use ticket (openOfficeEventStream).
 * A reconnect after a dropped socket emits `office_nudge` so the page re-reads /state.
 */
import {
  openOfficeEventStream,
  OFFICE_STREAM_RETRY_MS,
  type EventSourceCtor,
  type OfficeEventStream,
  type OfficeStreamMessage,
} from './officeEventStream.ts';

export const OFFICE_REALTIME_TO_SSE: Readonly<Record<string, string>> = Object.freeze({
  'office.event': 'office_event',
  'office.approval': 'approval_update',
  'office.command': 'command_update',
  'office.integration': 'integration_update',
  'office.activity': 'activity_log',
  'office.worker': 'worker_status',
  'office.nudge': 'office_nudge',
});

const PING_MS = 25_000;
/** Close codes after which another ticket will not help (revoked, policy, origin). */
const GIVE_UP_CODES = new Set([1008, 4003]);

type SocketLike = {
  onopen: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code: number }) => void) | null;
  send(data: string): void;
  close(): void;
};
type SocketCtor = new (url: string, protocols: string[]) => SocketLike;

/** Maps one room frame to [sseName, json] pairs. `hello` replays are skipped: the page loads /state itself. */
export function roomFrameToSse(raw: unknown): Array<[string, string]> {
  let frame: { kind?: unknown; event?: { type?: unknown; data?: unknown } };
  try {
    frame = JSON.parse(String(raw));
  } catch {
    return [];
  }
  if (frame?.kind !== 'event' || !frame.event) return [];
  const name = OFFICE_REALTIME_TO_SSE[String(frame.event.type)];
  return name ? [[name, JSON.stringify(frame.event.data ?? {})]] : [];
}

export function openOfficeLiveStream(
  tenantId: string,
  headers: Record<string, string>,
  {
    fetchImpl = fetch,
    WebSocketImpl = (typeof WebSocket === 'undefined' ? undefined : (WebSocket as unknown as SocketCtor)),
    EventSourceImpl,
    retryMs = OFFICE_STREAM_RETRY_MS,
  }: { fetchImpl?: typeof fetch; WebSocketImpl?: SocketCtor; EventSourceImpl?: EventSourceCtor; retryMs?: readonly number[] } = {}
): OfficeEventStream {
  const base = `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}`;
  const listeners = new Map<string, Set<(msg: OfficeStreamMessage) => void>>();
  let closed = false;
  let attempt = 0;
  let socket: SocketLike | null = null;
  let sse: OfficeEventStream | null = null;
  let ping: ReturnType<typeof setInterval> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const emit = (name: string, data: string) => {
    for (const listener of listeners.get(name) ?? []) listener({ data });
  };

  const stream: OfficeEventStream = {
    addEventListener(event, listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)?.add(listener);
      sse?.addEventListener(event, listener);
    },
    onerror: null,
    close() {
      closed = true;
      clearInterval(ping);
      clearTimeout(retry);
      socket?.close();
      sse?.close();
    },
  };

  const fallBackToSse = () => {
    if (closed || sse) return;
    sse = openOfficeEventStream(`${base}/stream`, headers, { fetchImpl, retryMs, ...(EventSourceImpl ? { EventSourceImpl } : {}) });
    sse.onerror = () => stream.onerror?.();
    for (const [name, set] of listeners) for (const listener of set) sse.addEventListener(name, listener);
  };

  async function connect(isReconnect: boolean) {
    if (closed) return;
    if (!WebSocketImpl) return fallBackToSse();
    let body: { realtime?: unknown; url?: unknown; protocols?: unknown } = {};
    try {
      const res = await fetchImpl(`${base}/ws-ticket`, { method: 'POST', headers: { ...headers }, cache: 'no-store' });
      if (res.status !== 201) return fallBackToSse();
      body = await res.json();
    } catch {
      return fallBackToSse();
    }
    if (closed) return;
    if (body.realtime !== true || typeof body.url !== 'string' || !/^wss?:\/\//.test(body.url) || !Array.isArray(body.protocols)) {
      return fallBackToSse();
    }
    let ws: SocketLike;
    try {
      ws = new WebSocketImpl(body.url, body.protocols.map(String));
    } catch {
      stream.onerror?.();
      return fallBackToSse();
    }
    socket = ws;
    ws.onopen = () => {
      attempt = 0;
      emit('connected', '{}');
      if (isReconnect) emit('office_nudge', JSON.stringify({ kind: 'reconnected' }));
      ping = setInterval(() => ws.send(JSON.stringify({ kind: 'ping' })), PING_MS);
    };
    ws.onmessage = (e) => {
      for (const [name, data] of roomFrameToSse(e.data)) emit(name, data);
    };
    ws.onclose = (e) => {
      clearInterval(ping);
      if (closed) return;
      stream.onerror?.();
      if (GIVE_UP_CODES.has(e?.code)) return fallBackToSse();
      retry = setTimeout(() => void connect(true), retryMs[Math.min(attempt++, retryMs.length - 1)]);
    };
  }

  void connect(false);
  return stream;
}

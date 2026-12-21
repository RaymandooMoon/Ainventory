/**
 * /dev office SSE without the read token in the URL.
 *
 * EventSource cannot send headers. So with a read token the page first sends it
 * as a header to POST …/stream-ticket and opens `…/stream?ticket=…` with the
 * 60-second single-use ticket it gets back. A ticket is spent on first use, so
 * every reconnect asks for a new one (EventSource's own retry would reuse the
 * spent ticket). Without a token (open reads) the stream URL has no query at all.
 * The object keeps EventSource's shape: addEventListener, onerror, close.
 */
export type OfficeStreamMessage = { readonly data: string };
type Listener = (msg: OfficeStreamMessage) => void;

export type OfficeEventStream = {
  addEventListener(event: string, listener: Listener): void;
  onerror: (() => void) | null;
  close(): void;
};

export const OFFICE_STREAM_RETRY_MS = Object.freeze([1000, 3000, 10_000, 30_000]);

type SourceLike = {
  addEventListener(event: string, listener: (e: { data?: unknown }) => void): void;
  onopen: (() => void) | null;
  onerror: (() => void) | null;
  close(): void;
};
export type EventSourceCtor = new (url: string) => SourceLike;

/** `…/stream` → `…/stream-ticket`. */
export const streamTicketUrl = (streamUrl: string) => `${streamUrl.replace(/\/stream$/, '')}/stream-ticket`;

export function openOfficeEventStream(
  streamUrl: string,
  headers: Record<string, string>,
  {
    fetchImpl = fetch,
    EventSourceImpl = (typeof EventSource === 'undefined' ? undefined : (EventSource as unknown as EventSourceCtor)),
    retryMs = OFFICE_STREAM_RETRY_MS,
  }: { fetchImpl?: typeof fetch; EventSourceImpl?: EventSourceCtor; retryMs?: readonly number[] } = {}
): OfficeEventStream {
  const listeners = new Map<string, Set<Listener>>();
  const wired = new Set<string>();
  const needsTicket = Object.keys(headers).length > 0;
  let closed = false;
  let attempt = 0;
  let source: SourceLike | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const wire = (event: string) => {
    if (!source || wired.has(event)) return;
    wired.add(event);
    source.addEventListener(event, (e) => {
      for (const listener of listeners.get(event) ?? []) listener({ data: String(e.data ?? '') });
    });
  };

  const stream: OfficeEventStream = {
    addEventListener(event, listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)?.add(listener);
      wire(event);
    },
    onerror: null,
    close() {
      closed = true;
      clearTimeout(retry);
      source?.close();
    },
  };

  const scheduleRetry = () => {
    if (closed) return;
    stream.onerror?.();
    retry = setTimeout(() => void connect(), retryMs[Math.min(attempt++, retryMs.length - 1)]);
  };

  async function connect() {
    if (closed || !EventSourceImpl) return;
    let url = streamUrl;
    if (needsTicket) {
      try {
        const res = await fetchImpl(streamTicketUrl(streamUrl), { method: 'POST', headers: { ...headers }, cache: 'no-store' });
        if (res.status === 401 || res.status === 403) {
          // A wrong token will not start working on retry; report once and stop.
          stream.onerror?.();
          closed = true;
          return;
        }
        if (!res.ok) return scheduleRetry();
        const body = (await res.json()) as { ticket?: unknown };
        if (typeof body.ticket === 'string' && body.ticket) url = `${streamUrl}?ticket=${encodeURIComponent(body.ticket)}`;
      } catch {
        return scheduleRetry();
      }
    }
    if (closed) return;
    const es = new EventSourceImpl(url);
    source = es;
    wired.clear();
    for (const event of listeners.keys()) wire(event);
    es.onopen = () => {
      attempt = 0;
    };
    es.onerror = () => {
      if (!needsTicket) {
        // No ticket in the URL: EventSource's own reconnect is fine (same as a plain EventSource).
        stream.onerror?.();
        return;
      }
      // Never let EventSource retry by itself: its ticket is already spent.
      es.close();
      if (source === es) source = null;
      scheduleRetry();
    };
  }

  void connect();
  return stream;
}

/**
 * Server-sent events over fetch, so the office read token travels in a header.
 * EventSource cannot send headers, which is why the token used to sit in the
 * stream URL. This keeps EventSource's shape (addEventListener, onerror, close)
 * and its automatic reconnect, with backoff.
 */
export type OfficeStreamMessage = { readonly data: string };
type Listener = (msg: OfficeStreamMessage) => void;

export type OfficeEventStream = {
  addEventListener(event: string, listener: Listener): void;
  onerror: (() => void) | null;
  close(): void;
};

export const OFFICE_STREAM_RETRY_MS = Object.freeze([1000, 3000, 10_000, 30_000]);

/**
 * Feeds raw SSE text into `emit`. Returns the unfinished tail to carry over.
 * Handles `event:`, multi-line `data:`, comments and CRLF.
 */
export function parseSseChunk(buffer: string, emit: (event: string, data: string) => void): string {
  const blocks = buffer.replace(/\r\n?/g, '\n').split('\n\n');
  const tail = blocks.pop() ?? '';
  for (const block of blocks) {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'event') event = value || 'message';
      else if (field === 'data') data.push(value);
    }
    if (data.length > 0) emit(event, data.join('\n'));
  }
  return tail;
}

export function openOfficeEventStream(
  url: string,
  headers: Record<string, string>,
  { fetchImpl = fetch, retryMs = OFFICE_STREAM_RETRY_MS }: { fetchImpl?: typeof fetch; retryMs?: readonly number[] } = {}
): OfficeEventStream {
  const listeners = new Map<string, Set<Listener>>();
  let closed = false;
  let attempt = 0;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  const stream: OfficeEventStream = {
    addEventListener(event, listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)?.add(listener);
    },
    onerror: null,
    close() {
      closed = true;
      clearTimeout(retryTimer);
      controller?.abort();
    },
  };

  const emit = (event: string, data: string) => {
    for (const listener of listeners.get(event) ?? []) listener({ data });
  };

  const scheduleRetry = () => {
    if (closed) return;
    stream.onerror?.();
    retryTimer = setTimeout(() => void connect(), retryMs[Math.min(attempt++, retryMs.length - 1)]);
  };

  async function connect() {
    if (closed) return;
    controller = new AbortController();
    try {
      const res = await fetchImpl(url, {
        headers: { Accept: 'text/event-stream', ...headers },
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.status === 401 || res.status === 403) {
        // A wrong token will not start working on retry; report once and stop.
        stream.onerror?.();
        closed = true;
        return;
      }
      if (!res.ok || !res.body) return scheduleRetry();
      attempt = 0;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer = parseSseChunk(buffer + decoder.decode(value, { stream: true }), emit);
      }
      scheduleRetry();
    } catch {
      scheduleRetry();
    }
  }

  void connect();
  return stream;
}

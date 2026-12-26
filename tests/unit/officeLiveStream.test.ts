import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { openOfficeLiveStream } from '../../src/dev-hq/exec-slice/officeLiveStream.ts';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('openOfficeLiveStream', () => {
  it('calls onerror and falls back to SSE when WebSocket constructor throws', async () => {
    const openedUrls: string[] = [];
    let onerrorCalls = 0;
    const received: string[] = [];
    const listeners = new Map<string, Array<(e: { data?: unknown }) => void>>();

    class ThrowingSocket {
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onclose: ((e: { code: number }) => void) | null = null;
      constructor() {
        throw new Error('SecurityError');
      }
      send() {}
      close() {}
    }

    class FakeEventSource {
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(url: string) {
        openedUrls.push(url);
      }
      addEventListener(event: string, listener: (e: { data?: unknown }) => void) {
        const list = listeners.get(event) ?? [];
        list.push(listener);
        listeners.set(event, list);
      }
      close() {}
    }

    const fetchImpl = (async (input: URL | RequestInfo) => {
      const url = String(input);
      if (url.endsWith('/ws-ticket')) {
        return new Response(
          JSON.stringify({ realtime: true, url: 'wss://example.com/room', protocols: ['hq-ticket', 't'] }),
          { status: 201 }
        );
      }
      return new Response(JSON.stringify({ ticket: 'sse-1' }), { status: 200 });
    }) as unknown as typeof fetch;

    const stream = openOfficeLiveStream(
      'invtry-hq',
      { 'x-office-read-token': 'tok' },
      {
        fetchImpl,
        WebSocketImpl: ThrowingSocket as never,
        EventSourceImpl: FakeEventSource as never,
        retryMs: [50],
      }
    );
    try {
      stream.onerror = () => {
        onerrorCalls += 1;
      };
      stream.addEventListener('office_event', (msg) => received.push(msg.data));
      await flush();

      assert.equal(onerrorCalls, 1);
      assert.deepEqual(openedUrls, ['/api/office-platform/v1/tenants/invtry-hq/stream?ticket=sse-1']);
      for (const listener of listeners.get('office_event') ?? []) {
        listener({ data: '{"title":"ok"}' });
      }
      assert.deepEqual(received, ['{"title":"ok"}']);
    } finally {
      stream.close();
    }
  });
});

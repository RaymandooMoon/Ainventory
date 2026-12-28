// [UPM-OPS-06] /dev keeps the office read token out of URLs: address bar → sessionStorage → header → single-use stream ticket
import test from 'node:test';
import assert from 'node:assert/strict';
import { OFFICE_READ_TOKEN_STORAGE_KEY, officeReadHeaders, readOfficeReadToken } from '../../src/dev-hq/exec-slice/officeReadToken.ts';
import { openOfficeEventStream } from '../../src/dev-hq/exec-slice/officeEventStream.ts';

function fakeWindow(search: string, hash = '#office') {
  const store = new Map<string, string>();
  const replaced: string[] = [];
  const win = {
    location: { search, pathname: '/dev', hash },
    history: { state: { keep: 1 }, replaceState: (_s: unknown, _u: string, url?: string) => replaced.push(String(url)) },
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
  };
  return { win, store, replaced };
}

test('[UPM-OPS-06] ?token= is moved to sessionStorage and stripped from the address bar, other params kept', () => {
  const { win, store, replaced } = fakeWindow('?tenant=invtry-hq&token=abc123&view=1');
  assert.equal(readOfficeReadToken(win), 'abc123');
  assert.equal(store.get(OFFICE_READ_TOKEN_STORAGE_KEY), 'abc123');
  assert.deepEqual(replaced, ['/dev?tenant=invtry-hq&view=1#office']);
  win.location.search = '?tenant=invtry-hq&view=1';
  assert.equal(readOfficeReadToken(win), 'abc123', 'later reads come from the tab session');
  assert.equal(replaced.length, 1);
  assert.deepEqual(officeReadHeaders('abc123'), { 'x-office-read-token': 'abc123' });
  assert.deepEqual(officeReadHeaders(''), {});
});

test('[UPM-OPS-06] #token= of a shared link is stored and removed, and wins over an older ?token=', () => {
  const { win, store, replaced } = fakeWindow('?tenant=first-co', '#token=abc%2B123');
  assert.equal(readOfficeReadToken(win), 'abc+123');
  assert.equal(store.get(OFFICE_READ_TOKEN_STORAGE_KEY), 'abc+123');
  assert.deepEqual(replaced, ['/dev?tenant=first-co']);
  const both = fakeWindow('?token=old', '#token=new');
  assert.equal(readOfficeReadToken(both.win), 'new');
  assert.deepEqual(both.replaced, ['/dev']);
});

test('[UPM-OPS-06] a malformed token is dropped but still removed from the URL', () => {
  const { win, store, replaced } = fakeWindow('?token=has%20space%0A');
  assert.equal(readOfficeReadToken(win), '');
  assert.equal(store.size, 0);
  assert.deepEqual(replaced, ['/dev#office']);
  assert.equal(readOfficeReadToken(null), '');
});

class FakeSource {
  static all: FakeSource[] = [];
  url: string;
  closed = false;
  handlers = new Map<string, (e: { data?: unknown }) => void>();
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(url: string) {
    this.url = url;
    FakeSource.all.push(this);
  }
  addEventListener(event: string, fn: (e: { data?: unknown }) => void) {
    this.handlers.set(event, fn);
  }
  close() {
    this.closed = true;
  }
}

const tick = () => new Promise((r) => setTimeout(r, 5));

test('[UPM-OPS-06] with a read token the stream trades it (header) for a single-use ticket; the token never enters a URL', async () => {
  FakeSource.all = [];
  const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
  let n = 0;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: String(init.method), headers: init.headers as Record<string, string> });
    n += 1;
    return new Response(JSON.stringify({ ok: true, ticket: `tk${n}` }), { status: 200 });
  }) as unknown as typeof fetch;
  const seen: string[] = [];
  const stream = openOfficeEventStream('/api/office-platform/v1/tenants/invtry-hq/stream', { 'x-office-read-token': 'secret' }, { fetchImpl, EventSourceImpl: FakeSource as never, retryMs: [1] });
  stream.addEventListener('office_event', (m) => seen.push(m.data));
  await tick();
  assert.equal(calls[0].url, '/api/office-platform/v1/tenants/invtry-hq/stream-ticket');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['x-office-read-token'], 'secret');
  assert.equal(FakeSource.all[0].url, '/api/office-platform/v1/tenants/invtry-hq/stream?ticket=tk1');
  FakeSource.all[0].handlers.get('office_event')?.({ data: '{"title":"t"}' });
  assert.deepEqual(seen, ['{"title":"t"}']);

  FakeSource.all[0].onerror?.();
  await tick();
  assert.equal(FakeSource.all[0].closed, true, 'the spent ticket is not retried by EventSource itself');
  assert.equal(FakeSource.all[1].url.endsWith('?ticket=tk2'), true, 'a reconnect asks for a fresh ticket');
  FakeSource.all[1].handlers.get('office_event')?.({ data: 'again' });
  assert.deepEqual(seen, ['{"title":"t"}', 'again'], 'listeners carry over to the new source');
  stream.close();
  assert.equal(FakeSource.all.every((src) => !src.url.includes('secret')), true);
});

test('[UPM-OPS-06] without a token the stream URL has no query, and a refused token stops instead of looping', async () => {
  FakeSource.all = [];
  const open = openOfficeEventStream('/s/stream', {}, { fetchImpl: (async () => assert.fail('no ticket needed')) as never, EventSourceImpl: FakeSource as never });
  await tick();
  assert.equal(FakeSource.all[0].url, '/s/stream');
  open.close();

  let calls = 0;
  const refused = openOfficeEventStream('/s/stream', { 'x-office-read-token': 'bad' }, {
    fetchImpl: (async () => {
      calls += 1;
      return new Response('{}', { status: 401 });
    }) as never,
    EventSourceImpl: FakeSource as never,
    retryMs: [1],
  });
  let errors = 0;
  refused.onerror = () => {
    errors += 1;
  };
  await new Promise((r) => setTimeout(r, 30));
  refused.close();
  assert.equal(calls, 1);
  assert.equal(errors, 1);
  assert.equal(FakeSource.all.length, 1, 'no stream opened with a refused token');
});

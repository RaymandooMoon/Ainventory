// [UPM-OPS-06] /dev keeps the office read token out of URLs: address bar → sessionStorage → header-only SSE
import test from 'node:test';
import assert from 'node:assert/strict';
import { OFFICE_READ_TOKEN_STORAGE_KEY, officeReadHeaders, readOfficeReadToken } from '../../src/dev-hq/exec-slice/officeReadToken.ts';
import { openOfficeEventStream, parseSseChunk } from '../../src/dev-hq/exec-slice/officeEventStream.ts';

function fakeWindow(search: string) {
  const store = new Map<string, string>();
  const replaced: string[] = [];
  const win = {
    location: { search, pathname: '/dev', hash: '#office' },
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

test('[UPM-OPS-06] a malformed token is dropped but still removed from the URL', () => {
  const { win, store, replaced } = fakeWindow('?token=has%20space%0A');
  assert.equal(readOfficeReadToken(win), '');
  assert.equal(store.size, 0);
  assert.deepEqual(replaced, ['/dev#office']);
  assert.equal(readOfficeReadToken(null), '');
});

test('[UPM-OPS-06] parseSseChunk splits events, joins multi-line data, skips comments and keeps the tail', () => {
  const got: Array<[string, string]> = [];
  const tail = parseSseChunk(': heartbeat 1\n\nevent: connected\ndata: {"a":1}\n\ndata: line1\r\ndata: line2\r\n\r\nevent: office_ev', (e, d) => got.push([e, d]));
  assert.deepEqual(got, [['connected', '{"a":1}'], ['message', 'line1\nline2']]);
  assert.equal(tail, 'event: office_ev');
});

test('[UPM-OPS-06] openOfficeEventStream sends the token as a header to a token-free URL and dispatches events', async () => {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const body = 'event: connected\ndata: {"tenantId":"invtry-hq"}\n\nevent: office_event\ndata: {"title":"t"}\n\n';
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof fetch;
  const seen: string[] = [];
  const stream = openOfficeEventStream('/api/office-platform/v1/tenants/invtry-hq/stream', { 'x-office-read-token': 'secret' }, { fetchImpl, retryMs: [60_000] });
  await new Promise<void>((resolve) => {
    stream.addEventListener('connected', (m) => seen.push(`connected:${m.data}`));
    stream.addEventListener('office_event', (m) => {
      seen.push(`office:${m.data}`);
      resolve();
    });
  });
  stream.close();
  assert.equal(calls[0].url.includes('token'), false);
  assert.equal(calls[0].headers['x-office-read-token'], 'secret');
  assert.deepEqual(seen, ['connected:{"tenantId":"invtry-hq"}', 'office:{"title":"t"}']);
});

test('[UPM-OPS-06] a 401 stops the stream instead of retrying a wrong token forever', async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return new Response('{}', { status: 401 });
  }) as unknown as typeof fetch;
  let errors = 0;
  const stream = openOfficeEventStream('/s', {}, { fetchImpl, retryMs: [1] });
  stream.onerror = () => {
    errors += 1;
  };
  await new Promise((r) => setTimeout(r, 30));
  stream.close();
  assert.equal(calls, 1);
  assert.equal(errors, 1);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorkerHandler } from '../../worker/index.js';
import * as api from '../../src/utils/api.ts';
import * as bridge from '../../src/utils/nativeBridge.ts';

test('only the first visible boot probe and a hidden-to-visible transition send an open', async (t) => {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const old = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: page });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'document', old);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  const opens: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (new Headers(init.headers).get('accept') === 'application/json;app-open=1') opens.push(url);
    return Response.json({ user: { id: 10 } });
  });
  await api.readBootSession();
  await api.readBootSession();
  await api.apiFetch('/auth/me');
  const stop = bridge.listenForAppResume(api.signalAppResume);
  const change = (state: string) => {
    page.visibilityState = state;
    page.dispatchEvent(new Event('visibilitychange'));
  };
  change('visible');
  change('hidden');
  assert.deepEqual(opens, ['/api/auth/me']);
  change('visible');
  change('visible');
  assert.deepEqual(opens, ['/api/auth/me', '/api/auth/me']);
  stop();
  change('hidden');
  change('visible');
  assert.equal(opens.length, 2);
});

test('a failed resume is silent and never retried by a session refresh', async (t) => {
  const signals: boolean[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    signals.push(new Headers(init.headers).has('accept'));
    if (signals.length === 1) throw new Error('offline');
    return Response.json({});
  });
  await api.signalAppResume();
  await api.apiFetch('/auth/me');
  assert.deepEqual(signals, [true, false]);
});

test('the worker allows the mobile session probe and forwards its Accept parameter', async () => {
  const url = 'https://ainvtry.com/api/auth/me';
  const worker = createWorkerHandler(async (_url, init) =>
    Response.json({ accept: new Headers(init?.headers).get('Accept') }));
  for (const origin of ['https://localhost']) {
    const preflight = await worker.fetch(new Request(url, { method: 'OPTIONS', headers: {
      origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization,content-type',
    } }));
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
    assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /Authorization, Content-Type/i);
    const accept = 'application/json;app-open=1';
    const res = await worker.fetch(new Request(url, { headers: { origin, accept } }));
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin);
    assert.deepEqual(await res.json(), { accept });
  }
});

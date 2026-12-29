import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLatestPollGuard } from '../../src/dev-hq/exec-slice/execLiveTelemetryBridge.ts';
import {
  createSingleFlight,
  loadMooncrewOffice,
  runLatestMooncrewLoad,
  type MooncrewOfficeLoad,
} from '../../src/dev-hq/exec-slice/useMooncrewOfficeSource.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('runLatestMooncrewLoad', () => {
  it('aborts an earlier request and ignores its late response', async () => {
    const guard = createLatestPollGuard();
    const first = deferred<MooncrewOfficeLoad>();
    const second = deferred<MooncrewOfficeLoad>();
    const signals: Array<AbortSignal | undefined> = [];
    const applied: MooncrewOfficeLoad[] = [];
    const queue = [first.promise, second.promise];

    const p1 = runLatestMooncrewLoad({
      guard,
      load: async (_fetchImpl, signal) => {
        signals.push(signal);
        return queue[0];
      },
      onApply: (load) => applied.push(load),
    });
    const p2 = runLatestMooncrewLoad({
      guard,
      load: async (_fetchImpl, signal) => {
        signals.push(signal);
        return queue[1];
      },
      onApply: (load) => applied.push(load),
    });

    assert.equal(signals[0]?.aborted, true);
    assert.equal(signals[1]?.aborted, false);

    second.resolve({ kind: 'ready', workspaceId: 'ws_new', agents: [], approvals: [] });
    await p2;
    first.resolve({ kind: 'ready', workspaceId: 'ws_old', agents: [], approvals: [] });
    await p1;

    assert.deepEqual(applied, [{ kind: 'ready', workspaceId: 'ws_new', agents: [], approvals: [] }]);
  });

  it('turns a read that never answers into an error, and a later read still works', async () => {
    const guard = createLatestPollGuard();
    const applied: MooncrewOfficeLoad[] = [];
    let signalSeen: AbortSignal | undefined;
    await runLatestMooncrewLoad({
      guard,
      timeoutMs: 5,
      load: (_fetchImpl, signal) => {
        signalSeen = signal;
        return new Promise<MooncrewOfficeLoad>(() => {});
      },
      onApply: (load) => applied.push(load),
    });
    assert.deepEqual(applied, [{ kind: 'error' }]);
    assert.equal(signalSeen?.aborted, true);
    const ready: MooncrewOfficeLoad = { kind: 'ready', workspaceId: 'ws_1', agents: [], approvals: [] };
    await runLatestMooncrewLoad({ guard, load: async () => ready, onApply: (load) => applied.push(load) });
    assert.deepEqual(applied, [{ kind: 'error' }, ready]);
  });

  it('ignores an in-flight response after cancel', async () => {
    const guard = createLatestPollGuard();
    const pending = deferred<MooncrewOfficeLoad>();
    let signalSeen: AbortSignal | undefined;
    const applied: MooncrewOfficeLoad[] = [];

    const p = runLatestMooncrewLoad({
      guard,
      load: async (_fetchImpl, signal) => {
        signalSeen = signal;
        return pending.promise;
      },
      onApply: (load) => applied.push(load),
    });

    guard.cancel();
    assert.equal(signalSeen?.aborted, true);
    pending.resolve({ kind: 'ready', workspaceId: 'ws_1', agents: [], approvals: [] });
    await p;
    assert.deepEqual(applied, []);
  });

  it('passes AbortSignal to every fetch in loadMooncrewOffice', async () => {
    const controller = new AbortController();
    const seen: Array<{ url: string; signal: AbortSignal | null | undefined }> = [];
    const fetchImpl = (async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = String(input);
      seen.push({ url, signal: init?.signal });
      if (url.endsWith('/me')) {
        return new Response(JSON.stringify({ workspaces: [{ id: 'ws_1' }] }), { status: 200 });
      }
      if (url.endsWith('/agents')) {
        return new Response(JSON.stringify({ agents: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ approvals: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const result = await loadMooncrewOffice(fetchImpl, controller.signal);
    assert.equal(result.kind, 'ready');
    assert.equal(seen.length, 3);
    assert.ok(seen.every((entry) => entry.signal === controller.signal));
  });

  it('still reports a hanging read while realtime events keep asking for a refresh', async () => {
    const guard = createLatestPollGuard();
    const go = createSingleFlight();
    const applied: MooncrewOfficeLoad[] = [];
    let reads = 0;
    const refresh = () =>
      go(() =>
        runLatestMooncrewLoad({
          guard,
          timeoutMs: 40,
          load: () => {
            reads += 1;
            return new Promise<MooncrewOfficeLoad>(() => undefined);
          },
          onApply: (load) => applied.push(load),
        })
      );
    const nudges = setInterval(() => void refresh(), 5);
    await new Promise((resolve) => setTimeout(resolve, 150));
    clearInterval(nudges);
    await refresh();
    assert.ok(applied.length >= 2);
    assert.ok(applied.every((load) => load.kind === 'error'));
    assert.equal(reads, applied.length);
  });

  it('runs one follow-up read for all asks that came during a read, and can start again after a failure', async () => {
    const go = createSingleFlight();
    const first = deferred<void>();
    const order: string[] = [];
    const done = go(async () => {
      order.push('first');
      await first.promise;
    });
    void go(async () => {
      order.push('dropped');
    });
    const last = go(async () => {
      order.push('last');
    });
    assert.deepEqual(order, ['first']);
    first.resolve();
    await Promise.all([done, last]);
    assert.deepEqual(order, ['first', 'last']);
    await assert.rejects(go(async () => Promise.reject(new Error('x'))));
    await go(async () => {
      order.push('again');
    });
    assert.deepEqual(order, ['first', 'last', 'again']);
  });
});

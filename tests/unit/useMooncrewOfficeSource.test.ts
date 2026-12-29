import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLatestPollGuard } from '../../src/dev-hq/exec-slice/execLiveTelemetryBridge.ts';
import {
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
});

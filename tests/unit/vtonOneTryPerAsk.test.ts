import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { getCurrentDeviceMemberId, setCurrentDeviceMemberId } from '../../src/services/deviceOwner.ts';
import {
  ApiError,
  apiFetch,
  setSampleDemoMode,
  setStoredToken,
} from '../../src/utils/api.ts';
import {
  AUTH_CONTEXT_CHANGED_MESSAGE,
  getOfflineUserScope,
  purgeAllLocalUserData,
  setOfflineUserScope,
} from '../../src/utils/offlineSync.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const originalFetch = globalThis.fetch;
const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
let prevMemberId = 'guest';
let prevScope = 'default';

function setNavigatorOnline(online: boolean): void {
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: online },
    configurable: true,
    writable: true,
  });
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  };
}

async function flushAsync(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

interface RecordedCall {
  method: string;
  url: string;
  body: unknown;
}

function recordCall(url: string | URL | Request, init?: RequestInit): RecordedCall {
  return {
    method: String(init?.method || 'GET').toUpperCase(),
    url: String(url),
    body: init?.body,
  };
}

function parseBody(body: unknown): Record<string, unknown> {
  assert.equal(typeof body, 'string');
  return JSON.parse(body as string) as Record<string, unknown>;
}

beforeEach(() => {
  prevMemberId = getCurrentDeviceMemberId();
  prevScope = getOfflineUserScope();
  Object.defineProperty(globalThis, 'localStorage', {
    value: createMemoryStorage(),
    configurable: true,
    writable: true,
  });
  setSampleDemoMode(false);
  setCurrentDeviceMemberId('7');
  setStoredToken('tok_member_7_111111111111');
});

afterEach(async () => {
  globalThis.fetch = originalFetch;
  await purgeAllLocalUserData();
  setStoredToken(null);
  setSampleDemoMode(false);
  setCurrentDeviceMemberId(prevMemberId);
  setOfflineUserScope(prevScope === 'default' ? null : prevScope);
  if (originalLocalStorageDesc) {
    Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDesc);
  } else {
    delete (globalThis as unknown as Record<string, unknown>).localStorage;
  }
  if (originalNavigatorDesc) {
    Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
  } else {
    delete (globalThis as unknown as Record<string, unknown>).navigator;
  }
});

describe('vtonOneTryPerAsk client', () => {
  it('returns job.result with one POST when the first answer is lost and the picture is made', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const expectedResult = {
      ok: true,
      compositeImageUrl: 'data:image/jpeg;base64,AA==',
      cached: false,
    };
    const callerOptions = {
      method: 'POST',
      body: JSON.stringify({ slots: { top: { name: 'Shirt' } } }),
    };
    const originalBody = callerOptions.body;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST') {
        throw new TypeError('Failed to fetch');
      }
      return Response.json({ job: { status: 'completed', result: expectedResult } });
    }) as typeof fetch;

    try {
      const pending = apiFetch('/vton/synthesize', callerOptions);
      await flushAsync();
      assert.equal(calls.length, 1);
      assert.equal(callerOptions.body, originalBody);
      const sentBody = parseBody(calls[0].body);
      assert.equal(typeof sentBody.askId, 'string');
      assert.match(sentBody.askId as string, UUID_RE);

      t.mock.timers.tick(1_500);
      const answer = await pending;
      assert.deepEqual(answer, expectedResult);
      assert.equal(calls.length, 2);
      assert.equal(calls[1].method, 'GET');
      assert.ok(calls[1].url.endsWith(`/vton/jobs/ask-${(sentBody.askId as string).toLowerCase()}`));
    } finally {
      t.mock.timers.reset();
    }
  });

  it('resends once with the exact same askId when GET returns 404', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const okResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,BB==' };
    let postCount = 0;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST') {
        postCount += 1;
        if (postCount === 1) throw new TypeError('Failed to fetch');
        return Response.json(okResult);
      }
      return Response.json({ ok: false, error: 'not found' }, { status: 404 });
    }) as typeof fetch;

    try {
      const pending = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'Coat' } } }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      const answer = await pending;

      assert.deepEqual(answer, okResult);
      assert.equal(calls.length, 3);
      assert.deepEqual(
        calls.map((c) => c.method),
        ['POST', 'GET', 'POST']
      );
      assert.equal(calls[2].body, calls[0].body);
      assert.equal(parseBody(calls[2].body).askId, parseBody(calls[0].body).askId);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('keeps polling every 5 s while queued or running and returns result when completed', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const doneResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,CC==' };
    const getReplies = [
      { job: { status: 'queued' } },
      { job: { status: 'running' } },
      { job: { status: 'completed', result: doneResult } },
    ];
    let getIdx = 0;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST') throw new TypeError('Failed to fetch');
      const reply = getReplies[getIdx];
      getIdx += 1;
      return Response.json(reply);
    }) as typeof fetch;

    try {
      const pending = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'Knit' } } }),
      });
      await flushAsync();
      assert.equal(calls.length, 1);

      t.mock.timers.tick(1_500);
      await flushAsync();
      assert.equal(calls.length, 2);

      t.mock.timers.tick(5_000);
      await flushAsync();
      assert.equal(calls.length, 3);

      t.mock.timers.tick(5_000);
      const answer = await pending;
      assert.deepEqual(answer, doneResult);
      assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
      assert.equal(calls.filter((c) => c.method === 'GET').length, 3);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('retries GET connection errors and falls back after 3 consecutive failures without waiting 130 s', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    try {
      // 2 connection failures then running (resets counter) then 1 failure then completed
      const callsA: RecordedCall[] = [];
      const doneResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,DD==' };
      let getCountA = 0;
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const call = recordCall(url, init);
        callsA.push(call);
        if (call.method === 'POST') throw new TypeError('Failed to fetch');
        getCountA += 1;
        if (getCountA <= 2 || getCountA === 4) throw new TypeError('Failed to fetch');
        if (getCountA === 3) return Response.json({ job: { status: 'running' } });
        return Response.json({ job: { status: 'completed', result: doneResult } });
      }) as typeof fetch;

      const pendingA = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'Tee' } } }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      await flushAsync();
      for (let i = 0; i < 3; i += 1) {
        t.mock.timers.tick(5_000);
        await flushAsync();
      }
      t.mock.timers.tick(5_000);
      assert.deepEqual(await pendingA, doneResult);
      assert.equal(callsA.filter((c) => c.method === 'POST').length, 1);
      assert.equal(getCountA, 5);

      // 3 consecutive GET connection failures leave the loop immediately to fallback
      const callsB: RecordedCall[] = [];
      let getCountB = 0;
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const call = recordCall(url, init);
        callsB.push(call);
        if (call.method === 'POST') throw new TypeError('Failed to fetch');
        getCountB += 1;
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;

      const pendingB = apiFetch<Record<string, unknown>>('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'Offline' } } }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      await flushAsync();
      t.mock.timers.tick(5_000);
      await flushAsync();
      t.mock.timers.tick(5_000);
      const fallback = await pendingB;
      assert.equal(fallback.fallbackReason, 'backend_unavailable');
      assert.equal(callsB.filter((c) => c.method === 'POST').length, 1);
      assert.equal(getCountB, 3);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('sends once more with a new askId only when vton_client_disconnected has quotaRefunded === true', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const okResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,EE==' };

    try {
      // quotaRefunded === true -> resend once with a new askId
      const callsRefunded: RecordedCall[] = [];
      let postCount = 0;
      const callerOptions = {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'Jacket' } } }),
      };
      const originalBody = callerOptions.body;
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const call = recordCall(url, init);
        callsRefunded.push(call);
        if (call.method === 'POST') {
          postCount += 1;
          if (postCount === 1) throw new TypeError('Failed to fetch');
          return Response.json(okResult);
        }
        return Response.json({
          job: { status: 'failed', errorMessage: 'vton_client_disconnected', quotaRefunded: true },
        });
      }) as typeof fetch;

      const pendingRefunded = apiFetch('/vton/synthesize', callerOptions);
      await flushAsync();
      t.mock.timers.tick(1_500);
      const answer = await pendingRefunded;

      assert.deepEqual(answer, okResult);
      assert.equal(callerOptions.body, originalBody);
      assert.deepEqual(
        callsRefunded.map((c) => c.method),
        ['POST', 'GET', 'POST']
      );
      const firstAskId = parseBody(callsRefunded[0].body).askId as string;
      const secondAskId = parseBody(callsRefunded[2].body).askId as string;
      assert.match(firstAskId, UUID_RE);
      assert.match(secondAskId, UUID_RE);
      assert.notEqual(secondAskId, firstAskId);

      // quotaRefunded === false or missing -> no resend, generic Korean message hides internal code
      for (const quotaRefunded of [false, undefined]) {
        const callsNoRefund: RecordedCall[] = [];
        globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
          const call = recordCall(url, init);
          callsNoRefund.push(call);
          if (call.method === 'POST') throw new TypeError('Failed to fetch');
          return Response.json({
            job: { status: 'failed', errorMessage: 'vton_client_disconnected', quotaRefunded },
          });
        }) as typeof fetch;

        const pendingNoRefund = apiFetch('/vton/synthesize', {
          method: 'POST',
          body: JSON.stringify({ slots: { top: { name: 'Jacket' } } }),
        });
        await flushAsync();
        t.mock.timers.tick(1_500);
        await assert.rejects(
          () => pendingNoRefund,
          (err: unknown) => {
            assert.ok(err instanceof ApiError);
            assert.equal(err.status, 500);
            assert.equal(err.message, 'VTON 요청 처리 중 오류가 발생했습니다.');
            assert.deepEqual(err.data, { quotaRefunded });
            return true;
          }
        );
        assert.equal(callsNoRefund.filter((c) => c.method === 'POST').length, 1);
      }

      // already sent a second POST -> never send a third, and still hide vton_client_disconnected
      const callsTwice: RecordedCall[] = [];
      let twicePosts = 0;
      let twiceGets = 0;
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const call = recordCall(url, init);
        callsTwice.push(call);
        if (call.method === 'POST') {
          twicePosts += 1;
          throw new TypeError('Failed to fetch');
        }
        twiceGets += 1;
        if (twiceGets === 1) {
          return Response.json({ ok: false, error: 'not found' }, { status: 404 });
        }
        return Response.json({
          job: { status: 'failed', errorMessage: 'vton_client_disconnected', quotaRefunded: true },
        });
      }) as typeof fetch;

      const pendingTwice = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'Jacket' } } }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      await flushAsync();
      t.mock.timers.tick(5_000);
      await assert.rejects(
        () => pendingTwice,
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.equal(err.status, 500);
          assert.equal(err.message, 'VTON 요청 처리 중 오류가 발생했습니다.');
          assert.deepEqual(err.data, { quotaRefunded: true });
          return true;
        }
      );
      assert.equal(twicePosts, 2);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('throws ApiError 500 with quotaRefunded and makes only one POST on non-disconnect failure', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST') throw new TypeError('Failed to fetch');
      return Response.json({
        job: { status: 'failed', errorMessage: 'provider_boom', quotaRefunded: true },
      });
    }) as typeof fetch;

    try {
      const pending = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'Fail' } } }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);

      await assert.rejects(
        () => pending,
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.equal(err.status, 500);
          assert.equal(err.message, 'provider_boom');
          assert.deepEqual(err.data, { quotaRefunded: true });
          return true;
        }
      );
      assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('falls back to default Korean 500 message when failed job has no errorMessage', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        throw new TypeError('Failed to fetch');
      }
      return Response.json({
        job: { status: 'failed', errorMessage: null, quotaRefunded: false },
      });
    }) as typeof fetch;

    try {
      const pending = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: {} }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);

      await assert.rejects(
        () => pending,
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.equal(err.status, 500);
          assert.equal(err.message, '요청 실패 (500)');
          assert.deepEqual(err.data, { quotaRefunded: false });
          return true;
        }
      );
    } finally {
      t.mock.timers.reset();
    }
  });

  it('continues polling when the second POST returns 409 VTON_ASK_RUNNING', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const doneResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,FF==' };
    let postCount = 0;
    let getCount = 0;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST') {
        postCount += 1;
        if (postCount === 1) throw new TypeError('Failed to fetch');
        return Response.json(
          { error: '같은 코디를 이미 생성하고 있어요. 잠시만 기다려 주세요.', code: 'VTON_ASK_RUNNING' },
          { status: 409 }
        );
      }
      getCount += 1;
      if (getCount === 1) {
        return Response.json({ ok: false, error: 'not found' }, { status: 404 });
      }
      return Response.json({ job: { status: 'completed', result: doneResult } });
    }) as typeof fetch;

    try {
      const pending = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'Conflict' } } }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      await flushAsync();
      assert.equal(postCount, 2);
      assert.equal(getCount, 1);

      t.mock.timers.tick(5_000);
      const answer = await pending;
      assert.deepEqual(answer, doneResult);
      assert.equal(postCount, 2);
      assert.equal(getCount, 2);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('falls back without a third POST when GET answers 404 after the second POST, and still polls while running', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    try {
      // 404 after second POST failed by connection -> leave loop to fallback immediately
      const calls404: RecordedCall[] = [];
      let posts404 = 0;
      let gets404 = 0;
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const call = recordCall(url, init);
        calls404.push(call);
        if (call.method === 'POST') {
          posts404 += 1;
          throw new TypeError('Failed to fetch');
        }
        gets404 += 1;
        return Response.json({ ok: false, error: 'not found' }, { status: 404 });
      }) as typeof fetch;

      const pending404 = apiFetch<Record<string, unknown>>('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'TwoPosts404' } } }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      await flushAsync();
      assert.equal(posts404, 2);
      assert.equal(gets404, 1);

      t.mock.timers.tick(5_000);
      const fallback = await pending404;
      assert.equal(fallback.fallbackReason, 'backend_unavailable');
      assert.equal(posts404, 2);
      assert.equal(gets404, 2);

      // Second POST failed by connection, then GET shows running -> completed (no third POST)
      const doneResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,AA==' };
      let postsRun = 0;
      let getsRun = 0;
      globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        if (String(init?.method || 'GET').toUpperCase() === 'POST') {
          postsRun += 1;
          throw new TypeError('Failed to fetch');
        }
        getsRun += 1;
        if (getsRun === 1) {
          return Response.json({ ok: false, error: 'not found' }, { status: 404 });
        }
        if (getsRun === 2) {
          return Response.json({ job: { status: 'running' } });
        }
        return Response.json({ job: { status: 'completed', result: doneResult } });
      }) as typeof fetch;

      const pendingRun = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'TwoPostsRun' } } }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      await flushAsync();
      t.mock.timers.tick(5_000);
      await flushAsync();
      t.mock.timers.tick(5_000);
      assert.deepEqual(await pendingRun, doneResult);
      assert.equal(postsRun, 2);
      assert.equal(getsRun, 3);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('falls back after 130 s when the job stays running', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST') throw new TypeError('Failed to fetch');
      return Response.json({ job: { status: 'running' } });
    }) as typeof fetch;

    try {
      const pending = apiFetch<Record<string, unknown>>('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'Slow' } } }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      await flushAsync();
      for (let i = 0; i < 26; i += 1) {
        t.mock.timers.tick(5_000);
        await flushAsync();
      }
      const fallback = await pending;
      assert.equal(typeof fallback, 'object');
      assert.ok(fallback !== null);
      assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
      assert.equal(calls.filter((c) => c.method === 'GET').length, 26);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('ends with standalone fallback and no further calls on abort during send or waits', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    try {
      // Abort during initial POST
      const callsSend: RecordedCall[] = [];
      const controllerSend = new AbortController();
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        callsSend.push(recordCall(url, init));
        controllerSend.abort();
        throw new DOMException('The operation was aborted.', 'AbortError');
      }) as typeof fetch;

      const sendFallback = await apiFetch<Record<string, unknown>>('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: {} }),
        signal: controllerSend.signal,
      });
      assert.equal(sendFallback.fallbackReason, 'backend_unavailable');
      assert.equal(callsSend.length, 1);

      // Abort during initial 1.5 s wait
      const callsA: RecordedCall[] = [];
      const controllerA = new AbortController();
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        callsA.push(recordCall(url, init));
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;

      const pendingA = apiFetch<Record<string, unknown>>('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: {} }),
        signal: controllerA.signal,
      });
      await flushAsync();
      assert.equal(callsA.length, 1);
      controllerA.abort();
      const fallbackA = await pendingA;
      assert.equal(fallbackA.fallbackReason, 'backend_unavailable');
      assert.equal(callsA.length, 1);

      // Abort during 5 s poll wait
      const callsB: RecordedCall[] = [];
      const controllerB = new AbortController();
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const call = recordCall(url, init);
        callsB.push(call);
        if (call.method === 'POST') throw new TypeError('Failed to fetch');
        return Response.json({ job: { status: 'running' } });
      }) as typeof fetch;

      const pendingB = apiFetch<Record<string, unknown>>('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: {} }),
        signal: controllerB.signal,
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      await flushAsync();
      assert.equal(callsB.length, 2);
      controllerB.abort();
      const fallbackB = await pendingB;
      assert.equal(fallbackB.fallbackReason, 'backend_unavailable');
      assert.equal(callsB.length, 2);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('stops without another call when the member changes during a wait', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST') throw new TypeError('Failed to fetch');
      return Response.json({ job: { status: 'running' } });
    }) as typeof fetch;

    try {
      const pendingA = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: {} }),
      });
      await flushAsync();
      assert.equal(calls.length, 1);

      setCurrentDeviceMemberId('8');
      setStoredToken('tok_member_8_222222222222');
      t.mock.timers.tick(1_500);
      await assert.rejects(
        () => pendingA,
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 0 &&
          err.message === AUTH_CONTEXT_CHANGED_MESSAGE
      );
      assert.equal(calls.length, 1);

      const callsB: RecordedCall[] = [];
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const call = recordCall(url, init);
        callsB.push(call);
        if (call.method === 'POST') throw new TypeError('Failed to fetch');
        return Response.json({ job: { status: 'running' } });
      }) as typeof fetch;

      const pendingB = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: {} }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      await flushAsync();
      assert.equal(callsB.length, 2);

      setCurrentDeviceMemberId('9');
      setStoredToken('tok_member_9_333333333333');
      t.mock.timers.tick(5_000);
      await assert.rejects(
        () => pendingB,
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 0 &&
          err.message === AUTH_CONTEXT_CHANGED_MESSAGE
      );
      assert.equal(callsB.length, 2);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('leaves bodies of other paths and non-JSON /vton/synthesize requests unchanged', async () => {
    const calls: RecordedCall[] = [];
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(recordCall(url, init));
      return Response.json({ ok: true });
    }) as typeof fetch;

    const garmentBody = JSON.stringify({ name: 'Shirt', closet_owner: 'husband' });
    await apiFetch('/garments', { method: 'POST', body: garmentBody });
    await apiFetch('/vton/synthesize', { method: 'POST', body: 'not-json' });
    await apiFetch('/vton/synthesize', { method: 'POST', body: JSON.stringify([1, 2, 3]) });

    assert.equal(calls[0].body, garmentBody);
    assert.equal(calls[1].body, 'not-json');
    assert.equal(calls[2].body, '[1,2,3]');
  });

  it('uses a valid UUID fallback when crypto.randomUUID is unavailable', async () => {
    const prevCryptoDesc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    const realCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', {
      value: {
        getRandomValues: (arr: Uint8Array<ArrayBuffer>) => realCrypto.getRandomValues(arr),
      },
      configurable: true,
    });

    try {
      let sentBody: Record<string, unknown> | null = null;
      globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        sentBody = parseBody(init?.body);
        return Response.json({ ok: true });
      }) as typeof fetch;

      await apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: {} }),
      });
      assert.ok(sentBody);
      assert.equal(typeof (sentBody as Record<string, unknown>).askId, 'string');
      assert.match(
        (sentBody as Record<string, unknown>).askId as string,
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      );
    } finally {
      if (prevCryptoDesc) {
        Object.defineProperty(globalThis, 'crypto', prevCryptoDesc);
      }
    }
  });

  it('polls state and returns the picture when 200 /vton/synthesize has a cut JSON body', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const expectedResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,AA==' };
    const calls: RecordedCall[] = [];

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST' && call.url.endsWith('/vton/synthesize')) {
        return new Response('{"ok":true,"compos', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (call.method === 'GET' && call.url.includes('/vton/jobs/ask-')) {
        return Response.json({ job: { status: 'completed', result: expectedResult } });
      }
      return new Response('{"broken', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const pending = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'CutBody' } } }),
      });
      await flushAsync();
      assert.equal(calls.length, 1);

      t.mock.timers.tick(1_500);
      assert.deepEqual(await pending, expectedResult);
      assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
      assert.equal(calls.filter((c) => c.method === 'GET').length, 1);

      // Other paths keep turning unreadable 200 JSON into {}
      assert.deepEqual(await apiFetch('/garments'), {});
    } finally {
      t.mock.timers.reset();
    }
  });

  it('polls for up to 30 s after a timeout without ever sending a second POST', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const expectedResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,BB==' };
    try {
      // 504 timeout -> running -> completed = picture, one POST
      const callsOk: RecordedCall[] = [];
      let getsOk = 0;
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const call = recordCall(url, init);
        callsOk.push(call);
        if (call.method === 'POST') {
          return Response.json(
            { error: 'upstream timeout', code: 'UPSTREAM_TIMEOUT' },
            { status: 504 }
          );
        }
        getsOk += 1;
        if (getsOk === 1) return Response.json({ job: { status: 'running' } });
        return Response.json({ job: { status: 'completed', result: expectedResult } });
      }) as typeof fetch;

      const pendingOk = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'TimeoutOk' } } }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      await flushAsync();
      t.mock.timers.tick(5_000);
      assert.deepEqual(await pendingOk, expectedResult);
      assert.equal(callsOk.filter((c) => c.method === 'POST').length, 1);
      assert.equal(getsOk, 2);

      // 504 timeout -> 404 = original timeout error, one POST
      const calls404: RecordedCall[] = [];
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const call = recordCall(url, init);
        calls404.push(call);
        if (call.method === 'POST') {
          return Response.json(
            { error: 'upstream timeout', code: 'UPSTREAM_TIMEOUT' },
            { status: 504 }
          );
        }
        return Response.json({ ok: false, error: 'not found' }, { status: 404 });
      }) as typeof fetch;

      const pending404 = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'Timeout404' } } }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      await assert.rejects(
        () => pending404,
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.equal(err.status, 504);
          assert.equal(err.isTimeout, true);
          return true;
        }
      );
      assert.equal(calls404.filter((c) => c.method === 'POST').length, 1);
      assert.equal(calls404.filter((c) => c.method === 'GET').length, 1);

      // 504 timeout -> disconnected + refunded = original timeout error, still one POST
      const callsDisc: RecordedCall[] = [];
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const call = recordCall(url, init);
        callsDisc.push(call);
        if (call.method === 'POST') {
          return Response.json(
            { error: 'upstream timeout', code: 'UPSTREAM_TIMEOUT' },
            { status: 504 }
          );
        }
        return Response.json({
          job: { status: 'failed', errorMessage: 'vton_client_disconnected', quotaRefunded: true },
        });
      }) as typeof fetch;

      const pendingDisc = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'TimeoutDisc' } } }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      await assert.rejects(
        () => pendingDisc,
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.equal(err.status, 504);
          assert.equal(err.isTimeout, true);
          return true;
        }
      );
      assert.equal(callsDisc.filter((c) => c.method === 'POST').length, 1);

      // Client 408 timeout -> stays running past 30 s = original 408 timeout error, one POST, 6 GETs
      const calls408: RecordedCall[] = [];
      globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => {
        const call = recordCall(url, init);
        calls408.push(call);
        if (call.method === 'POST') {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(new DOMException('The operation was aborted.', 'AbortError')),
              { once: true }
            );
          });
        }
        return Promise.resolve(Response.json({ job: { status: 'running' } }));
      }) as typeof fetch;

      const pending408 = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'Timeout408' } } }),
      });
      await flushAsync();
      t.mock.timers.tick(120_000);
      await flushAsync();
      t.mock.timers.tick(1_500);
      await flushAsync();
      for (let i = 0; i < 5; i += 1) {
        t.mock.timers.tick(5_000);
        await flushAsync();
      }
      t.mock.timers.tick(5_000);
      await assert.rejects(
        () => pending408,
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.equal(err.status, 408);
          assert.equal(err.isTimeout, true);
          return true;
        }
      );
      assert.equal(calls408.filter((c) => c.method === 'POST').length, 1);
      assert.equal(calls408.filter((c) => c.method === 'GET').length, 6);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('remembers an ask skipped while offline and returns the picture on the next press with one POST', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const expectedResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OA==' };
    const body = JSON.stringify({ slots: { top: { name: 'OfflineRemember' } } });

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST') {
        if (calls.length === 1) {
          setNavigatorOnline(false);
          throw new TypeError('Failed to fetch');
        }
        return Response.json({ ok: true, compositeImageUrl: 'data:image/jpeg;base64,OB==' });
      }
      return Response.json({ job: { status: 'completed', result: expectedResult } });
    }) as typeof fetch;

    try {
      setNavigatorOnline(true);
      const first = await apiFetch<Record<string, unknown>>('/vton/synthesize', {
        method: 'POST',
        body,
      });
      assert.equal(first.fallbackReason, 'backend_unavailable');
      assert.equal(calls.length, 1);
      const firstAskId = parseBody(calls[0].body).askId as string;

      setNavigatorOnline(true);
      const second = await apiFetch('/vton/synthesize', {
        method: 'POST',
        body,
      });
      assert.deepEqual(second, expectedResult);
      assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
      assert.equal(calls.filter((c) => c.method === 'GET').length, 1);
      assert.ok(calls[1].url.endsWith(`/vton/jobs/ask-${firstAskId.toLowerCase()}`));

      // Once answered, the remembered ask is forgotten so a later press starts a new ask.
      const third = await apiFetch('/vton/synthesize', {
        method: 'POST',
        body,
      });
      assert.deepEqual(third, { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OB==' });
      assert.equal(calls.filter((c) => c.method === 'POST').length, 2);
      assert.equal(calls.filter((c) => c.method === 'GET').length, 1);
      assert.notEqual(parseBody(calls[2].body).askId, firstAskId);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('polls the remembered ask immediately on the second press when it is still running', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const expectedResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OC==' };
    const body = JSON.stringify({ slots: { top: { name: 'StillRunning' } } });
    let getCount = 0;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST') {
        throw new TypeError('Failed to fetch');
      }
      getCount += 1;
      if (getCount <= 27) {
        return Response.json({ job: { status: 'running' } });
      }
      return Response.json({ job: { status: 'completed', result: expectedResult } });
    }) as typeof fetch;

    try {
      const firstPending = apiFetch<Record<string, unknown>>('/vton/synthesize', {
        method: 'POST',
        body,
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      await flushAsync();
      for (let i = 0; i < 26; i += 1) {
        t.mock.timers.tick(5_000);
        await flushAsync();
      }
      const first = await firstPending;
      assert.equal(first.fallbackReason, 'backend_unavailable');
      assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
      assert.equal(getCount, 26);

      const secondPending = apiFetch('/vton/synthesize', {
        method: 'POST',
        body,
      });
      await flushAsync();
      assert.equal(getCount, 27);
      assert.equal(calls.filter((c) => c.method === 'POST').length, 1);

      t.mock.timers.tick(5_000);
      const second = await secondPending;
      assert.deepEqual(second, expectedResult);
      assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
      assert.equal(getCount, 28);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('gives up a remembered ask that never ends, so that the third press starts a new one', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const body = JSON.stringify({ slots: { top: { name: 'NeverEnds' } } });
    let posts = 0;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method !== 'POST') return Response.json({ job: { status: 'running' } });
      posts += 1;
      if (posts === 1) throw new TypeError('Failed to fetch');
      return Response.json({ ok: true });
    }) as typeof fetch;
    const press = async () => {
      let done = false;
      const pending = apiFetch<Record<string, unknown>>('/vton/synthesize', { method: 'POST', body });
      void pending.finally(() => {
        done = true;
      });
      await flushAsync();
      for (let i = 0; i < 140 && !done; i += 1) {
        t.mock.timers.tick(1_000);
        await flushAsync();
      }
      return pending;
    };
    try {
      assert.equal((await press()).fallbackReason, 'backend_unavailable');
      assert.equal((await press()).fallbackReason, 'backend_unavailable');
      assert.equal(posts, 1);
      assert.equal((await press()).ok, true);
      assert.equal(posts, 2);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('keeps the remembered ask when state checks fail by connection and recovers on the next press', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const expectedResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OD==' };
    const body = JSON.stringify({ slots: { top: { name: 'KeepOnConnErr' } } });
    let getCount = 0;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST') {
        setNavigatorOnline(false);
        throw new TypeError('Failed to fetch');
      }
      getCount += 1;
      if (getCount <= 3) {
        throw new TypeError('Failed to fetch');
      }
      return Response.json({ job: { status: 'completed', result: expectedResult } });
    }) as typeof fetch;

    try {
      setNavigatorOnline(true);
      const first = await apiFetch<Record<string, unknown>>('/vton/synthesize', {
        method: 'POST',
        body,
      });
      assert.equal(first.fallbackReason, 'backend_unavailable');

      setNavigatorOnline(true);
      const secondPending = apiFetch<Record<string, unknown>>('/vton/synthesize', {
        method: 'POST',
        body,
      });
      await flushAsync();
      assert.equal(getCount, 1);
      t.mock.timers.tick(5_000);
      await flushAsync();
      assert.equal(getCount, 2);
      t.mock.timers.tick(5_000);
      const second = await secondPending;
      assert.equal(second.fallbackReason, 'backend_unavailable');
      assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
      assert.equal(getCount, 3);

      const third = await apiFetch('/vton/synthesize', {
        method: 'POST',
        body,
      });
      assert.deepEqual(third, expectedResult);
      assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
      assert.equal(getCount, 4);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('keeps the remembered ask across three 504, 429, 5xx, or 403 state answers and recovers on the next press', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const expectedResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OE==' };
    const failureStatuses = [504, 429, 500, 403];

    try {
      for (const status of failureStatuses) {
        const calls: RecordedCall[] = [];
        const body = JSON.stringify({ slots: { top: { name: `RetryStatus${status}` } } });
        let getCount = 0;

        globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
          const call = recordCall(url, init);
          calls.push(call);
          if (call.method === 'POST') {
            setNavigatorOnline(false);
            throw new TypeError('Failed to fetch');
          }
          getCount += 1;
          if (getCount <= 3) {
            return Response.json(
              status === 504
                ? { error: 'upstream timeout', code: 'UPSTREAM_TIMEOUT' }
                : { error: `status ${status}` },
              { status }
            );
          }
          return Response.json({ job: { status: 'completed', result: expectedResult } });
        }) as typeof fetch;

        setNavigatorOnline(true);
        const first = await apiFetch<Record<string, unknown>>('/vton/synthesize', {
          method: 'POST',
          body,
        });
        assert.equal(first.fallbackReason, 'backend_unavailable');

        setNavigatorOnline(true);
        const secondPending = apiFetch<Record<string, unknown>>('/vton/synthesize', {
          method: 'POST',
          body,
        });
        await flushAsync();
        assert.equal(getCount, 1);
        t.mock.timers.tick(5_000);
        await flushAsync();
        assert.equal(getCount, 2);
        t.mock.timers.tick(5_000);
        const second = await secondPending;
        assert.equal(second.fallbackReason, 'backend_unavailable');
        assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
        assert.equal(getCount, 3);

        const third = await apiFetch('/vton/synthesize', {
          method: 'POST',
          body,
        });
        assert.deepEqual(third, expectedResult);
        assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
        assert.equal(getCount, 4);
      }
    } finally {
      t.mock.timers.reset();
    }
  });

  it('reuses the remembered askId after 404 and polls when that POST answers 409 VTON_ASK_RUNNING', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const okResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OE==' };

    try {
      // 404 -> POST with the exact same remembered askId
      const callsSame: RecordedCall[] = [];
      let postsSame = 0;
      const bodySame = JSON.stringify({ slots: { top: { name: 'ReuseAfter404' } } });
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const call = recordCall(url, init);
        callsSame.push(call);
        if (call.method === 'POST') {
          postsSame += 1;
          if (postsSame === 1) {
            setNavigatorOnline(false);
            throw new TypeError('Failed to fetch');
          }
          return Response.json(okResult);
        }
        return Response.json({ ok: false, error: 'not found' }, { status: 404 });
      }) as typeof fetch;

      setNavigatorOnline(true);
      await apiFetch('/vton/synthesize', { method: 'POST', body: bodySame });
      const firstAskId = parseBody(callsSame[0].body).askId as string;

      setNavigatorOnline(true);
      assert.deepEqual(await apiFetch('/vton/synthesize', { method: 'POST', body: bodySame }), okResult);
      assert.deepEqual(
        callsSame.map((c) => c.method),
        ['POST', 'GET', 'POST']
      );
      assert.equal(parseBody(callsSame[2].body).askId, firstAskId);

      // 404 -> POST 409 VTON_ASK_RUNNING -> polls state -> completed picture
      const callsConflict: RecordedCall[] = [];
      let postsConflict = 0;
      let getsConflict = 0;
      const bodyConflict = JSON.stringify({ slots: { top: { name: 'ReuseThen409' } } });
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const call = recordCall(url, init);
        callsConflict.push(call);
        if (call.method === 'POST') {
          postsConflict += 1;
          if (postsConflict === 1) {
            setNavigatorOnline(false);
            throw new TypeError('Failed to fetch');
          }
          return Response.json(
            { error: 'running', code: 'VTON_ASK_RUNNING' },
            { status: 409 }
          );
        }
        getsConflict += 1;
        if (getsConflict === 1) {
          return Response.json({ ok: false, error: 'not found' }, { status: 404 });
        }
        return Response.json({ job: { status: 'completed', result: okResult } });
      }) as typeof fetch;

      setNavigatorOnline(true);
      await apiFetch('/vton/synthesize', { method: 'POST', body: bodyConflict });
      const conflictAskId = parseBody(callsConflict[0].body).askId as string;

      setNavigatorOnline(true);
      const conflictPending = apiFetch('/vton/synthesize', { method: 'POST', body: bodyConflict });
      await flushAsync();
      t.mock.timers.tick(1_500);
      assert.deepEqual(await conflictPending, okResult);
      assert.deepEqual(
        callsConflict.map((c) => c.method),
        ['POST', 'GET', 'POST', 'GET']
      );
      assert.equal(parseBody(callsConflict[2].body).askId, conflictAskId);
      assert.ok(callsConflict[1].url.endsWith(`/vton/jobs/ask-${conflictAskId.toLowerCase()}`));
      assert.ok(callsConflict[3].url.endsWith(`/vton/jobs/ask-${conflictAskId.toLowerCase()}`));

      // Failed status still forgets the remembered ask and sends a new askId
      const callsFailed: RecordedCall[] = [];
      let postsFailed = 0;
      const bodyFailed = JSON.stringify({ slots: { top: { name: 'NewAfterFailed' } } });
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const call = recordCall(url, init);
        callsFailed.push(call);
        if (call.method === 'POST') {
          postsFailed += 1;
          if (postsFailed === 1) {
            setNavigatorOnline(false);
            throw new TypeError('Failed to fetch');
          }
          return Response.json(okResult);
        }
        return Response.json({ job: { status: 'failed', errorMessage: 'boom', quotaRefunded: false } });
      }) as typeof fetch;

      setNavigatorOnline(true);
      await apiFetch('/vton/synthesize', { method: 'POST', body: bodyFailed });

      // The try was not given back: the member hears of the failure before another one is spent.
      setNavigatorOnline(true);
      await assert.rejects(apiFetch('/vton/synthesize', { method: 'POST', body: bodyFailed }), /boom/);
      assert.equal(postsFailed, 1);
      assert.deepEqual(await apiFetch('/vton/synthesize', { method: 'POST', body: bodyFailed }), okResult);
      assert.deepEqual(
        callsFailed.map((c) => c.method),
        ['POST', 'GET', 'POST']
      );
      assert.notEqual(parseBody(callsFailed[2].body).askId, parseBody(callsFailed[0].body).askId);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('sends a new ask at once when the remembered one failed and gave its try back', async () => {
    let posts = 0;
    const askIds: unknown[] = [];
    const body = JSON.stringify({ slots: { top: { name: 'FailedRefunded' } } });
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method !== 'POST') {
        return Response.json({ job: { status: 'failed', errorMessage: 'boom', quotaRefunded: true } });
      }
      posts += 1;
      askIds.push(parseBody(init?.body).askId);
      if (posts > 1) return Response.json({ ok: true });
      setNavigatorOnline(false);
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    setNavigatorOnline(true);
    await apiFetch('/vton/synthesize', { method: 'POST', body });
    setNavigatorOnline(true);
    assert.deepEqual(await apiFetch('/vton/synthesize', { method: 'POST', body }), { ok: true });
    assert.equal(posts, 2);
    assert.notEqual(askIds[0], askIds[1]);
  });

  it('keeps the number when the request sent again ends without an answer as well', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const picture = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OQ==' };
    const body = JSON.stringify({ slots: { top: { name: 'AgainNoAnswer' } } });
    const askIds: unknown[] = [];
    let gets = 0;
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') {
        askIds.push(parseBody(init?.body).askId);
        if (askIds.length > 1) {
          return Response.json({ error: 'running', code: 'VTON_ASK_RUNNING' }, { status: 409 });
        }
        setNavigatorOnline(false);
        throw new TypeError('Failed to fetch');
      }
      gets += 1;
      if (gets === 1) return Response.json({ error: 'missing' }, { status: 404 });
      if (gets <= 4) return Response.json({ error: 'busy' }, { status: 429 });
      return Response.json({ job: { status: 'completed', result: picture } });
    }) as typeof fetch;
    try {
      setNavigatorOnline(true);
      await apiFetch('/vton/synthesize', { method: 'POST', body });
      setNavigatorOnline(true);
      let done = false;
      const second = apiFetch('/vton/synthesize', { method: 'POST', body });
      void second.finally(() => {
        done = true;
      });
      for (let i = 0; i < 30 && !done; i += 1) {
        await flushAsync();
        t.mock.timers.tick(1_000);
      }
      await second;
      assert.deepEqual(await apiFetch('/vton/synthesize', { method: 'POST', body }), picture);
      assert.equal(askIds.length, 2);
      assert.equal(askIds[0], askIds[1]);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('remembers an ask that timed out and whose state answers were unusable', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const picture = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OR==' };
    const body = JSON.stringify({ slots: { top: { name: 'TimeoutThenBusy' } } });
    let posts = 0;
    let gets = 0;
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts += 1;
        return Response.json({ error: 'slow', code: 'UPSTREAM_TIMEOUT' }, { status: 504 });
      }
      gets += 1;
      if (gets <= 3) return Response.json({ error: 'busy' }, { status: 429 });
      return Response.json({ job: { status: 'completed', result: picture } });
    }) as typeof fetch;
    try {
      let done = false;
      const first = apiFetch('/vton/synthesize', { method: 'POST', body });
      const failed = assert.rejects(first, /slow/).finally(() => {
        done = true;
      });
      for (let i = 0; i < 40 && !done; i += 1) {
        await flushAsync();
        t.mock.timers.tick(1_000);
      }
      await failed;
      assert.deepEqual(await apiFetch('/vton/synthesize', { method: 'POST', body }), picture);
      assert.equal(posts, 1);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('polls state instead of throwing when the first ordinary POST answers 409 VTON_ASK_RUNNING', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const expectedResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OK==' };

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST') {
        return Response.json({ error: 'running', code: 'VTON_ASK_RUNNING' }, { status: 409 });
      }
      return Response.json({ job: { status: 'completed', result: expectedResult } });
    }) as typeof fetch;

    try {
      const pending = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ slots: { top: { name: 'FirstPost409' } } }),
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      assert.deepEqual(await pending, expectedResult);
      assert.deepEqual(
        calls.map((c) => c.method),
        ['POST', 'GET']
      );
      const sentAskId = parseBody(calls[0].body).askId as string;
      assert.ok(calls[1].url.endsWith(`/vton/jobs/ask-${sentAskId.toLowerCase()}`));
    } finally {
      t.mock.timers.reset();
    }
  });

  it('keeps look A remembered while look B is pressed and answered, and checks A first when pressed again', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const resultA = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OA==' };
    const resultB = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OF==' };
    const bodyA = JSON.stringify({ slots: { top: { name: 'BodyA' } } });
    const bodyB = JSON.stringify({ slots: { top: { name: 'BodyB' } } });

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST') {
        if (calls.length === 1) {
          setNavigatorOnline(false);
          throw new TypeError('Failed to fetch');
        }
        return Response.json(resultB);
      }
      return Response.json({ job: { status: 'completed', result: resultA } });
    }) as typeof fetch;

    try {
      setNavigatorOnline(true);
      await apiFetch('/vton/synthesize', { method: 'POST', body: bodyA });
      const askIdA = parseBody(calls[0].body).askId as string;

      setNavigatorOnline(true);
      const second = await apiFetch('/vton/synthesize', { method: 'POST', body: bodyB });
      assert.deepEqual(second, resultB);
      assert.deepEqual(
        calls.map((c) => c.method),
        ['POST', 'POST']
      );

      // Look A is still remembered, so repeating bodyA checks its state first without posting.
      const third = await apiFetch('/vton/synthesize', { method: 'POST', body: bodyA });
      assert.deepEqual(third, resultA);
      assert.deepEqual(
        calls.map((c) => c.method),
        ['POST', 'POST', 'GET']
      );
      assert.ok(calls[2].url.endsWith(`/vton/jobs/ask-${askIdA.toLowerCase()}`));
    } finally {
      t.mock.timers.reset();
    }
  });

  it('remembers up to 5 looks and forgets the oldest when a sixth is remembered', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const askIds: string[] = [];
    const ok1 = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OL==' };
    const ok2 = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OM==' };
    const makeBody = (idx: number) => JSON.stringify({ slots: { top: { name: `Look${idx}` } } });
    let postCount = 0;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST') {
        postCount += 1;
        askIds.push(parseBody(call.body).askId as string);
        if (postCount <= 6) {
          setNavigatorOnline(false);
          throw new TypeError('Failed to fetch');
        }
        return Response.json(ok1);
      }
      return Response.json({ job: { status: 'completed', result: ok2 } });
    }) as typeof fetch;

    try {
      for (let i = 1; i <= 6; i += 1) {
        setNavigatorOnline(true);
        const res = await apiFetch<Record<string, unknown>>('/vton/synthesize', {
          method: 'POST',
          body: makeBody(i),
        });
        assert.equal(res.fallbackReason, 'backend_unavailable');
      }

      setNavigatorOnline(true);
      assert.deepEqual(await apiFetch('/vton/synthesize', { method: 'POST', body: makeBody(1) }), ok1);
      assert.equal(calls.filter((c) => c.method === 'GET').length, 0);
      assert.equal(calls.filter((c) => c.method === 'POST').length, 7);

      assert.deepEqual(await apiFetch('/vton/synthesize', { method: 'POST', body: makeBody(2) }), ok2);
      const getCalls = calls.filter((c) => c.method === 'GET');
      assert.equal(getCalls.length, 1);
      assert.ok(getCalls[0].url.endsWith(`/vton/jobs/ask-${askIds[1].toLowerCase()}`));
      assert.equal(calls.filter((c) => c.method === 'POST').length, 7);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('remembers nothing when cancelled by the member', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const okResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OG==' };
    const body = JSON.stringify({ slots: { top: { name: 'Cancelled' } } });
    const controller = new AbortController();

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (calls.length === 1) {
        controller.abort();
        throw new DOMException('The operation was aborted.', 'AbortError');
      }
      return Response.json(okResult);
    }) as typeof fetch;

    try {
      const first = await apiFetch<Record<string, unknown>>('/vton/synthesize', {
        method: 'POST',
        body,
        signal: controller.signal,
      });
      assert.equal(first.fallbackReason, 'backend_unavailable');

      const second = await apiFetch('/vton/synthesize', { method: 'POST', body });
      assert.deepEqual(second, okResult);
      assert.deepEqual(
        calls.map((c) => c.method),
        ['POST', 'POST']
      );
    } finally {
      t.mock.timers.reset();
    }
  });

  it('asks nothing about the old ask for another member and forgets it', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const okResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OH==' };
    const body = JSON.stringify({ slots: { top: { name: 'OtherMember' } } });

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (calls.length === 1) {
        setNavigatorOnline(false);
        throw new TypeError('Failed to fetch');
      }
      return Response.json(okResult);
    }) as typeof fetch;

    try {
      setNavigatorOnline(true);
      await apiFetch('/vton/synthesize', { method: 'POST', body });

      setNavigatorOnline(true);
      setCurrentDeviceMemberId('8');
      setStoredToken('tok_member_8_222222222222');
      const otherMemberAnswer = await apiFetch('/vton/synthesize', { method: 'POST', body });
      assert.deepEqual(otherMemberAnswer, okResult);
      assert.deepEqual(
        calls.map((c) => c.method),
        ['POST', 'POST']
      );

      // Returning to member 7 must also skip GET because the old ask was forgotten.
      setCurrentDeviceMemberId('7');
      setStoredToken('tok_member_7_111111111111');
      await apiFetch('/vton/synthesize', { method: 'POST', body });
      assert.deepEqual(
        calls.map((c) => c.method),
        ['POST', 'POST', 'POST']
      );
    } finally {
      t.mock.timers.reset();
    }
  });

  it('treats a remembered ask older than 10 minutes as a normal new ask', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const okResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OI==' };
    const body = JSON.stringify({ slots: { top: { name: 'Expired' } } });

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (calls.length === 1) {
        setNavigatorOnline(false);
        throw new TypeError('Failed to fetch');
      }
      return Response.json(okResult);
    }) as typeof fetch;

    try {
      setNavigatorOnline(true);
      await apiFetch('/vton/synthesize', { method: 'POST', body });

      setNavigatorOnline(true);
      t.mock.timers.tick(10 * 60 * 1_000 + 1);
      const second = await apiFetch('/vton/synthesize', { method: 'POST', body });
      assert.deepEqual(second, okResult);
      assert.deepEqual(
        calls.map((c) => c.method),
        ['POST', 'POST']
      );
      assert.notEqual(parseBody(calls[1].body).askId, parseBody(calls[0].body).askId);
    } finally {
      t.mock.timers.reset();
    }
  });

  it('does not remember an ask after a 404 answer during recovery', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const calls: RecordedCall[] = [];
    const okResult = { ok: true, compositeImageUrl: 'data:image/jpeg;base64,OJ==' };
    const body = JSON.stringify({ slots: { top: { name: 'NotRemembered404' } } });
    let postCount = 0;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = recordCall(url, init);
      calls.push(call);
      if (call.method === 'POST') {
        postCount += 1;
        if (postCount <= 2) throw new TypeError('Failed to fetch');
        return Response.json(okResult);
      }
      return Response.json({ ok: false, error: 'not found' }, { status: 404 });
    }) as typeof fetch;

    try {
      const firstPending = apiFetch<Record<string, unknown>>('/vton/synthesize', {
        method: 'POST',
        body,
      });
      await flushAsync();
      t.mock.timers.tick(1_500);
      await flushAsync();
      t.mock.timers.tick(5_000);
      const first = await firstPending;
      assert.equal(first.fallbackReason, 'backend_unavailable');
      assert.equal(postCount, 2);
      assert.equal(calls.filter((c) => c.method === 'GET').length, 2);

      const second = await apiFetch('/vton/synthesize', { method: 'POST', body });
      assert.deepEqual(second, okResult);
      assert.equal(postCount, 3);
      assert.equal(calls.filter((c) => c.method === 'GET').length, 2);
    } finally {
      t.mock.timers.reset();
    }
  });
});

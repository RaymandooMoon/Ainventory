import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GUEST_DEVICE_OWNER_ID,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';
import {
  loadLaundryBasket,
  markLaundryItemsWashed,
  pushLaundryBasketToServer,
  toggleLaundryBasketItem,
} from '../../src/services/laundryBasketStore.ts';
import {
  purgeAllLocalUserData,
  setOfflineUserScope,
} from '../../src/utils/offlineSync.ts';

function createLaundryTestStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
    removeItem(key: string) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
  };
}

function withLaundryGlobals(fn: (storage: Storage) => Promise<void> | void) {
  return async () => {
    const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const storage = createLaundryTestStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: {
        localStorage: storage,
        dispatchEvent: () => true,
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    setOfflineUserScope(null);
    try {
      await fn(storage);
    } finally {
      await purgeAllLocalUserData();
      setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
      setOfflineUserScope(null);
      if (prevLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorage);
      } else {
        delete (globalThis as Record<string, unknown>).localStorage;
      }
      if (prevWindow) {
        Object.defineProperty(globalThis, 'window', prevWindow);
      } else {
        delete (globalThis as Record<string, unknown>).window;
      }
    }
  };
}

interface RecordedRequest {
  path: string;
  body: Record<string, unknown>;
  resolve: (value: unknown) => void;
  reject: (err: unknown) => void;
}

function createManualFetcher() {
  const calls: RecordedRequest[] = [];
  const fetcher = (reqPath: string, init?: RequestInit) =>
    new Promise<unknown>((resolve, reject) => {
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      calls.push({ path: reqPath, body, resolve, reject });
    });
  return { calls, fetcher };
}

function makeStatusError(
  status: number,
  message: string,
  data?: Record<string, unknown>
): Error & { status: number; data?: Record<string, unknown> } {
  const err = new Error(message) as Error & {
    status: number;
    data?: Record<string, unknown>;
  };
  err.status = status;
  if (data !== undefined) {
    err.data = data;
  }
  return err;
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('laundryBasketStore change-based push queue', () => {
  it(
    'excludes failed A from waiting B push body and local basket on 400',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      const { calls, fetcher } = createManualFetcher();

      const prevA = loadLaundryBasket('closet_q1');
      const nextA = toggleLaundryBasketItem(10, 'closet_q1').state;
      const pushA = pushLaundryBasketToServer('closet_q1', nextA, fetcher, { previous: prevA });
      await flush();
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0].body.garmentIds, [10]);

      const prevB = loadLaundryBasket('closet_q1');
      const nextB = toggleLaundryBasketItem(20, 'closet_q1').state;
      const pushB = pushLaundryBasketToServer('closet_q1', nextB, fetcher, { previous: prevB });

      calls[0].reject(makeStatusError(400, 'bad request'));
      const resA = await pushA;
      assert.equal(resA.ok, false);
      assert.deepEqual(resA.state.garmentIds, [20]);

      await flush();
      assert.equal(calls.length, 2);
      assert.deepEqual(calls[1].body.garmentIds, [20]);

      calls[1].resolve({
        ok: true,
        basket: { garmentIds: [20], lastWashedByGarmentId: {}, version: 1, initialized: true },
      });
      const resB = await pushB;
      assert.equal(resB.ok, true);
      assert.deepEqual(loadLaundryBasket('closet_q1').garmentIds, [20]);
    })
  );

  it(
    'keeps X once across rapid add, remove, add when the first add answers 400',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      const { calls, fetcher } = createManualFetcher();

      const prev1 = loadLaundryBasket('closet_q2');
      const next1 = toggleLaundryBasketItem(30, 'closet_q2').state;
      const push1 = pushLaundryBasketToServer('closet_q2', next1, fetcher, { previous: prev1 });

      const prev2 = loadLaundryBasket('closet_q2');
      const next2 = toggleLaundryBasketItem(30, 'closet_q2').state;
      const push2 = pushLaundryBasketToServer('closet_q2', next2, fetcher, { previous: prev2 });

      const prev3 = loadLaundryBasket('closet_q2');
      const next3 = toggleLaundryBasketItem(30, 'closet_q2').state;
      const push3 = pushLaundryBasketToServer('closet_q2', next3, fetcher, { previous: prev3 });

      await flush();
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0].body.garmentIds, [30]);

      calls[0].reject(makeStatusError(400, 'bad request'));
      const res1 = await push1;
      assert.equal(res1.ok, false);
      assert.deepEqual(res1.state.garmentIds, [30]);

      await flush();
      assert.equal(calls.length, 2);
      assert.deepEqual(calls[1].body.garmentIds, []);

      calls[1].resolve({
        ok: true,
        basket: { garmentIds: [], lastWashedByGarmentId: {}, version: 2, initialized: true },
      });
      const res2 = await push2;
      assert.equal(res2.ok, true);
      assert.deepEqual(loadLaundryBasket('closet_q2').garmentIds, [30]);

      await flush();
      assert.equal(calls.length, 3);
      assert.deepEqual(calls[2].body.garmentIds, [30]);

      calls[2].resolve({
        ok: true,
        basket: { garmentIds: [30], lastWashedByGarmentId: {}, version: 3, initialized: true },
      });
      const res3 = await push3;
      assert.equal(res3.ok, true);
      assert.deepEqual(loadLaundryBasket('closet_q2').garmentIds, [30]);
    })
  );

  it(
    'applies waiting B onto confirmed [A] v2 immediately and sends B with baseVersion 2',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      const { calls, fetcher } = createManualFetcher();

      const prevA = loadLaundryBasket('closet_q3');
      const nextA = toggleLaundryBasketItem(10, 'closet_q3').state;
      const pushA = pushLaundryBasketToServer('closet_q3', nextA, fetcher, { previous: prevA });
      await flush();
      assert.equal(calls.length, 1);

      const prevB = loadLaundryBasket('closet_q3');
      const nextB = toggleLaundryBasketItem(20, 'closet_q3').state;
      const pushB = pushLaundryBasketToServer('closet_q3', nextB, fetcher, { previous: prevB });

      calls[0].resolve({
        ok: true,
        basket: { garmentIds: [10], lastWashedByGarmentId: {}, version: 2, initialized: true },
      });
      const resA = await pushA;
      assert.equal(resA.ok, true);
      assert.deepEqual(loadLaundryBasket('closet_q3').garmentIds, [10, 20]);
      assert.equal(loadLaundryBasket('closet_q3').version, 2);

      await flush();
      assert.equal(calls.length, 2);
      assert.deepEqual(calls[1].body.garmentIds, [10, 20]);
      assert.equal(calls[1].body.baseVersion, 2);

      calls[1].resolve({
        ok: true,
        basket: { garmentIds: [10, 20], lastWashedByGarmentId: {}, version: 3, initialized: true },
      });
      const resB = await pushB;
      assert.equal(resB.ok, true);
      assert.deepEqual(loadLaundryBasket('closet_q3').garmentIds, [10, 20]);
      assert.equal(loadLaundryBasket('closet_q3').version, 3);
    })
  );

  it(
    'restores washed garment and strips failed completion and wash date before waiting B sends on 500',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      const { calls, fetcher } = createManualFetcher();

      toggleLaundryBasketItem(10, 'closet_q4');
      const prevWash = loadLaundryBasket('closet_q4');
      const comp = { id: 'comp_fail_500', washDate: '2026-12-26', garmentIds: [10] };
      const afterWash = markLaundryItemsWashed([10], comp, 'closet_q4');
      const pushWash = pushLaundryBasketToServer('closet_q4', afterWash, fetcher, {
        previous: prevWash,
      });

      await flush();
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0].body.garmentIds, []);
      assert.ok(
        Object.prototype.hasOwnProperty.call(
          calls[0].body.lastWashedByGarmentId as Record<string, unknown>,
          '10'
        )
      );
      assert.deepEqual(
        (calls[0].body.completions as Array<{ id: string }>).map((c) => c.id),
        ['comp_fail_500']
      );

      const prevB = loadLaundryBasket('closet_q4');
      const nextB = toggleLaundryBasketItem(20, 'closet_q4').state;
      const pushB = pushLaundryBasketToServer('closet_q4', nextB, fetcher, { previous: prevB });

      calls[0].reject(makeStatusError(500, 'server error'));
      const resWash = await pushWash;
      assert.equal(resWash.ok, false);
      assert.deepEqual(resWash.state.garmentIds, [10, 20]);
      assert.deepEqual(resWash.state.lastWashedByGarmentId, {});
      assert.equal(resWash.state.completions, undefined);

      await flush();
      assert.equal(calls.length, 2);
      assert.deepEqual(calls[1].body.garmentIds, [10, 20]);
      assert.deepEqual(calls[1].body.lastWashedByGarmentId, {});
      assert.equal(calls[1].body.completions, undefined);

      calls[1].resolve({
        ok: true,
        basket: { garmentIds: [10, 20], lastWashedByGarmentId: {}, version: 2, initialized: true },
      });
      const resB = await pushB;
      assert.equal(resB.ok, true);
      assert.deepEqual(loadLaundryBasket('closet_q4').garmentIds, [10, 20]);
      assert.deepEqual(loadLaundryBasket('closet_q4').lastWashedByGarmentId, {});
      assert.equal(loadLaundryBasket('closet_q4').completions, undefined);
    })
  );

  it(
    'rebases waiting B onto 409 conflict basket [C] v7 and sends [C, B] with baseVersion 7',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      const { calls, fetcher } = createManualFetcher();

      const prevA = loadLaundryBasket('closet_q5');
      const nextA = toggleLaundryBasketItem(10, 'closet_q5').state;
      const pushA = pushLaundryBasketToServer('closet_q5', nextA, fetcher, { previous: prevA });
      await flush();
      assert.equal(calls.length, 1);

      const prevB = loadLaundryBasket('closet_q5');
      const nextB = toggleLaundryBasketItem(20, 'closet_q5').state;
      const pushB = pushLaundryBasketToServer('closet_q5', nextB, fetcher, { previous: prevB });

      calls[0].reject(
        makeStatusError(409, 'conflict', {
          basket: { garmentIds: [30], lastWashedByGarmentId: {}, version: 7, initialized: true },
        })
      );
      const resA = await pushA;
      assert.equal(resA.ok, false);
      assert.equal(resA.conflict, true);
      assert.deepEqual(loadLaundryBasket('closet_q5').garmentIds, [30, 20]);
      assert.equal(loadLaundryBasket('closet_q5').version, 7);

      await flush();
      assert.equal(calls.length, 2);
      assert.deepEqual(calls[1].body.garmentIds, [30, 20]);
      assert.equal(calls[1].body.baseVersion, 7);

      calls[1].resolve({
        ok: true,
        basket: { garmentIds: [30, 20], lastWashedByGarmentId: {}, version: 8, initialized: true },
      });
      const resB = await pushB;
      assert.equal(resB.ok, true);
      assert.deepEqual(loadLaundryBasket('closet_q5').garmentIds, [30, 20]);
      assert.equal(loadLaundryBasket('closet_q5').version, 8);
    })
  );
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import vm from 'node:vm';
import type { BodyShapeKey } from '../../src/contracts/carbonDesignContract.ts';
import { getCurrentDeviceMemberId, setCurrentDeviceMemberId } from '../../src/services/deviceOwner.ts';
import { normalizeBodyShape } from '../../src/services/parametricAvatar3D.ts';
import { submitPickupRequestApi } from '../../src/services/pickupClient.ts';
import {
  ACCOUNT_DELETE_UNCONFIRMED_MESSAGE,
  ApiError,
  apiFetch,
  setCookieSessionActive,
  setSampleDemoMode,
  setStoredToken,
  PackingWriteSupersededError,
  writePackingList,
} from '../../src/utils/api.ts';
import { normalizeBodyShapeKey } from '../../src/utils/bodyAnthropometrics.js';
import { pushBackHandler } from '../../src/utils/nativeBridge.ts';
import {
  AUTH_CONTEXT_CHANGED_MESSAGE,
  SHARED_CLOSET_OFFLINE_EXPIRED_CODE,
  applyOptimisticLocalMutation,
  captureOfflineAuthContext,
  enqueueOfflineMutation,
  flushOfflineQueue,
  getOfflineUserScope,
  getQueuedMutationCount,
  getSharedClosetExpiryState,
  purgeAllLocalUserData,
  readCachedResponse,
  readCachedResponseWithStatus,
  setOfflineDefaultClosetKey,
  setOfflineUserScope,
  subscribeOfflineSync,
  writeCachedResponse,
} from '../../src/utils/offlineSync.ts';

const originalFetch = globalThis.fetch;

afterEach(async () => {
  globalThis.fetch = originalFetch;
  await purgeAllLocalUserData();
});

describe('Phase 3: Client API Gateway Guard, Offline Sync Dead-Letter/Retry & Type Alignment', () => {
  it('keeps decrypted account exports out of the offline cache', async () => {
    const backup = { pickupRequests: [{ accessNote: 'private' }] };
    globalThis.fetch = async () => Response.json({ backup });
    for (const path of ['/account/export', '/account/export?format=json']) {
      assert.deepEqual(await apiFetch(path), { backup });
      assert.equal(await readCachedResponse(path), null);
    }
  });

  it('stops a pickup submission if the account changes while consent is pending', async () => {
    const controller = new AbortController();
    const calls: string[] = [];
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      controller.abort();
      return Response.json({ granted: true });
    };
    const submission = submitPickupRequestApi({
      garmentIds: [1],
      service: 'care',
      preferredDate: '2026-12-23',
      preferredTimeSlot: 'morning',
      addressLine: 'Example address',
      phone: '010-0000-0000',
      accessNote: 'private',
    }, controller.signal);
    await assert.rejects(submission, { name: 'AbortError' });
    assert.equal(calls.length, 1);
    assert.ok(calls[0].endsWith('/pickup/consent'));
  });

  it('does not fall back to standalone data on non-JSON 401/403/429 gateway responses', async () => {
    for (const status of [401, 403, 429]) {
      globalThis.fetch = (async () =>
        new Response('<html>Gateway Denied</html>', {
          status,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })) as typeof fetch;

      await assert.rejects(
        () => apiFetch('/garments?closet=husband'),
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.equal(err.status, status);
          assert.equal(err.isBackendUnavailable, false);
          return true;
        }
      );
    }
  });

  it('fails closed without queuing for server-only garment lookups while still queuing garment patches', async () => {
    const unavailableMsg = '지금은 연결할 수 없어요. 잠시 후 다시 시도해 주세요.';
    const body = JSON.stringify({ photo: 'data:image/jpeg;base64,test' });
    const paths = [
      '/garments/vision-analyze',
      '/garments/outfit-ingest',
      '/garments/order-ingest',
      '/garments/web-lookup',
      '/garments/studio-cutout',
      '/garments/tag-inspect',
      '/garments/url-ingest',
      '/garments/screenshot-ingest',
    ];

    for (const path of paths) {
      globalThis.fetch = (async () =>
        new Response('<html>Bad Gateway</html>', {
          status: 503,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })) as typeof fetch;

      await assert.rejects(
        () => apiFetch(path, { method: 'POST', body }),
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.equal(err.message, unavailableMsg);
          assert.equal(err.status, 503);
          assert.equal(err.isBackendUnavailable, true);
          return true;
        }
      );
      assert.equal(await getQueuedMutationCount(), 0);

      globalThis.fetch = (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;

      await assert.rejects(
        () => apiFetch(path, { method: 'POST', body }),
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.equal(err.message, unavailableMsg);
          assert.equal(err.status, 0);
          assert.equal(err.isBackendUnavailable, true);
          return true;
        }
      );
      assert.equal(await getQueuedMutationCount(), 0);

      globalThis.fetch = (async () =>
        Response.json({ error: 'X' }, { status: 503 })) as typeof fetch;

      await assert.rejects(
        () => apiFetch(path, { method: 'POST', body }),
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.equal(err.message, 'X');
          assert.equal(err.status, 503);
          return true;
        }
      );
      assert.equal(await getQueuedMutationCount(), 0);
    }

    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    await apiFetch('/garments/1', { method: 'PATCH', body: JSON.stringify({ memo: 'a' }) });
    assert.equal(await getQueuedMutationCount(), 1);
  });

  it('dead-letters permanent 4xx mutations, invalidates optimistic cache, and notifies listeners', async () => {
    await writeCachedResponse('/garments?closet=husband', {
      garments: [{ id: -999, name: 'Optimistic Phantom Coat' }],
    });

    await enqueueOfflineMutation({
      path: '/garments',
      method: 'POST',
      body: { name: 'Invalid Garment', closet_owner: 'husband' },
      tempId: -999,
    });
    assert.equal(await getQueuedMutationCount(), 1);

    const events: Array<{ queuedCount: number; deadLettered?: number }> = [];
    const unsub = subscribeOfflineSync((snap) => events.push(snap));

    try {
      const flushed = await flushOfflineQueue(async () => {
        throw new ApiError('Validation failed', { status: 422, isBackendUnavailable: false });
      });
      assert.equal(flushed, 0);
      assert.equal(await getQueuedMutationCount(), 0);

      // Optimistic cache for /garments must be invalidated so phantom item disappears
      const afterCache = await readCachedResponse('/garments?closet=husband');
      assert.equal(afterCache, null);

      const deadLetters = await readCachedResponse<{ items?: Array<{ status: number }> }>(
        '__dead_letter_mutations__'
      );
      assert.equal(deadLetters?.items?.length, 1);
      assert.equal(deadLetters?.items?.[0]?.status, 422);
      assert.ok(events.some((e) => (e.deadLettered ?? 0) >= 1));
    } finally {
      unsub();
    }
  });

  it('caps transient 5xx retries at 5 attempts so subsequent queued mutations are unblocked', async () => {
    await enqueueOfflineMutation({
      path: '/outfits',
      method: 'POST',
      body: { name: 'Poisoned Outfit' },
    });
    await enqueueOfflineMutation({
      path: '/wear-logs',
      method: 'POST',
      body: { worn_date: '2026-11-15', note: 'Healthy Log' },
    });

    const sendStub = async (reqPath: string): Promise<Record<string, unknown>> => {
      if (reqPath === '/outfits') {
        throw new ApiError('Upstream 500', { status: 500, isBackendUnavailable: false });
      }
      return { ok: true, id: 77 };
    };

    // Attempts 1..4 keep the transient item queued
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const flushed = await flushOfflineQueue(sendStub);
      assert.equal(flushed, 0);
      assert.equal(await getQueuedMutationCount(), 2);
    }

    // Attempt 5 reaches retry cap, dead-letters /outfits, and flushes /wear-logs in the same pass
    const finalFlushed = await flushOfflineQueue(sendStub);
    assert.equal(finalFlushed, 1);
    assert.equal(await getQueuedMutationCount(), 0);
  });

  it('preserves label instructions on a locally saved garment', async () => {
    const details = { care_profile: { rawLabelText: { waterTempC: '50°C' } } };
    const saved = await applyOptimisticLocalMutation('/garments', 'POST', {
      category: 'top', garment_details: details,
    }, false);
    assert.deepEqual((saved.garment as Record<string, unknown>).garment_details, details);
  });

  it('serializes ticks per list and returns only the latest snapshot for display', async () => {
    const sent: string[] = [];
    let finishFirst!: (reply: Response) => void;
    globalThis.fetch = async (url, init) => {
      const { toggleKey, checked } = JSON.parse(String(init?.body));
      sent.push([String(url).split('/').pop(), toggleKey, checked].join('/'));
      if (sent.length === 1) return new Promise<Response>(resolve => { finishFirst = resolve; });
      return Response.json({ items: [toggleKey, checked] });
    };
    const tick = (id: number, toggleKey: string, checked: boolean) =>
      writePackingList(id, { method: 'PATCH', body: JSON.stringify({ toggleKey, checked }) });
    const first = tick(5, 'a', true);
    const second = tick(5, 'b', true);
    const last = tick(5, 'b', false);
    assert.deepEqual(await tick(6, 'c', true), { items: ['c', true] });
    assert.deepEqual(sent, ['5/a/true', '6/c/true']);
    finishFirst(Response.json({ items: ['a', true] }));
    assert.deepEqual(await Promise.all([first, second, last]), [undefined, undefined, { items: ['b', false] }]);
    assert.deepEqual(sent, ['5/a/true', '6/c/true', '5/b/true', '5/b/false']);
  });

  it('continues after an older packing write fails, and says so without a stale reload', async () => {
    let calls = 0;
    globalThis.fetch = async () => ++calls === 1
      ? Response.json({ error: 'Invalid item' }, { status: 422 })
      : Response.json({ items: [] });
    const edit = () => writePackingList(5, { method: 'PATCH', body: '{"items":[]}' });
    const [older, newer] = await Promise.allSettled([edit(), edit()]);
    assert.ok(older.status === 'rejected' && older.reason instanceof PackingWriteSupersededError);
    assert.deepEqual(newer, { status: 'fulfilled', value: { items: [] } });
    assert.equal(calls, 2);
  });

  it('swaps one packing item in the offline copy and leaves the others', async () => {
    const path = '/packing-lists?closet=swap';
    const items = [
      { key: 'g-1', garment_id: 1, name: 'Coat', day: 2, checked: true, packed: true },
      { key: 'hat', garment_id: null, name: 'Hat', checked: true, packed: true },
    ];
    await writeCachedResponse(path, { lists: [{ id: 7, items }] });
    const swap = (fromKey: string, id: number) => applyOptimisticLocalMutation('/packing-lists/7', 'PATCH',
      { swaps: [{ fromKey, item: { key: `g-${id}`, garment_id: id, name: `No. ${id}` } }] }, true);
    const swapped = [{ key: 'g-2', garment_id: 2, name: 'No. 2', day: 2, checked: false, packed: false }, items[1]];
    assert.deepEqual((await swap('g-1', 2)).items, swapped);
    assert.deepEqual((await swap('g-1', 3)).items, swapped, 'gone already');
    assert.deepEqual((await swap('hat', 2)).items, swapped, 'on the list already');
    assert.deepEqual(await readCachedResponse(path), { lists: [{ id: 7, items: swapped }] });
  });

  it('keeps both packing flags in sync on explicit replay, legacy toggles and structural edits', async () => {
    for (const queue of [true, false]) {
      const path = (queue ? '' : 'demo:') + '/packing-lists?closet=sample';
      const hat = { key: 'hat', name: 'Hat' };
      await writeCachedResponse(path, { lists: [{ id: 5, items: [{ ...hat, checked: false, packed: false }] }] });
      const patch = (body: object) => applyOptimisticLocalMutation('/packing-lists/5', 'PATCH', body, queue);
      const packed = { ...hat, checked: true, packed: true };
      for (let replay = 0; replay < 2; replay++) {
        assert.deepEqual((await patch({ toggleKey: 'hat', checked: true })).items, [packed]);
      }
      assert.deepEqual((await patch({ items: [hat] })).items, [packed]);
      assert.deepEqual(await readCachedResponse(path), { lists: [{ id: 5, items: [packed] }] });
      assert.deepEqual((await patch({ items: [{ ...hat, garment_id: null }] })).items,
        [{ ...packed, garment_id: null }]);
      assert.deepEqual((await patch({ items: [hat] })).items, [packed]);
      assert.deepEqual((await patch({ toggleKey: 'hat', checked: 'false' })).items, [packed]);
      assert.deepEqual((await patch({ toggleKey: 'hat' })).items, [{ ...hat, checked: false, packed: false }]);
      assert.deepEqual((await patch({ items: [{ ...hat, checked: true }] })).items, [packed]);
    }
  });

  it('replays a tick against the same item when the trip was created offline', async () => {
    const { list } = await applyOptimisticLocalMutation('/packing-lists', 'POST', {});
    const { id, items } = list as { id: number; items: { key: string }[] };
    const tick = { toggleKey: items[0].key, checked: true };
    await applyOptimisticLocalMutation('/packing-lists/' + id, 'PATCH', tick);
    const sent: unknown[] = [];
    await flushOfflineQueue(async (path, options) => {
      const body = JSON.parse(options.body!);
      sent.push([path, body.items?.map((item: { key: string }) => item.key) ??
        { toggleKey: body.toggleKey, checked: body.checked }]);
      return { list: { id: 11 } };
    });
    assert.deepEqual(sent, [
      ['/packing-lists', items.map(item => item.key)],
      ['/packing-lists/11', tick],
    ]);
  });

  it('dates offline packing lists and wears with the local day, not the UTC day', async (t) => {
    const prevTz = process.env.TZ;
    process.env.TZ = 'Asia/Seoul';
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T22:30:00Z') });
    try {
      const packed = await applyOptimisticLocalMutation('/packing-lists', 'POST', { items: [] });
      const list = packed.list as Record<string, unknown>;
      assert.equal(list.start_date, '2026-12-27');
      assert.equal(list.end_date, '2026-12-27');

      await writeCachedResponse('/garments?closet=husband', {
        garments: [{ id: 7, closet_owner: 'husband', name: 'Knit', price: 1000, wear_count: 0 }],
      });
      const worn = await applyOptimisticLocalMutation('/garments/7/wear', 'POST', {});
      assert.equal((worn.garment as Record<string, unknown>).last_worn_date, '2026-12-27');
    } finally {
      t.mock.timers.reset();
      if (prevTz === undefined) delete process.env.TZ;
      else process.env.TZ = prevTz;
    }
  });

  it('manages back handler stack immutably on registration and unregistration', () => {
    let calledA = false;
    let calledB = false;
    const unsubA = pushBackHandler(() => {
      calledA = true;
    });
    const unsubB = pushBackHandler(() => {
      calledB = true;
    });
    unsubB();
    unsubA();
    assert.equal(calledA, false);
    assert.equal(calledB, false);
  });

  it('aligns all contract BodyShapeKey literals across anthropometrics and 3D avatar normalizers', () => {
    const allContractKeys: BodyShapeKey[] = [
      'slim_lean',
      'skinny_fat',
      'standard_balanced',
      'upper_developed',
      'lower_developed',
      'athletic_muscular',
      'plus_curvy',
    ];
    for (const key of allContractKeys) {
      const canonical = normalizeBodyShapeKey(key);
      assert.ok(canonical !== null, `normalizeBodyShapeKey(${key}) should not return null`);
      const avatarKey = normalizeBodyShape(key);
      assert.equal(typeof avatarKey, 'string');
    }
  });

  it('does not fall back to standalone deletion when DELETE /auth/account fails or returns 503', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    await assert.rejects(
      () => apiFetch('/auth/account', { method: 'DELETE' }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.message, ACCOUNT_DELETE_UNCONFIRMED_MESSAGE);
        assert.equal(err.status, 0);
        assert.equal(err.isBackendUnavailable, true);
        assert.equal(err.isTimeout, undefined);
        return true;
      }
    );

    globalThis.fetch = (async () =>
      Response.json({ error: 'Service unavailable' }, { status: 503 })) as typeof fetch;

    await assert.rejects(
      () => apiFetch('/auth/account', { method: 'DELETE' }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.message, ACCOUNT_DELETE_UNCONFIRMED_MESSAGE);
        assert.equal(err.status, 503);
        assert.equal(err.isBackendUnavailable, true);
        assert.equal(err.isTimeout, undefined);
        return true;
      }
    );
  });

  it('keeps queued mutations visible across token scope changes for the same member only', async () => {
    const prevMemberId = getCurrentDeviceMemberId();
    const prevScope = getOfflineUserScope();
    try {
      setCurrentDeviceMemberId('7');
      setOfflineUserScope('scope_a');
      await enqueueOfflineMutation({
        path: '/garments',
        method: 'POST',
        body: { name: 'Member 7 Coat', closet_owner: 'husband' },
      });
      assert.equal(await getQueuedMutationCount(), 1);

      setOfflineUserScope('scope_b');
      assert.equal(await getQueuedMutationCount(), 1);

      setCurrentDeviceMemberId('8');
      assert.equal(await getQueuedMutationCount(), 0);
    } finally {
      setCurrentDeviceMemberId(prevMemberId);
      setOfflineUserScope(prevScope === 'default' ? null : prevScope);
    }
  });

  it('serves fresh GET /outfits and backs off retries while a queued /calendar POST fails 500', async () => {
    const prevMemberId = getCurrentDeviceMemberId();
    const prevScope = getOfflineUserScope();
    try {
      setCurrentDeviceMemberId('7');
      setCookieSessionActive(true, '7');
      await writeCachedResponse('/outfits', {
        outfits: [{ id: 1, title: 'Old Cached Outfit' }],
      });
      await enqueueOfflineMutation({
        path: '/calendar',
        method: 'POST',
        body: { worn_date: '2026-12-20', status: 'worn' },
      });

      const calls: Array<{ method: string; url: string }> = [];
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const method = String(init?.method || 'GET').toUpperCase();
        const urlStr = String(url);
        calls.push({ method, url: urlStr });
        if (method === 'POST' && urlStr.endsWith('/calendar')) {
          return Response.json({ error: 'Boom' }, { status: 500 });
        }
        if (method === 'GET' && urlStr.endsWith('/outfits')) {
          return Response.json({ outfits: [{ id: 2, title: 'Fresh Outfit' }] });
        }
        return Response.json({});
      }) as typeof fetch;

      const first = await apiFetch<Record<string, unknown>>('/outfits');
      assert.deepEqual(first, { outfits: [{ id: 2, title: 'Fresh Outfit' }] });
      assert.equal('_fromOfflineCache' in first, false);
      assert.equal(
        calls.filter((c) => c.method === 'POST' && c.url.endsWith('/calendar')).length,
        1
      );

      const second = await apiFetch<Record<string, unknown>>('/outfits');
      assert.deepEqual(second, { outfits: [{ id: 2, title: 'Fresh Outfit' }] });
      assert.equal('_fromOfflineCache' in second, false);
      assert.equal(
        calls.filter((c) => c.method === 'POST' && c.url.endsWith('/calendar')).length,
        1
      );
    } finally {
      setCookieSessionActive(false);
      setCurrentDeviceMemberId(prevMemberId);
      setOfflineUserScope(prevScope === 'default' ? null : prevScope);
    }
  });

  it('preserves omitted details on a standalone garment edit', async (t) => {
    const { handleStandaloneApiFallback } = await import('../../src/utils/standaloneFallback.ts');
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const storage = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    });
    const created = await handleStandaloneApiFallback('/garments', { method: 'POST', body: { category: 'bottom' } });
    const path = `/garments/${(created.garment as { id: number }).id}`;
    const edit = (garment_details: object) => handleStandaloneApiFallback(path, { method: 'PATCH', body: { garment_details } });
    await edit({ rise: 'high', waist_type: 'elastic' });
    const updated = await edit({ belt_compatible: false, rise: null });
    assert.deepEqual((updated.garment as Record<string, unknown>).garment_details, {
      waist_type: 'elastic', belt_compatible: false,
    });
  });

  it('keeps edited garment detail fields in the returned garment and cache on offline PATCH /garments/1', async () => {
    await writeCachedResponse('/garments?closet=husband', {
      garments: [
        {
          id: 1,
          closet_owner: 'husband',
          name: 'Coat',
          category: 'outer',
          subcategory: 'coat',
          brand: 'Test',
          price: 100000,
          wear_count: 2,
          status: 'active',
          is_favorite: false,
          fabric: '코튼',
          fit_note: '기존 핏 메모',
          purchase_store: '기존 매장',
          care_tip: '일반 세탁',
          garment_details: { rise: 'mid', waist_type: 'elastic', care_profile: { waterTempC: 30 } },
        },
      ],
    });

    const res = await applyOptimisticLocalMutation('/garments/1', 'PATCH', {
      fabric: '울',
      fit_note: '어깨 넉넉',
      purchase_store: '명동점',
      care_tip: '드라이클리닝',
      garment_details: { rise: null, belt_compatible: false, care_profile: { needsLaundryNet: true } },
    });
    const returned = res.garment as Record<string, unknown>;
    assert.equal(returned.fabric, '울');
    assert.equal(returned.fit_note, '어깨 넉넉');
    assert.equal(returned.purchase_store, '명동점');
    assert.equal(returned.care_tip, '드라이클리닝');
    assert.equal(returned.offlinePending, true);

    const cached = await readCachedResponse<{ garments?: Array<Record<string, unknown>> }>(
      '/garments?closet=husband'
    );
    const cachedGarment = cached?.garments?.[0];
    assert.equal(cachedGarment?.fabric, '울');
    assert.equal(cachedGarment?.fit_note, '어깨 넉넉');
    assert.equal(cachedGarment?.purchase_store, '명동점');
    assert.equal(cachedGarment?.care_tip, '드라이클리닝');
    assert.equal(cachedGarment?.offlinePending, true);
    assert.deepEqual(returned.garment_details, {
      waist_type: 'elastic', belt_compatible: false, care_profile: { waterTempC: 30, needsLaundryNet: true },
    });
    assert.deepEqual(cachedGarment?.garment_details, returned.garment_details);

    const memoRes = await applyOptimisticLocalMutation('/garments/1', 'PATCH', {
      memo: '메모만 수정',
    });
    const memoReturned = memoRes.garment as Record<string, unknown>;
    assert.equal(memoReturned.memo, '메모만 수정');
    assert.equal(memoReturned.fit_note, '어깨 넉넉');
    const memoCached = await readCachedResponse<{ garments?: Array<Record<string, unknown>> }>(
      '/garments?closet=husband'
    );
    assert.equal(memoCached?.garments?.[0]?.fit_note, '어깨 넉넉');
  });

  it('updates calendar fields and preserves omitted ones on offline PATCH /calendar/5', async () => {
    const husbandCoat = { id: 1, name: 'Husband Coat', closet_owner: 'husband' };
    const existingCap = { id: 99, name: 'Existing Cap' };
    await writeCachedResponse('/garments?closet=husband', { garments: [husbandCoat] });
    await writeCachedResponse('/garments?closet=wife', {
      garments: [{ id: 1, name: 'Wife Coat', closet_owner: 'wife' }],
    });
    await writeCachedResponse('/calendar?closet=husband', {
      logs: [
        {
          id: 5,
          closet_owner: 'husband',
          worn_date: '2026-12-20',
          outfit_id: null,
          status: 'planned',
          item_ids: [99],
          items: [existingCap],
          weather_summary: '흐림',
          temp_c: 10,
          note: '이전 메모',
        },
      ],
    });

    await applyOptimisticLocalMutation('/calendar/5', 'PATCH', {
      outfit_id: '12',
      item_ids: ['1', '99'],
      weather_summary: '맑음',
      temp_c: 18,
      note: '출근 기록',
    });

    const afterFull = await readCachedResponse<{ logs?: Array<Record<string, unknown>> }>(
      '/calendar?closet=husband'
    );
    const updatedLog = afterFull?.logs?.[0];
    assert.equal(updatedLog?.outfit_id, 12);
    assert.deepEqual(updatedLog?.item_ids, [1, 99]);
    assert.deepEqual(updatedLog?.items, [husbandCoat, existingCap]);
    assert.equal(updatedLog?.weather_summary, '맑음');
    assert.equal(updatedLog?.temp_c, 18);
    assert.equal(updatedLog?.note, '출근 기록');
    assert.equal(updatedLog?.status, 'planned');
    assert.equal(updatedLog?.worn_date, '2026-12-20');
    assert.equal(updatedLog?.offlinePending, true);

    await applyOptimisticLocalMutation('/calendar/5', 'PATCH', { status: 'worn' });

    const afterStatus = await readCachedResponse<{ logs?: Array<Record<string, unknown>> }>(
      '/calendar?closet=husband'
    );
    const statusLog = afterStatus?.logs?.[0];
    assert.equal(statusLog?.status, 'worn');
    assert.equal(statusLog?.worn_date, '2026-12-20');
    assert.equal(statusLog?.outfit_id, 12);
    assert.deepEqual(statusLog?.item_ids, [1, 99]);
    assert.deepEqual(statusLog?.items, [husbandCoat, existingCap]);
    assert.equal(statusLog?.weather_summary, '맑음');
    assert.equal(statusLog?.temp_c, 18);
    assert.equal(statusLog?.note, '출근 기록');
    assert.equal(statusLog?.offlinePending, true);
  });

  it('guards in-flight GET/export/write responses across member switches while allowing same-member refresh and /auth/*', async () => {
    const createMemoryStorage = (): Storage => {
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
    };
    const createDeferred = <T,>() => {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    };

    const prevMemberId = getCurrentDeviceMemberId();
    const prevScope = getOfflineUserScope();
    const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });

    try {
      setSampleDemoMode(false);

      // Member A GET arrives after Member B signs in -> rejected and not cached
      setCurrentDeviceMemberId('7');
      setStoredToken('tok_member_a_111111111111');
      const getStarted = createDeferred<void>();
      const getGate = createDeferred<Response>();
      globalThis.fetch = (async () => {
        getStarted.resolve();
        return getGate.promise;
      }) as typeof fetch;
      const pendingGet = apiFetch('/garments?closet=husband');
      await getStarted.promise;
      setCurrentDeviceMemberId('8');
      setStoredToken('tok_member_b_222222222222');
      getGate.resolve(Response.json({ garments: [{ id: 1, name: 'Member A Coat' }] }));
      await assert.rejects(
        () => pendingGet,
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 0 &&
          err.message === AUTH_CONTEXT_CHANGED_MESSAGE
      );
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(await readCachedResponse('/garments?closet=husband'), null);

      // Member A /account/export arrives after Member B signs in -> rejected and never cached
      setCurrentDeviceMemberId('7');
      setStoredToken('tok_member_a_111111111111');
      const exportStarted = createDeferred<void>();
      const exportGate = createDeferred<Response>();
      globalThis.fetch = (async () => {
        exportStarted.resolve();
        return exportGate.promise;
      }) as typeof fetch;
      const pendingExport = apiFetch('/account/export');
      await exportStarted.promise;
      setCurrentDeviceMemberId('8');
      setStoredToken('tok_member_b_222222222222');
      exportGate.resolve(Response.json({ backup: { pickupRequests: [{ accessNote: 'A' }] } }));
      await assert.rejects(
        () => pendingExport,
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 0 &&
          err.message === AUTH_CONTEXT_CHANGED_MESSAGE
      );
      assert.equal(await readCachedResponse('/account/export'), null);

      // Same member A token refresh does not break an in-flight GET
      setCurrentDeviceMemberId('7');
      setStoredToken('tok_member_a_111111111111');
      const refreshStarted = createDeferred<void>();
      const refreshGate = createDeferred<Response>();
      globalThis.fetch = (async () => {
        refreshStarted.resolve();
        return refreshGate.promise;
      }) as typeof fetch;
      const pendingRefreshGet = apiFetch<{ garments: Array<{ id: number; name: string }> }>(
        '/garments?closet=husband'
      );
      await refreshStarted.promise;
      setStoredToken('tok_member_a_refreshed_999');
      refreshGate.resolve(Response.json({ garments: [{ id: 2, name: 'Member A Fresh Coat' }] }));
      assert.deepEqual(await pendingRefreshGet, {
        garments: [{ id: 2, name: 'Member A Fresh Coat' }],
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.deepEqual(await readCachedResponse('/garments?closet=husband'), {
        garments: [{ id: 2, name: 'Member A Fresh Coat' }],
      });

      // Member A successful write arrives after Member B signs in -> rejected, nothing queued/cached
      setCurrentDeviceMemberId('7');
      setStoredToken('tok_member_a_111111111111');
      const writeStarted = createDeferred<void>();
      const writeGate = createDeferred<Response>();
      globalThis.fetch = (async () => {
        writeStarted.resolve();
        return writeGate.promise;
      }) as typeof fetch;
      const pendingWrite = apiFetch('/garments', {
        method: 'POST',
        body: JSON.stringify({ name: 'A Write Coat', closet_owner: 'husband' }),
      });
      await writeStarted.promise;
      setCurrentDeviceMemberId('8');
      setStoredToken('tok_member_b_222222222222');
      writeGate.resolve(Response.json({ garment: { id: 10, name: 'A Write Coat' } }));
      await assert.rejects(
        () => pendingWrite,
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 0 &&
          err.message === AUTH_CONTEXT_CHANGED_MESSAGE
      );
      assert.equal(await getQueuedMutationCount(), 0);
      assert.equal(await readCachedResponse('/garments?closet=husband'), null);

      // /auth/* endpoints stay excluded so sign-in and /auth/me can change auth context
      setCurrentDeviceMemberId('guest');
      setStoredToken(null);
      const authLoginStarted = createDeferred<void>();
      const authLoginGate = createDeferred<Response>();
      globalThis.fetch = (async () => {
        authLoginStarted.resolve();
        return authLoginGate.promise;
      }) as typeof fetch;
      const pendingLogin = apiFetch<{ token: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: 'b', password: 'pw' }),
      });
      await authLoginStarted.promise;
      setCurrentDeviceMemberId('8');
      setStoredToken('tok_member_b_222222222222');
      authLoginGate.resolve(Response.json({ token: 'tok_member_b_222222222222' }));
      assert.deepEqual(await pendingLogin, { token: 'tok_member_b_222222222222' });

      const authMeStarted = createDeferred<void>();
      const authMeGate = createDeferred<Response>();
      globalThis.fetch = (async () => {
        authMeStarted.resolve();
        return authMeGate.promise;
      }) as typeof fetch;
      const pendingMe = apiFetch<{ user: { id: number } }>('/auth/me');
      await authMeStarted.promise;
      setCurrentDeviceMemberId('7');
      setStoredToken('tok_member_a_111111111111');
      authMeGate.resolve(Response.json({ user: { id: 7 } }));
      assert.deepEqual(await pendingMe, { user: { id: 7 } });
    } finally {
      await purgeAllLocalUserData();
      setStoredToken(null);
      setSampleDemoMode(false);
      setCurrentDeviceMemberId(prevMemberId);
      setOfflineUserScope(prevScope === 'default' ? null : prevScope);
      if (prevLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorage);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).localStorage;
      }
    }
  });

  it('skips stale cache writes during async IndexedDB open and hides scoped rows from default scope', async () => {
    type FakeStore = {
      keyPath: string;
      autoIncrement: boolean;
      nextId: number;
      records: Map<unknown, unknown>;
    };
    const dbs = new Map<string, { version: number; stores: Map<string, FakeStore> }>();
    let releaseOpen!: () => void;
    const openGate = new Promise<void>((resolve) => {
      releaseOpen = resolve;
    });
    let gateUsed = false;

    const getDbState = (name: string) => {
      let state = dbs.get(name);
      if (!state) {
        state = { version: 0, stores: new Map<string, FakeStore>() };
        dbs.set(name, state);
      }
      return state;
    };

    const makeFakeDb = (state: { version: number; stores: Map<string, FakeStore> }) => ({
      objectStoreNames: { contains: (name: string) => state.stores.has(name) },
      createObjectStore: (name: string, opts?: { keyPath?: string; autoIncrement?: boolean }) => {
        state.stores.set(name, {
          keyPath: opts?.keyPath || 'key',
          autoIncrement: Boolean(opts?.autoIncrement),
          nextId: 1,
          records: new Map<unknown, unknown>(),
        });
        return {
          createIndex: () => ({}),
          indexNames: { contains: () => false },
        };
      },
      transaction: (_names: string | string[], _mode?: string) => {
        let pendingOps = 0;
        let completeScheduled = false;
        const tx: {
          objectStore: (name: string) => Record<string, unknown>;
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          onabort: (() => void) | null;
        } = {
          objectStore: (name: string) => {
            const store = state.stores.get(name);
            if (!store) throw new Error(`Missing object store: ${name}`);
            const runReq = (fn: () => unknown) => {
              pendingOps += 1;
              const req: { result?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
                onsuccess: null,
                onerror: null,
              };
              queueMicrotask(() => {
                req.result = fn();
                req.onsuccess?.();
                pendingOps -= 1;
                if (pendingOps === 0 && !completeScheduled) {
                  completeScheduled = true;
                  queueMicrotask(() => tx.oncomplete?.());
                }
              });
              return req;
            };
            return {
              get: (key: unknown) => runReq(() => store.records.get(key)),
              getAll: () => runReq(() => Array.from(store.records.values())),
              put: (val: Record<string, unknown>) =>
                runReq(() => {
                  const key = val[store.keyPath];
                  store.records.set(key, val);
                  return key;
                }),
              add: (val: Record<string, unknown>) =>
                runReq(() => {
                  let key = val[store.keyPath];
                  if (store.autoIncrement && key === undefined) {
                    key = store.nextId;
                    store.nextId += 1;
                    val = { ...val, [store.keyPath]: key };
                  }
                  store.records.set(key, val);
                  return key;
                }),
              delete: (key: unknown) =>
                runReq(() => {
                  store.records.delete(key);
                  return undefined;
                }),
              clear: () =>
                runReq(() => {
                  store.records.clear();
                  return undefined;
                }),
            };
          },
          oncomplete: null,
          onerror: null,
          onabort: null,
        };
        return tx;
      },
      close: () => {},
    });

    const fakeIndexedDb = {
      open: (name: string, version = 1) => {
        const req: {
          result?: ReturnType<typeof makeFakeDb>;
          onupgradeneeded: (() => void) | null;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
          onblocked: (() => void) | null;
        } = {
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        const finishOpen = () => {
          const state = getDbState(name);
          req.result = makeFakeDb(state);
          if (version > state.version) {
            state.version = version;
            req.onupgradeneeded?.();
          }
          req.onsuccess?.();
        };
        if (!gateUsed && name === 'ainventory_offline_v1') {
          gateUsed = true;
          void openGate.then(finishOpen);
        } else {
          queueMicrotask(finishOpen);
        }
        return req;
      },
      deleteDatabase: (name: string) => {
        dbs.delete(name);
        const req: { onsuccess: (() => void) | null; onerror: (() => void) | null; onblocked: (() => void) | null } = {
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    };

    const prevIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    const prevMemberId = getCurrentDeviceMemberId();
    const prevScope = getOfflineUserScope();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIndexedDb as unknown as IDBFactory,
      configurable: true,
      writable: true,
    });

    try {
      setCurrentDeviceMemberId('7');
      setOfflineUserScope('scope_a');
      const ctxA = captureOfflineAuthContext();
      const pendingWrite = writeCachedResponse(
        '/garments?closet=husband',
        { garments: [{ id: 1, name: 'Stale A Coat' }] },
        { authContext: ctxA }
      );
      setCurrentDeviceMemberId('8');
      setOfflineUserScope('scope_b');
      releaseOpen();
      await pendingWrite;

      const cacheRecords = dbs.get('ainventory_offline_v1')?.stores.get('kv_cache')?.records;
      assert.ok(cacheRecords);
      assert.equal(cacheRecords.size, 0);
      assert.equal(await readCachedResponse('/garments?closet=husband'), null);

      // Default (logged-out) scope must not read a scoped member row
      cacheRecords.set('/garments?closet=husband', {
        key: '/garments?closet=husband',
        data: { garments: [{ id: 2, name: 'Member A Row' }] },
        userScope: 'scope_a',
        updatedAt: Date.now(),
      });
      setCurrentDeviceMemberId('guest');
      setOfflineUserScope(null);
      assert.equal(await readCachedResponse('/garments?closet=husband'), null);
    } finally {
      await purgeAllLocalUserData();
      setCurrentDeviceMemberId(prevMemberId);
      setOfflineUserScope(prevScope === 'default' ? null : prevScope);
      if (prevIndexedDb) {
        Object.defineProperty(globalThis, 'indexedDB', prevIndexedDb);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).indexedDB;
      }
    }
  });

  it('keeps notification preference and push subscribe calls online-only without queuing', async () => {
    const unavailableMsg = '지금은 연결할 수 없어요. 잠시 후 다시 시도해 주세요.';
    const cases: Array<{ path: string; method: string; body: string }> = [
      {
        path: '/notifications/push/subscribe',
        method: 'POST',
        body: JSON.stringify({ endpoint: 'https://push.example/sub', keys: {}, platform: 'web' }),
      },
      {
        path: '/notifications/prefs',
        method: 'PUT',
        body: JSON.stringify({ dailyWeatherEnabled: true, sleeperWeeklyEnabled: false }),
      },
      {
        path: '/notifications/prefs?source=settings',
        method: 'PATCH',
        body: JSON.stringify({ dailyWeatherEnabled: false }),
      },
    ];

    for (const c of cases) {
      globalThis.fetch = (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;

      await assert.rejects(
        () => apiFetch(c.path, { method: c.method, body: c.body }),
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.equal(err.message, unavailableMsg);
          assert.equal(err.status, 0);
          assert.equal(err.isBackendUnavailable, true);
          return true;
        }
      );
      assert.equal(await getQueuedMutationCount(), 0);
    }
  });

  it('aborts /vton/synthesize retry without sending again and rejects late /garments/:id/life answers after account switch', async () => {
    const createMemoryStorage = (): Storage => {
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
    };

    const prevMemberId = getCurrentDeviceMemberId();
    const prevScope = getOfflineUserScope();
    const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevSetTimeout = globalThis.setTimeout;
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });

    try {
      setSampleDemoMode(false);

      // /vton/synthesize: account switch during the 1.5 s retry wait sends nothing the second time
      setCurrentDeviceMemberId('7');
      setStoredToken('tok_member_a_111111111111');
      let markRetryWaitStarted!: () => void;
      const retryWaitStarted = new Promise<void>((resolve) => {
        markRetryWaitStarted = resolve;
      });
      let releaseRetryWait!: () => void;
      globalThis.setTimeout = ((
        fn: (...args: unknown[]) => void,
        ms?: number,
        ...args: unknown[]
      ) => {
        if (ms === 1500) {
          releaseRetryWait = () => fn(...args);
          markRetryWaitStarted();
          return 0 as unknown as ReturnType<typeof setTimeout>;
        }
        return prevSetTimeout(fn, ms, ...args);
      }) as unknown as typeof setTimeout;

      let synthesizeCalls = 0;
      globalThis.fetch = (async () => {
        synthesizeCalls += 1;
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;

      const pendingSynthesize = apiFetch('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ photo: 'member-a-photo' }),
      });
      await retryWaitStarted;
      assert.equal(synthesizeCalls, 1);

      setCurrentDeviceMemberId('8');
      setStoredToken('tok_member_b_222222222222');
      releaseRetryWait();

      await assert.rejects(
        () => pendingSynthesize,
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 0 &&
          err.message === AUTH_CONTEXT_CHANGED_MESSAGE
      );
      assert.equal(synthesizeCalls, 1);

      // Profile saves: member A's failed write must not become member B's local profile
      for (const [path, method] of [
        ['/auth/profile', 'PATCH'],
        ['/profile/config', 'PUT'],
      ] as const) {
        setCurrentDeviceMemberId('7');
        setStoredToken('tok_member_a_111111111111');
        globalThis.fetch = (async () => {
          setCurrentDeviceMemberId('8');
          setStoredToken('tok_member_b_222222222222');
          throw new TypeError('Failed to fetch');
        }) as typeof fetch;
        const before = localStorage.length;
        await assert.rejects(
          () => apiFetch(path, { method, body: JSON.stringify({ handedness: 'left' }) }),
          (err: unknown) => err instanceof ApiError && err.message === AUTH_CONTEXT_CHANGED_MESSAGE
        );
        assert.equal(localStorage.length, before, `${path} wrote nothing for the next member`);
      }

      // The same member's token refresh during a long fitting keeps the answer
      setCurrentDeviceMemberId('7');
      setStoredToken('tok_member_a_111111111111');
      globalThis.fetch = (async () => {
        setStoredToken('tok_member_a_refreshed_1111');
        return Response.json({ ok: true, mark: 'kept' });
      }) as typeof fetch;
      const kept = await apiFetch<{ mark?: string }>('/vton/synthesize', {
        method: 'POST',
        body: JSON.stringify({ photo: 'member-a-photo' }),
      });
      assert.equal(kept.mark, 'kept');

      // Early-return path (/garments/x/life): late response after account switch throws
      setCurrentDeviceMemberId('7');
      setStoredToken('tok_member_a_111111111111');
      let markLifeStarted!: () => void;
      const lifeStarted = new Promise<void>((resolve) => {
        markLifeStarted = resolve;
      });
      let resolveLife!: (res: Response) => void;
      const lifeGate = new Promise<Response>((resolve) => {
        resolveLife = resolve;
      });
      globalThis.fetch = (async () => {
        markLifeStarted();
        return lifeGate;
      }) as typeof fetch;

      const pendingLife = apiFetch('/garments/x/life', {
        method: 'POST',
        body: JSON.stringify({ event: 'repair' }),
      });
      await lifeStarted;
      setCurrentDeviceMemberId('8');
      setStoredToken('tok_member_b_222222222222');
      resolveLife(Response.json({ ok: true }));

      await assert.rejects(
        () => pendingLife,
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 0 &&
          err.message === AUTH_CONTEXT_CHANGED_MESSAGE
      );
    } finally {
      globalThis.setTimeout = prevSetTimeout;
      await purgeAllLocalUserData();
      setStoredToken(null);
      setSampleDemoMode(false);
      setCurrentDeviceMemberId(prevMemberId);
      setOfflineUserScope(prevScope === 'default' ? null : prevScope);
      if (prevLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorage);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).localStorage;
      }
    }
  });

  it('fails closed without queuing for /closets writes, skips cache for invitation previews, and keeps /closets overview cached', async () => {
    const unavailableMsg = '지금은 연결할 수 없어요. 잠시 후 다시 시도해 주세요.';
    const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const closetWrites: Array<{ path: string; method: string; body?: string }> = [
      { path: '/closets', method: 'POST', body: JSON.stringify({ name: 'Shared' }) },
      { path: '/closets/shared_1', method: 'PATCH', body: JSON.stringify({ name: 'Renamed' }) },
      { path: '/closets/shared_1/leave', method: 'POST', body: JSON.stringify({ reclaimOwnedItems: true }) },
      { path: '/closets/shared_1/members/2', method: 'DELETE' },
      { path: '/closets/invitations', method: 'POST', body: JSON.stringify({ closetKey: 'shared_1' }) },
      { path: '/closets/invitations/tok_123/accept', method: 'POST', body: JSON.stringify({}) },
      { path: '/closets/invitations/9', method: 'DELETE' },
    ];

    try {
      // 1. Offline: /closets writes throw without calling fetch or queuing
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: false },
        configurable: true,
        writable: true,
      });
      let fetchCalls = 0;
      globalThis.fetch = (async () => {
        fetchCalls += 1;
        throw new Error('fetch must not run while offline');
      }) as typeof fetch;

      for (const req of closetWrites) {
        await assert.rejects(
          () => apiFetch(req.path, { method: req.method, body: req.body }),
          (err: unknown) => {
            assert.ok(err instanceof ApiError);
            assert.equal(err.message, unavailableMsg);
            assert.equal(err.status, 0);
            assert.equal(err.isBackendUnavailable, true);
            return true;
          }
        );
      }
      assert.equal(fetchCalls, 0);
      assert.equal(await getQueuedMutationCount(), 0);

      // 2. Offline GET invitation preview must not serve cached preview
      await writeCachedResponse('/closets/invitations/tok_123', {
        invitation: { closetName: 'Stale Cached Closet' },
      });
      const offlinePreview = await apiFetch<Record<string, unknown>>(
        '/closets/invitations/tok_123'
      );
      assert.equal(offlinePreview.invitation, undefined);

      // 3. Offline GET /closets overview still reads from offline cache
      const overview = { realClosets: [{ closetKey: 'personal_1', name: 'My Closet' }] };
      await writeCachedResponse('/closets', overview);
      const cachedOverview = await apiFetch<Record<string, unknown>>('/closets');
      assert.deepEqual(cachedOverview.realClosets, overview.realClosets);
      assert.equal(cachedOverview._fromOfflineCache, true);

      // 4. Unreachable server: POST accept throws and leaves queue empty; GET preview is not cached
      if (origNavDesc) {
        Object.defineProperty(globalThis, 'navigator', origNavDesc);
      } else {
        delete (globalThis as { navigator?: Navigator }).navigator;
      }
      globalThis.fetch = (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;

      await assert.rejects(
        () => apiFetch('/closets/invitations/tok_123/accept', { method: 'POST', body: '{}' }),
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.equal(err.message, unavailableMsg);
          assert.equal(err.status, 0);
          assert.equal(err.isBackendUnavailable, true);
          return true;
        }
      );
      assert.equal(await getQueuedMutationCount(), 0);

      const unreachablePreview = await apiFetch<Record<string, unknown>>(
        '/closets/invitations/tok_unreachable'
      );
      assert.equal(unreachablePreview.invitation, undefined);
      assert.equal(await readCachedResponse('/closets/invitations/tok_unreachable'), null);

      // 5. Server returns 200 for GET invitation preview: never cached; GET /closets is cached
      const freshOverview = { realClosets: [{ closetKey: 'personal_1', name: 'Fresh Closet' }] };
      globalThis.fetch = (async (url: string | URL | Request) => {
        if (String(url).includes('/closets/invitations/tok_fresh')) {
          return Response.json({ invitation: { closetName: 'Fresh Invite' } });
        }
        return Response.json(freshOverview);
      }) as typeof fetch;

      const freshPreview = await apiFetch<Record<string, unknown>>(
        '/closets/invitations/tok_fresh'
      );
      assert.deepEqual(freshPreview, { invitation: { closetName: 'Fresh Invite' } });
      assert.equal(await readCachedResponse('/closets/invitations/tok_fresh'), null);

      await apiFetch('/closets');
      assert.deepEqual(await readCachedResponse('/closets'), freshOverview);

      // 6. Server unreachable for other writes still queues normally
      globalThis.fetch = (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;

      await apiFetch('/garments/1', { method: 'PATCH', body: JSON.stringify({ memo: 'offline' }) });
      assert.equal(await getQueuedMutationCount(), 1);
    } finally {
      if (origNavDesc) {
        Object.defineProperty(globalThis, 'navigator', origNavDesc);
      } else {
        delete (globalThis as { navigator?: Navigator }).navigator;
      }
    }
  });

  it('expires shared closet offline copies after 7 days while keeping own closets, renewals, queue, legacy rows, and clock rollbacks safe', async (t) => {
    const HOUR = 60 * 60 * 1000;
    const DAY = 24 * HOUR;
    const MINUTE = 60 * 1000;
    const EXPIRED_KO =
      '공유 옷장은 7일 넘게 연결되지 않으면 오프라인에서 볼 수 없어요. 인터넷에 연결하면 바로 다시 보여요.';
    const EXPIRED_EN =
      "Shared closets can't be viewed offline after more than 7 days without connecting. Connect to the internet to see it again right away.";
    const BASE_TIME = Date.parse('2026-12-01T00:00:00Z');

    type FakeStore = {
      keyPath: string;
      autoIncrement: boolean;
      nextId: number;
      records: Map<unknown, Record<string, unknown>>;
    };
    const dbs = new Map<string, { version: number; stores: Map<string, FakeStore> }>();
    const getDbState = (name: string) => {
      let state = dbs.get(name);
      if (!state) {
        state = { version: 0, stores: new Map<string, FakeStore>() };
        dbs.set(name, state);
      }
      return state;
    };
    let onBeforeReadwriteGetAll: (() => void) | null = null;
    const makeFakeDb = (state: { version: number; stores: Map<string, FakeStore> }) => ({
      objectStoreNames: { contains: (name: string) => state.stores.has(name) },
      createObjectStore: (name: string, opts?: { keyPath?: string; autoIncrement?: boolean }) => {
        state.stores.set(name, {
          keyPath: opts?.keyPath || 'key',
          autoIncrement: Boolean(opts?.autoIncrement),
          nextId: 1,
          records: new Map<unknown, Record<string, unknown>>(),
        });
        return {
          createIndex: () => ({}),
          indexNames: { contains: () => false },
        };
      },
      transaction: (_names: string | string[], mode?: string) => {
        let pendingOps = 0;
        let completeScheduled = false;
        const tx: {
          objectStore: (name: string) => Record<string, unknown>;
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          onabort: (() => void) | null;
        } = {
          objectStore: (name: string) => {
            const store = state.stores.get(name);
            if (!store) throw new Error(`Missing object store: ${name}`);
            const runReq = (fn: () => unknown) => {
              pendingOps += 1;
              const req: { result?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
                onsuccess: null,
                onerror: null,
              };
              queueMicrotask(() => {
                req.result = fn();
                req.onsuccess?.();
                pendingOps -= 1;
                if (pendingOps === 0 && !completeScheduled) {
                  completeScheduled = true;
                  queueMicrotask(() => {
                    if (pendingOps === 0) tx.oncomplete?.();
                  });
                }
              });
              return req;
            };
            return {
              get: (key: unknown) => runReq(() => {
                const hit = store.records.get(key);
                return hit ? { ...hit } : undefined;
              }),
              getAll: () => runReq(() => {
                if (mode === 'readwrite' && onBeforeReadwriteGetAll) {
                  const hook = onBeforeReadwriteGetAll;
                  onBeforeReadwriteGetAll = null;
                  hook();
                }
                return Array.from(store.records.values()).map((r) => ({ ...r }));
              }),
              put: (val: Record<string, unknown>) =>
                runReq(() => {
                  const key = val[store.keyPath];
                  store.records.set(key, { ...val });
                  return key;
                }),
              add: (val: Record<string, unknown>) =>
                runReq(() => {
                  let key = val[store.keyPath];
                  if (store.autoIncrement && key === undefined) {
                    key = store.nextId;
                    store.nextId += 1;
                    val = { ...val, [store.keyPath]: key };
                  }
                  store.records.set(key, { ...val });
                  return key;
                }),
              delete: (key: unknown) =>
                runReq(() => {
                  store.records.delete(key);
                  return undefined;
                }),
              clear: () =>
                runReq(() => {
                  store.records.clear();
                  return undefined;
                }),
            };
          },
          oncomplete: null,
          onerror: null,
          onabort: null,
        };
        return tx;
      },
      close: () => {},
    });
    const fakeIndexedDb = {
      open: (name: string, version = 1) => {
        const req: {
          result?: ReturnType<typeof makeFakeDb>;
          onupgradeneeded: (() => void) | null;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
          onblocked: (() => void) | null;
        } = {
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        queueMicrotask(() => {
          const state = getDbState(name);
          req.result = makeFakeDb(state);
          if (version > state.version) {
            state.version = version;
            req.onupgradeneeded?.();
          }
          req.onsuccess?.();
        });
        return req;
      },
      deleteDatabase: (name: string) => {
        dbs.delete(name);
        const req: { onsuccess: (() => void) | null; onerror: (() => void) | null; onblocked: (() => void) | null } = {
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    };
    const createMemoryStorage = (): Storage => {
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
    };

    const prevIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const prevMemberId = getCurrentDeviceMemberId();
    const prevScope = getOfflineUserScope();
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIndexedDb as unknown as IDBFactory,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });
    const setOnline = (online: boolean) => {
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: online },
        configurable: true,
        writable: true,
      });
    };
    t.mock.timers.enable({ apis: ['Date'], now: BASE_TIME });

    try {
      setSampleDemoMode(false);
      setCurrentDeviceMemberId('7');
      setOfflineUserScope('scope_oc1');
      setOfflineDefaultClosetKey('personal_7');
      setOnline(true);

      const overviewWithBoth = {
        realClosets: [
          {
            id: 1,
            closetKey: 'personal_7',
            closetType: 'personal',
            isDefaultPersonal: true,
            memberCount: 1,
            members: [{ userId: 7, isMe: true }],
          },
          {
            id: 2,
            closetKey: 'shared_1',
            closetType: 'shared',
            isDefaultPersonal: false,
            memberCount: 2,
            members: [
              { userId: 7, isMe: true },
              { userId: 8, isMe: false },
            ],
          },
        ],
      };

      globalThis.fetch = (async (url: string | URL | Request) => {
        const u = String(url);
        if (u.endsWith('/closets')) return Response.json(overviewWithBoth);
        if (u.includes('/garments?closet=shared_1')) {
          return Response.json({ garments: [{ id: 101, name: 'Shared Coat' }] });
        }
        if (u.includes('/outfits?closet=shared_1')) {
          return Response.json({ outfits: [{ id: 201, title: 'Shared Look' }] });
        }
        if (u.includes('/garments?closet=personal_7')) {
          return Response.json({ garments: [{ id: 301, name: 'Own Coat' }] });
        }
        return Response.json({});
      }) as typeof fetch;

      await apiFetch('/closets');
      await apiFetch('/garments?closet=shared_1');
      await apiFetch('/outfits?closet=shared_1');
      await apiFetch('/garments?closet=personal_7');
      await new Promise<void>((resolve) => setImmediate(resolve));

      // Offline edit and queued mutation must NOT extend the 7-day limit and queue must survive purge.
      setOnline(false);
      t.mock.timers.setTime(BASE_TIME + 5 * DAY);
      await applyOptimisticLocalMutation('/garments/101', 'PATCH', { memo: 'Offline note' }, true);
      assert.equal(await getQueuedMutationCount(), 1);

      // 6 days 23 hours: shared closet is still shown.
      t.mock.timers.setTime(BASE_TIME + 6 * DAY + 23 * HOUR);
      const almostExpired = await apiFetch<{ garments?: Array<{ id: number; memo?: string }>; _fromOfflineCache?: boolean }>(
        '/garments?closet=shared_1'
      );
      assert.equal(almostExpired._fromOfflineCache, true);
      assert.equal(almostExpired.garments?.[0]?.id, 101);
      assert.equal(almostExpired.garments?.[0]?.memo, 'Offline note');

      // 7 days 1 minute: shared closet is hidden (Ko message), purged from IDB, queue survives.
      t.mock.timers.setTime(BASE_TIME + 7 * DAY + MINUTE);
      await assert.rejects(
        () => apiFetch('/garments?closet=shared_1'),
        (err: unknown) =>
          err instanceof ApiError &&
          err.data?.code === SHARED_CLOSET_OFFLINE_EXPIRED_CODE &&
          err.message === EXPIRED_KO
      );
      const kvAfterExpiry = dbs.get('ainventory_offline_v1')?.stores.get('kv_cache')?.records;
      assert.ok(kvAfterExpiry);
      assert.equal(kvAfterExpiry.has('/garments?closet=shared_1'), false);
      assert.equal(kvAfterExpiry.has('/outfits?closet=shared_1'), false);
      assert.equal(await getQueuedMutationCount(), 1);

      // Repeat offline read keeps returning the English message when language is 'en'.
      storage.setItem('ainventory_lang', 'en');
      await assert.rejects(
        () => apiFetch('/garments?closet=shared_1'),
        (err: unknown) =>
          err instanceof ApiError &&
          err.data?.code === SHARED_CLOSET_OFFLINE_EXPIRED_CODE &&
          err.message === EXPIRED_EN
      );
      storage.removeItem('ainventory_lang');

      // Reconnecting works right away (expiry never marks the closet as denied).
      setOnline(true);
      await apiFetch('/garments?closet=shared_1');
      await apiFetch('/outfits?closet=shared_1');
      await new Promise<void>((resolve) => setImmediate(resolve));

      // Overview response that still lists shared_1 renews all copies of shared_1.
      const RENEW_TIME = BASE_TIME + 12 * DAY;
      t.mock.timers.setTime(RENEW_TIME);
      await apiFetch('/closets');
      await new Promise<void>((resolve) => setImmediate(resolve));

      // Error or timeout on overview does NOT renew.
      t.mock.timers.setTime(RENEW_TIME + 6 * DAY);
      globalThis.fetch = (async () =>
        Response.json({ error: 'Boom' }, { status: 500 })) as typeof fetch;
      await assert.rejects(() => apiFetch('/closets'));

      // 6d 23h after renewal (11d 23h after garment fetch): still shown.
      setOnline(false);
      t.mock.timers.setTime(RENEW_TIME + 6 * DAY + 23 * HOUR);
      const renewedOutfits = await apiFetch<{ outfits?: Array<{ id: number }>; _fromOfflineCache?: boolean }>(
        '/outfits?closet=shared_1'
      );
      assert.equal(renewedOutfits._fromOfflineCache, true);
      assert.equal(renewedOutfits.outfits?.[0]?.id, 201);

      // 7d 1m after renewal: expired again.
      t.mock.timers.setTime(RENEW_TIME + 7 * DAY + MINUTE);
      assert.equal(await readCachedResponse('/outfits?closet=shared_1'), null);

      // Own closet stays visible after 100 days offline.
      t.mock.timers.setTime(BASE_TIME + 100 * DAY);
      const own = await apiFetch<{ garments?: Array<{ id: number }>; _fromOfflineCache?: boolean }>(
        '/garments?closet=personal_7'
      );
      assert.equal(own._fromOfflineCache, true);
      assert.equal(own.garments?.[0]?.id, 301);

      // Old row without updatedAt: unknown closet treated as shared, stamped once on first read.
      const legacyStart = BASE_TIME + 110 * DAY;
      t.mock.timers.setTime(legacyStart);
      const kvStore = dbs.get('ainventory_offline_v1')?.stores.get('kv_cache')?.records;
      assert.ok(kvStore);
      kvStore.set('/garments?closet=unknown_legacy', {
        key: '/garments?closet=unknown_legacy',
        data: { garments: [{ id: 401, name: 'Legacy Shared Item' }] },
        userScope: 'scope_oc1',
      });
      const legacyFirst = await readCachedResponse<{ garments?: Array<{ id: number }> }>(
        '/garments?closet=unknown_legacy'
      );
      assert.equal(legacyFirst?.garments?.[0]?.id, 401);
      assert.equal(kvStore.get('/garments?closet=unknown_legacy')?.updatedAt, legacyStart);

      t.mock.timers.setTime(legacyStart + 6 * DAY + 23 * HOUR);
      assert.equal(
        (await readCachedResponse<{ garments?: Array<{ id: number }> }>('/garments?closet=unknown_legacy'))
          ?.garments?.[0]?.id,
        401
      );
      t.mock.timers.setTime(legacyStart + 7 * DAY + MINUTE);
      assert.equal(await readCachedResponse('/garments?closet=unknown_legacy'), null);
      assert.equal(kvStore.has('/garments?closet=unknown_legacy'), false);

      // OC4 #2: Clock rolled back more than 5 minutes blocks shared copies without changing stored times;
      // a server answer resets lastSeenAt to the present clock.
      const beforeRollback = BASE_TIME + 130 * DAY;
      t.mock.timers.setTime(beforeRollback);
      setOnline(true);
      globalThis.fetch = (async (url: string | URL | Request) => {
        if (String(url).includes('/garments?closet=clock_test')) {
          return Response.json({ garments: [{ id: 501, name: 'Clock Test Item' }] });
        }
        if (String(url).includes('/closets')) return Response.json(overviewWithBoth);
        return Response.json({});
      }) as typeof fetch;
      await apiFetch('/garments?closet=clock_test');
      await new Promise<void>((resolve) => setImmediate(resolve));
      const savedClockTs = kvStore.get('/garments?closet=clock_test')?.updatedAt;

      setOnline(false);
      // Roll back by 6 minutes (> 5 min tolerance): refused, stored timestamps unchanged.
      t.mock.timers.setTime(beforeRollback - 6 * MINUTE);
      assert.equal(await readCachedResponse('/garments?closet=clock_test'), null);
      assert.equal(kvStore.get('/garments?closet=clock_test')?.updatedAt, savedClockTs);
      assert.equal(kvStore.has('/garments?closet=clock_test'), true);
      // Repeating rollback still refuses shared copies, keeps lastSeenAt rising only, and shows own closet.
      t.mock.timers.setTime(beforeRollback - 2 * DAY);
      assert.equal(await readCachedResponse('/garments?closet=clock_test'), null);
      assert.equal(
        (kvStore.get('__closet_freshness_meta__:m%3A7')?.data as { lastSeenAt?: number } | undefined)?.lastSeenAt,
        beforeRollback
      );
      assert.equal((await readCachedResponse<{ garments?: Array<{ id: number }> }>('/garments?closet=personal_7'))?.garments?.[0]?.id, 301);

      // Server answer resets lastSeenAt to the present clock.
      setOnline(true);
      await apiFetch('/garments?closet=clock_test');
      await new Promise<void>((resolve) => setImmediate(resolve));
      setOnline(false);
      assert.equal(
        (await readCachedResponse<{ garments?: Array<{ id: number }> }>('/garments?closet=clock_test'))
          ?.garments?.[0]?.id,
        501
      );

      // OC4 #1: getSharedClosetExpiryState reports expiry time before day 7 and expires + purges after day 7.
      const expiryBase = BASE_TIME + 140 * DAY;
      t.mock.timers.setTime(expiryBase);
      setOnline(true);
      globalThis.fetch = (async (url: string | URL | Request) => {
        if (String(url).includes('/garments?closet=shared_1')) {
          return Response.json({ garments: [{ id: 101, name: 'Shared Coat' }] });
        }
        return Response.json(overviewWithBoth);
      }) as typeof fetch;
      await apiFetch('/garments?closet=shared_1');
      await new Promise<void>((resolve) => setImmediate(resolve));
      setOnline(false);
      t.mock.timers.setTime(expiryBase + 6 * DAY);
      const beforeExp = await getSharedClosetExpiryState('shared_1');
      assert.equal(beforeExp.expired, false);
      assert.equal(beforeExp.expiresAt, expiryBase + 7 * DAY);
      t.mock.timers.setTime(expiryBase + 7 * DAY + MINUTE);
      const afterExp = await getSharedClosetExpiryState('shared_1');
      assert.equal(afterExp.expired, true);
      assert.equal(kvStore.has('/garments?closet=shared_1'), false);

      // OC4 #3: Mixed copy uses each row's own closet key even if overview lists no shared closet;
      // keyless rows inside a keyed mixed copy are dropped while belonging to or within 7d of a shared closet.
      const mixedTime = BASE_TIME + 150 * DAY;
      t.mock.timers.setTime(mixedTime);
      setOnline(true);
      globalThis.fetch = (async () => Response.json(overviewWithBoth)) as typeof fetch;
      await apiFetch('/closets');
      await new Promise<void>((resolve) => setImmediate(resolve));
      setOnline(false);

      const ownOnlyOverview = {
        realClosets: [
          {
            id: 1,
            closetKey: 'personal_7',
            closetType: 'personal',
            isDefaultPersonal: true,
            memberCount: 1,
            members: [{ userId: 7, isMe: true }],
          },
        ],
      };
      // Switch overview to personal-only via live server answer (member belonged to shared_1 within last 7 days).
      t.mock.timers.setTime(mixedTime + 2 * DAY);
      setOnline(true);
      globalThis.fetch = (async () => Response.json(ownOnlyOverview)) as typeof fetch;
      await apiFetch('/closets');
      await new Promise<void>((resolve) => setImmediate(resolve));
      setOnline(false);

      kvStore.set('/garments?closet=all', {
        key: '/garments?closet=all',
        data: {
          garments: [
            { id: 601, closet_owner: 'personal_7', name: 'Own Mixed Coat' },
            { id: 602, closet_owner: 'shared_old', name: 'Expired Shared Coat' },
            { id: 603, name: 'Keyless Row During Recent Shared Window' },
          ],
        },
        userScope: 'scope_oc1',
        updatedAt: mixedTime - 8 * DAY,
      });
      const mixedOffline = await apiFetch<{ garments?: Array<{ id: number }>; _fromOfflineCache?: boolean }>(
        '/garments?closet=all'
      );
      assert.equal(mixedOffline._fromOfflineCache, true);
      assert.deepEqual(
        mixedOffline.garments?.map((g) => g.id),
        [601]
      );

      // Even with a fresh own-only overview, a row with a non-own closet key past 7d is dropped.
      kvStore.set('/garments?closet=all', {
        key: '/garments?closet=all',
        data: {
          garments: [
            { id: 611, closet_owner: 'personal_7', name: 'Own Coat' },
            { id: 612, closet_owner: 'other_unlisted', name: 'Unlisted Shared Coat' },
          ],
        },
        userScope: 'scope_oc1',
        updatedAt: mixedTime - 8 * DAY,
      });
      assert.deepEqual(
        (await readCachedResponse<{ garments?: Array<{ id: number }> }>('/garments?closet=all'))
          ?.garments?.map((g) => g.id),
        [611]
      );

      // OC2/OC4: Overview copy omits expired shared closet without deleting stored overview.
      kvStore.set('/closets', {
        key: '/closets',
        data: overviewWithBoth,
        userScope: 'scope_oc1',
        updatedAt: mixedTime,
      });
      t.mock.timers.setTime(mixedTime + 8 * DAY);
      const overviewOffline = await apiFetch<{ realClosets?: Array<{ closetKey: string }> }>('/closets');
      assert.deepEqual(
        overviewOffline.realClosets?.map((c) => c.closetKey),
        ['personal_7']
      );
      assert.equal(
        ((kvStore.get('/closets')?.data as { realClosets?: unknown[] })?.realClosets || []).length,
        2
      );

      // OC2: Single expired garment copy is refused with the same code and message.
      kvStore.set('/garments/602', {
        key: '/garments/602',
        data: { garment: { id: 602, closet_owner: 'shared_1', name: 'Expired Shared Coat' } },
        userScope: 'scope_oc1',
        updatedAt: mixedTime,
      });
      await assert.rejects(
        () => apiFetch('/garments/602'),
        (err: unknown) =>
          err instanceof ApiError &&
          err.data?.code === SHARED_CLOSET_OFFLINE_EXPIRED_CODE &&
          err.message === EXPIRED_KO
      );
      assert.equal(kvStore.has('/garments/602'), false);

      // OC6 #1 & #4: /garments/:id/life ignores ?closet= (including sample) and decides only by closet_owner in the answer.
      // (a) answer says shared_1 even though query says personal_7 -> expired
      kvStore.set('/garments/901/life?closet=personal_7', {
        key: '/garments/901/life?closet=personal_7',
        data: { closet_owner: 'shared_1', events: [{ id: 1 }] },
        userScope: 'scope_oc1',
        updatedAt: mixedTime,
      });
      assert.equal(await readCachedResponse('/garments/901/life?closet=personal_7'), null);
      // (b) ?closet=sample on /garments/:id/life does NOT skip expiry
      kvStore.set('/garments/901/life?closet=sample', {
        key: '/garments/901/life?closet=sample',
        data: { closet_owner: 'shared_1', events: [{ id: 2 }] },
        userScope: 'scope_oc1',
        updatedAt: mixedTime,
      });
      assert.equal(await readCachedResponse('/garments/901/life?closet=sample'), null);
      assert.equal(kvStore.has('/garments/901/life?closet=sample'), false);
      // (c) no closet_owner in answer counts as shared even when /garments?closet=personal_7 holds 301
      kvStore.set('/garments/301/life?closet=personal_7', {
        key: '/garments/301/life?closet=personal_7',
        data: { events: [{ id: 3 }] },
        userScope: 'scope_oc1',
        updatedAt: mixedTime,
      });
      assert.equal(await readCachedResponse('/garments/301/life?closet=personal_7'), null);
      assert.equal(kvStore.has('/garments/301/life?closet=personal_7'), false);
      // (d) own garment history with closet_owner in answer never expires (100 days)
      kvStore.set('/garments/301/life?closet=shared_1', {
        key: '/garments/301/life?closet=shared_1',
        data: { closet_owner: 'personal_7', events: [{ id: 4 }] },
        userScope: 'scope_oc1',
        updatedAt: mixedTime,
      });
      t.mock.timers.setTime(mixedTime + 100 * DAY);
      assert.deepEqual(await readCachedResponse('/garments/301/life?closet=shared_1'), {
        closet_owner: 'personal_7',
        events: [{ id: 4 }],
      });

      // OC6 #3: Unknown-owner rows hidden while member had a shared closet stay hidden past day 7 until server answers again.
      const stickyBase = BASE_TIME + 260 * DAY;
      t.mock.timers.setTime(stickyBase);
      setOnline(true);
      globalThis.fetch = (async () => Response.json(overviewWithBoth)) as typeof fetch;
      await apiFetch('/closets');
      await new Promise<void>((resolve) => setImmediate(resolve));
      await writeCachedResponse(
        '/garments?closet=all',
        {
          garments: [
            { id: 621, closet_owner: 'personal_7', name: 'Own Sticky Item' },
            { id: 622, name: 'Unknown Owner Item' },
          ],
        },
        { fromServer: true }
      );
      assert.equal(kvStore.get('/garments?closet=all')?.hideUnknownOwnerRows, true);
      // Leave shared_1 via live overview and advance past 7 days (day 8 and day 100).
      globalThis.fetch = (async () => Response.json(ownOnlyOverview)) as typeof fetch;
      await apiFetch('/closets');
      await new Promise<void>((resolve) => setImmediate(resolve));
      setOnline(false);
      t.mock.timers.setTime(stickyBase + 8 * DAY);
      assert.deepEqual(
        (await readCachedResponse<{ garments?: Array<{ id: number }> }>('/garments?closet=all'))
          ?.garments?.map((g) => g.id),
        [621]
      );
      t.mock.timers.setTime(stickyBase + 100 * DAY);
      assert.deepEqual(
        (await readCachedResponse<{ garments?: Array<{ id: number }> }>('/garments?closet=all'))
          ?.garments?.map((g) => g.id),
        [621]
      );
      // Fresh server answer after leaving replaces the copy and clears hideUnknownOwnerRows.
      await writeCachedResponse(
        '/garments?closet=all',
        {
          garments: [
            { id: 621, closet_owner: 'personal_7', name: 'Own Sticky Item' },
            { id: 623, name: 'Fresh Post-Leave Item' },
          ],
        },
        { fromServer: true }
      );
      assert.equal(kvStore.get('/garments?closet=all')?.hideUnknownOwnerRows, undefined);
      assert.deepEqual(
        (await readCachedResponse<{ garments?: Array<{ id: number }> }>('/garments?closet=all'))
          ?.garments?.map((g) => g.id),
        [621, 623]
      );

      // OC6 #3 (legacy row): row without flag read within 7d of leaving stamps hideUnknownOwnerRows and stays hidden on day 8+.
      const legacyStickyBase = BASE_TIME + 380 * DAY;
      t.mock.timers.setTime(legacyStickyBase);
      setOnline(true);
      globalThis.fetch = (async () => Response.json(overviewWithBoth)) as typeof fetch;
      await apiFetch('/closets');
      await new Promise<void>((resolve) => setImmediate(resolve));
      t.mock.timers.setTime(legacyStickyBase + 2 * DAY);
      globalThis.fetch = (async () => Response.json(ownOnlyOverview)) as typeof fetch;
      await apiFetch('/closets');
      await new Promise<void>((resolve) => setImmediate(resolve));
      setOnline(false);
      kvStore.set('/garments?closet=all', {
        key: '/garments?closet=all',
        data: {
          garments: [
            { id: 631, closet_owner: 'personal_7', name: 'Own Legacy' },
            { id: 632, name: 'Legacy Unknown' },
          ],
        },
        userScope: 'scope_oc1',
        updatedAt: legacyStickyBase,
      });
      assert.deepEqual(
        (await readCachedResponse<{ garments?: Array<{ id: number }> }>('/garments?closet=all'))
          ?.garments?.map((g) => g.id),
        [631]
      );
      assert.equal(kvStore.get('/garments?closet=all')?.hideUnknownOwnerRows, true);
      t.mock.timers.setTime(legacyStickyBase + 10 * DAY);
      assert.deepEqual(
        (await readCachedResponse<{ garments?: Array<{ id: number }> }>('/garments?closet=all'))
          ?.garments?.map((g) => g.id),
        [631]
      );

      // OC6 #5: Fresh server answer arriving right before purge prevents expired report and re-reads the fresh copy.
      const raceBase = BASE_TIME + 410 * DAY;
      t.mock.timers.setTime(raceBase);
      setOnline(true);
      globalThis.fetch = (async (url: string | URL | Request) => {
        if (String(url).includes('/garments?closet=shared_1')) {
          return Response.json({ garments: [{ id: 101, name: 'Shared Coat' }] });
        }
        return Response.json(overviewWithBoth);
      }) as typeof fetch;
      await apiFetch('/garments?closet=shared_1');
      await new Promise<void>((resolve) => setImmediate(resolve));
      setOnline(false);
      t.mock.timers.setTime(raceBase + 8 * DAY);
      const freshMetaKey = '__closet_freshness_meta__:m%3A7';
      const simulateConcurrentServerRenew = () => {
        const cur = kvStore.get(freshMetaKey);
        const curData = (cur?.data as Record<string, unknown> | undefined) ?? {};
        const prevAnswered = (curData.lastAnsweredAt as Record<string, number> | undefined) ?? {};
        const prevShared = (curData.sharedByKey as Record<string, boolean> | undefined) ?? {};
        const renewAt = raceBase + 8 * DAY;
        kvStore.set(freshMetaKey, {
          key: freshMetaKey,
          data: {
            lastAnsweredAt: { ...prevAnswered, shared_1: renewAt },
            sharedByKey: { ...prevShared, shared_1: true },
            lastSeenAt: renewAt,
            lastSharedAt: renewAt,
            updatedAt: renewAt,
          },
          userScope: 'system',
          updatedAt: renewAt,
        });
      };
      onBeforeReadwriteGetAll = simulateConcurrentServerRenew;
      const raceExpiry = await getSharedClosetExpiryState('shared_1');
      assert.equal(raceExpiry.expired, false);
      assert.equal(raceExpiry.expiresAt, raceBase + 15 * DAY);
      assert.equal(kvStore.has('/garments?closet=shared_1'), true);

      // Same race on readCachedResponseWithStatus: returns hit instead of expired_shared or miss.
      t.mock.timers.setTime(raceBase + 16 * DAY);
      onBeforeReadwriteGetAll = () => {
        const cur = kvStore.get(freshMetaKey);
        const curData = (cur?.data as Record<string, unknown> | undefined) ?? {};
        const prevAnswered = (curData.lastAnsweredAt as Record<string, number> | undefined) ?? {};
        const prevShared = (curData.sharedByKey as Record<string, boolean> | undefined) ?? {};
        const renewAt = raceBase + 16 * DAY;
        kvStore.set(freshMetaKey, {
          key: freshMetaKey,
          data: {
            lastAnsweredAt: { ...prevAnswered, shared_1: renewAt },
            sharedByKey: { ...prevShared, shared_1: true },
            lastSeenAt: renewAt,
            lastSharedAt: renewAt,
            updatedAt: renewAt,
          },
          userScope: 'system',
          updatedAt: renewAt,
        });
      };
      const raceRead = await readCachedResponseWithStatus<{ garments?: Array<{ id: number }> }>(
        '/garments?closet=shared_1'
      );
      assert.equal(raceRead.status, 'hit');
      if (raceRead.status === 'hit') {
        assert.equal(raceRead.data.garments?.[0]?.id, 101);
      }

      // OC6 #2: Default closet with >1 active member counts as shared in App.jsx, and expiry bumps garmentsMutationSeqRef.
      const repoRoot = path.resolve(import.meta.dirname, '../..');
      const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.jsx'), 'utf8');
      const sharedStart = appSrc.indexOf('    const isSharedClosetOnScreen = () => {');
      const sharedEnd = appSrc.indexOf('\n    /** @param {{ onlyIfLost?: boolean }}', sharedStart);
      assert.ok(sharedStart > 0 && sharedEnd > sharedStart);
      const checkSharedDefault = (realClosets: Array<Record<string, unknown>>) =>
        vm.runInNewContext(`${appSrc.slice(sharedStart, sharedEnd)}\nisSharedClosetOnScreen()`, {
          activeRealClosetKeyRef: { current: 'personal_7' },
          activeUserRef: { current: { defaultCloset: 'personal_7' } },
          closetsOverviewRef: { current: { realClosets } },
        });
      assert.equal(
        checkSharedDefault([
          { closetKey: 'personal_7', closetType: 'personal', isDefaultPersonal: true, memberCount: 2 },
        ]),
        true
      );
      assert.equal(
        checkSharedDefault([
          { closetKey: 'personal_7', closetType: 'personal', isDefaultPersonal: true, memberCount: 1 },
        ]),
        false
      );
      const applyStart = appSrc.indexOf('  const applySharedClosetOfflineExpired = useCallback(');
      const applyEnd = appSrc.indexOf('\n  // 앱이 다시 전면으로 올라올 때', applyStart);
      assert.ok(applyStart > 0 && applyEnd > applyStart);
      const seqRef = { current: 5 };
      let loadingState: boolean | null = true;
      const applyExpired = vm.runInNewContext(
        `${appSrc.slice(applyStart, applyEnd)}\napplySharedClosetOfflineExpired`,
        {
          useCallback: (fn: unknown) => fn,
          garmentsMutationSeqRef: seqRef,
          setGarments: () => {},
          setGarmentsLoading: (val: boolean) => { loadingState = val; },
          setPreEquippedGarment: () => {},
          setExpiredSharedCloset: () => {},
          langRef: { current: 'ko' },
          tx: (_lang: string, ko: string) => ko,
        }
      ) as (key: string) => void;
      applyExpired('personal_7');
      assert.equal(seqRef.current, 6);
      assert.equal(loadingState, false);

      // OC6 #4: Server garment life route returns closet_owner only after authorization passes.
      const lifeRouteSrc = fs.readFileSync(
        path.join(repoRoot, 'server/routes/garmentLifeRoutes.js'),
        'utf8'
      );
      const failIdx = lifeRouteSrc.indexOf('if (snapshot.ok === false)');
      const ownerIdx = lifeRouteSrc.indexOf('closet_owner: snapshot.closetOwner');
      assert.ok(failIdx > 0 && ownerIdx > failIdx);

      // OC2: Copy whose rows carry no closet key is hidden after 7 days when the member has had a shared closet.
      kvStore.set('/search?q=coat', {
        key: '/search?q=coat',
        data: { results: [{ id: 701, name: 'Unscoped Search Item' }] },
        userScope: 'scope_oc1',
        updatedAt: mixedTime,
      });
      assert.equal(await readCachedResponse('/search?q=coat'), null);
      assert.equal(kvStore.has('/search?q=coat'), false);

      // OC4 #3: Only when the member has NEVER had a shared closet nothing is left out after 100 days.
      await purgeAllLocalUserData();
      setCurrentDeviceMemberId('7');
      setOfflineUserScope('scope_oc1');
      setOfflineDefaultClosetKey('personal_7');
      const neverBase = BASE_TIME + 300 * DAY;
      t.mock.timers.setTime(neverBase);
      const neverKv = dbs.get('ainventory_offline_v1')?.stores.get('kv_cache')?.records;
      assert.ok(neverKv);
      neverKv.set('/closets', {
        key: '/closets',
        data: ownOnlyOverview,
        userScope: 'scope_oc1',
        updatedAt: neverBase,
      });
      neverKv.set('/garments?closet=all', {
        key: '/garments?closet=all',
        data: {
          garments: [
            { id: 801, closet_owner: 'personal_7', name: 'Own Item' },
            { id: 802, name: 'No Closet Key Item' },
          ],
        },
        userScope: 'scope_oc1',
        updatedAt: neverBase,
      });
      neverKv.set('/search?q=knit', {
        key: '/search?q=knit',
        data: { results: [{ id: 803, name: 'Unscoped Own Search' }] },
        userScope: 'scope_oc1',
        updatedAt: neverBase,
      });
      t.mock.timers.setTime(neverBase + 100 * DAY);
      const ownOnlyMixed = await readCachedResponse<{ garments?: Array<{ id: number }> }>('/garments?closet=all');
      // An old copy of all closets can't tell an own row without a key from one of a closet that was left:
      // it stays hidden until the server answers again. The server always sends the key.
      assert.deepEqual(
        ownOnlyMixed?.garments?.map((g) => g.id),
        [801]
      );
      const ownOnlySearch = await readCachedResponse<{ results?: Array<{ id: number }> }>('/search?q=knit');
      assert.deepEqual(
        ownOnlySearch?.results?.map((r) => r.id),
        [803]
      );
    } finally {
      t.mock.timers.reset();
      await purgeAllLocalUserData();
      setSampleDemoMode(false);
      setCurrentDeviceMemberId(prevMemberId);
      setOfflineUserScope(prevScope === 'default' ? null : prevScope);
      if (prevIndexedDb) {
        Object.defineProperty(globalThis, 'indexedDB', prevIndexedDb);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).indexedDB;
      }
      if (prevLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorage);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).localStorage;
      }
      if (prevNav) {
        Object.defineProperty(globalThis, 'navigator', prevNav);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).navigator;
      }
    }
  });
});

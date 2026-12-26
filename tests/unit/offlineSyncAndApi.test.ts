import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { BodyShapeKey } from '../../src/contracts/carbonDesignContract.ts';
import { getCurrentDeviceMemberId, setCurrentDeviceMemberId } from '../../src/services/deviceOwner.ts';
import { normalizeBodyShape } from '../../src/services/parametricAvatar3D.ts';
import { submitPickupRequestApi } from '../../src/services/pickupClient.ts';
import {
  ACCOUNT_DELETE_UNCONFIRMED_MESSAGE,
  ApiError,
  apiFetch,
  setCookieSessionActive,
} from '../../src/utils/api.ts';
import { normalizeBodyShapeKey } from '../../src/utils/bodyAnthropometrics.js';
import { pushBackHandler } from '../../src/utils/nativeBridge.ts';
import {
  applyOptimisticLocalMutation,
  enqueueOfflineMutation,
  flushOfflineQueue,
  getOfflineUserScope,
  getQueuedMutationCount,
  purgeAllLocalUserData,
  readCachedResponse,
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
        },
      ],
    });

    const res = await applyOptimisticLocalMutation('/garments/1', 'PATCH', {
      fabric: '울',
      fit_note: '어깨 넉넉',
      purchase_store: '명동점',
      care_tip: '드라이클리닝',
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
});

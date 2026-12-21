/**
 * W2 offline sync regression suite: temp-id rewriting across retries, per-user queue
 * isolation, idempotency keys, auth errors and offline short-circuits.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { ApiError } from '../../src/utils/api.ts';
import {
  enqueueOfflineMutation,
  flushOfflineQueue,
  getQueuedMutationCount,
  purgeAllLocalUserData,
  readCachedResponse,
  resolveCachePrefixForMutationPath,
  setOfflineUserScope,
  writeCachedResponse,
  type OfflineSendOptions,
} from '../../src/utils/offlineSync.ts';

interface SentCall {
  path: string;
  options: OfflineSendOptions;
}

function recordingSender(handler: (path: string, options: OfflineSendOptions) => Record<string, unknown>) {
  const calls: SentCall[] = [];
  const send = async (path: string, options: OfflineSendOptions): Promise<Record<string, unknown>> => {
    calls.push({ path, options });
    return handler(path, options);
  };
  return { calls, send };
}

afterEach(async () => {
  setOfflineUserScope(null);
  await purgeAllLocalUserData();
});

describe('Offline sync regression: temp ids', () => {
  it('rewrites later paths and bodies to the server id returned for a temp-id create', async () => {
    await enqueueOfflineMutation({ path: '/garments', method: 'POST', body: { name: 'Coat' }, tempId: -11 });
    await enqueueOfflineMutation({ path: '/garments/-11', method: 'PUT', body: { name: 'Wool Coat' } });
    await enqueueOfflineMutation({ path: '/outfits', method: 'POST', body: { name: 'Look', item_ids: [-11, 5] } });

    const { calls, send } = recordingSender((path) =>
      path === '/garments' ? { garment: { id: 901 } } : { ok: true, id: 77 }
    );
    assert.equal(await flushOfflineQueue(send), 3);
    assert.deepEqual(
      calls.map((c) => c.path),
      ['/garments', '/garments/901', '/outfits']
    );
    assert.deepEqual(JSON.parse(String(calls[2].options.body)).item_ids, [901, 5]);
    assert.equal(await getQueuedMutationCount(), 0);
  });

  it('keeps the server id for queued items when a later item fails and is retried in a new flush', async () => {
    await enqueueOfflineMutation({ path: '/garments', method: 'POST', body: { name: 'Shirt' }, tempId: -21 });
    await enqueueOfflineMutation({ path: '/garments/-21', method: 'PUT', body: { name: 'Oxford Shirt' } });
    await enqueueOfflineMutation({ path: '/garments/-21', method: 'DELETE', body: {} });

    let failPut = true;
    const { calls, send } = recordingSender((path, options) => {
      if (path === '/garments') return { garment: { id: 555 } };
      if (options.method === 'PUT' && failPut) {
        throw new ApiError('Upstream 503', { status: 503, isBackendUnavailable: false });
      }
      return { ok: true };
    });

    assert.equal(await flushOfflineQueue(send), 1);
    assert.equal(await getQueuedMutationCount(), 2);

    failPut = false;
    assert.equal(await flushOfflineQueue(send), 2);
    assert.deepEqual(
      calls.slice(2).map((c) => `${c.options.method} ${c.path}`),
      ['PUT /garments/555', 'DELETE /garments/555'],
      'the retry must not send the temp id -21 to the server'
    );
  });
});

describe('Offline sync regression: replay safety', () => {
  it('sends the same idempotency key on every attempt of one mutation', async () => {
    const mutationId = await enqueueOfflineMutation({ path: '/wear-logs', method: 'POST', body: { worn_date: '2026-12-01' } });
    let attempt = 0;
    const { calls, send } = recordingSender(() => {
      attempt += 1;
      if (attempt === 1) throw new ApiError('timeout', { status: 504, isBackendUnavailable: false });
      return { ok: true };
    });
    await flushOfflineQueue(send);
    await flushOfflineQueue(send);
    assert.equal(calls.length, 2);
    for (const call of calls) {
      assert.equal(call.options.headers?.['X-Idempotency-Key'], mutationId);
      assert.equal(JSON.parse(String(call.options.body)).client_mutation_id, mutationId);
    }
  });

  it('never dead-letters a mutation on 401, so it replays after the user signs in again', async () => {
    await enqueueOfflineMutation({ path: '/outfits', method: 'POST', body: { name: 'Keep me' } });
    const { send } = recordingSender(() => {
      throw new ApiError('Unauthorized', { status: 401, isBackendUnavailable: false });
    });
    for (let i = 0; i < 7; i += 1) {
      assert.equal(await flushOfflineQueue(send), 0);
    }
    assert.equal(await getQueuedMutationCount(), 1);
    const dead = await readCachedResponse<{ items?: unknown[] }>('__dead_letter_mutations__');
    assert.equal(dead?.items?.length ?? 0, 0);
  });

  it('does not send anything while offline', async () => {
    await enqueueOfflineMutation({ path: '/outfits', method: 'POST', body: { name: 'Later' } });
    const { calls, send } = recordingSender(() => ({ ok: true }));
    assert.equal(await flushOfflineQueue(send, { isOfflineFn: () => true }), 0);
    assert.equal(calls.length, 0);
    assert.equal(await getQueuedMutationCount(), 1);
  });
});

describe('Offline sync regression: per-user isolation', () => {
  it('holds another user\'s queued changes until that user is back', async () => {
    setOfflineUserScope('user-a');
    await enqueueOfflineMutation({ path: '/outfits', method: 'POST', body: { name: 'A look' } });
    setOfflineUserScope('user-b');
    assert.equal(await getQueuedMutationCount(), 0);

    const { calls, send } = recordingSender(() => ({ ok: true }));
    assert.equal(await flushOfflineQueue(send), 0);
    assert.equal(calls.length, 0, "user B's session must not replay user A's change");

    setOfflineUserScope('user-a');
    assert.equal(await getQueuedMutationCount(), 1);
    assert.equal(await flushOfflineQueue(send), 1);
  });

  it('hides cached responses written for another user', async () => {
    setOfflineUserScope('user-a');
    await writeCachedResponse('/garments?closet=me', { garments: [{ id: 1 }] });
    setOfflineUserScope('user-b');
    assert.equal(await readCachedResponse('/garments?closet=me'), null);
  });

  it('maps mutation paths to the cache they invalidate', () => {
    assert.equal(resolveCachePrefixForMutationPath('/garments/12'), '/garments');
    assert.equal(resolveCachePrefixForMutationPath('/wear-logs'), '/calendar');
    assert.equal(resolveCachePrefixForMutationPath('/shopping/check'), '/shopping/history');
    assert.equal(resolveCachePrefixForMutationPath('/profile'), null);
  });
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  DEPLOY_TARGET_PATHS,
  REQUIRED_CI_JOBS,
  evaluateDeployGate,
  inspectRequiredCiJobs,
  listSuccessfulDeployments,
  matchesDeployPaths,
  parseCliArgs,
} from '../../scripts/verify-deploy-gate.mjs';
import { createPostgresAdapterFromPool } from '../../server/dbAdapter.js';
import {
  loadLaundryBasket,
  pushLaundryBasketToServer,
  restoreLaundryBasketState,
  syncLaundryBasketWithServer,
} from '../../src/services/laundryBasketStore.ts';
import {
  apiFetch,
  flushPendingOfflineSync,
  setStoredToken,
} from '../../src/utils/api.ts';
import {
  OfflineQueueWriteError,
  applyOptimisticLocalMutation,
  enqueueOfflineMutation,
  flushOfflineQueue,
  getQueuedMutationCount,
  purgeAllLocalUserData,
  readCachedResponse,
} from '../../src/utils/offlineSync.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const origIndexedDB = (globalThis as { indexedDB?: unknown }).indexedDB;
const origWindow = (globalThis as { window?: unknown }).window;
const origLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
const origFetch = globalThis.fetch;

type FakeIdbMode = 'commit' | 'abort' | 'error' | 'timeout_lost' | 'timeout_late_commit';

function installFakeIndexedDb(queueWriteMode: FakeIdbMode) {
  const cacheMap = new Map<string, unknown>();
  const queueMap = new Map<number, Record<string, unknown>>();
  let nextQueueId = 1;

  const makeDb = (): IDBDatabase => {
    const dbObj = {
      objectStoreNames: { contains: () => true },
      close() {},
      transaction(storeNames: string | string[]) {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        const tx: Record<string, unknown> = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore(storeName: string) {
            if (storeName === 'kv_cache') {
              return {
                get(key: string) {
                  const req: Record<string, unknown> = { result: undefined, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    req.result = cacheMap.get(key);
                    (req.onsuccess as (() => void) | null)?.();
                  });
                  return req;
                },
                getAll() {
                  const req: Record<string, unknown> = { result: [], onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    req.result = Array.from(cacheMap.values());
                    (req.onsuccess as (() => void) | null)?.();
                  });
                  return req;
                },
                put(row: { key: string }) {
                  cacheMap.set(row.key, row);
                  queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                  return {};
                },
                delete(key: string) {
                  cacheMap.delete(key);
                  queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                  return {};
                },
                clear() {
                  cacheMap.clear();
                  if (names.length === 1) queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                  return {};
                },
              };
            }
            return {
              add(record: Record<string, unknown>) {
                const req: Record<string, unknown> = { onsuccess: null, onerror: null };
                if (queueWriteMode === 'commit') {
                  const id = nextQueueId++;
                  queueMap.set(id, { ...record, id });
                  queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                } else if (queueWriteMode === 'abort') {
                  queueMicrotask(() => (tx.onabort as (() => void) | null)?.());
                } else if (queueWriteMode === 'error') {
                  queueMicrotask(() => (tx.onerror as (() => void) | null)?.());
                } else if (queueWriteMode === 'timeout_late_commit') {
                  // Never fires oncomplete before short timeout, but commits into store
                  const id = nextQueueId++;
                  queueMap.set(id, { ...record, id });
                }
                return req;
              },
              put(record: Record<string, unknown>) {
                if (typeof record.id === 'number') queueMap.set(record.id, record);
                queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                return {};
              },
              delete(id: number) {
                queueMap.delete(id);
                queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                return {};
              },
              count() {
                const req: Record<string, unknown> = { result: 0, onsuccess: null, onerror: null };
                queueMicrotask(() => {
                  req.result = queueMap.size;
                  (req.onsuccess as (() => void) | null)?.();
                });
                return req;
              },
              getAll() {
                const req: Record<string, unknown> = { result: [], onsuccess: null, onerror: null };
                queueMicrotask(() => {
                  req.result = Array.from(queueMap.values());
                  (req.onsuccess as (() => void) | null)?.();
                });
                return req;
              },
              clear() {
                queueMap.clear();
                queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                return {};
              },
            };
          },
        };
        return tx;
      },
    };
    return dbObj as unknown as IDBDatabase;
  };

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open() {
      const req: Record<string, unknown> = {
        result: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        req.result = makeDb();
        (req.onsuccess as (() => void) | null)?.();
      });
      return req;
    },
    deleteDatabase() {
      cacheMap.clear();
      queueMap.clear();
      const req: Record<string, unknown> = { onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };
  return { cacheMap, queueMap };
}

function installFakeBrowserStorage() {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    get length() {
      return store.size;
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
  };
  (globalThis as { localStorage?: unknown }).localStorage = storage;
  (globalThis as { window?: unknown }).window = {
    localStorage: storage,
    location: { hostname: '127.0.0.1', origin: 'http://127.0.0.1:4173', pathname: '/app', search: '' },
    dispatchEvent: () => true,
    addEventListener: () => {},
  };
  return store;
}

afterEach(async () => {
  globalThis.fetch = origFetch;
  await purgeAllLocalUserData();
  (globalThis as { indexedDB?: unknown }).indexedDB = origIndexedDB;
  (globalThis as { window?: unknown }).window = origWindow;
  (globalThis as { localStorage?: unknown }).localStorage = origLocalStorage;
});

describe('Wave A.1: CI/E2E Deploy Release Gate & Push Email Verdict', () => {
  const allGreenJobs = REQUIRED_CI_JOBS.map((name) => ({
    name,
    status: 'completed',
    conclusion: 'success',
  }));

  it('blocks deploys on failed/cancelled/missing CI or E2E shards, non-main branches, or superseded SHAs', () => {
    // 1. All required CI jobs green on main + relevant path change -> ALLOW
    const allowed = evaluateDeployGate({
      eventName: 'workflow_run',
      target: 'workers',
      targetSha: 'aaa111',
      workflowRun: {
        name: 'CI Verify & Firebase Test Lab Robo',
        head_branch: 'main',
        head_sha: 'aaa111',
        status: 'completed',
        conclusion: 'success',
      },
      runJobs: allGreenJobs,
      priorDeployRuns: [],
      changedFiles: ['src/App.jsx'],
      pathRules: DEPLOY_TARGET_PATHS.workers,
    });
    assert.equal(allowed.allow, true);
    assert.equal(allowed.targetSha, 'aaa111');

    // 2. Cancelled E2E shard -> BLOCK + notifyBlocked
    const cancelledShard = evaluateDeployGate({
      eventName: 'workflow_run',
      target: 'workers',
      targetSha: 'aaa111',
      workflowRun: {
        head_branch: 'main',
        head_sha: 'aaa111',
        status: 'completed',
        conclusion: 'cancelled',
      },
      runJobs: allGreenJobs.map((j, idx) =>
        idx === 2 ? { ...j, conclusion: 'cancelled' } : j
      ),
      changedFiles: ['src/App.jsx'],
      pathRules: DEPLOY_TARGET_PATHS.workers,
    });
    assert.equal(cancelledShard.allow, false);
    assert.equal(cancelledShard.notifyBlocked, true);

    // 3. Missing E2E shard even if workflow conclusion was somehow success -> BLOCK
    const missingShard = inspectRequiredCiJobs(allGreenJobs.slice(0, -1));
    assert.equal(missingShard.ok, false);
    assert.equal(missingShard.missingOrFailed.length, 1);

    // The gate waits for exactly the parts that the workflow runs.
    const ci = fs.readFileSync(path.resolve(import.meta.dirname, '../../.github/workflows/ci-verify-ftl.yml'), 'utf8');
    const list = (key: string) => (ci.match(new RegExp(`${key}: \\[([^\\]]+)\\]`))?.[1] ?? '').replace(/'/g, '').split(', ');
    const parts = list('project').flatMap((project) => list('shard').map((shard) => `Playwright E2E (${project} shard ${shard})`));
    assert.deepEqual(REQUIRED_CI_JOBS.filter((name) => name.startsWith('Playwright')), parts);
    for (const name of REQUIRED_CI_JOBS.filter((job) => !job.startsWith('Playwright'))) {
      assert.ok(ci.includes(`    name: ${name}\n`), `${name} is a job of the workflow`);
    }

    // 4. Superseded by a newer already-deployed commit on main -> BLOCK (no rollback deploy)
    const stale = evaluateDeployGate({
      eventName: 'workflow_run',
      target: 'cloud-run',
      targetSha: 'old111',
      workflowRun: {
        head_branch: 'main',
        head_sha: 'old111',
        status: 'completed',
        conclusion: 'success',
      },
      runJobs: allGreenJobs,
      priorDeployRuns: [{ head_sha: 'new222', conclusion: 'success' }],
      changedFiles: ['server/api.js'],
      pathRules: DEPLOY_TARGET_PATHS['cloud-run'],
      isAncestorFn: (older: string, newer: string) => older === 'old111' && newer === 'new222',
    });
    assert.equal(stale.allow, false);
    assert.equal(stale.reason, 'SUPERSEDED_BY_NEWER_DEPLOY');

    // 5. Docs-only change skips deploy cleanly without blocked-deploy alert
    assert.equal(matchesDeployPaths(['README.md'], DEPLOY_TARGET_PATHS.workers), false);
    const docsOnly = evaluateDeployGate({
      eventName: 'workflow_run',
      target: 'workers',
      targetSha: 'doc333',
      workflowRun: {
        head_branch: 'main',
        head_sha: 'doc333',
        status: 'completed',
        conclusion: 'success',
      },
      runJobs: allGreenJobs,
      changedFiles: ['README.md'],
      pathRules: DEPLOY_TARGET_PATHS.workers,
    });
    assert.equal(docsOnly.allow, false);
    assert.equal(docsOnly.notifyBlocked, false);
  });

  it('wires workflow_run CI gating and WEB_E2E_RESULT verdict into GitHub Actions & push email script', () => {
    const workersYml = fs.readFileSync(
      path.join(REPO_ROOT, '.github/workflows/deploy-cloudflare-workers.yml'),
      'utf8'
    );
    const cloudRunYml = fs.readFileSync(
      path.join(REPO_ROOT, '.github/workflows/deploy-cloud-run.yml'),
      'utf8'
    );
    const ciYml = fs.readFileSync(
      path.join(REPO_ROOT, '.github/workflows/ci-verify-ftl.yml'),
      'utf8'
    );

    assert.match(workersYml, /workflow_run:/);
    assert.match(workersYml, /CI Verify & Firebase Test Lab Robo/);
    assert.match(workersYml, /ref:\s*\$\{\{\s*needs\.release-gate\.outputs\.target_sha\s*\}\}/);
    assert.match(cloudRunYml, /workflow_run:/);
    assert.match(cloudRunYml, /CI Verify & Firebase Test Lab Robo/);
    assert.match(cloudRunYml, /ref:\s*\$\{\{\s*needs\.release-gate\.outputs\.target_sha\s*\}\}/);
    // The E2E result itself, or, when an earlier run is reused, that of the last job.
    assert.match(
      ciYml,
      /WEB_E2E_RESULT:\s*\$\{\{ \(needs\.reuse\.outputs\.run_id != '' && needs\.all-checks\.result\) \|\| needs\.web-e2e\.result \}\}/
    );

    const pyCheck = execFileSync(
      'python3',
      [
        '-c',
        `
import importlib.util, json, os
os.environ['DEPLOY_TARGET'] = 'Cloudflare Workers'
os.environ['DEPLOY_TARGET_SHA'] = 'abcdef123456'
os.environ['DEPLOY_BLOCK_REASON'] = 'CI_NOT_SUCCESS'
os.environ['DEPLOY_BLOCK_DETAIL'] = 'E2E shard failed'
spec = importlib.util.spec_from_file_location('push_email', 'scripts/send-github-push-email.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
meta = {
  'repo': 'RaymandooMoon/Ainventory',
  'short_sha': 'abcdef1',
  'timestamp_str': '2026-12-14 09:00 KST',
  'run_url': 'https://github.com/RaymandooMoon/Ainventory/actions/runs/1',
}
out = {
  'all_ok': mod.compute_overall_ci_verdict('success', 'success', 'success')[0],
  'e2e_cancelled': mod.compute_overall_ci_verdict('success', 'success', 'cancelled')[0],
  'e2e_failed': mod.compute_overall_ci_verdict('success', 'success', 'failure')[0],
  'e2e_skipped': mod.compute_overall_ci_verdict('success', 'skipped', 'skipped')[0],
  'blocked_subject': mod.build_deploy_blocked_email(meta)[0],
}
print(json.dumps(out))
`,
      ],
      { cwd: REPO_ROOT, encoding: 'utf8' }
    );
    const parsed = JSON.parse(pyCheck.trim());
    assert.equal(parsed.all_ok, 'success');
    assert.equal(parsed.e2e_cancelled, 'cancelled');
    assert.equal(parsed.e2e_failed, 'failure');
    assert.notEqual(parsed.e2e_skipped, 'success');
    assert.match(parsed.blocked_subject, /배포 차단/);
  });

  it('excludes closet_laundry_meta and api_idempotency_keys from Postgres RETURNING id rewriting', async () => {
    const executedSql: string[] = [];
    const fakePool = {
      async query(sql: string) {
        executedSql.push(sql);
        return { rows: [], rowCount: 1 };
      },
      async connect() {
        return {
          query: async (sql: string) => {
            executedSql.push(sql);
            return { rows: [], rowCount: 1 };
          },
          release() {},
        };
      },
    };
    const pgAdapter = createPostgresAdapterFromPool(fakePool) as any;
    const pgDb = pgAdapter.db || pgAdapter;
    await pgDb
      .prepare(
        `INSERT INTO closet_laundry_meta (closet_owner, version, updated_by_user_id, updated_at)
         VALUES (?, ?, ?, ?)`
      )
      .run('user:1', 1, 1, '2026-12-14T00:00:00Z');
    await pgDb
      .prepare(
        `INSERT INTO api_idempotency_keys (user_id, mutation_id, route_key, status_code, response_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(1, 'mut_test_12345', 'POST /calendar', 0, '', '2026-12-14T00:00:00Z');

    assert.equal(executedSql.length, 2);
    assert.ok(
      executedSql.every((s) => !/RETURNING\s+id/i.test(s)),
      `Unexpected RETURNING id on composite-PK table: ${executedSql.join(' | ')}`
    );
  });
});

describe('Wave A.2 & A.3: Offline IndexedDB Write Strictness, Flush Serialization & Laundry Sync', () => {
  it('rejects aborted/errored/timed-out IndexedDB queue writes without mutating optimistic cache', async () => {
    for (const mode of ['abort', 'error', 'timeout_lost'] as const) {
      await purgeAllLocalUserData();
      const { cacheMap } = installFakeIndexedDb(mode);

      await assert.rejects(
        () =>
          enqueueOfflineMutation({
            path: '/calendar',
            method: 'POST',
            body: { worn_date: '2026-12-14', item_ids: [1] },
            timeoutMs: 30,
          }),
        (err: unknown) => {
          assert.ok(err instanceof OfflineQueueWriteError);
          assert.equal(err.code, 'OFFLINE_QUEUE_WRITE_FAILED');
          return true;
        }
      );

      await assert.rejects(
        () =>
          applyOptimisticLocalMutation(
            '/calendar',
            'POST',
            { closet_owner: 'user:1', worn_date: '2026-12-14', item_ids: [1] },
            true
          ),
        (err: unknown) => err instanceof OfflineQueueWriteError
      );
      assert.equal(cacheMap.size, 0, `Mode ${mode} must never write optimistic cache on queue failure`);
    }

    // Late commit after timeout must be recognized as committed rather than failing falsely
    await purgeAllLocalUserData();
    installFakeIndexedDb('timeout_late_commit');
    const mid = await enqueueOfflineMutation({
      path: '/calendar',
      method: 'POST',
      body: { worn_date: '2026-12-14', item_ids: [1] },
      timeoutMs: 20,
    });
    assert.ok(mid.startsWith('mut_'));
    assert.equal(await getQueuedMutationCount(), 1);
  });

  it('serializes concurrent flushOfflineQueue calls into 1 POST and prevents post-reconnect empty-GET cache clobber', async () => {
    installFakeBrowserStorage();
    installFakeIndexedDb('commit');
    setStoredToken('fake-bearer-token');

    // Enqueue 1 offline calendar wear log (and populate optimistic cache)
    const optimistic = await applyOptimisticLocalMutation(
      '/calendar',
      'POST',
      { closet_owner: 'user:1', worn_date: '2026-12-14', item_ids: [10] },
      true
    );
    assert.equal(optimistic.offlineQueued, true);
    assert.equal(await getQueuedMutationCount(), 1);

    // 1. Concurrent flushOfflineQueue calls must emit strictly ONE POST with X-Idempotency-Key
    const postCalls: Array<{ path: string; idempotencyKey?: string }> = [];
    const sendDelayed = async (reqPath: string, opts: { headers?: Record<string, string> }) => {
      postCalls.push({ path: reqPath, idempotencyKey: opts.headers?.['X-Idempotency-Key'] });
      await new Promise((r) => setTimeout(r, 40));
      return { ok: true, id: 501 };
    };
    const [f1, f2] = await Promise.all([
      flushOfflineQueue(sendDelayed),
      flushOfflineQueue(sendDelayed),
    ]);
    assert.equal(f1, 1);
    assert.equal(f2, 1);
    assert.equal(postCalls.length, 1);
    assert.ok(postCalls[0].idempotencyKey && postCalls[0].idempotencyKey.length >= 8);

    // 2. Post-reconnect race: flushPendingOfflineSync() + apiFetch('/calendar') simultaneously
    await applyOptimisticLocalMutation(
      '/calendar',
      'POST',
      { closet_owner: 'user:1', worn_date: '2026-12-14', item_ids: [10], note: 'Reconnect look' },
      true
    );
    const serverLogs: Array<{ id: number; note: string }> = [];
    const networkTrace: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = String(init?.method || 'GET').toUpperCase();
      networkTrace.push(`${method} ${url.replace(/^.*\/api/, '')}`);
      if (method === 'POST' && url.includes('/calendar')) {
        await new Promise((r) => setTimeout(r, 50));
        serverLogs.push({ id: 777, note: 'Reconnect look' });
        return new Response(JSON.stringify({ ok: true, id: 777 }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (method === 'GET' && url.includes('/calendar')) {
        return new Response(JSON.stringify({ logs: [...serverLogs] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const flushJob = flushPendingOfflineSync();
    const getResult = await apiFetch<{ logs: Array<{ id: number; note: string }> }>(
      '/calendar?closet=user%3A1'
    );
    await flushJob;

    assert.equal(networkTrace[0], 'POST /calendar', 'POST must finish before GET /calendar runs');
    assert.equal(getResult.logs.length, 1);
    assert.equal(getResult.logs[0].id, 777);
    const cached = await readCachedResponse<{ logs: Array<{ id: number }> }>(
      '/calendar?closet=user%3A1'
    );
    assert.equal(cached?.logs?.length, 1);
  });

  it('never resurrects an emptied laundry basket on stale Device B and handles 409/500 cleanly', async () => {
    installFakeBrowserStorage();
    // Device B still has item 101 locally at version 1
    restoreLaundryBasketState({
      garmentIds: [101],
      lastWashedByGarmentId: {},
      version: 1,
      initialized: true,
    });

    let putAttempted = false;
    const synced = await syncLaundryBasketWithServer('user:1', async (reqPath, init) => {
      if (init?.method === 'PUT') {
        putAttempted = true;
      }
      // Server was emptied by Device A (version 2, initialized: true, garmentIds: [])
      return {
        basket: {
          garmentIds: [],
          lastWashedByGarmentId: { '101': '2026-12-14' },
          version: 2,
          initialized: true,
          updatedAt: '2026-12-14T00:00:00Z',
        },
      };
    });
    assert.equal(putAttempted, false, 'Stale Device B must NOT push its stale item back to server');
    assert.deepEqual(synced.garmentIds, []);
    assert.equal(synced.version, 2);
    assert.deepEqual(loadLaundryBasket().garmentIds, []);

    // Server error returns ok: false
    const failRes = await pushLaundryBasketToServer(
      'user:1',
      { garmentIds: [101], lastWashedByGarmentId: {}, version: 2 },
      async () => {
        const err = new Error('Server error') as Error & { status?: number };
        err.status = 500;
        throw err;
      }
    );
    assert.equal(failRes.ok, false);

    // 409 stale version conflict adopts authoritative server basket
    const conflictRes = await pushLaundryBasketToServer(
      'user:1',
      { garmentIds: [101], lastWashedByGarmentId: {}, version: 1 },
      async () => {
        const err = new Error('Stale version') as Error & {
          status?: number;
          data?: { basket?: unknown };
        };
        err.status = 409;
        err.data = {
          basket: {
            garmentIds: [],
            lastWashedByGarmentId: { '101': '2026-12-14' },
            version: 3,
            initialized: true,
          },
        };
        throw err;
      }
    );
    assert.equal(conflictRes.ok, false);
    assert.equal(conflictRes.conflict, true);
    assert.equal(conflictRes.state.version, 3);
    assert.deepEqual(loadLaundryBasket().garmentIds, []);
  });

  it('hardens C1/C2/H1/H2 deploy gate, H3 idempotency-in-progress retry, H4 offline laundry coalescing, and M4 rapid push serialization', async () => {
    // C1: Fork PR and non-push workflow_run events must be blocked
    const forkBlocked = evaluateDeployGate({
      eventName: 'workflow_run',
      repo: 'RaymandooMoon/Ainventory',
      target: 'workers',
      targetSha: 'fork123',
      workflowRun: {
        event: 'push',
        head_repo: 'attacker/Ainventory',
        head_branch: 'main',
        head_sha: 'fork123',
        conclusion: 'success',
      },
      runJobs: REQUIRED_CI_JOBS.map((name) => ({ name, status: 'completed', conclusion: 'success' })),
    });
    assert.equal(forkBlocked.allow, false);
    assert.equal(forkBlocked.reason, 'FORK_REPOSITORY_BLOCKED');

    const prEventBlocked = evaluateDeployGate({
      eventName: 'workflow_run',
      repo: 'RaymandooMoon/Ainventory',
      target: 'workers',
      targetSha: 'pr12345',
      workflowRun: {
        event: 'pull_request',
        head_repo: 'RaymandooMoon/Ainventory',
        head_branch: 'main',
        head_sha: 'pr12345',
        conclusion: 'success',
      },
      runJobs: REQUIRED_CI_JOBS.map((name) => ({ name, status: 'completed', conclusion: 'success' })),
    });
    assert.equal(prEventBlocked.allow, false);
    assert.equal(prEventBlocked.reason, 'NON_PUSH_WORKFLOW_RUN');

    // C2: Empty CLI argument --ci-run-id "" must parse as "", never "true"
    const parsedArgs = parseCliArgs([
      '--target',
      'workers',
      '--ci-run-id',
      '',
      '--skip-ci-gate',
      'false',
      '--record-deployment',
    ]);
    assert.equal(parsedArgs['ci-run-id'], '');
    assert.equal(parsedArgs['skip-ci-gate'], 'false');
    assert.equal(parsedArgs['record-deployment'], 'true');

    // H1: GitHub Deployments API fails closed on API error; emergency override bypasses supersede for rollback
    const failedHistory = await listSuccessfulDeployments({
      repo: 'RaymandooMoon/Ainventory',
      token: 'tok',
      environment: 'production-workers',
      fetchImpl: (async () => new Response('err', { status: 500 })) as typeof fetch,
    });
    assert.equal(failedHistory.ok, false);

    const closedGate = evaluateDeployGate({
      eventName: 'workflow_run',
      repo: 'RaymandooMoon/Ainventory',
      target: 'workers',
      targetSha: 'abc1234',
      workflowRun: { event: 'push', head_repo: 'RaymandooMoon/Ainventory', head_branch: 'main', conclusion: 'success' },
      runJobs: REQUIRED_CI_JOBS.map((name) => ({ name, status: 'completed', conclusion: 'success' })),
      deployHistoryLookupFailed: true,
    });
    assert.equal(closedGate.allow, false);
    assert.equal(closedGate.reason, 'DEPLOYMENT_HISTORY_UNAVAILABLE');

    const rollbackAllowed = evaluateDeployGate({
      eventName: 'workflow_dispatch',
      target: 'workers',
      targetSha: 'old111',
      priorDeployRuns: [{ sha: 'new222', state: 'success' }],
      isAncestorFn: (older: string, newer: string) => older === 'old111' && newer === 'new222',
      forceSkipGate: true,
    });
    assert.equal(rollbackAllowed.allow, true);
    assert.equal(rollbackAllowed.reason, 'MANUAL_OVERRIDE');

    // H2: ci-verify-ftl.yml uses paths: (not paths-ignore with !) and both deploy workflows enforce C1 + deployments: write
    const ciYml = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/ci-verify-ftl.yml'), 'utf8');
    const workersYml = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/deploy-cloudflare-workers.yml'), 'utf8');
    const cloudRunYml = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/deploy-cloud-run.yml'), 'utf8');
    assert.ok(!ciYml.includes('paths-ignore:'), 'ci-verify-ftl.yml must use paths: instead of paths-ignore:');
    assert.match(workersYml, /head_repository\.full_name == github\.repository/);
    assert.match(workersYml, /deployments:\s*write/);
    assert.match(cloudRunYml, /head_repository\.full_name == github\.repository/);
    assert.match(cloudRunYml, /deployments:\s*write/);

    // H3: 409 IDEMPOTENCY_IN_PROGRESS is retryable (never dead-lettered)
    await enqueueOfflineMutation({
      path: '/calendar',
      method: 'POST',
      body: { worn_date: '2026-12-14', item_ids: [1] },
    });
    const inProgressErr = Object.assign(new Error('In progress'), {
      status: 409,
      data: { code: 'IDEMPOTENCY_IN_PROGRESS' },
    });
    for (let i = 0; i < 6; i += 1) {
      const flushed = await flushOfflineQueue(async () => {
        throw inProgressErr;
      });
      assert.equal(flushed, 0);
      assert.equal(await getQueuedMutationCount(), 1);
    }
    const eventuallyFlushed = await flushOfflineQueue(async () => ({ ok: true, id: 888 }));
    assert.equal(eventuallyFlushed, 1);
    assert.equal(await getQueuedMutationCount(), 0);

    // H4: Two offline PUT /laundry-basket edits coalesce into 1 queued PUT preserving earliest baseVersion
    await enqueueOfflineMutation({
      path: '/laundry-basket',
      method: 'PUT',
      body: { closet_owner: 'user:1', garmentIds: [1], lastWashedByGarmentId: { '1': '2026-12-13' }, baseVersion: 2 },
    });
    await enqueueOfflineMutation({
      path: '/laundry-basket',
      method: 'PUT',
      body: { closet_owner: 'user:1', garmentIds: [], lastWashedByGarmentId: { '2': '2026-12-14' }, baseVersion: 2 },
    });
    assert.equal(await getQueuedMutationCount(), 1);
    const sentLaundryBodies: Array<Record<string, unknown>> = [];
    await flushOfflineQueue(async (_p, opts) => {
      sentLaundryBodies.push(JSON.parse(String(opts.body || '{}')));
      return { ok: true };
    });
    assert.equal(sentLaundryBodies.length, 1);
    assert.deepEqual(sentLaundryBodies[0].garmentIds, []);
    assert.equal(sentLaundryBodies[0].baseVersion, 2);
    assert.deepEqual(sentLaundryBodies[0].lastWashedByGarmentId, { '1': '2026-12-13', '2': '2026-12-14' });

    // M4: Two rapid pushLaundryBasketToServer calls serialize and advance baseVersion without self-409
    installFakeBrowserStorage();
    restoreLaundryBasketState({ garmentIds: [1], lastWashedByGarmentId: {}, version: 1, initialized: true });
    let serverVersion = 1;
    const sentVersions: number[] = [];
    const rapidFetcher = async (_p: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}')) as { baseVersion?: number; garmentIds: number[] };
      sentVersions.push(Number(body.baseVersion));
      await new Promise((r) => setTimeout(r, 20));
      serverVersion += 1;
      return { basket: { garmentIds: body.garmentIds, lastWashedByGarmentId: {}, version: serverVersion, initialized: true } };
    };
    const [p1, p2] = await Promise.all([
      pushLaundryBasketToServer('user:1', { garmentIds: [1, 2], lastWashedByGarmentId: {}, version: 1 }, rapidFetcher),
      pushLaundryBasketToServer('user:1', { garmentIds: [1, 2, 3], lastWashedByGarmentId: {}, version: 1 }, rapidFetcher),
    ]);
    assert.equal(p1.ok, true);
    assert.equal(p2.ok, true);
    assert.deepEqual(sentVersions, [1, 2]);
  });
});

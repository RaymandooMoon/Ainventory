import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-deleted-member-cache-'));
const tempDbPath = path.join(tempDir, 'test.db');
const tempCacheDir = path.join(tempDir, 'cache');

const prevEnv = {
  AINVENTORY_DB_PATH: process.env.AINVENTORY_DB_PATH,
  VERTEX_AI_ENDPOINT: process.env.VERTEX_AI_ENDPOINT,
  VERTEX_AI_ACCESS_TOKEN: process.env.VERTEX_AI_ACCESS_TOKEN,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
  GOOGLE_GENAI_API_KEY: process.env.GOOGLE_GENAI_API_KEY,
  GEMINI_VTON_MODEL: process.env.GEMINI_VTON_MODEL,
};
process.env.AINVENTORY_DB_PATH = tempDbPath;
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
delete process.env.GOOGLE_GENAI_API_KEY;

const dbMod = await import('../../server/db.js');
const { default: db, initDb, hashPassword, closeAndFlushDatabase, storage } = dbMod;
await initDb();

const cacheMod = await import('../../server/vton/cache.js');
const {
  getCacheEntryAsync,
  invalidateVtonCacheByOwnerPrefix,
  invalidateVtonCacheEntry,
  resolveVtonCacheOwnerPrefix,
  setCacheEntry,
} = cacheMod;

const { ONBOARDING_DEMO_USERNAME } = await import('../../server/onboardingDemoAccount.js');
const constantsMod = await import('../../server/vton/constants.js');
const { VTON_CACHE_DIR } = constantsMod;

const pendingDeletionMod = await import('../../server/pendingStorageDeletionService.js');
const { sweepPendingStorageDeletions } = pendingDeletionMod;

const synthMod = await import('../../server/vton/synthesize.js');
const { synthesizeVtonLook } = synthMod;

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

type MutableStorage = {
  scratchBucket: string | null;
  putVtonCache: (key: string, buffer: Buffer, contentType?: string) => Promise<boolean>;
  deleteVtonCacheKey: (key: string) => Promise<boolean>;
  getVtonCache: (key: string) => Promise<Buffer | null>;
};

const mutableStorage = storage as unknown as MutableStorage;
const origStorageState = {
  scratchBucket: mutableStorage.scratchBucket,
  putVtonCache: mutableStorage.putVtonCache,
  deleteVtonCacheKey: mutableStorage.deleteVtonCacheKey,
  getVtonCache: mutableStorage.getVtonCache,
};
const origDbPrepare = db.prepare.bind(db);

const createdOwnerPrefixes = new Set<string>();
const createdSharedKeys = new Set<string>();
let onMockGenerateRequest: (() => Promise<void>) | null = null;

const vertexServer = http.createServer(async (_req, res) => {
  try {
    if (onMockGenerateRequest) {
      await onMockGenerateRequest();
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'image/png',
                    data: TINY_PNG_BASE64,
                  },
                },
              ],
            },
          },
        ],
      })
    );
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: String(err) } }));
  }
});

await new Promise<void>((resolve) => vertexServer.listen(0, '127.0.0.1', () => resolve()));
const vertexAddr = vertexServer.address();
assert.ok(vertexAddr && typeof vertexAddr === 'object');
process.env.VERTEX_AI_ENDPOINT = `http://127.0.0.1:${vertexAddr.port}/{model}`;
process.env.VERTEX_AI_ACCESS_TOKEN = 'test-vertex-token';
process.env.GEMINI_VTON_MODEL = 'mock-vton-model';

async function seedMember(tag: string) {
  const username = `cache_race_${tag}_${crypto.randomBytes(3).toString('hex')}`;
  const nowIso = new Date().toISOString();
  const inserted = await origDbPrepare(
    `INSERT INTO users (username, email, password_hash, display_name, role, default_closet, ai_processing_consent_at, verified_at)
     VALUES (?, ?, ?, ?, 'member', ?, ?, ?)`
  ).run(
    username,
    `${username}@example.test`,
    hashPassword('pw-test-12345'),
    username,
    `closet_${username}`,
    nowIso,
    nowIso
  );
  const userId = Number(inserted.lastInsertRowid);
  const ownerPrefix = resolveVtonCacheOwnerPrefix(userId);
  assert.ok(ownerPrefix);
  createdOwnerPrefixes.add(ownerPrefix);
  return { userId, ownerPrefix };
}

async function deleteMember(userId: number) {
  await origDbPrepare('DELETE FROM users WHERE id = ?').run(userId);
}

function makeHashKey(kind: 'combo' | 'base', seed: string): string {
  const hash = crypto.createHash('sha256').update(seed).digest('hex');
  return `${kind}-${hash}`;
}

function createCloudDouble(
  options: {
    onPut?: (key: string) => Promise<void>;
    onDelete?: (key: string) => Promise<boolean | void>;
    onGet?: (key: string) => Promise<void>;
  } = {}
) {
  const objects = new Map<string, Buffer>();
  let putCalls = 0;
  let deleteCalls = 0;
  const cloudStorage: MutableStorage = {
    scratchBucket: 'test-scratch-bucket',
    putVtonCache: async (key: string, buffer: Buffer) => {
      putCalls += 1;
      objects.set(key, Buffer.from(buffer));
      if (options.onPut) {
        await options.onPut(key);
      }
      return true;
    },
    deleteVtonCacheKey: async (key: string) => {
      deleteCalls += 1;
      if (options.onDelete) {
        const res = await options.onDelete(key);
        if (typeof res === 'boolean') return res;
      }
      return objects.delete(key);
    },
    getVtonCache: async (key: string) => {
      if (options.onGet) {
        await options.onGet(key);
      }
      return objects.get(key) ?? null;
    },
  };
  return {
    objects,
    cloudStorage,
    getPutCalls: () => putCalls,
    getDeleteCalls: () => deleteCalls,
  };
}

function createDeferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeCachePayloadBuffer(cacheKey: string, dataUrl = TINY_PNG_DATA_URL): Buffer {
  return Buffer.from(
    JSON.stringify({
      cacheKey,
      kind: 'combo',
      model: 'mock-vton-model',
      nativeAlpha: false,
      createdAt: Date.now(),
      dataUrl,
    }),
    'utf8'
  );
}

function installGlobalCloudDouble(cloud: ReturnType<typeof createCloudDouble>) {
  mutableStorage.scratchBucket = cloud.cloudStorage.scratchBucket;
  mutableStorage.putVtonCache = cloud.cloudStorage.putVtonCache;
  mutableStorage.deleteVtonCacheKey = cloud.cloudStorage.deleteVtonCacheKey;
  mutableStorage.getVtonCache = cloud.cloudStorage.getVtonCache;
}

function restoreGlobalCloudDouble() {
  mutableStorage.scratchBucket = origStorageState.scratchBucket;
  mutableStorage.putVtonCache = origStorageState.putVtonCache;
  mutableStorage.deleteVtonCacheKey = origStorageState.deleteVtonCacheKey;
  mutableStorage.getVtonCache = origStorageState.getVtonCache;
}

function listLocalFilesForPrefix(rootDir: string, ownerPrefix: string): string[] {
  const ownerDir = path.join(rootDir, ownerPrefix);
  if (!fs.existsSync(ownerDir)) return [];
  return fs.readdirSync(ownerDir).map((name) => `${ownerPrefix}/${name}`);
}

function listCloudKeysForPrefix(objects: Map<string, Buffer>, ownerPrefix: string): string[] {
  const needle = `${ownerPrefix}/`;
  return Array.from(objects.keys()).filter((key) => key.startsWith(needle));
}

function makeOwnerScopedSynthParams(userId: number) {
  return {
    userId,
    isAuthenticated: true,
    isSampleGuest: false,
    forceRefresh: true,
    skipCacheWrite: false,
    heightCm: 176,
    turnaroundSheet: false,
    viewAngleDeg: 0,
    slots: {
      top: {
        name: 'Cotton Crew Tee',
        category: 'top',
        colorName: 'White',
        colorHex: '#FFFFFF',
      },
    },
  };
}

function failUsersExistenceCheck() {
  (db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
    if (sql.includes('SELECT 1 AS ok FROM users WHERE id = ?')) {
      return {
        get: async () => {
          throw new Error('simulated users existence check failure');
        },
      };
    }
    return origDbPrepare(sql);
  }) as typeof db.prepare;
}

function restoreDbPrepare() {
  (db as unknown as { prepare: typeof db.prepare }).prepare = origDbPrepare;
}

after(async () => {
  onMockGenerateRequest = null;
  restoreGlobalCloudDouble();
  restoreDbPrepare();
  await new Promise<void>((resolve) => vertexServer.close(() => resolve()));
  for (const prefix of createdOwnerPrefixes) {
    invalidateVtonCacheByOwnerPrefix(prefix);
    fs.rmSync(path.join(VTON_CACHE_DIR, prefix), { recursive: true, force: true });
  }
  for (const key of createdSharedKeys) {
    invalidateVtonCacheEntry(key);
  }
  closeAndFlushDatabase();
  for (const [k, v] of Object.entries(prevEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('deleted member VTON cache write guard', () => {
  test('synthesizeVtonLook deletes nothing and writes nothing when member is deleted before write', async () => {
    const member = await seedMember('synth_before_write');
    const cloud = createCloudDouble();
    installGlobalCloudDouble(cloud);
    onMockGenerateRequest = async () => {
      await deleteMember(member.userId);
    };

    try {
      const result = (await synthesizeVtonLook(makeOwnerScopedSynthParams(member.userId))) as Record<
        string,
        unknown
      >;
      assert.equal(result.geminiUsed, true);
      const cacheKey = String(result.cacheKey || '');
      assert.ok(cacheKey.startsWith(`${member.ownerPrefix}/`), `expected member prefix in ${cacheKey}`);

      assert.equal(cloud.getPutCalls(), 0, 'cloud write must not run when member is gone');
      assert.deepEqual(listLocalFilesForPrefix(VTON_CACHE_DIR, member.ownerPrefix), []);
      assert.equal(fs.existsSync(path.join(VTON_CACHE_DIR, member.ownerPrefix)), false);
      assert.deepEqual(listCloudKeysForPrefix(cloud.objects, member.ownerPrefix), []);
      assert.equal(await getCacheEntryAsync(cacheKey), null);
    } finally {
      onMockGenerateRequest = null;
      restoreGlobalCloudDouble();
    }
  });

  test('synthesizeVtonLook removes local and cloud files when member is deleted between write and second check', async () => {
    const member = await seedMember('synth_between_write_and_check');
    const cloud = createCloudDouble({
      onPut: async () => {
        await deleteMember(member.userId);
      },
    });
    installGlobalCloudDouble(cloud);
    onMockGenerateRequest = null;

    try {
      const result = (await synthesizeVtonLook(makeOwnerScopedSynthParams(member.userId))) as Record<
        string,
        unknown
      >;
      assert.equal(result.geminiUsed, true);
      const cacheKey = String(result.cacheKey || '');
      assert.ok(cacheKey.startsWith(`${member.ownerPrefix}/`), `expected member prefix in ${cacheKey}`);

      assert.equal(cloud.getPutCalls(), 1, 'cloud write ran before deletion');
      assert.equal(cloud.getDeleteCalls(), 1, 'cloud object removed after second check failed');
      assert.deepEqual(listLocalFilesForPrefix(VTON_CACHE_DIR, member.ownerPrefix), []);
      assert.equal(fs.existsSync(path.join(VTON_CACHE_DIR, member.ownerPrefix)), false);
      assert.deepEqual(listCloudKeysForPrefix(cloud.objects, member.ownerPrefix), []);
      assert.equal(await getCacheEntryAsync(cacheKey), null);
    } finally {
      restoreGlobalCloudDouble();
    }
  });

  test('synthesizeVtonLook keeps local and cloud picture when member still exists', async () => {
    const member = await seedMember('synth_member_exists');
    const cloud = createCloudDouble();
    installGlobalCloudDouble(cloud);
    onMockGenerateRequest = null;

    try {
      const result = (await synthesizeVtonLook(makeOwnerScopedSynthParams(member.userId))) as Record<
        string,
        unknown
      >;
      assert.equal(result.geminiUsed, true);
      const cacheKey = String(result.cacheKey || '');
      assert.ok(cacheKey.startsWith(`${member.ownerPrefix}/`), `expected member prefix in ${cacheKey}`);

      assert.equal(cloud.getPutCalls(), 1);
      assert.equal(cloud.getDeleteCalls(), 0);
      assert.deepEqual(listLocalFilesForPrefix(VTON_CACHE_DIR, member.ownerPrefix), [
        `${cacheKey}.json`,
      ]);
      assert.deepEqual(listCloudKeysForPrefix(cloud.objects, member.ownerPrefix), [
        `${cacheKey}.json`,
      ]);
      assert.ok(await getCacheEntryAsync(cacheKey));
    } finally {
      restoreGlobalCloudDouble();
    }
  });

  test('synthesizeVtonLook writes nothing when member existence check fails', async () => {
    const member = await seedMember('synth_check_fails');
    const cloud = createCloudDouble();
    installGlobalCloudDouble(cloud);
    failUsersExistenceCheck();

    try {
      const result = (await synthesizeVtonLook(makeOwnerScopedSynthParams(member.userId))) as Record<
        string,
        unknown
      >;
      assert.equal(result.geminiUsed, true);
      const cacheKey = String(result.cacheKey || '');
      assert.ok(cacheKey.startsWith(`${member.ownerPrefix}/`), `expected member prefix in ${cacheKey}`);

      assert.equal(cloud.getPutCalls(), 0, 'cloud write must not run when check fails');
      assert.deepEqual(listLocalFilesForPrefix(VTON_CACHE_DIR, member.ownerPrefix), []);
      assert.equal(fs.existsSync(path.join(VTON_CACHE_DIR, member.ownerPrefix)), false);
      assert.deepEqual(listCloudKeysForPrefix(cloud.objects, member.ownerPrefix), []);
      assert.equal(await getCacheEntryAsync(cacheKey), null);
    } finally {
      restoreDbPrepare();
      restoreGlobalCloudDouble();
    }
  });

  test('setCacheEntry rolls back when second existence check fails and leaves shared cache unchanged', async () => {
    const member = await seedMember('direct_second_check_fails');
    const cloud = createCloudDouble();
    const memberKey = `${member.ownerPrefix}/${makeHashKey('combo', 'second-check-fail')}`;
    let checks = 0;

    const writtenMember = await setCacheEntry(
      memberKey,
      { kind: 'combo', model: 'mock-vton-model', dataUrl: TINY_PNG_DATA_URL },
      {
        storage: cloud.cloudStorage,
        cacheDir: tempCacheDir,
        memberExists: async () => {
          checks += 1;
          if (checks === 2) throw new Error('second check unavailable');
          return true;
        },
      }
    );
    assert.equal(writtenMember, false);
    assert.equal(checks, 2);
    assert.equal(cloud.getPutCalls(), 1);
    assert.equal(cloud.getDeleteCalls(), 1);
    assert.deepEqual(listLocalFilesForPrefix(tempCacheDir, member.ownerPrefix), []);
    assert.equal(fs.existsSync(path.join(tempCacheDir, member.ownerPrefix)), false);
    assert.deepEqual(listCloudKeysForPrefix(cloud.objects, member.ownerPrefix), []);
    assert.equal(await getCacheEntryAsync(memberKey), null);

    // Shared cache key without a member prefix stays synchronous and unaffected.
    const sharedKey = makeHashKey('combo', 'shared-unchanged');
    createdSharedKeys.add(sharedKey);
    const sharedCloud = createCloudDouble();
    const sharedResult = setCacheEntry(
      sharedKey,
      { kind: 'combo', model: 'mock-vton-model', dataUrl: TINY_PNG_DATA_URL },
      {
        storage: sharedCloud.cloudStorage,
        cacheDir: tempCacheDir,
        memberExists: async () => {
          throw new Error('shared cache must not check member existence');
        },
      }
    );
    assert.equal(sharedResult, true, 'shared cache write stays synchronous');
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(fs.existsSync(path.join(tempCacheDir, `${sharedKey}.json`)), true);
    assert.equal(sharedCloud.objects.has(`${sharedKey}.json`), true);
  });

  test('failing cloud delete queues the late object for deletion and warns only if queueing also fails', async () => {
    const member = await seedMember('queue_on_delete_fail');
    const other = await seedMember('queue_on_delete_fail_other');
    const memberKey = `${member.ownerPrefix}/${makeHashKey('combo', 'delete-fail-queued')}`;
    const otherKey = `${other.ownerPrefix}/${makeHashKey('combo', 'delete-fail-other-safe')}`;
    let failDelete = true;
    const cloud = createCloudDouble({
      onPut: async (key: string) => {
        if (key === `${memberKey}.json`) {
          await deleteMember(member.userId);
        }
      },
      onDelete: async (key: string) => {
        if (key === `${memberKey}.json` && failDelete) {
          throw new Error('simulated cloud delete outage');
        }
        return undefined;
      },
    });

    const otherSaved = await setCacheEntry(
      otherKey,
      { kind: 'combo', model: 'mock-vton-model', dataUrl: TINY_PNG_DATA_URL },
      { storage: cloud.cloudStorage, cacheDir: tempCacheDir }
    );
    assert.equal(otherSaved, true);

    const warnings: unknown[][] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };
    try {
      const written = await setCacheEntry(
        memberKey,
        { kind: 'combo', model: 'mock-vton-model', dataUrl: TINY_PNG_DATA_URL },
        { storage: cloud.cloudStorage, cacheDir: tempCacheDir }
      );
      assert.equal(written, false);
      assert.equal(cloud.getDeleteCalls(), 1);
      assert.equal(warnings.length, 0, 'must not warn when queueing succeeds');
      assert.equal(invalidateVtonCacheEntry(memberKey), false, 'memory must stay empty');
      assert.deepEqual(listLocalFilesForPrefix(tempCacheDir, member.ownerPrefix), []);
      assert.equal(cloud.objects.has(`${memberKey}.json`), true, 'late cloud object awaits retry');

      const queuedRows = (await origDbPrepare(
        `SELECT storage_key, attempts, next_retry_at
         FROM pending_storage_deletions
         WHERE storage_key = ? OR storage_key = ?`
      ).all(`vton-cache/${memberKey}.json`, `vton-cache-prefix/${member.ownerPrefix}`)) as Array<{
        storage_key: string;
        attempts: number;
        next_retry_at: string;
      }>;
      assert.equal(queuedRows.length, 1, 'expected a queue row for the deleted member object');
      assert.equal(queuedRows[0].storage_key, `vton-cache/${memberKey}.json`);
      assert.equal(Number(queuedRows[0].attempts), 0);

      const otherQueuedRows = (await origDbPrepare(
        `SELECT storage_key FROM pending_storage_deletions WHERE storage_key = ? OR storage_key = ?`
      ).all(`vton-cache/${otherKey}.json`, `vton-cache-prefix/${other.ownerPrefix}`)) as Array<{
        storage_key: string;
      }>;
      assert.deepEqual(otherQueuedRows, [], 'other member must not be queued for deletion');

      // Once cloud delete recovers, the queued retry removes only the late file.
      failDelete = false;
      const sweepResult = await sweepPendingStorageDeletions(db, { storage: cloud.cloudStorage });
      assert.equal(sweepResult.deleted, 1);
      assert.equal(sweepResult.failed, 0);
      assert.equal(cloud.objects.has(`${memberKey}.json`), false);

      // Another member's picture stays intact in memory, disk, and cloud.
      assert.equal(cloud.objects.has(`${otherKey}.json`), true);
      assert.equal(fs.existsSync(path.join(tempCacheDir, `${otherKey}.json`)), true);
      const emptyCloud = createCloudDouble();
      assert.equal((await getCacheEntryAsync(otherKey, { storage: emptyCloud.cloudStorage }))?.dataUrl, TINY_PNG_DATA_URL);

      // When both cloud delete and queueing fail, a warning is logged.
      const member2 = await seedMember('queue_also_fails');
      const member2Key = `${member2.ownerPrefix}/${makeHashKey('combo', 'delete-and-queue-fail')}`;
      const failingCloud = createCloudDouble({
        onDelete: async () => {
          throw new Error('cloud delete failed');
        },
      });
      const failingDb = {
        exec: async () => {
          throw new Error('queue db unavailable');
        },
        prepare: () => {
          throw new Error('queue db unavailable');
        },
      };
      let checks = 0;
      const written2 = await setCacheEntry(
        member2Key,
        { kind: 'combo', model: 'mock-vton-model', dataUrl: TINY_PNG_DATA_URL },
        {
          db: failingDb,
          storage: failingCloud.cloudStorage,
          cacheDir: tempCacheDir,
          memberExists: async () => {
            checks += 1;
            return checks === 1;
          },
        }
      );
      assert.equal(written2, false);
      assert.equal(checks, 2);
      assert.equal(invalidateVtonCacheEntry(member2Key), false);
      assert.equal(warnings.length, 1, 'must warn when both delete and queueing fail');
    } finally {
      console.warn = origWarn;
    }
  });

  test('slow cloud read finishing after deletion returns nothing and leaves memory empty while other member stays cached', async () => {
    const member = await seedMember('slow_cloud_read_deleted');
    const memberCleared = await seedMember('slow_cloud_read_cleared');
    const memberCheckFail = await seedMember('slow_cloud_read_check_fail');
    const other = await seedMember('slow_cloud_read_other');
    const memberKey = `${member.ownerPrefix}/${makeHashKey('combo', 'slow-read-db-delete')}`;
    const memberClearedKey = `${memberCleared.ownerPrefix}/${makeHashKey('combo', 'slow-read-prefix-cleared')}`;
    const memberCheckFailKey = `${memberCheckFail.ownerPrefix}/${makeHashKey('combo', 'slow-read-check-fail')}`;
    const otherKey = `${other.ownerPrefix}/${makeHashKey('combo', 'slow-read-other-intact')}`;

    const readStarted = createDeferred();
    const allowReadFinish = createDeferred();
    const clearedReadStarted = createDeferred();
    const allowClearedReadFinish = createDeferred();
    const cloud = createCloudDouble({
      onGet: async (key: string) => {
        if (key === `${memberKey}.json`) {
          readStarted.resolve();
          await allowReadFinish.promise;
        } else if (key === `${memberClearedKey}.json`) {
          clearedReadStarted.resolve();
          await allowClearedReadFinish.promise;
        }
      },
    });
    cloud.objects.set(`${memberKey}.json`, makeCachePayloadBuffer(memberKey));
    cloud.objects.set(`${memberClearedKey}.json`, makeCachePayloadBuffer(memberClearedKey));
    cloud.objects.set(`${memberCheckFailKey}.json`, makeCachePayloadBuffer(memberCheckFailKey));
    cloud.objects.set(`${otherKey}.json`, makeCachePayloadBuffer(otherKey));
    installGlobalCloudDouble(cloud);

    try {
      // Populate another member's picture in memory first.
      assert.equal((await getCacheEntryAsync(otherKey))?.dataUrl, TINY_PNG_DATA_URL);

      // 1) Deleted in DB while cloud read is in flight.
      const lateReadPromise = getCacheEntryAsync(memberKey);
      await readStarted.promise;
      await deleteMember(member.userId);
      allowReadFinish.resolve();
      const lateRead = await lateReadPromise;
      assert.equal(lateRead, null, 'cloud read finishing after DB delete must return null');
      assert.equal(invalidateVtonCacheEntry(memberKey), false, 'deleted member must not enter memory');

      // 2) Prefix cleared (and tombstone recorded) after DB check began/passed.
      const clearedReadPromise = getCacheEntryAsync(memberClearedKey, {
        storage: cloud.cloudStorage,
        memberExists: async () => {
          invalidateVtonCacheByOwnerPrefix(memberCleared.ownerPrefix);
          return true;
        },
      });
      await clearedReadStarted.promise;
      await deleteMember(memberCleared.userId);
      allowClearedReadFinish.resolve();
      const clearedRead = await clearedReadPromise;
      assert.equal(clearedRead, null, 'read racing with prefix clear must return null');
      assert.equal(invalidateVtonCacheEntry(memberClearedKey), false, 'cleared member must not enter memory');

      // 3) Post-read existence check failure fails closed.
      const checkFailRead = await getCacheEntryAsync(memberCheckFailKey, {
        storage: cloud.cloudStorage,
        memberExists: async () => {
          throw new Error('existence check down after read');
        },
      });
      assert.equal(checkFailRead, null);
      assert.equal(invalidateVtonCacheEntry(memberCheckFailKey), false);

      // Another member's picture remains in memory and cloud.
      assert.equal(cloud.objects.has(`${otherKey}.json`), true);
      const emptyCloud = createCloudDouble();
      assert.equal((await getCacheEntryAsync(otherKey, { storage: emptyCloud.cloudStorage }))?.dataUrl, TINY_PNG_DATA_URL);
    } finally {
      readStarted.resolve();
      allowReadFinish.resolve();
      clearedReadStarted.resolve();
      allowClearedReadFinish.resolve();
      restoreGlobalCloudDouble();
    }
  });

  test('deletion between second check and store leaves memory empty and keeps another member untouched', async () => {
    const member = await seedMember('race_check_to_store');
    const other = await seedMember('race_check_to_store_other');
    const memberKey = `${member.ownerPrefix}/${makeHashKey('combo', 'deleted-between-check-and-store')}`;
    const otherKey = `${other.ownerPrefix}/${makeHashKey('combo', 'untouched-during-race')}`;
    const cloud = createCloudDouble();

    const otherSaved = await setCacheEntry(
      otherKey,
      { kind: 'combo', model: 'mock-vton-model', dataUrl: TINY_PNG_DATA_URL },
      { storage: cloud.cloudStorage, cacheDir: tempCacheDir }
    );
    assert.equal(otherSaved, true);

    let checks = 0;
    const written = await setCacheEntry(
      memberKey,
      { kind: 'combo', model: 'mock-vton-model', dataUrl: TINY_PNG_DATA_URL },
      {
        storage: cloud.cloudStorage,
        cacheDir: tempCacheDir,
        memberExists: async () => {
          checks += 1;
          if (checks === 2) {
            // Simulate account deletion clearing the prefix right as the second check resolves true.
            await deleteMember(member.userId);
            invalidateVtonCacheByOwnerPrefix(member.ownerPrefix);
          }
          return true;
        },
      }
    );

    assert.equal(written, false);
    assert.equal(checks, 2);
    assert.equal(cloud.getPutCalls(), 2, 'other member plus raced member were uploaded');
    assert.equal(cloud.getDeleteCalls(), 1, 'raced member cloud object rolled back');
    assert.equal(invalidateVtonCacheEntry(memberKey), false, 'raced member must not enter memory');
    assert.deepEqual(listLocalFilesForPrefix(tempCacheDir, member.ownerPrefix), []);
    assert.equal(fs.existsSync(path.join(tempCacheDir, member.ownerPrefix)), false);
    assert.deepEqual(listCloudKeysForPrefix(cloud.objects, member.ownerPrefix), []);

    // Another member's picture is untouched in memory, local disk, and cloud.
    assert.equal(cloud.objects.has(`${otherKey}.json`), true);
    assert.equal(fs.existsSync(path.join(tempCacheDir, `${otherKey}.json`)), true);
    const emptyCloud = createCloudDouble();
    assert.equal((await getCacheEntryAsync(otherKey, { storage: emptyCloud.cloudStorage }))?.dataUrl, TINY_PNG_DATA_URL);
  });

  test('the shared demo account keeps no picture, and a member deleted through another server is not served', async () => {
    const picture = { kind: 'combo', model: 'mock-vton-model', dataUrl: TINY_PNG_DATA_URL };
    const demo = await seedMember('demo');
    await origDbPrepare('UPDATE users SET username = ? WHERE id = ?').run(ONBOARDING_DEMO_USERNAME, demo.userId);
    const demoKey = `${demo.ownerPrefix}/${makeHashKey('combo', 'demo')}`;
    const cloud = createCloudDouble();
    const deps = { storage: cloud.cloudStorage, cacheDir: tempCacheDir };
    // A fitting that began before the reset and ends after it goes through the same write.
    invalidateVtonCacheByOwnerPrefix(demo.ownerPrefix);
    assert.equal(await setCacheEntry(demoKey, picture, deps), false);
    assert.equal(cloud.objects.size, 0);

    // Deleted on this server while the look-up waits for the database.
    const leaving = await seedMember('leaving');
    const leavingKey = `${leaving.ownerPrefix}/${makeHashKey('combo', 'leaving')}`;
    assert.equal(await setCacheEntry(leavingKey, picture, deps), true);
    const memberExists = async () => {
      invalidateVtonCacheByOwnerPrefix(leaving.ownerPrefix);
      return true;
    };
    assert.equal(await getCacheEntryAsync(leavingKey, { ...deps, memberExists }), null);

    // Only the row disappears here: this server was not told, as when another server did the deletion.
    const member = await seedMember('elsewhere');
    const key = `${member.ownerPrefix}/${makeHashKey('combo', 'elsewhere')}`;
    assert.equal(await setCacheEntry(key, picture, deps), true);
    assert.equal((await getCacheEntryAsync(key, deps))?.dataUrl, TINY_PNG_DATA_URL);
    await deleteMember(member.userId);
    assert.equal(await getCacheEntryAsync(key, deps), null);
    assert.equal(invalidateVtonCacheEntry(key), false, 'the stale memory entry was dropped');
  });
});

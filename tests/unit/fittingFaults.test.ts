import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-fitting-unit-'));
const tempDbPath = path.join(tempDir, 'test.db');
const prevDbPath = process.env.AINVENTORY_DB_PATH;
process.env.AINVENTORY_DB_PATH = tempDbPath;

const dbMod = await import('../../server/db.js');
const { initDb, storage, closeAndFlushDatabase } = dbMod;
await initDb();

const cacheMod = await import('../../server/vton/cache.js');
const {
  buildOwnerVtonCacheKey,
  getCacheEntryAsync,
  invalidateVtonCacheEntry,
} = cacheMod;

const geminiMod = await import('../../server/vton/gemini.js');
const { extractInlineImagePayloadFromGeminiResponse } = geminiMod;

const synthMod = await import('../../server/vton/synthesize.js');
const { synthesizeVtonLook } = synthMod;

const constantsMod = await import('../../server/vton/constants.js');
const { SEED_DIR, VTON_CACHE_DIR } = constantsMod;

const weatherMod = await import('../../src/services/weatherPromptBuilder.ts');
const { EFFECTIVE_WEATHER_MODES } = weatherMod;

const sliceCacheMod = await import('../../src/services/vton2d/sliceCache.ts');
const {
  buildAiVtonCacheKey,
  clearAllCachedAiVtonSlices,
  deleteCachedAiVtonOutfit,
  peekMemoryAiVtonSlice,
  persistAiVtonSlices,
  readCachedAiVtonSlice,
} = sliceCacheMod;

const angleRepairMod = await import('../../src/services/vton2d/angleRepair.ts');
const { repairSingleVtonAngle } = angleRepairMod;

const deviceOwnerMod = await import('../../src/services/deviceOwner.ts');
const { setCurrentDeviceMemberId } = deviceOwnerMod;

const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_B64}`;
const JPEG_MAGIC_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64');
const WEBP_MAGIC_B64 = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.from([0x56, 0x50, 0x38, 0x20]),
]).toString('base64');

function findAnySeedImageUrl(): string | null {
  try {
    const entries = fs.readdirSync(SEED_DIR);
    const match = entries.find((name) => /\.(webp|png|jpe?g)$/i.test(name));
    if (match) return `/seed/${match}`;
  } catch {
    // ignore missing seed dir
  }
  return null;
}

function randomComboKey(): string {
  return `combo-${crypto.randomBytes(32).toString('hex')}`;
}

interface TestGarmentSlotInput {
  name: string;
  category: string;
  subcategory: string;
  color_name: string;
  color_hex: string;
  image_url: string;
}

interface SynthesizeVtonLookTestResult {
  ok: boolean;
  geminiUsed: boolean;
  cached: boolean;
  cacheKey: string | null;
  provider: string;
  compositeImageUrl: string | null;
}

function readSynthesisResult(raw: unknown): SynthesizeVtonLookTestResult {
  if (typeof raw !== 'object' || raw === null) {
    throw new TypeError('expected synthesis result object');
  }
  return {
    ok: 'ok' in raw && raw.ok === true,
    geminiUsed: 'geminiUsed' in raw && raw.geminiUsed === true,
    cached: 'cached' in raw && raw.cached === true,
    cacheKey: 'cacheKey' in raw && typeof raw.cacheKey === 'string' ? raw.cacheKey : null,
    provider: 'provider' in raw && typeof raw.provider === 'string' ? raw.provider : '',
    compositeImageUrl:
      'compositeImageUrl' in raw && typeof raw.compositeImageUrl === 'string'
        ? raw.compositeImageUrl
        : null,
  };
}

function createFakeIndexedDb(initialRecords: Array<Record<string, unknown>> = []) {
  const records = new Map<string, Record<string, unknown>>();
  for (const rec of initialRecords) {
    records.set(String(rec.cacheKey), { ...rec });
  }
  const otherStores = new Map<string, Map<string, Record<string, unknown>>>();
  const dbSchemas = new Map<string, { stores: Set<string>; keyPaths: Map<string, string> }>();
  const deletedKeys: string[] = [];
  let autoKeySeq = 0;
  let failNextWrite: 'error' | 'abort' | 'throw' | null = null;

  function getDbSchema(dbName: string) {
    let schema = dbSchemas.get(dbName);
    if (!schema) {
      schema = { stores: new Set<string>(), keyPaths: new Map<string, string>() };
      dbSchemas.set(dbName, schema);
    }
    return schema;
  }

  function getStoreRecords(
    dbName: string,
    storeName: string
  ): Map<string, Record<string, unknown>> {
    if (storeName === 'vton_slices') return records;
    const qualified = `${dbName}::${storeName}`;
    let storeMap = otherStores.get(qualified);
    if (!storeMap) {
      storeMap = new Map<string, Record<string, unknown>>();
      otherStores.set(qualified, storeMap);
    }
    return storeMap;
  }

  function makeTx(dbName: string, mode: 'readonly' | 'readwrite') {
    const schema = getDbSchema(dbName);
    const tx: Record<string, unknown> = {
      oncomplete: null,
      onerror: null,
      onabort: null,
    };
    let pending = 0;
    let finished = false;
    let failed = false;

    const finishTx = (event: 'oncomplete' | 'onerror' | 'onabort') => {
      if (finished) return;
      finished = true;
      const handler = tx[event];
      if (typeof handler === 'function') {
        (handler as () => void)();
      }
    };

    const schedule = (fn: () => void) => {
      pending += 1;
      queueMicrotask(() => {
        if (!finished) {
          fn();
        }
        pending -= 1;
        if (!finished && !failed && pending === 0) {
          finishTx('oncomplete');
        }
      });
    };

    tx.objectStore = (storeName: string) => {
      const storeRecords = getStoreRecords(dbName, storeName);
      const isSliceStore = storeName === 'vton_slices';
      const keyPath = schema.keyPaths.get(storeName) ?? (isSliceStore ? 'cacheKey' : 'key');
      return {
        get(key: string) {
          const req: { result?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
            result: undefined,
            onsuccess: null,
            onerror: null,
          };
          schedule(() => {
            const hit = storeRecords.get(String(key));
            req.result = hit ? { ...hit } : undefined;
            req.onsuccess?.();
          });
          return req;
        },
        getAll() {
          const req: { result?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
            result: [],
            onsuccess: null,
            onerror: null,
          };
          schedule(() => {
            req.result = [...storeRecords.values()].map((r) => ({ ...r }));
            req.onsuccess?.();
          });
          return req;
        },
        put(value: Record<string, unknown>) {
          if (mode === 'readwrite' && isSliceStore && failNextWrite) {
            const failure = failNextWrite;
            failNextWrite = null;
            if (failure === 'throw') {
              throw new Error('quota_exceeded_throw');
            }
            failed = true;
            queueMicrotask(() => {
              finishTx(failure === 'abort' ? 'onabort' : 'onerror');
            });
            return {};
          }
          const req: { result?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
            result: undefined,
            onsuccess: null,
            onerror: null,
          };
          schedule(() => {
            const rawKey = value[keyPath];
            let recordKey: string;
            if (rawKey !== undefined && rawKey !== null) {
              recordKey = String(rawKey);
            } else {
              autoKeySeq += 1;
              recordKey = `auto_${autoKeySeq}`;
            }
            storeRecords.set(recordKey, { ...value });
            req.onsuccess?.();
          });
          return req;
        },
        delete(key: string) {
          const req: { result?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
            result: undefined,
            onsuccess: null,
            onerror: null,
          };
          schedule(() => {
            const keyStr = String(key);
            if (isSliceStore) deletedKeys.push(keyStr);
            storeRecords.delete(keyStr);
            req.onsuccess?.();
          });
          return req;
        },
        clear() {
          const req: { result?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
            result: undefined,
            onsuccess: null,
            onerror: null,
          };
          schedule(() => {
            storeRecords.clear();
            req.onsuccess?.();
          });
          return req;
        },
        count() {
          const req: { result?: number; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
            result: 0,
            onsuccess: null,
            onerror: null,
          };
          schedule(() => {
            req.result = storeRecords.size;
            req.onsuccess?.();
          });
          return req;
        },
        index() {
          return {
            openCursor() {
              const req: { result: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
                result: null,
                onsuccess: null,
                onerror: null,
              };
              const ordered = [...storeRecords.entries()].sort(
                (a, b) => Number(a[1].updatedAt || 0) - Number(b[1].updatedAt || 0)
              );
              let cursorIdx = 0;
              const advance = () => {
                if (cursorIdx >= ordered.length) {
                  req.result = null;
                  req.onsuccess?.();
                  return;
                }
                const [key, value] = ordered[cursorIdx];
                cursorIdx += 1;
                req.result = {
                  key,
                  value: { ...value },
                  delete() {
                    if (isSliceStore) deletedKeys.push(key);
                    storeRecords.delete(key);
                  },
                  continue() {
                    schedule(advance);
                  },
                };
                req.onsuccess?.();
              };
              schedule(advance);
              return req;
            },
          };
        },
      };
    };

    return tx;
  }

  const fakeIdb = {
    open(dbName = 'ainventory_gemini_vton_cache_v5', _version?: number) {
      const schema = getDbSchema(dbName);
      const db = {
        objectStoreNames: {
          contains: (name: string) => schema.stores.has(name),
        },
        createObjectStore(name: string, options?: { keyPath?: string }) {
          schema.stores.add(name);
          if (options?.keyPath) {
            schema.keyPaths.set(name, options.keyPath);
          }
          return { createIndex() {} };
        },
        transaction(_storeName: string, mode: 'readonly' | 'readwrite' = 'readonly') {
          return makeTx(dbName, mode);
        },
      };
      const req: {
        result: typeof db;
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = {
        result: db,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };

  return {
    fakeIdb,
    records,
    deletedKeys,
    setFailNextWrite(mode: 'error' | 'abort' | 'throw' | null) {
      failNextWrite = mode;
    },
  };
}

function makeSlice(params: {
  avatarConfigHash?: string;
  outfitComboId: string;
  styleMode?: 'photorealistic' | 'stylized_isometric';
  effectiveWeather?: (typeof EFFECTIVE_WEATHER_MODES)[number];
  angleDeg?: 0 | 45 | 90 | 135 | 180 | 225 | 270 | 315;
  updatedAt: number;
  ownerId?: string;
}) {
  const avatarConfigHash = params.avatarConfigHash ?? 'avatar_ff';
  const styleMode = params.styleMode ?? 'photorealistic';
  const effectiveWeather = params.effectiveWeather ?? 'clear';
  const angleDeg = params.angleDeg ?? 0;
  return {
    cacheKey: buildAiVtonCacheKey({
      avatarConfigHash,
      outfitComboId: params.outfitComboId,
      styleMode,
      effectiveWeather,
      angleDeg,
    }),
    ownerId: params.ownerId ?? 'member_ff',
    avatarConfigHash,
    outfitComboId: params.outfitComboId,
    styleMode,
    effectiveWeather,
    angleDeg,
    weatherMood: 'clear' as const,
    imageUrl: TINY_PNG_DATA_URL,
    model: 'gemini-nano-banana-3',
    updatedAt: params.updatedAt,
  };
}

const origFetch = globalThis.fetch;
const origIdb = (globalThis as { indexedDB?: unknown }).indexedDB;
const origScratchBucket = storage.scratchBucket;
const origGetVtonCache = storage.getVtonCache;
const origPutVtonCache = storage.putVtonCache;
const origEnv = {
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
  GOOGLE_GENAI_API_KEY: process.env.GOOGLE_GENAI_API_KEY,
  VERTEX_AI_ENDPOINT: process.env.VERTEX_AI_ENDPOINT,
  VERTEX_AI_ACCESS_TOKEN: process.env.VERTEX_AI_ACCESS_TOKEN,
};
const createdCacheKeys: string[] = [];

function restoreEnv() {
  for (const [k, v] of Object.entries(origEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

function enableMockVertex() {
  process.env.GEMINI_API_KEY = '';
  process.env.GOOGLE_API_KEY = '';
  process.env.GOOGLE_GENAI_API_KEY = '';
  process.env.VERTEX_AI_ENDPOINT = 'https://vertex.mock.invalid/{model}:generateContent';
  process.env.VERTEX_AI_ACCESS_TOKEN = 'mock-vertex-token';
}

after(() => {
  globalThis.fetch = origFetch;
  (globalThis as { indexedDB?: unknown }).indexedDB = origIdb;
  storage.scratchBucket = origScratchBucket;
  storage.getVtonCache = origGetVtonCache;
  storage.putVtonCache = origPutVtonCache;
  restoreEnv();
  for (const key of createdCacheKeys) {
    invalidateVtonCacheEntry(key);
    if (key.includes('/')) {
      const ownerDir = path.join(VTON_CACHE_DIR, key.split('/')[0]);
      try {
        fs.rmdirSync(ownerDir);
      } catch {
        // leave non-empty or absent directory untouched
      }
    }
  }
  closeAndFlushDatabase();
  if (prevDbPath === undefined) delete process.env.AINVENTORY_DB_PATH;
  else process.env.AINVENTORY_DB_PATH = prevDbPath;
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('fittingFaults unit', () => {
  test('4: shared storage answers obey the 24 h TTL and require valid createdAt', async () => {
    const now = Date.now();
    const cases: Array<{
      name: string;
      createdAt: unknown;
      overrideKey?: string;
      expectedHit: boolean;
    }> = [
      { name: 'fresh (1 min ago)', createdAt: now - 60_000, expectedHit: true },
      {
        name: 'expired (24h + 1 min ago)',
        createdAt: now - (24 * 60 * 60 * 1000 + 60_000),
        expectedHit: false,
      },
      { name: 'missing createdAt', createdAt: undefined, expectedHit: false },
      { name: 'zero createdAt', createdAt: 0, expectedHit: false },
      { name: 'invalid string createdAt', createdAt: 'invalid', expectedHit: false },
      {
        name: 'mismatched cacheKey',
        createdAt: now - 10_000,
        overrideKey: randomComboKey(),
        expectedHit: false,
      },
    ];

    for (const tc of cases) {
      const key = randomComboKey();
      storage.scratchBucket = 'mock-scratch-bucket';
      storage.getVtonCache = async () =>
        Buffer.from(
          JSON.stringify({
            cacheKey: tc.overrideKey ?? key,
            kind: 'combo',
            model: 'gemini-nano-banana-3',
            createdAt: tc.createdAt,
            dataUrl: TINY_PNG_DATA_URL,
          }),
          'utf8'
        );
      const hit = await getCacheEntryAsync(key);
      assert.equal(Boolean(hit), tc.expectedHit, tc.name);
      if (hit) {
        invalidateVtonCacheEntry(key);
      }
    }
    storage.scratchBucket = origScratchBucket;
    storage.getVtonCache = origGetVtonCache;
  });

  test('5: concurrent requests with different hints or missing userId do not share one result', async () => {
    enableMockVertex();
    const seedUrl = findAnySeedImageUrl();
    assert.ok(seedUrl, 'expected a sample seed image in public/seed');

    const cases: Array<{
      name: string;
      first: { userId?: string | number | null; qcCorrectionHint?: string };
      second: { userId?: string | number | null; qcCorrectionHint?: string };
      expectedFetchCalls: number;
    }> = [
      {
        name: 'same user, different correction hints',
        first: { userId: 'ff-u-hint', qcCorrectionHint: 'fix collar seam' },
        second: { userId: 'ff-u-hint', qcCorrectionHint: 'fix left shoe' },
        expectedFetchCalls: 2,
      },
      {
        name: 'same user, same correction hint',
        first: { userId: 'ff-u-same', qcCorrectionHint: 'fix collar seam' },
        second: { userId: 'ff-u-same', qcCorrectionHint: 'fix collar seam' },
        expectedFetchCalls: 1,
      },
      {
        name: 'missing userId (undefined)',
        first: { userId: undefined, qcCorrectionHint: '' },
        second: { userId: undefined, qcCorrectionHint: '' },
        expectedFetchCalls: 2,
      },
      {
        name: 'missing userId (null)',
        first: { userId: null, qcCorrectionHint: '' },
        second: { userId: null, qcCorrectionHint: '' },
        expectedFetchCalls: 2,
      },
      {
        name: 'missing userId (empty string)',
        first: { userId: '   ', qcCorrectionHint: '' },
        second: { userId: '   ', qcCorrectionHint: '' },
        expectedFetchCalls: 2,
      },
      {
        name: 'missing userId (zero)',
        first: { userId: 0, qcCorrectionHint: '' },
        second: { userId: 0, qcCorrectionHint: '' },
        expectedFetchCalls: 2,
      },
    ];

    for (const tc of cases) {
      let fetchCalls = 0;
      globalThis.fetch = async () => {
        fetchCalls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 } }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      const baseSlots: { top: TestGarmentSlotInput } = {
        top: {
          name: `Test Knit ${tc.name}`,
          category: 'top',
          subcategory: 'knit',
          color_name: 'Black',
          color_hex: '#111111',
          image_url: seedUrl,
        },
      };
      const results: readonly unknown[] = await Promise.all([
        synthesizeVtonLook({
          userId: tc.first.userId,
          qcCorrectionHint: tc.first.qcCorrectionHint,
          skipCacheWrite: true,
          forceRefresh: false,
          slots: baseSlots,
        }),
        synthesizeVtonLook({
          userId: tc.second.userId,
          qcCorrectionHint: tc.second.qcCorrectionHint,
          skipCacheWrite: true,
          forceRefresh: false,
          slots: baseSlots,
        }),
      ]);
      const r1 = readSynthesisResult(results[0]);
      const r2 = readSynthesisResult(results[1]);
      assert.equal(r1.geminiUsed, true, `${tc.name} first`);
      assert.equal(r2.geminiUsed, true, `${tc.name} second`);
      assert.equal(fetchCalls, tc.expectedFetchCalls, tc.name);
    }
    globalThis.fetch = origFetch;
  });

  test('6: non-image bytes labeled as image/* are rejected as no picture', () => {
    const cases: Array<{
      name: string;
      mimeType: string;
      data: string;
      expectedMime: string | null;
    }> = [
      {
        name: 'plain text labeled image/png',
        mimeType: 'image/png',
        data: Buffer.from('not a picture at all').toString('base64'),
        expectedMime: null,
      },
      {
        name: 'html labeled image/jpeg',
        mimeType: 'image/jpeg',
        data: Buffer.from('<html><body>error</body></html>').toString('base64'),
        expectedMime: null,
      },
      {
        name: 'json labeled image/webp',
        mimeType: 'image/webp',
        data: Buffer.from('{"error":"bad"}').toString('base64'),
        expectedMime: null,
      },
      {
        name: 'empty payload labeled image/png',
        mimeType: 'image/png',
        data: '',
        expectedMime: null,
      },
      {
        name: 'real png magic bytes',
        mimeType: 'image/png',
        data: TINY_PNG_B64,
        expectedMime: 'image/png',
      },
      {
        name: 'real jpeg magic bytes mislabeled png',
        mimeType: 'image/png',
        data: JPEG_MAGIC_B64,
        expectedMime: 'image/jpeg',
      },
      {
        name: 'real webp magic bytes mislabeled png',
        mimeType: 'image/png',
        data: WEBP_MAGIC_B64,
        expectedMime: 'image/webp',
      },
    ];

    for (const tc of cases) {
      const extracted = extractInlineImagePayloadFromGeminiResponse({
        candidates: [
          {
            content: {
              parts: [{ inlineData: { mimeType: tc.mimeType, data: tc.data } }],
            },
          },
        ],
      });
      assert.equal(extracted?.mimeType ?? null, tc.expectedMime, tc.name);
    }
  });

  test('7: owner-scoped keys isolate member portrait, body values, and uploads while sample standard model stays shared', async () => {
    enableMockVertex();
    const seedUrl = findAnySeedImageUrl();
    assert.ok(seedUrl, 'expected a sample seed image in public/seed');

    const flatKey = randomComboKey();
    assert.equal(buildOwnerVtonCacheKey('u-42', flatKey), `u-42/${flatKey}`);
    assert.throws(() => buildOwnerVtonCacheKey('u-42', `u-99/${flatKey}`));

    const cases: Array<{
      name: string;
      profile?: Record<string, unknown>;
      portraitDataUrl?: string | null;
      slotImageUrl: string;
      expectOwnerScoped: boolean;
    }> = [
      {
        name: 'sample garment on standard model stays shared',
        slotImageUrl: seedUrl,
        expectOwnerScoped: false,
      },
      {
        name: 'portrait is owner-scoped',
        slotImageUrl: seedUrl,
        portraitDataUrl: TINY_PNG_DATA_URL,
        expectOwnerScoped: true,
      },
      {
        name: 'non-default body values are owner-scoped',
        slotImageUrl: seedUrl,
        profile: { heightCm: 179, weightKg: 74 },
        expectOwnerScoped: true,
      },
      {
        name: 'explicit body values equal to defaults are owner-scoped',
        slotImageUrl: seedUrl,
        profile: { heightCm: 172, weightKg: 64 },
        expectOwnerScoped: true,
      },
      {
        name: 'uploaded/inline garment is owner-scoped',
        slotImageUrl: TINY_PNG_DATA_URL,
        expectOwnerScoped: true,
      },
    ];

    for (const tc of cases) {
      let fetchCalls = 0;
      globalThis.fetch = async () => {
        fetchCalls += 1;
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 } }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      const reqBase = {
        ...(tc.profile ? { profile: tc.profile } : {}),
        ...(tc.portraitDataUrl ? { portraitDataUrl: tc.portraitDataUrl } : {}),
        slots: {
          top: {
            name: `Owner Test ${tc.name}`,
            category: 'top',
            subcategory: 'knit',
            color_name: 'Ivory',
            color_hex: '#F4F1EA',
            image_url: tc.slotImageUrl,
          },
        },
      };

      const resA = readSynthesisResult(await synthesizeVtonLook({ ...reqBase, userId: 'ff-owner-a' }));
      const resB = readSynthesisResult(await synthesizeVtonLook({ ...reqBase, userId: 'ff-owner-b' }));
      if (resA.cacheKey) createdCacheKeys.push(resA.cacheKey);
      if (resB.cacheKey) createdCacheKeys.push(resB.cacheKey);

      assert.equal(resA.geminiUsed, true, `${tc.name} A`);
      assert.equal(resB.geminiUsed, true, `${tc.name} B`);
      if (tc.expectOwnerScoped) {
        assert.match(String(resA.cacheKey), /^u-ff-owner-a\/combo-[0-9a-f]{64}$/, `${tc.name} A key`);
        assert.match(String(resB.cacheKey), /^u-ff-owner-b\/combo-[0-9a-f]{64}$/, `${tc.name} B key`);
        assert.notEqual(resA.cacheKey, resB.cacheKey, `${tc.name} keys differ`);
        assert.equal(resB.cached, false, `${tc.name} B must not hit A cache`);
        assert.equal(fetchCalls, 2, `${tc.name} fetch count`);

        const resAnon = readSynthesisResult(await synthesizeVtonLook({ ...reqBase, userId: null }));
        assert.equal(resAnon.cacheKey, null, `${tc.name} missing userId never uses shared key`);
      } else {
        assert.match(String(resA.cacheKey), /^combo-[0-9a-f]{64}$/, `${tc.name} shared key`);
        assert.equal(resA.cacheKey, resB.cacheKey, `${tc.name} keys shared`);
        assert.equal(resB.cached, true, `${tc.name} B reuses shared sample render`);
        assert.equal(fetchCalls, 1, `${tc.name} single fetch`);
      }
    }
    globalThis.fetch = origFetch;
  });

  test('8a: failed browser saves return null and do not populate L1 cache', async () => {
    setCurrentDeviceMemberId('member_ff');
    const failureModes: Array<'error' | 'abort' | 'throw'> = ['error', 'abort', 'throw'];

    for (const mode of failureModes) {
      const mock = createFakeIndexedDb();
      (globalThis as { indexedDB?: unknown }).indexedDB = mock.fakeIdb;
      await clearAllCachedAiVtonSlices();
      mock.setFailNextWrite(mode);

      const slice = makeSlice({
        outfitComboId: `fail_${mode}`,
        updatedAt: Date.now(),
      });
      const saved = await persistAiVtonSlices([slice], { expectedOwnerId: 'member_ff' });
      assert.equal(saved, null, `persist returns null on ${mode}`);
      const memHit = peekMemoryAiVtonSlice({
        avatarConfigHash: slice.avatarConfigHash,
        outfitComboId: slice.outfitComboId,
        styleMode: slice.styleMode,
        effectiveWeather: slice.effectiveWeather,
        angleDeg: slice.angleDeg,
      });
      assert.equal(memHit, null, `L1 stays empty on ${mode}`);
    }
  });

  test('8b: deleting an outfit removes slices for every weather mode in EFFECTIVE_WEATHER_MODES', async () => {
    setCurrentDeviceMemberId('member_ff');
    const outfitComboId = 'delete_all_weather_modes';
    const initial = EFFECTIVE_WEATHER_MODES.map((ew, idx) =>
      makeSlice({
        outfitComboId,
        effectiveWeather: ew,
        angleDeg: 0,
        updatedAt: 10_000 + idx,
      })
    );
    const mock = createFakeIndexedDb(initial);
    (globalThis as { indexedDB?: unknown }).indexedDB = mock.fakeIdb;
    await clearAllCachedAiVtonSlices();
    for (const rec of initial) {
      mock.records.set(rec.cacheKey, { ...rec });
    }

    await deleteCachedAiVtonOutfit({
      avatarConfigHash: 'avatar_ff',
      outfitComboId,
      styleMode: 'photorealistic',
    });

    assert.equal(mock.records.size, 0, 'all weather-mode slices deleted');
    for (const rec of initial) {
      assert.equal(mock.deletedKeys.includes(rec.cacheKey), true, `deleted ${rec.effectiveWeather}`);
    }
  });

  test('8c: reading an entry renews its place so oldest-used is evicted first', async () => {
    setCurrentDeviceMemberId('member_ff');
    const initial = Array.from({ length: 360 }, (_, idx) =>
      makeSlice({
        outfitComboId: `lru_${idx}`,
        angleDeg: 0,
        updatedAt: 1000 + idx,
      })
    );
    const mock = createFakeIndexedDb(initial);
    (globalThis as { indexedDB?: unknown }).indexedDB = mock.fakeIdb;
    await clearAllCachedAiVtonSlices();
    for (const rec of initial) {
      mock.records.set(rec.cacheKey, { ...rec });
    }

    const first = initial[0];
    const second = initial[1];
    const readHit = await readCachedAiVtonSlice({
      avatarConfigHash: first.avatarConfigHash,
      outfitComboId: first.outfitComboId,
      styleMode: first.styleMode,
      effectiveWeather: first.effectiveWeather,
      angleDeg: first.angleDeg,
    });
    assert.ok(readHit, 'first slice read succeeds');
    assert.ok(readHit.slice.updatedAt > second.updatedAt, 'read renewed updatedAt');

    const overflow = makeSlice({
      outfitComboId: 'lru_360',
      angleDeg: 0,
      updatedAt: Date.now() + 1000,
    });
    const saved = await persistAiVtonSlices([overflow], { expectedOwnerId: 'member_ff' });
    assert.ok(saved, 'overflow save succeeds');
    assert.equal(mock.records.size, 360, 'L2 stays capped at 360');
    assert.equal(mock.records.has(first.cacheKey), true, 'recently read entry kept');
    assert.equal(mock.records.has(second.cacheKey), false, 'oldest unused entry evicted');
  });

  test('1 & 9: angleRepair aborts before fetch and tags angle-0 repair requests explicitly', async () => {
    const abortedAngles: Array<0 | 90 | 180> = [0, 90, 180];
    let abortFetchCalls = 0;
    globalThis.fetch = async () => {
      abortFetchCalls += 1;
      throw new Error('must not call server when aborted');
    };

    const seedUrl = findAnySeedImageUrl() || '/seed/sample.webp';
    const baseReq = {
      slots: {
        top: {
          id: 1,
          name: 'Sample Top',
          category: 'top',
          subcategory: 'knit',
          color_name: 'Black',
          color_hex: '#111111',
          image_url: seedUrl,
        },
      },
    };

    for (const angle of abortedAngles) {
      const controller = new AbortController();
      controller.abort();
      const res = await repairSingleVtonAngle(
        { ...baseReq, signal: controller.signal },
        angle,
        TINY_PNG_DATA_URL,
        'fix'
      );
      assert.deepEqual(res, {
        ok: false,
        angleDeg: angle,
        imageUrl: null,
        model: null,
        reason: 'aborted',
      });
    }
    assert.equal(abortFetchCalls, 0, 'aborted requests never call fetch');

    setCurrentDeviceMemberId('member_ff');
    const mock = createFakeIndexedDb();
    (globalThis as { indexedDB?: unknown }).indexedDB = mock.fakeIdb;
    await clearAllCachedAiVtonSlices();

    const sentBodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = async (url, init) => {
      const urlStr = String(url);
      if (urlStr.includes('/profile/config')) {
        return new Response(JSON.stringify({ ok: true, config: { handedness: 'right' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (urlStr.includes('/vton/synthesize') && typeof init?.body === 'string') {
        sentBodies.push(JSON.parse(init.body) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            ok: true,
            geminiUsed: true,
            provider: 'gemini-vton',
            model: 'gemini-nano-banana-3',
            compositeImageUrl: TINY_PNG_DATA_URL,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const repaired = await repairSingleVtonAngle(baseReq, 0, TINY_PNG_DATA_URL, 'fix collar');
    assert.equal(repaired.ok, true);
    assert.equal(sentBodies.length, 1);
    assert.equal(sentBodies[0].viewAngleDeg, 0);
    assert.equal(sentBodies[0].turnaroundSheet, false);
    assert.equal(sentBodies[0].angleRepair, true);
    assert.equal(sentBodies[0].skipVisionQc, true);
    assert.equal(mock.records.size, 1, 'only angle 0 persisted');
    assert.equal([...mock.records.values()][0]?.angleDeg, 0, 'persisted record is angle 0');
  });
});

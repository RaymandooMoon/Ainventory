import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CachedAiVtonSlice, TurnaroundAngleDeg } from '../../src/services/vton2d/types.ts';
import { TINY_PNG_DATA_URL } from './coreApi.ts';

export const TINY_PNG_BASE64 = TINY_PNG_DATA_URL.slice('data:image/png;base64,'.length);

export const ALL_ANGLES: readonly TurnaroundAngleDeg[] = [0, 45, 90, 135, 180, 225, 270, 315];

export const HOUR_24_MS = 24 * 60 * 60 * 1000;

export interface SynthesizeVtonResult {
  ok: boolean;
  provider: string;
  geminiUsed: boolean;
  compositeImageUrl: string | null;
  fallbackReason: string | null;
}

export function makeSha256CacheKey(kind: 'combo' | 'base', seed: string | number): string {
  const hex = crypto.createHash('sha256').update(String(seed)).digest('hex');
  return `${kind}-${hex}`;
}

export function makeVtonSlice(
  overrides: Partial<CachedAiVtonSlice> & { cacheKey: string }
): CachedAiVtonSlice {
  return {
    avatarConfigHash: 'avatar_a',
    outfitComboId: 'outfit_1',
    styleMode: 'photorealistic',
    angleDeg: 0,
    weatherMood: 'clear',
    effectiveWeather: 'clear',
    imageUrl: TINY_PNG_DATA_URL,
    sheetImageUrl: null,
    model: 'gemini-nano-banana-3',
    updatedAt: 1,
    ...overrides,
  };
}

export function unlinkVtonDiskFiles(cacheDir: string, keys: readonly string[]): void {
  for (const key of keys) {
    const filePath = path.join(cacheDir, `${key}.json`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export async function withMockFetch<T>(
  handler: (url: string, init?: RequestInit) => Promise<Response> | Response,
  fn: () => Promise<T>
): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return handler(url, init);
  }) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

export function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export async function waitUntil(check: () => boolean, maxTicks = 500): Promise<void> {
  for (let i = 0; i < maxTicks; i += 1) {
    if (check()) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error('waitUntil timed out');
}

interface FakeStore {
  keyPath: string;
  records: Map<string, Record<string, any>>;
}

export interface FakeIndexedDbHandle {
  getKeys(storeName?: string): string[];
  getRecord(key: string, storeName?: string): Record<string, any> | undefined;
  restore(): void;
}

export function installFakeIndexedDb(): FakeIndexedDbHandle {
  const hadPrevious = Object.prototype.hasOwnProperty.call(globalThis, 'indexedDB');
  const previous = (globalThis as { indexedDB?: unknown }).indexedDB;
  const stores = new Map<string, FakeStore>();

  const makeReq = () => ({
    result: undefined as any,
    onsuccess: null as null | (() => void),
    onerror: null as null | (() => void),
    onupgradeneeded: null as null | (() => void),
    onblocked: null as null | (() => void),
  });

  const db = {
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    createObjectStore(name: string, options?: { keyPath?: string }) {
      const store: FakeStore = {
        keyPath: options?.keyPath ?? 'cacheKey',
        records: new Map(),
      };
      stores.set(name, store);
      return {
        createIndex() {
          return {};
        },
      };
    },
    transaction(storeName: string) {
      const store = stores.get(storeName);
      let pending = 0;
      let done = false;
      const tx = {
        oncomplete: null as null | (() => void),
        onerror: null as null | (() => void),
        onabort: null as null | (() => void),
        objectStore() {
          const runOp = (work: () => void) => {
            pending += 1;
            queueMicrotask(() => {
              work();
              pending -= 1;
              if (pending === 0 && !done) {
                done = true;
                tx.oncomplete?.();
              }
            });
          };

          const openSortedCursor = (sorted: Record<string, any>[]) => {
            const req = makeReq();
            let pos = 0;
            const emitNext = () => {
              runOp(() => {
                if (pos >= sorted.length) {
                  req.result = null;
                } else {
                  const item = sorted[pos];
                  const key = String(item[store!.keyPath]);
                  req.result = {
                    key,
                    value: item,
                    delete() {
                      store!.records.delete(key);
                    },
                    continue() {
                      pos += 1;
                      emitNext();
                    },
                  };
                }
                req.onsuccess?.();
              });
            };
            emitNext();
            return req;
          };

          return {
            put(entry: Record<string, any>) {
              const req = makeReq();
              const copy = structuredClone(entry);
              const key = String(copy[store!.keyPath]);
              runOp(() => {
                store!.records.set(key, copy);
                req.result = key;
                req.onsuccess?.();
              });
              return req;
            },
            get(key: string) {
              const req = makeReq();
              runOp(() => {
                const found = store!.records.get(String(key));
                req.result = found ? structuredClone(found) : undefined;
                req.onsuccess?.();
              });
              return req;
            },
            getAll() {
              const req = makeReq();
              runOp(() => {
                req.result = [...store!.records.values()].map((item) => structuredClone(item));
                req.onsuccess?.();
              });
              return req;
            },
            delete(key: string) {
              const req = makeReq();
              runOp(() => {
                store!.records.delete(String(key));
                req.onsuccess?.();
              });
              return req;
            },
            clear() {
              const req = makeReq();
              runOp(() => {
                store!.records.clear();
                req.onsuccess?.();
              });
              return req;
            },
            count() {
              const req = makeReq();
              runOp(() => {
                req.result = store!.records.size;
                req.onsuccess?.();
              });
              return req;
            },
            index(indexName: string) {
              return {
                openCursor() {
                  const sorted = [...store!.records.values()].sort((a, b) => {
                    const diff = (Number(a[indexName]) || 0) - (Number(b[indexName]) || 0);
                    if (diff !== 0) return diff;
                    return String(a[store!.keyPath]).localeCompare(String(b[store!.keyPath]));
                  });
                  return openSortedCursor(sorted);
                },
              };
            },
          };
        },
      };
      return tx;
    },
  };

  const fakeFactory = {
    open() {
      const req = makeReq();
      queueMicrotask(() => {
        req.result = db;
        if (stores.size === 0) {
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      });
      return req;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    value: fakeFactory,
    configurable: true,
    writable: true,
  });

  const defaultStore = () => stores.get('vton_slices');
  return {
    getKeys: (storeName) =>
      Array.from((storeName ? stores.get(storeName) : defaultStore())?.records.keys() ?? []),
    getRecord: (key, storeName) => {
      const rec = (storeName ? stores.get(storeName) : defaultStore())?.records.get(key);
      return rec ? structuredClone(rec) : undefined;
    },
    restore() {
      if (hadPrevious) {
        Object.defineProperty(globalThis, 'indexedDB', {
          value: previous,
          configurable: true,
          writable: true,
        });
      } else {
        delete (globalThis as { indexedDB?: unknown }).indexedDB;
      }
    },
  };
}

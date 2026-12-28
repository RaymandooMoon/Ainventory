import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GUEST_DEVICE_OWNER_ID,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';
import {
  buildLookAlbumOutfitLabel,
  buildLookAlbumWeather,
  claimStorageFullNotice,
  filterOpenableLookGarments,
  frontPictureUrlToBlob,
  getLookAlbumKeepCopy,
  isPhoneOrTabletRuntime,
  resetStorageFullNoticeForTests,
  saveLookFromFinishedFitting,
  shouldAutoSaveLook,
  shouldOfferToKeep,
  shouldShowIosSafariSevenDayNotice,
  syncLookAlbumOnCalendarSave,
  type LookAlbumKeepEligibilityInput,
} from '../../src/services/lookAlbum/lookAlbumKeep.ts';
import {
  buildLookAlbumKey,
  closeLookAlbumOwner,
  deleteAllLooks,
  deleteAllLooksOnDevice,
  getLook,
  putLook,
  reopenLookAlbumOwner,
} from '../../src/services/lookAlbum/lookAlbumStore.ts';

function makeBaseEligibility(
  overrides: Partial<LookAlbumKeepEligibilityInput> = {}
): LookAlbumKeepEligibilityInput {
  return {
    ownerId: '101',
    isMember: true,
    isSample: false,
    isDemo: false,
    isArchivedPicture: false,
    isFrontOnlyFailure: false,
    isFrontPictureOnScreen: true,
    isFittingFinished: true,
    hasFrontPictureUrl: true,
    stageMode: 'ai-vton',
    fittingKey: '101:2026-12-27:sc1:1',
    alreadyHandledKeys: new Set<string>(),
    keepSetting: 'ask',
    ...overrides,
  };
}

function compareIdbKeys(a: unknown, b: unknown): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i += 1) {
      const cmp = compareIdbKeys(a[i], b[i]);
      if (cmp !== 0) return cmp;
    }
    return a.length - b.length;
  }
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function createFakeIndexedDb(hooks?: {
  onBeforeReadComplete?: (storeName: string) => Promise<void> | void;
}) {
  interface FakeStore {
    keyPath: string;
    rows: Map<unknown, Record<string, unknown>>;
    indexes: Map<string, string | string[]>;
  }
  const dbs = new Map<string, Map<string, FakeStore>>();

  function ensureDb(name: string): Map<string, FakeStore> {
    let stores = dbs.get(name);
    if (!stores) {
      stores = new Map();
      dbs.set(name, stores);
    }
    return stores;
  }

  return {
    open(name: string) {
      const req = {
        result: null as unknown,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      queueMicrotask(() => {
        const isNew = !dbs.has(name);
        const stores = ensureDb(name);
        req.result = {
          onclose: null,
          objectStoreNames: { contains: (s: string) => stores.has(s) },
          createObjectStore(s: string, options?: { keyPath?: string }) {
            const store: FakeStore = {
              keyPath: options?.keyPath ?? 'key',
              rows: new Map(),
              indexes: new Map(),
            };
            stores.set(s, store);
            return {
              createIndex(indexName: string, keyPath: string | string[]) {
                store.indexes.set(indexName, keyPath);
              },
            };
          },
          transaction(names: string | string[], mode = 'readonly') {
            const primaryStoreName = Array.isArray(names) ? (names[0] ?? '') : names;
            let pending = 0;
            let completeQueued = false;
            let aborted = false;
            const staged: Array<() => void> = [];
            const maybeComplete = () => {
              if (aborted || pending !== 0 || completeQueued) return;
              completeQueued = true;
              const finish = () => {
                if (aborted) return;
                if (mode === 'readwrite') {
                  for (const fnApply of staged) fnApply();
                  staged.length = 0;
                }
                tx.oncomplete?.();
              };
              if (mode === 'readonly' && hooks?.onBeforeReadComplete) {
                Promise.resolve(hooks.onBeforeReadComplete(primaryStoreName)).then(
                  () => queueMicrotask(finish),
                  () => queueMicrotask(finish)
                );
                return;
              }
              queueMicrotask(finish);
            };
            const tx = {
              error: null as Error | null,
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
              abort() {
                if (aborted) return;
                aborted = true;
                staged.length = 0;
                queueMicrotask(() => tx.onabort?.());
              },
              objectStore(storeName: string) {
                const store = stores.get(storeName);
                if (!store) throw new Error(`Missing store: ${storeName}`);
                const run = (fn: () => unknown) => {
                  pending += 1;
                  const r = {
                    result: undefined as unknown,
                    error: null as Error | null,
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  queueMicrotask(() => {
                    if (aborted) {
                      pending -= 1;
                      return;
                    }
                    r.result = fn();
                    r.onsuccess?.();
                    pending -= 1;
                    maybeComplete();
                  });
                  return r;
                };
                return {
                  get: (key: unknown) => run(() => store.rows.get(key)),
                  put: (value: Record<string, unknown>) => {
                    staged.push(() => {
                      store.rows.set(value[store.keyPath], value);
                    });
                    return run(() => value[store.keyPath]);
                  },
                  delete: (key: unknown) => {
                    staged.push(() => {
                      store.rows.delete(key);
                    });
                    return run(() => undefined);
                  },
                  clear: () => {
                    staged.push(() => {
                      store.rows.clear();
                    });
                    return run(() => undefined);
                  },
                  index(indexName: string) {
                    const keyPath = store.indexes.get(indexName);
                    if (!keyPath) throw new Error(`Missing index: ${indexName}`);
                    const filterRows = (range?: { includes(k: unknown): boolean }) =>
                      Array.from(store.rows.values()).filter((row) => {
                        if (!range) return true;
                        const k = Array.isArray(keyPath)
                          ? keyPath.map((f) => row[f])
                          : row[keyPath];
                        return range.includes(k);
                      });
                    return {
                      getAll: (range?: { includes(k: unknown): boolean }) =>
                        run(() => filterRows(range)),
                      openCursor(range?: { includes(k: unknown): boolean }) {
                        pending += 1;
                        let idx = 0;
                        let rows: Array<Record<string, unknown>> = [];
                        let initialized = false;
                        const r = {
                          result: undefined as unknown,
                          error: null as Error | null,
                          onsuccess: null as (() => void) | null,
                          onerror: null as (() => void) | null,
                        };
                        const emitNext = () => {
                          queueMicrotask(() => {
                            if (aborted) {
                              pending -= 1;
                              return;
                            }
                            if (!initialized) {
                              initialized = true;
                              rows = filterRows(range);
                            }
                            if (idx >= rows.length) {
                              r.result = null;
                              r.onsuccess?.();
                              pending -= 1;
                              maybeComplete();
                              return;
                            }
                            const row = rows[idx];
                            const rowKey = row[store.keyPath];
                            idx += 1;
                            r.result = {
                              value: row,
                              key: rowKey,
                              delete() {
                                staged.push(() => {
                                  store.rows.delete(rowKey);
                                });
                              },
                              continue() {
                                pending += 1;
                                emitNext();
                              },
                            };
                            r.onsuccess?.();
                            pending -= 1;
                            maybeComplete();
                          });
                        };
                        emitNext();
                        return r;
                      },
                    };
                  },
                };
              },
            };
            return tx;
          },
          close() {},
        };
        if (isNew) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}

class FakeKeyRange {
  lower: unknown;
  upper: unknown;
  lowerOpen: boolean;
  upperOpen: boolean;
  constructor(lower: unknown, upper: unknown, lowerOpen = false, upperOpen = false) {
    this.lower = lower;
    this.upper = upper;
    this.lowerOpen = lowerOpen;
    this.upperOpen = upperOpen;
  }
  includes(key: unknown): boolean {
    const lo = compareIdbKeys(key, this.lower);
    if (this.lowerOpen ? lo <= 0 : lo < 0) return false;
    const hi = compareIdbKeys(key, this.upper);
    if (this.upperOpen ? hi >= 0 : hi > 0) return false;
    return true;
  }
  static only(v: unknown) {
    return new FakeKeyRange(v, v, false, false);
  }
  static bound(lo: unknown, hi: unknown, lowerOpen = false, upperOpen = false) {
    return new FakeKeyRange(lo, hi, lowerOpen, upperOpen);
  }
}

describe('lookAlbumKeep decision logic and copy', () => {
  it('offers to keep only once for a finished member front picture when setting is ask', () => {
    assert.equal(shouldOfferToKeep(makeBaseEligibility()), true);
    assert.equal(shouldAutoSaveLook(makeBaseEligibility()), false);

    assert.equal(shouldOfferToKeep(makeBaseEligibility({ keepSetting: 'on' })), false);
    assert.equal(shouldAutoSaveLook(makeBaseEligibility({ keepSetting: 'on' })), true);

    assert.equal(shouldOfferToKeep(makeBaseEligibility({ keepSetting: 'off' })), false);
    assert.equal(shouldAutoSaveLook(makeBaseEligibility({ keepSetting: 'off' })), false);

    const blockedCases: Array<Partial<LookAlbumKeepEligibilityInput>> = [
      { ownerId: 'guest' },
      { ownerId: '' },
      { isMember: false },
      { isSample: true },
      { isDemo: true },
      { isArchivedPicture: true },
      { isFrontOnlyFailure: true },
      { isFrontPictureOnScreen: false },
      { isFittingFinished: false },
      { hasFrontPictureUrl: false },
      { stageMode: 'flatlay' },
      { fittingKey: '' },
      { alreadyHandledKeys: new Set(['101:2026-12-27:sc1:1']) },
      { alreadyHandledKeys: ['101:2026-12-27:sc1:1'] },
    ];
    for (const patch of blockedCases) {
      assert.equal(shouldOfferToKeep(makeBaseEligibility(patch)), false);
      assert.equal(
        shouldAutoSaveLook(makeBaseEligibility({ ...patch, keepSetting: 'on' })),
        false
      );
    }
  });

  it('detects iPhone/iPad Safari outside home screen and excludes native app and other runtimes', () => {
    const iphoneSafariUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const androidChromeUa =
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
    const desktopMacUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

    assert.equal(
      shouldShowIosSafariSevenDayNotice({
        nav: { userAgent: iphoneSafariUa, standalone: false },
        win: { matchMedia: () => ({ matches: false }) },
        isNativeShell: false,
      }),
      true
    );
    // iPadOS desktop-mode UA
    assert.equal(
      shouldShowIosSafariSevenDayNotice({
        nav: { userAgent: desktopMacUa, platform: 'MacIntel', maxTouchPoints: 5, standalone: false },
        win: { matchMedia: () => ({ matches: false }) },
        isNativeShell: false,
      }),
      true
    );
    // Home screen standalone mode
    assert.equal(
      shouldShowIosSafariSevenDayNotice({
        nav: { userAgent: iphoneSafariUa, standalone: true },
        win: { matchMedia: () => ({ matches: false }) },
        isNativeShell: false,
      }),
      false
    );
    assert.equal(
      shouldShowIosSafariSevenDayNotice({
        nav: { userAgent: iphoneSafariUa, standalone: false },
        win: { matchMedia: () => ({ matches: true }) },
        isNativeShell: false,
      }),
      false
    );
    // Native Capacitor shell
    assert.equal(
      shouldShowIosSafariSevenDayNotice({
        nav: { userAgent: iphoneSafariUa, standalone: false },
        win: { Capacitor: { isNativePlatform: () => true } },
      }),
      false
    );
    // Android and desktop
    assert.equal(
      shouldShowIosSafariSevenDayNotice({
        nav: { userAgent: androidChromeUa },
        isNativeShell: false,
      }),
      false
    );
    assert.equal(
      shouldShowIosSafariSevenDayNotice({
        nav: { userAgent: desktopMacUa, platform: 'MacIntel', maxTouchPoints: 0 },
        isNativeShell: false,
      }),
      false
    );

    assert.equal(isPhoneOrTabletRuntime({ userAgent: iphoneSafariUa }), true);
    assert.equal(isPhoneOrTabletRuntime({ userAgent: androidChromeUa }), true);
    assert.equal(
      isPhoneOrTabletRuntime({ userAgent: desktopMacUa, platform: 'MacIntel', maxTouchPoints: 0 }),
      false
    );
  });

  it('returns exact Korean and English copy for phone, computer, Safari notice, and storage full', () => {
    const koPhone = getLookAlbumKeepCopy({ lang: 'ko', isComputer: false, showSafariNotice: false });
    assert.equal(koPhone.title, '완성된 피팅 사진을 이 휴대폰에 보관할까요?');
    assert.equal(
      koPhone.text,
      '남기기를 누르면 이 사진부터 완성될 때마다 자동으로 보관해요. 이 휴대폰 안에만 있고 서버로 보내지 않아요. 설정에서 언제든 끌 수 있어요. 브라우저 데이터를 지우거나 휴대폰 공간이 부족하면 없어질 수 있어요.'
    );
    assert.equal(koPhone.keepBtn, '남기기');
    assert.equal(koPhone.skipBtn, '이번엔 안 남기기');
    assert.equal(koPhone.neverAskBtn, '묻지 않기');
    assert.equal(koPhone.safariNotice, '');
    assert.equal(
      koPhone.storageFull,
      '이 휴대폰에 자리가 없어 사진을 남기지 못했어요. 사진첩에서 지울 사진을 골라 주세요.'
    );

    const koComputer = getLookAlbumKeepCopy({
      lang: 'ko',
      isComputer: true,
      showSafariNotice: false,
    });
    assert.equal(koComputer.title, '완성된 피팅 사진을 이 컴퓨터에 보관할까요?');
    assert.equal(
      koComputer.text,
      '남기기를 누르면 이 사진부터 완성될 때마다 자동으로 보관해요. 이 컴퓨터 안에만 있고 서버로 보내지 않아요. 설정에서 언제든 끌 수 있어요. 브라우저 데이터를 지우거나 컴퓨터 공간이 부족하면 없어질 수 있어요.'
    );

    const koSafari = getLookAlbumKeepCopy({
      lang: 'ko',
      isComputer: false,
      showSafariNotice: true,
    });
    assert.equal(
      koSafari.safariNotice,
      '사파리에서는 7일 동안 열지 않으면 지워질 수 있어요. 홈 화면에 추가하면 더 오래 남아요.'
    );

    const enPhone = getLookAlbumKeepCopy({ lang: 'en', isComputer: false, showSafariNotice: true });
    assert.equal(enPhone.title, 'Keep finished fitting photos on this phone?');
    assert.equal(
      enPhone.text,
      'If you choose Keep, this photo and every finished fitting after it are kept automatically. They stay on this phone only and are not sent to our server. You can turn this off in Settings at any time. They can be lost if browser data is cleared or the phone runs low on space.'
    );
    assert.equal(enPhone.keepBtn, 'Keep');
    assert.equal(enPhone.skipBtn, 'Not this time');
    assert.equal(enPhone.neverAskBtn, "Don't ask again");
    assert.match(enPhone.safariNotice, /Safari/);
    assert.match(enPhone.storageFull, /Not enough space/);

    const enComputer = getLookAlbumKeepCopy({ lang: 'en', isComputer: true, showSafariNotice: false });
    assert.equal(enComputer.title, 'Keep finished fitting photos on this computer?');
    assert.equal(
      enComputer.text,
      'If you choose Keep, this photo and every finished fitting after it are kept automatically. They stay on this computer only and are not sent to our server. You can turn this off in Settings at any time. They can be lost if browser data is cleared or the computer runs low on space.'
    );
    assert.equal(enComputer.safariNotice, '');

    for (const copy of [koPhone, koComputer, koSafari, enPhone, enComputer]) {
      for (const value of Object.values(copy)) {
        assert.equal(value.includes('\u2014'), false, 'No em dashes allowed');
        assert.doesNotMatch(value, /1년|a year/i, 'Must not promise one-year retention');
      }
    }
  });

  it('keeps only openable garments from a shared closet and strips other members private garments from list and label', () => {
    const filtered = filterOpenableLookGarments(
      [
        { id: 1, name: '내 코트', category: 'outer', brand: 'A', closet_owner: 'shared_1', owner_user_id: 101, ownership_scope: 'personal' },
        { id: 2, name: '상대방 니트', category: 'top', brand: 'B', closet_owner: 'shared_1', owner_user_id: 202, ownership_scope: 'personal' },
        { id: 3, name: '함께 입는 머플러', category: 'accessory', brand: 'C', closet_owner: 'shared_1', owner_user_id: 202, ownership_scope: 'shared' },
        { id: 4, name: '소유자 미확인 옷', category: 'bottom', brand: 'D', closet_owner: 'shared_1', owner_user_id: null, ownership_scope: 'personal' },
        { id: 5, name: '나간 옷장 신발', category: 'shoes', brand: 'E', closet_owner: 'shared_gone', owner_user_id: 101, ownership_scope: 'personal' },
      ],
      {
        currentUserId: '101',
        isSharedCloset: true,
        openableClosetKeys: ['u101', 'shared_1'],
      }
    );
    assert.deepEqual(
      filtered.map((g) => g.id),
      [1, 3]
    );
    assert.equal(buildLookAlbumOutfitLabel(filtered), '내 코트 · 함께 입는 머플러');

    // If every equipped garment belongs to someone else, the garment list and label stay empty.
    const noneOpenable = filterOpenableLookGarments(
      [
        { id: 2, name: '상대방 니트', category: 'top', brand: 'B', closet_owner: 'shared_1', owner_user_id: 202, ownership_scope: 'personal' },
      ],
      { currentUserId: '101', isSharedCloset: true, openableClosetKeys: ['shared_1'] }
    );
    assert.deepEqual(noneOpenable, []);
    assert.equal(buildLookAlbumOutfitLabel(noneOpenable), '');
  });

  it('builds weather only from live readings and emits storage-full notice once per member', () => {
    assert.equal(buildLookAlbumWeather({ reading: 'scenario', currentTemp: 15, cityName: '서울' }, 'rain'), null);
    assert.equal(buildLookAlbumWeather({ reading: 'unavailable', cityName: '서울' }, 'clear'), null);
    assert.deepEqual(
      buildLookAlbumWeather({ reading: 'live', currentTemp: 3.6, cityName: '서울' }, 'clear'),
      { conditionKey: 'clear', tempC: 4, city: '서울' }
    );

    resetStorageFullNoticeForTests();
    assert.equal(claimStorageFullNotice('101'), true);
    assert.equal(claimStorageFullNotice('101'), false);
    assert.equal(claimStorageFullNotice('202'), true);
    resetStorageFullNoticeForTests();
  });

  it('saves finished front data URL and syncs worn today and planned tomorrow entries', async () => {
    const prevIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    const prevKeyRange = Object.getOwnPropertyDescriptor(globalThis, 'IDBKeyRange');
    Object.defineProperty(globalThis, 'indexedDB', {
      value: createFakeIndexedDb(),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'IDBKeyRange', {
      value: FakeKeyRange,
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId('101');
    try {
      const dataUrl = `data:image/webp;base64,${Buffer.from('front-img').toString('base64')}`;
      const blob = await frontPictureUrlToBlob(dataUrl);
      assert.ok(blob);
      assert.equal(blob.type, 'image/webp');

      const saved = await saveLookFromFinishedFitting({
        fittingKey: '101:2026-12-27:k1:1',
        ownerId: '101',
        dayKey: '2026-12-27',
        scenarioVtonKey: 'k1',
        outfitComboId: 'outfit_1',
        styleMode: 'photorealistic',
        avatarConfigHash: 'h1',
        frontImageUrl: dataUrl,
        garments: [{ id: 1, name: '울 코트', category: 'outer', brand: 'Studio' }],
        outfitLabel: '울 코트',
        weather: { conditionKey: 'clear', tempC: 4, city: '서울' },
        bodyEstimated: false,
        isSample: false,
        isDemo: false,
        isArchivedPicture: false,
        isFrontOnlyFailure: false,
      });
      assert.equal(saved.ok, true);

      // Same outfit on same day replaces earlier entry cleanly.
      await putLook({
        ownerId: '101',
        dayKey: '2026-12-27',
        createdAt: 200,
        picture: new Blob(['front-replaced'], { type: 'image/webp' }),
        garments: [{ id: 1, name: '울 코트', category: 'outer', brand: 'Studio' }],
        weather: null,
        styleMode: 'photorealistic',
        avatarConfigHash: 'h1',
        outfitComboId: 'outfit_1',
        outfitLabel: '울 코트 v2',
        bodyEstimated: false,
        worn: false,
      });

      const wornRes = await syncLookAlbumOnCalendarSave({
        ownerId: '101',
        todayKey: '2026-12-27',
        targetDayKey: '2026-12-27',
        outfitComboId: 'outfit_1',
        isPlanned: false,
      });
      assert.deepEqual(wornRes, { ok: true });
      const todayEntry = await getLook('101', buildLookAlbumKey('101', '2026-12-27', 'outfit_1'));
      assert.equal(todayEntry?.worn, true);
      assert.equal(todayEntry?.outfitLabel, '울 코트 v2');

      const plannedRes = await syncLookAlbumOnCalendarSave({
        ownerId: '101',
        todayKey: '2026-12-27',
        targetDayKey: '2026-12-28',
        outfitComboId: 'outfit_1',
        isPlanned: true,
      });
      assert.deepEqual(plannedRes, { ok: true });
      const plannedEntry = await getLook('101', buildLookAlbumKey('101', '2026-12-28', 'outfit_1'));
      assert.equal(plannedEntry?.worn, true);
      assert.equal(plannedEntry?.dayKey, '2026-12-28');
      assert.equal(plannedEntry?.bytes, todayEntry?.bytes);

      const missingRes = await syncLookAlbumOnCalendarSave({
        ownerId: '101',
        todayKey: '2026-12-27',
        targetDayKey: '2026-12-27',
        outfitComboId: 'nonexistent',
        isPlanned: false,
      });
      assert.deepEqual(missingRes, { ok: false, reason: 'missing' });
    } finally {
      setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
      if (prevIdb) Object.defineProperty(globalThis, 'indexedDB', prevIdb);
      else delete (globalThis as Record<string, unknown>).indexedDB;
      if (prevKeyRange) Object.defineProperty(globalThis, 'IDBKeyRange', prevKeyRange);
      else delete (globalThis as Record<string, unknown>).IDBKeyRange;
    }
  });

  it('accepts only image Blobs, image data URLs, same-origin blob URLs, and same-origin /api URLs', async () => {
    const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const prevFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
    const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
    Object.defineProperty(globalThis, 'window', {
      value: {
        location: {
          origin: 'https://ainvtry.com',
          hostname: 'ainvtry.com',
          protocol: 'https:',
          host: 'ainvtry.com',
          port: '',
          pathname: '/',
          search: '',
          hash: '',
          href: 'https://ainvtry.com/',
        },
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'fetch', {
      value: async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        fetchCalls.push({ url, init });
        if (url.endsWith('/not-an-image')) {
          return {
            ok: true,
            blob: async () => new Blob(['<html>bad</html>'], { type: 'text/html' }),
          };
        }
        return {
          ok: true,
          blob: async () => new Blob(['img-bytes'], { type: 'image/webp' }),
        };
      },
      configurable: true,
      writable: true,
    });

    try {
      const directBlob = await frontPictureUrlToBlob(new Blob(['img'], { type: 'image/webp' }));
      assert.ok(directBlob);
      assert.equal(directBlob.type, 'image/webp');

      const dataUrl = `data:image/png;base64,${Buffer.from('png-img').toString('base64')}`;
      const fromData = await frontPictureUrlToBlob(dataUrl);
      assert.ok(fromData);
      assert.equal(fromData.type, 'image/png');
      assert.equal(fetchCalls.length, 0);

      const fromBlobUrl = await frontPictureUrlToBlob('blob:https://ainvtry.com/1234');
      assert.ok(fromBlobUrl);
      const fromRelApi = await frontPictureUrlToBlob('/api/vton/result.webp');
      assert.ok(fromRelApi);
      const fromAbsApi = await frontPictureUrlToBlob('https://ainvtry.com/api/vton/result.webp');
      assert.ok(fromAbsApi);
      assert.equal(fetchCalls.length, 3);
      for (const call of fetchCalls) {
        assert.equal(call.init?.credentials, 'same-origin');
        assert.equal(call.init?.redirect, 'error');
      }

      fetchCalls.length = 0;
      const blockedInputs: Array<string | Blob> = [
        'https://evil.example.com/photo.png',
        'http://evil.example.com/api/vton/1',
        '//evil.example.com/api/vton/1',
        '/api-other/photo.png',
        '/uploads/photo.png',
        '/api/../uploads/secret.png',
        'data:text/html;base64,PHNjcmlwdD4=',
        'blob:https://evil.example.com/1234',
        'javascript:alert(1)',
        new Blob(['<html>'], { type: 'text/html' }),
      ];
      for (const blocked of blockedInputs) {
        assert.equal(await frontPictureUrlToBlob(blocked), null, `Expected reject for ${String(blocked)}`);
      }
      assert.equal(fetchCalls.length, 0, 'Blocked sources must never invoke fetch');

      assert.equal(await frontPictureUrlToBlob('/api/vton/not-an-image'), null);
      assert.equal(fetchCalls.length, 1);
    } finally {
      if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
      else delete (globalThis as Record<string, unknown>).window;
      if (prevFetch) Object.defineProperty(globalThis, 'fetch', prevFetch);
      else delete (globalThis as Record<string, unknown>).fetch;
    }
  });

  it('aborts late saves and calendar syncs after deleteAllLooks or deleteAllLooksOnDevice', async () => {
    const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const prevFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
    const prevIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    const prevKeyRange = Object.getOwnPropertyDescriptor(globalThis, 'IDBKeyRange');

    let armSyncRace = false;
    let clearOnce = false;
    let clearResult: Awaited<ReturnType<typeof deleteAllLooks>> | null = null;
    Object.defineProperty(globalThis, 'indexedDB', {
      value: createFakeIndexedDb({
        onBeforeReadComplete: async (storeName) => {
          if (armSyncRace && !clearOnce && storeName === 'looks') {
            clearOnce = true;
            clearResult = await deleteAllLooks('101');
          }
        },
      }),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'IDBKeyRange', {
      value: FakeKeyRange,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: {
        location: {
          origin: 'https://ainvtry.com',
          hostname: 'ainvtry.com',
          protocol: 'https:',
          host: 'ainvtry.com',
          port: '',
          pathname: '/',
          search: '',
          hash: '',
          href: 'https://ainvtry.com/',
        },
      },
      configurable: true,
      writable: true,
    });

    const createDeferred = () => {
      let resolve: () => void = () => {};
      const promise = new Promise<void>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    };
    let fetchStarted = createDeferred();
    let fetchGate = createDeferred();
    Object.defineProperty(globalThis, 'fetch', {
      value: async () => {
        fetchStarted.resolve();
        await fetchGate.promise;
        return {
          ok: true,
          blob: async () => new Blob(['late-img'], { type: 'image/webp' }),
        };
      },
      configurable: true,
      writable: true,
    });

    setCurrentDeviceMemberId('101');
    try {
      const lateSave1 = saveLookFromFinishedFitting({
        fittingKey: '101:2026-12-27:late1:1',
        ownerId: '101',
        dayKey: '2026-12-27',
        scenarioVtonKey: 'late1',
        outfitComboId: 'late_1',
        styleMode: 'photorealistic',
        avatarConfigHash: 'h1',
        frontImageUrl: 'blob:https://ainvtry.com/late-front',
        garments: [{ id: 1, name: '울 코트', category: 'outer', brand: 'Studio' }],
        outfitLabel: '울 코트',
        weather: null,
        bodyEstimated: false,
        isSample: false,
        isDemo: false,
        isArchivedPicture: false,
        isFrontOnlyFailure: false,
      });
      await fetchStarted.promise;
      assert.deepEqual(await deleteAllLooks('101'), { ok: true, deleted: 0 });
      fetchGate.resolve();
      assert.deepEqual(await lateSave1, { ok: false, reason: 'cleared' });
      assert.equal(await getLook('101', buildLookAlbumKey('101', '2026-12-27', 'late_1')), null);

      fetchStarted = createDeferred();
      fetchGate = createDeferred();
      const lateSave2 = saveLookFromFinishedFitting({
        fittingKey: '101:2026-12-27:late2:1',
        ownerId: '101',
        dayKey: '2026-12-27',
        scenarioVtonKey: 'late2',
        outfitComboId: 'late_2',
        styleMode: 'photorealistic',
        avatarConfigHash: 'h1',
        frontImageUrl: '/api/vton/late-front.webp',
        garments: [{ id: 1, name: '울 코트', category: 'outer', brand: 'Studio' }],
        outfitLabel: '울 코트',
        weather: null,
        bodyEstimated: false,
        isSample: false,
        isDemo: false,
        isArchivedPicture: false,
        isFrontOnlyFailure: false,
      });
      await fetchStarted.promise;
      assert.equal(await deleteAllLooksOnDevice(), true);
      fetchGate.resolve();
      assert.deepEqual(await lateSave2, { ok: false, reason: 'cleared' });
      assert.equal(await getLook('101', buildLookAlbumKey('101', '2026-12-27', 'late_2')), null);

      const seeded = await putLook({
        ownerId: '101',
        dayKey: '2026-12-27',
        createdAt: 300,
        picture: new Blob(['seed'], { type: 'image/webp' }),
        garments: [{ id: 1, name: '울 코트', category: 'outer', brand: 'Studio' }],
        weather: null,
        styleMode: 'photorealistic',
        avatarConfigHash: 'h1',
        outfitComboId: 'sync_race',
        outfitLabel: '울 코트',
        bodyEstimated: false,
        worn: false,
      });
      assert.equal(seeded.ok, true);

      armSyncRace = true;
      const synced = await syncLookAlbumOnCalendarSave({
        ownerId: '101',
        todayKey: '2026-12-27',
        targetDayKey: '2026-12-28',
        outfitComboId: 'sync_race',
        isPlanned: true,
      });
      assert.equal(clearOnce, true);
      assert.deepEqual(clearResult, { ok: true, deleted: 1 });
      assert.deepEqual(synced, { ok: false, reason: 'cleared' });
      assert.equal(await getLook('101', buildLookAlbumKey('101', '2026-12-28', 'sync_race')), null);
    } finally {
      setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
      if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
      else delete (globalThis as Record<string, unknown>).window;
      if (prevFetch) Object.defineProperty(globalThis, 'fetch', prevFetch);
      else delete (globalThis as Record<string, unknown>).fetch;
      if (prevIdb) Object.defineProperty(globalThis, 'indexedDB', prevIdb);
      else delete (globalThis as Record<string, unknown>).indexedDB;
      if (prevKeyRange) Object.defineProperty(globalThis, 'IDBKeyRange', prevKeyRange);
      else delete (globalThis as Record<string, unknown>).IDBKeyRange;
    }
  });

  it('refuses new saves and calendar syncs for a closed owner until reopened on sign-in', async () => {
    const prevFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
    const prevIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    const prevKeyRange = Object.getOwnPropertyDescriptor(globalThis, 'IDBKeyRange');
    let fetchCalls = 0;

    Object.defineProperty(globalThis, 'indexedDB', {
      value: createFakeIndexedDb(),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'IDBKeyRange', {
      value: FakeKeyRange,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'fetch', {
      value: async () => {
        fetchCalls += 1;
        return { ok: true, blob: async () => new Blob(['img'], { type: 'image/webp' }) };
      },
      configurable: true,
      writable: true,
    });

    setCurrentDeviceMemberId('101');
    try {
      const dataUrl = `data:image/webp;base64,${Buffer.from('img').toString('base64')}`;
      assert.equal(
        (
          await putLook({
            ownerId: '101',
            dayKey: '2026-12-27',
            createdAt: 100,
            picture: new Blob(['seed'], { type: 'image/webp' }),
            garments: [{ id: 1, name: '울 코트', category: 'outer', brand: 'Studio' }],
            weather: null,
            styleMode: 'photorealistic',
            avatarConfigHash: 'h1',
            outfitComboId: 'closed_sync',
            outfitLabel: '울 코트',
            bodyEstimated: false,
            worn: false,
          })
        ).ok,
        true
      );

      assert.equal(await closeLookAlbumOwner('101'), true);
      assert.deepEqual(
        await saveLookFromFinishedFitting({
          fittingKey: '101:2026-12-27:closed1:1',
          ownerId: '101',
          dayKey: '2026-12-27',
          scenarioVtonKey: 'closed1',
          outfitComboId: 'closed_1',
          styleMode: 'photorealistic',
          avatarConfigHash: 'h1',
          frontImageUrl: dataUrl,
          garments: [{ id: 1, name: '울 코트', category: 'outer', brand: 'Studio' }],
          outfitLabel: '울 코트',
          weather: null,
          bodyEstimated: false,
          isSample: false,
          isDemo: false,
          isArchivedPicture: false,
          isFrontOnlyFailure: false,
        }),
        { ok: false, reason: 'cleared' }
      );
      assert.deepEqual(
        await syncLookAlbumOnCalendarSave({
          ownerId: '101',
          todayKey: '2026-12-27',
          targetDayKey: '2026-12-28',
          outfitComboId: 'closed_sync',
          isPlanned: true,
        }),
        { ok: false, reason: 'cleared' }
      );
      assert.equal(fetchCalls, 0);
      assert.equal(await getLook('101', buildLookAlbumKey('101', '2026-12-27', 'closed_1')), null);
      assert.equal(await getLook('101', buildLookAlbumKey('101', '2026-12-28', 'closed_sync')), null);

      assert.equal(await reopenLookAlbumOwner('101'), false);
      assert.equal(await reopenLookAlbumOwner('101', { askedAt: Date.now() + 1, kind: 'signin' }), true);
      assert.equal(
        (
          await syncLookAlbumOnCalendarSave({
            ownerId: '101',
            todayKey: '2026-12-27',
            targetDayKey: '2026-12-28',
            outfitComboId: 'closed_sync',
            isPlanned: true,
          })
        ).ok,
        true
      );
    } finally {
      setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
      if (prevFetch) Object.defineProperty(globalThis, 'fetch', prevFetch);
      else delete (globalThis as Record<string, unknown>).fetch;
      if (prevIdb) Object.defineProperty(globalThis, 'indexedDB', prevIdb);
      else delete (globalThis as Record<string, unknown>).indexedDB;
      if (prevKeyRange) Object.defineProperty(globalThis, 'IDBKeyRange', prevKeyRange);
      else delete (globalThis as Record<string, unknown>).IDBKeyRange;
    }
  });
});

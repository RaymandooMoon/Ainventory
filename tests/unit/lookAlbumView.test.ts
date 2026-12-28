import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  DEVICE_OWNER_STORAGE_KEY,
  GUEST_DEVICE_OWNER_ID,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';
import {
  type LookAlbumEntry,
  type PutLookInput,
  countAndBytes,
  deleteLook,
  findRemembered,
  getLatestLookForDay,
  listLookDaysInRange,
  putLook,
} from '../../src/services/lookAlbum/lookAlbumStore.ts';
import {
  buildLookDayKeySet,
  computeStorageBarPercent,
  formatAlbumCountPill,
  formatAlbumStorageText,
  formatLookBytes,
  formatLookDateWithWeekday,
  formatLookMonthHeading,
  formatLookPhotoAlt,
  formatLookWeatherLabel,
  formatMissingGarmentsNotice,
  formatQuietRowText,
  getLookAlbumCopy,
  getRememberedLookTitle,
  groupLooksByMonth,
  mergeLoadedLookPages,
  resolveLookWeatherIconKind,
  resolveRewearGarments,
} from '../../src/services/lookAlbum/lookAlbumView.ts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.has(k) ? (map.get(k) ?? null) : null;
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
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
    const lowCmp = compareIdbKeys(key, this.lower);
    if (this.lowerOpen ? lowCmp <= 0 : lowCmp < 0) return false;
    const highCmp = compareIdbKeys(key, this.upper);
    if (this.upperOpen ? highCmp >= 0 : highCmp > 0) return false;
    return true;
  }
  static only(value: unknown): FakeKeyRange {
    return new FakeKeyRange(value, value, false, false);
  }
  static bound(
    lower: unknown,
    upper: unknown,
    lowerOpen = false,
    upperOpen = false
  ): FakeKeyRange {
    return new FakeKeyRange(lower, upper, lowerOpen, upperOpen);
  }
}

function extractIndexKey(row: Record<string, unknown>, keyPath: string | string[]): unknown {
  if (Array.isArray(keyPath)) return keyPath.map((field) => row[field]);
  return row[keyPath];
}

function createFakeIndexedDb() {
  interface FakeIndexMeta {
    name: string;
    keyPath: string | string[];
  }
  interface FakeStore {
    keyPath: string;
    rows: Map<unknown, Record<string, unknown>>;
    indexes: Map<string, FakeIndexMeta>;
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
      const req: Record<string, unknown> = {
        result: null,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        const stores = ensureDb(name);
        const isNew = !stores.has('looks');
        const db = {
          objectStoreNames: {
            contains: (s: string) => stores.has(s),
          },
          createObjectStore(storeName: string, options: { keyPath: string }) {
            const store: FakeStore = {
              keyPath: options.keyPath,
              rows: new Map(),
              indexes: new Map(),
            };
            stores.set(storeName, store);
            return {
              createIndex(idxName: string, keyPath: string | string[]) {
                store.indexes.set(idxName, { name: idxName, keyPath });
              },
            };
          },
          transaction(storeNames: string | string[]) {
            const primaryStoreName = Array.isArray(storeNames) ? storeNames[0] : storeNames;
            let pending = 0;
            let completeQueued = false;
            let aborted = false;
            const maybeComplete = () => {
              if (aborted || pending > 0 || completeQueued) return;
              completeQueued = true;
              queueMicrotask(() => {
                if (!aborted && typeof tx.oncomplete === 'function') {
                  tx.oncomplete({ target: tx });
                }
              });
            };
            const tx: Record<string, unknown> = {
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
              abort() {
                if (aborted) return;
                aborted = true;
                queueMicrotask(() => {
                  if (typeof tx.onabort === 'function') tx.onabort({ target: tx });
                });
              },
              objectStore(targetName: string = primaryStoreName) {
                const store = stores.get(targetName)!;
                const run = (fn: () => unknown) => {
                  pending += 1;
                  const r: Record<string, unknown> = {
                    result: undefined,
                    error: null,
                    onsuccess: null,
                    onerror: null,
                  };
                  queueMicrotask(() => {
                    if (aborted) {
                      pending -= 1;
                      return;
                    }
                    r.result = fn();
                    if (typeof r.onsuccess === 'function') {
                      r.onsuccess({ target: r });
                    }
                    pending -= 1;
                    maybeComplete();
                  });
                  return r;
                };
                return {
                  get: (key: unknown) => run(() => store.rows.get(key)),
                  put: (value: Record<string, unknown>) =>
                    run(() => {
                      store.rows.set(value[store.keyPath], value);
                      return value[store.keyPath];
                    }),
                  delete(key: unknown) {
                    store.rows.delete(key);
                    maybeComplete();
                  },
                  index(indexName: string) {
                    const meta = store.indexes.get(indexName)!;
                    const collect = (range?: FakeKeyRange) =>
                      [...store.rows.values()]
                        .filter((row) =>
                          range ? range.includes(extractIndexKey(row, meta.keyPath)) : true
                        )
                        .sort((a, b) =>
                          compareIdbKeys(
                            extractIndexKey(a, meta.keyPath),
                            extractIndexKey(b, meta.keyPath)
                          )
                        );
                    return {
                      getAll: (range?: FakeKeyRange) => run(() => collect(range)),
                      openCursor(range?: FakeKeyRange, direction: 'next' | 'prev' = 'next') {
                        const rows = collect(range);
                        if (direction === 'prev') rows.reverse();
                        let idx = 0;
                        pending += 1;
                        const cReq: Record<string, unknown> = {
                          result: null,
                          error: null,
                          onsuccess: null,
                          onerror: null,
                        };
                        const emit = () => {
                          queueMicrotask(() => {
                            if (aborted) {
                              pending -= 1;
                              return;
                            }
                            if (idx >= rows.length) {
                              cReq.result = null;
                              if (typeof cReq.onsuccess === 'function') {
                                cReq.onsuccess({ target: cReq });
                              }
                              pending -= 1;
                              maybeComplete();
                              return;
                            }
                            const value = rows[idx];
                            cReq.result = {
                              value,
                              continue() {
                                idx += 1;
                                emit();
                              },
                            };
                            if (typeof cReq.onsuccess === 'function') {
                              cReq.onsuccess({ target: cReq });
                            }
                          });
                        };
                        emit();
                        return cReq;
                      },
                    };
                  },
                };
              },
            };
            return tx;
          },
        };
        req.result = db;
        if (isNew && typeof req.onupgradeneeded === 'function') {
          req.onupgradeneeded({ target: req });
        }
        if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
      });
      return req;
    },
  };
}

function withFakeEnv<T>(run: () => Promise<T>): Promise<T> {
  const prevStorage = globalThis.localStorage;
  const prevIdb = globalThis.indexedDB;
  const prevRange = globalThis.IDBKeyRange;
  const storage = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  Object.defineProperty(globalThis, 'indexedDB', { value: createFakeIndexedDb(), configurable: true });
  Object.defineProperty(globalThis, 'IDBKeyRange', { value: FakeKeyRange, configurable: true });
  return run().finally(() => {
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    Object.defineProperty(globalThis, 'localStorage', { value: prevStorage, configurable: true });
    Object.defineProperty(globalThis, 'indexedDB', { value: prevIdb, configurable: true });
    Object.defineProperty(globalThis, 'IDBKeyRange', { value: prevRange, configurable: true });
  });
}

function makePictureBlob(size = 128): Blob {
  return new Blob([new Uint8Array(size).fill(7)], { type: 'image/webp' });
}

function makePutInput(overrides: Partial<PutLookInput> = {}): PutLookInput {
  return {
    ownerId: 'member-10',
    dayKey: '2026-12-26',
    createdAt: 1000,
    picture: makePictureBlob(2048),
    garments: [
      { id: 1, name: '그레이 울 블레이저', category: 'outer', brand: 'Studio' },
      { id: 2, name: '스카이블루 터틀넥 니트', category: 'top', brand: 'Studio' },
    ],
    weather: { conditionKey: 'clear', tempC: 2, city: 'Seoul' },
    styleMode: 'photorealistic',
    avatarConfigHash: 'hash-1',
    outfitComboId: 'combo-a',
    outfitLabel: '블레이저 · 니트',
    bodyEstimated: false,
    worn: true,
    ...overrides,
  };
}

describe('lookAlbumView pure helpers', () => {
  it('returns bilingual remembered titles by kind', () => {
    assert.equal(getRememberedLookTitle('year', 'ko'), '1년 전 오늘');
    assert.equal(getRememberedLookTitle('month', 'ko'), '한 달 전 오늘');
    assert.equal(getRememberedLookTitle('season', 'ko'), '지난 계절 이맘때');
    assert.equal(getRememberedLookTitle('year', 'en'), 'One year ago today');
    assert.equal(getRememberedLookTitle('month', 'en'), 'One month ago today');
    assert.equal(getRememberedLookTitle('season', 'en'), 'Around this time last season');
  });

  it('formats dates with weekday independently of timezone', () => {
    assert.equal(formatLookDateWithWeekday('2025-12-27', 'ko'), '2025년 12월 27일 토요일');
    assert.equal(formatLookDateWithWeekday('2026-12-26', 'ko', { short: true }), '12월 26일 토');
    assert.equal(formatLookDateWithWeekday('2025-12-27', 'en'), 'Saturday, Dec 27, 2025');
    assert.equal(formatLookMonthHeading('2026-12', 'ko'), '2026년 12월');
    assert.equal(formatLookMonthHeading('2026-12', 'en'), 'December 2026');
    assert.equal(formatLookPhotoAlt('2025-12-27', 'ko'), '2025년 12월 27일 토요일 피팅 사진');
  });

  it('formats weather labels, bytes, storage rows, and quiet row copy', () => {
    assert.equal(
      formatLookWeatherLabel({ conditionKey: 'clear', tempC: 2, city: 'Seoul' }, 'ko'),
      '맑음 2도'
    );
    assert.equal(
      formatLookWeatherLabel({ conditionKey: 'cloudy', tempC: 3, city: 'Seoul' }, 'en'),
      'Cloudy 3°C'
    );
    assert.equal(resolveLookWeatherIconKind({ conditionKey: 'rain', tempC: 9, city: '' }), 'rain');
    assert.equal(formatLookBytes(512), '512B');
    assert.equal(formatLookBytes(20480), '20KB');
    assert.equal(formatLookBytes(43 * 1024 * 1024), '43MB');
    assert.equal(formatAlbumStorageText(214, 43 * 1024 * 1024, 'ko'), '이 휴대폰에 214장 · 43MB');
    assert.equal(formatAlbumCountPill(18, 'ko'), '18장');
    assert.equal(formatQuietRowText(12, 'ko'), '사진 12장 · 이 휴대폰에만 있어요');
    assert.equal(
      formatQuietRowText(0, 'ko'),
      '피팅 사진을 남기면 남아 있는 동안 지난날의 코디를 다시 보여 드려요.'
    );
    assert.doesNotMatch(formatQuietRowText(0, 'ko'), /1년/);
    assert.doesNotMatch(formatQuietRowText(0, 'en'), /a year/i);
    assert.equal(computeStorageBarPercent(0, 0), 0);
    assert.ok(computeStorageBarPercent(1, 1024) >= 4);
  });

  it('keeps album copy free of Pro and server storage language', () => {
    const ko = getLookAlbumCopy('ko');
    const en = getLookAlbumCopy('en');
    assert.equal(ko.albumTitle, '입었던 날');
    assert.equal(ko.deleteConfirm, '이 사진을 지울까요? 되돌릴 수 없어요.');
    assert.equal(
      ko.keepAfterSignOutNote,
      '같은 계정으로 다시 로그인해야 보여요. 암호로 잠기는 것은 아니니, 함께 쓰는 기기에서는 끄세요.'
    );
    for (const value of [...Object.values(ko), ...Object.values(en)]) {
      assert.doesNotMatch(value, /\bpro\b|서버|클라우드|cloud|server|backup|백업/i);
      assert.doesNotMatch(value, /1년|a year/i);
    }
  });

  it('resolves rewear garments and counts missing, inactive, or wishlist pieces', () => {
    const saved = [
      { id: 1, name: '블레이저', category: 'outer', brand: '' },
      { id: 2, name: '니트', category: 'top', brand: '' },
      { id: 3, name: '슬랙스', category: 'bottom', brand: '' },
      { id: 4, name: '위시 코트', category: 'outer', brand: '' },
    ];
    const current = [
      { id: 1, name: '블레이저', status: 'active' },
      { id: 2, name: '니트', status: 'donated' },
      { id: 4, name: '위시 코트', status: 'active', is_wishlist: true },
    ];
    const resolved = resolveRewearGarments(saved, current);
    assert.deepEqual(resolved.matchedIds, [1]);
    assert.equal(resolved.missingCount, 3);
    assert.equal(
      formatMissingGarmentsNotice(resolved.missingCount, 'ko'),
      '지금 옷장에 없는 옷 3벌은 빼고 입혔어요.'
    );
    assert.equal(formatMissingGarmentsNotice(0, 'ko'), '');
  });

  it('builds dot day sets, groups newest months first, and preserves unchanged entries', () => {
    const daySet = buildLookDayKeySet(['2026-12-26', 'bad-date', '2026-12-01']);
    assert.deepEqual([...daySet].sort(), ['2026-12-01', '2026-12-26']);

    const makeEntry = (key: string, dayKey: string, createdAt: number): LookAlbumEntry => ({
      key,
      ownerId: 'member-10',
      dayKey,
      createdAt,
      picture: makePictureBlob(32),
      bytes: 32,
      garments: [],
      weather: null,
      styleMode: 'photorealistic',
      avatarConfigHash: 'h',
      outfitComboId: key,
      outfitLabel: '',
      bodyEstimated: false,
      worn: false,
    });

    const a = makeEntry('a', '2026-11-10', 100);
    const b = makeEntry('b', '2026-12-02', 200);
    const c = makeEntry('c', '2026-12-26', 300);
    const grouped = groupLooksByMonth([a, b, c]);
    assert.deepEqual(
      grouped.map((g) => [g.monthKey, g.entries.map((e) => e.key)]),
      [
        ['2026-12', ['c', 'b']],
        ['2026-11', ['a']],
      ]
    );

    const cClone = makeEntry('c', '2026-12-26', 300);
    const merged = mergeLoadedLookPages([c], [cClone, b]);
    assert.equal(merged[0], c);
    assert.equal(merged[1].key, 'b');
  });
});

describe('lookAlbumView store integration (grid dots, drawer entry, delete)', () => {
  it('returns distinct days in range, prefers worn entry per day, and updates after delete', async () => {
    await withFakeEnv(async () => {
      globalThis.localStorage.setItem(DEVICE_OWNER_STORAGE_KEY, 'member-10');
      setCurrentDeviceMemberId('member-10');

      const yearAgo = await putLook(
        makePutInput({ dayKey: '2025-12-27', outfitComboId: 'y1', worn: true, createdAt: 100 })
      );
      const dec26Old = await putLook(
        makePutInput({ dayKey: '2026-12-26', outfitComboId: 'd1', worn: false, createdAt: 500 })
      );
      const dec26Worn = await putLook(
        makePutInput({ dayKey: '2026-12-26', outfitComboId: 'd2', worn: true, createdAt: 200 })
      );
      const dec10 = await putLook(
        makePutInput({ dayKey: '2026-12-10', outfitComboId: 'd3', worn: false, createdAt: 300 })
      );
      assert.equal(yearAgo.ok && dec26Old.ok && dec26Worn.ok && dec10.ok, true);

      const days = await listLookDaysInRange('member-10', '2026-11-29', '2027-01-02');
      assert.deepEqual(days, ['2026-12-10', '2026-12-26']);

      const bestDec26 = await getLatestLookForDay('member-10', '2026-12-26');
      assert.equal(bestDec26?.outfitComboId, 'd2');

      const beforeDelete = await countAndBytes('member-10');
      assert.equal(beforeDelete.count, 4);
      const rememberedBefore = await findRemembered('member-10', '2026-12-27');
      assert.equal(rememberedBefore?.kind, 'year');

      // Deleting the remembered entry removes it from count, dots, and findRemembered.
      const deletedYear = await deleteLook('member-10', 'member-10:2025-12-27:y1');
      assert.equal(deletedYear, true);
      const rememberedAfter = await findRemembered('member-10', '2026-12-27');
      assert.equal(rememberedAfter, null);
      const afterYearDelete = await countAndBytes('member-10');
      assert.equal(afterYearDelete.count, 3);

      // Deleting dec10 clears its dot while leaving dec26 intact.
      assert.equal(await deleteLook('member-10', 'member-10:2026-12-10:d3'), true);
      const daysAfter = await listLookDaysInRange('member-10', '2026-11-29', '2027-01-02');
      assert.deepEqual(daysAfter, ['2026-12-26']);
    });
  });

  it('hides other members grid dots and drawer entries', async () => {
    await withFakeEnv(async () => {
      globalThis.localStorage.setItem(DEVICE_OWNER_STORAGE_KEY, 'member-a');
      setCurrentDeviceMemberId('member-a');
      await putLook(makePutInput({ ownerId: 'member-a', dayKey: '2026-12-26' }));

      setCurrentDeviceMemberId('member-b');
      assert.deepEqual(await listLookDaysInRange('member-a', '2026-12-01', '2026-12-31'), []);
      assert.equal(await getLatestLookForDay('member-a', '2026-12-26'), null);
    });
  });
});

describe('lookAlbumView UI contract checks', () => {
  const rootDir = process.cwd();
  const read = (rel: string) => readFileSync(path.join(rootDir, rel), 'utf8');

  it('includes required test ids, lazy album import, object URL cleanup, and back handling', () => {
    const calendarSrc = read('src/components/CalendarView.jsx');
    const albumSrc = read('src/components/lookAlbum/LookAlbumView.jsx');
    const albumCss = read('src/components/lookAlbum/LookAlbumView.css');
    const hookSrc = read('src/components/lookAlbum/useLookObjectUrl.ts');
    const gridSrc = read('src/components/calendar/CalendarLookbookGrid.jsx');
    const drawerSrc = read('src/components/calendar/CalendarSlideOverDrawer.jsx');

    assert.match(calendarSrc, /data-testid="look-remembered-card"/);
    assert.match(calendarSrc, /data-testid="look-album-open"/);
    assert.match(calendarSrc, /lazyWithChunkRetry\(\(\) => import\('\.\/lookAlbum\/LookAlbumView\.jsx'\)\)/);
    assert.match(calendarSrc, /popstate/);
    assert.match(albumSrc, /data-testid="look-album"/);
    assert.match(albumSrc, /role="switch"/);
    assert.match(albumCss, /@media \(min-width: 700px\)/);
    assert.match(albumCss, /prefers-reduced-motion: reduce/);
    assert.match(hookSrc, /URL\.revokeObjectURL/);
    assert.match(gridSrc, /data-calendar-photo-dot="true"/);
    assert.match(drawerSrc, /DrawerKeptLookThumb/);

    for (const src of [albumSrc, calendarSrc]) {
      assert.doesNotMatch(src, /휴대폰을 바꿔도 남기려면 Pro|storage-pro-row/);
    }
  });

  it('renders AiPictureNotice outside the picture in both the album grid and the detail viewer', () => {
    const noticeTsx = read('src/components/common/AiPictureNotice.tsx');
    assert.match(
      noticeTsx,
      /export const AI_PICTURE_NOTICE_KO = 'AI가 만든 그림입니다\. 실제 모습과 다를 수 있습니다\.';/
    );
    assert.match(
      noticeTsx,
      /export const AI_PICTURE_NOTICE_EN = 'This picture was made by AI\. The real look may differ\.';/
    );
    assert.match(noticeTsx, /data-ai-picture-notice="true"/);
    assert.match(noticeTsx, /tx\(lang, AI_PICTURE_NOTICE_KO, AI_PICTURE_NOTICE_EN\)/);

    const albumSrc = read('src/components/lookAlbum/LookAlbumView.jsx');
    const occurrences = albumSrc.match(/<AiPictureNotice\b/g) || [];
    assert.equal(occurrences.length, 2, 'Expected AiPictureNotice once in grid and once in viewer');

    const firstNoticeIdx = albumSrc.indexOf('<AiPictureNotice');
    const rememberedIdx = albumSrc.indexOf('{remembered && (');
    const monthGroupsIdx = albumSrc.indexOf('{monthGroups.map(');
    assert.ok(firstNoticeIdx > -1 && firstNoticeIdx < rememberedIdx && rememberedIdx < monthGroupsIdx);

    const viewerPhotoStart = albumSrc.indexOf('<div className="look-album-viewer-photo">');
    const viewerPhotoClose = albumSrc.indexOf('</div>', viewerPhotoStart);
    const secondNoticeIdx = albumSrc.indexOf('<AiPictureNotice', firstNoticeIdx + 1);
    const viewerBodyIdx = albumSrc.indexOf('<div className="look-album-viewer-body">');
    assert.ok(
      viewerPhotoStart > -1 &&
        viewerPhotoClose > viewerPhotoStart &&
        secondNoticeIdx > viewerPhotoClose &&
        secondNoticeIdx < viewerBodyIdx,
      'Viewer AiPictureNotice must sit after .look-album-viewer-photo and before .look-album-viewer-body'
    );
  });

  it('guards deletion messaging, cross-tab settings sync, and owner-scoped album state across views', () => {
    const settingsSrc = read('src/components/AccountSettingsSheet.jsx');
    const appSrc = read('src/App.jsx');
    const loginSrc = read('src/components/LoginView.jsx');
    const studioSrc = read('src/components/Studio2DFittingViewer.jsx');
    const calendarSrc = read('src/components/CalendarView.jsx');
    const albumSrc = read('src/components/lookAlbum/LookAlbumView.jsx');

    assert.match(
      settingsSrc,
      /계정은 삭제했어요\. 이 기기의 피팅 사진은 지우지 못했어요\. 브라우저 설정에서 이 사이트의 데이터를 지워 주세요\./
    );
    assert.match(
      settingsSrc,
      /Your account was deleted\. The fitting photos on this device couldn't be deleted\. Please clear this site's data in your browser settings\./
    );
    assert.match(settingsSrc, /tx\(lang, '계정이 삭제되었습니다\.', 'Account deleted\.'\)/);

    assert.match(
      appSrc,
      /로그아웃했어요\. 이 기기의 피팅 사진은 지우지 못했어요\. 브라우저 설정에서 이 사이트의 데이터를 지워 주세요\./
    );
    assert.match(
      appSrc,
      /You're signed out\. The fitting photos on this device couldn't be deleted\. Please clear this site's data in your browser settings\./
    );

    assert.match(studioSrc, /buildLookAlbumSettingsKey\(currentAlbumOwnerId\)/);
    assert.match(studioSrc, /window\.addEventListener\('storage', onStorage\)/);
    assert.match(studioSrc, /const latestKeep = readLookAlbumSettings\(target\.ownerId\)\.keep;/);

    assert.match(calendarSrc, /albumSummaryState\.ownerId === albumOwnerId/);
    assert.match(calendarSrc, /rememberedLookState\.ownerId === albumOwnerId/);
    assert.match(calendarSrc, /photoDayKeysState\.ownerId === albumOwnerId/);
    assert.match(calendarSrc, /drawerLookEntryState\.ownerId === albumOwnerId/);
    assert.match(calendarSrc, /albumOpenState\.ownerId === albumOwnerId/);
    assert.match(calendarSrc, /albumOwnerRef\.current !== reqOwnerId/);
    assert.match(calendarSrc, /<LookAlbumView\s+key=\{albumOwnerId\}/);

    assert.match(albumSrc, /albumState\.ownerId === normalizedOwnerId/);
    assert.match(albumSrc, /settingsState\.ownerId === normalizedOwnerId/);
    assert.match(albumSrc, /activeOwnerRef\.current !== reqOwnerId/);
    assert.match(albumSrc, /prev\.ownerId !== reqOwnerId/);
    assert.match(albumSrc, /subscribeLookAlbumClosed/);
    assert.match(albumSrc, /readLookAlbumOwnerState/);
    assert.match(albumSrc, /if \(!isCurrentOwner\) return null;/);

    assert.match(calendarSrc, /subscribeLookAlbumClosed/);
    assert.match(calendarSrc, /readLookAlbumOwnerState/);
    assert.match(calendarSrc, /closedAlbumOwnerId !== albumOwnerId/);

    assert.match(studioSrc, /subscribeLookAlbumClosed/);
    assert.match(studioSrc, /readLookAlbumOwnerState/);
    assert.match(studioSrc, /closedAlbumOwnerId !== currentAlbumOwnerId/);

    assert.match(appSrc, /const authMeAskedAt = Date\.now\(\);/);
    assert.match(appSrc, /reopenLookAlbumOwner\(memberId, \{\s*askedAt: authMeAskedAt,\s*sessionRef: bootSessionRef,\s*kind: bootReopenKind,[^}]*?sessionStartedAt:/);
    assert.match(appSrc, /reopenLookAlbumOwner\(loggedInUser\.id, \{\s*\.\.\.\(signInAskedAt !== undefined \? \{ askedAt: signInAskedAt \} : \{\}\),\s*sessionRef: signInSessionRef,\s*kind: 'signin',\s*\}\)/);
    assert.match(appSrc, /authMeAskedAt - data\.sessionAgeSec \* 1000/);
    assert.match(appSrc, /lookRes\?\.status === 'kept' && lookRes\.closed === false/);
    assert.match(
      appSrc,
      /사진은 남겨 두었지만, 다른 탭의 사진첩을 닫았는지 확인하지 못했어요\. 열린 탭이 있으면 닫아 주세요\./
    );
    assert.match(
      appSrc,
      /Photos are kept, but closing the album in other tabs could not be confirmed\. Close any other open tabs\./
    );
    assert.match(appSrc, /lookRes\.status === 'failed' \|\| lookRes\.status === 'not_done'/);

    assert.equal((loginSrc.match(/const askedAt = Date\.now\(\);/g) || []).length, 5);
    assert.equal((loginSrc.match(/onLoginSuccess\(data\.user, null, \{\s*askedAt,\s*sessionRef: [^}]+\}\);/g) || []).length, 5);

    assert.match(
      settingsSrc,
      /이 기기의 사진을 지우지 못했어요\. 브라우저 설정에서 사이트 데이터를 지워 주세요\./
    );
    assert.match(
      settingsSrc,
      /Photos on this device could not be deleted\. Clear this site's data in the browser settings\./
    );

    assert.match(calendarSrc, /albumLoadGenRef\.current \+= 1;/);
    assert.match(calendarSrc, /albumLoadGenRef\.current !== reqLoadGen/);
    assert.match(calendarSrc, /if \(!ownerState\)/);
    assert.equal((calendarSrc.match(/readLookAlbumOwnerState\(reqOwnerId\)/g) || []).length, 2);

    assert.match(albumSrc, /loadGenRef\.current \+= 1;/);
    assert.match(albumSrc, /loadGenRef\.current !== reqLoadGen/);
    assert.match(albumSrc, /if \(!ownerState\)/);
    assert.equal((albumSrc.match(/readLookAlbumOwnerState\(reqOwnerId\)/g) || []).length, 5);
    assert.ok(
      albumSrc.indexOf('readLookAlbumOwnerState(reqOwnerId)', albumSrc.indexOf('const handleToggleKeepAfterSignOut')) <
        albumSrc.indexOf('writeLookAlbumSettings(reqOwnerId, { keepAfterSignOut: nextValue })')
    );
  });
});

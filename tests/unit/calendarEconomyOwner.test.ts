import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import {
  DEVICE_LEGACY_ADOPTED_OWNER_STORAGE_KEY,
  DEVICE_OWNER_STORAGE_KEY,
  getCurrentDeviceMemberId,
  matchesExpectedDeviceOwner,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';
import {
  buildEconomyCloudPayload,
  createEconomyTxId,
  isOfflineEconomyResponse,
  mergeRemoteEconomyState,
  shouldPushMergedEconomyToCloud,
} from '../../src/services/economyCloudSync.ts';
import { tx } from '../../src/utils/i18n.ts';
import {
  ATTENDANCE_DAILY_REWARD_I,
  DEFAULT_STAGE_BACKGROUND_ID,
  ECONOMY_STORAGE_KEY,
  createInitialEconomyState,
  getEconomyStorageKeyForOwner,
  hasOwnedStoredEconomyState,
  loadStoredEconomyState,
  normalizeEconomyState,
  saveStoredEconomyState,
  type SaveStoredEconomyOptions,
  type StageEconomyState,
} from '../../src/utils/stageBackgroundCatalog.ts';

const REPO_ROOT = process.cwd();
const CALENDAR_VIEW_PATH = path.join(REPO_ROOT, 'src/components/CalendarView.jsx');

type RequestApi = (path: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => Promise<unknown>;

interface CalendarEconomyHelpers {
  hydrateCalendarEconomyFromCloud: (params: {
    isCancelled: () => boolean;
    expectedOwnerId: string;
    setEconomyState: (next: StageEconomyState) => void;
    requestApi?: RequestApi;
    loadState?: () => StageEconomyState;
    saveState?: (state: StageEconomyState, options?: SaveStoredEconomyOptions) => StageEconomyState | null;
    hasOwnedState?: () => boolean;
  }) => Promise<void>;
  claimCalendarAttendanceForMember: (params: {
    expectedOwnerId: string;
    todayStr: string;
    waitForHydration: Promise<unknown>;
    setEconomyState: (next: StageEconomyState) => void;
    showAttendanceToast: (reward: {
      dailyRewardI: number;
      streak7BonusI: number;
      streak30BonusI: number;
      totalAwardedI: number;
      newStreak: number;
    }) => void;
    lang: string;
    showToast?: (message: string) => void;
    requestApi?: RequestApi;
    loadState?: () => StageEconomyState;
    saveState?: (state: StageEconomyState, options?: SaveStoredEconomyOptions) => StageEconomyState | null;
  }) => Promise<void>;
}

function loadCalendarEconomyHelpers(): CalendarEconomyHelpers {
  const src = fs.readFileSync(CALENDAR_VIEW_PATH, 'utf8');
  const start = src.indexOf('async function hydrateCalendarEconomyFromCloud(');
  const end = src.indexOf('\nexport default function CalendarView(');
  assert.ok(start > -1 && end > start, 'CalendarView economy helpers must exist before CalendarView');
  const helperSource = src.slice(start, end);
  return vm.runInNewContext(
    `${helperSource}\n;({ hydrateCalendarEconomyFromCloud, claimCalendarAttendanceForMember });`,
    {
      apiFetch: async () => {
        throw new Error('Unexpected live apiFetch call in unit test');
      },
      loadStoredEconomyState,
      saveStoredEconomyState,
      hasOwnedStoredEconomyState,
      matchesExpectedDeviceOwner,
      mergeRemoteEconomyState,
      isOfflineEconomyResponse,
      shouldPushMergedEconomyToCloud,
      buildEconomyCloudPayload,
      createEconomyTxId,
      ATTENDANCE_DAILY_REWARD_I,
      triggerHaptic: () => {},
      tx,
    }
  ) as CalendarEconomyHelpers;
}

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    getRaw: (key: string) => (map.has(key) ? map.get(key)! : null),
  };
}

function withEconomyBrowserEnv(
  initial: Record<string, string>,
  fn: (ctx: { storage: ReturnType<typeof createMemoryStorage> }) => void | Promise<void>
): Promise<void> {
  const storage = createMemoryStorage(initial);
  const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevMember = getCurrentDeviceMemberId();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: storage,
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      localStorage: storage,
      dispatchEvent: () => true,
    },
  });
  const restore = () => {
    setCurrentDeviceMemberId(prevMember);
    if (prevLocalStorageDesc) {
      Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDesc);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
    if (prevWindowDesc) {
      Object.defineProperty(globalThis, 'window', prevWindowDesc);
    } else {
      delete (globalThis as { window?: unknown }).window;
    }
  };
  return Promise.resolve()
    .then(() => fn({ storage }))
    .finally(restore);
}

describe('CalendarView keeps attendance and store state bound to the current device member', () => {
  const helpers = loadCalendarEconomyHelpers();

  it('never pushes ownerless or other-member local economy values to the server on unsynced GET', async () => {
    const ownerlessRaw = JSON.stringify({
      ...createInitialEconomyState(),
      iBalance: 500,
      unlockedIds: [DEFAULT_STAGE_BACKGROUND_ID, 's_grand_paris_atelier'],
      ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 3, s_grand_paris_atelier: 1 },
      attendanceDates: ['2026-12-20'],
      version: 0,
    });

    await withEconomyBrowserEnv(
      {
        [DEVICE_OWNER_STORAGE_KEY]: '202',
        [DEVICE_LEGACY_ADOPTED_OWNER_STORAGE_KEY]: '202',
        [ECONOMY_STORAGE_KEY]: ownerlessRaw,
      },
      async ({ storage }) => {
        setCurrentDeviceMemberId('202');
        const requests: string[] = [];
        let reactState = createInitialEconomyState();

        await helpers.hydrateCalendarEconomyFromCloud({
          isCancelled: () => false,
          expectedOwnerId: '202',
          setEconomyState: (next) => {
            reactState = next;
          },
          requestApi: async (reqPath, init) => {
            requests.push(`${init?.method || 'GET'} ${reqPath}`);
            return {
              state: {
                iBalance: 0,
                attendanceDates: [],
                ownedBackgroundIds: [],
                ownedCounts: {},
                guaranteedPrisms: { B: 0, A: 0, S: 0 },
                freeDrawDate: null,
                version: 0,
                synced: false,
              },
            };
          },
        });

        assert.deepEqual(requests, ['GET /user/economy']);
        assert.equal(reactState.iBalance, 0);
        assert.equal(reactState.unlockedIds.includes('s_grand_paris_atelier'), false);
        assert.equal(storage.getRaw(ECONOMY_STORAGE_KEY), ownerlessRaw);
      }
    );

    const memberARaw = JSON.stringify({
      ...createInitialEconomyState(),
      ownerId: '101',
      iBalance: 450,
      unlockedIds: [DEFAULT_STAGE_BACKGROUND_ID, 's_grand_paris_atelier'],
      version: 3,
    });

    await withEconomyBrowserEnv(
      {
        [DEVICE_OWNER_STORAGE_KEY]: '202',
        [ECONOMY_STORAGE_KEY]: memberARaw,
      },
      async ({ storage }) => {
        setCurrentDeviceMemberId('202');
        const requests: string[] = [];
        let reactState = createInitialEconomyState();

        await helpers.hydrateCalendarEconomyFromCloud({
          isCancelled: () => false,
          expectedOwnerId: '202',
          setEconomyState: (next) => {
            reactState = next;
          },
          requestApi: async (reqPath, init) => {
            requests.push(`${init?.method || 'GET'} ${reqPath}`);
            return {
              state: {
                iBalance: 0,
                attendanceDates: [],
                ownedBackgroundIds: [],
                ownedCounts: {},
                guaranteedPrisms: { B: 0, A: 0, S: 0 },
                freeDrawDate: null,
                version: 0,
                synced: false,
              },
            };
          },
        });

        assert.deepEqual(requests, ['GET /user/economy']);
        assert.equal(reactState.iBalance, 0);
        assert.equal(storage.getRaw(ECONOMY_STORAGE_KEY), memberARaw);
      }
    );

    // Owned local state for member 202 still seeds once when the server is unsynced.
    await withEconomyBrowserEnv({ [DEVICE_OWNER_STORAGE_KEY]: '202' }, async () => {
      setCurrentDeviceMemberId('202');
      saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 35, version: 1 })
      );
      const requests: Array<{ method: string; path: string; body?: string }> = [];
      let reactState = createInitialEconomyState();

      await helpers.hydrateCalendarEconomyFromCloud({
        isCancelled: () => false,
        expectedOwnerId: '202',
        setEconomyState: (next) => {
          reactState = next;
        },
        requestApi: async (reqPath, init) => {
          const method = init?.method || 'GET';
          requests.push({ method, path: reqPath, body: init?.body });
          if (method === 'PUT') {
            return {
              state: {
                iBalance: 35,
                attendanceDates: [],
                ownedBackgroundIds: [DEFAULT_STAGE_BACKGROUND_ID],
                ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 1 },
                guaranteedPrisms: { B: 0, A: 0, S: 0 },
                freeDrawDate: null,
                version: 2,
                synced: true,
              },
            };
          }
          return {
            state: {
              iBalance: 0,
              attendanceDates: [],
              ownedBackgroundIds: [],
              ownedCounts: {},
              guaranteedPrisms: { B: 0, A: 0, S: 0 },
              freeDrawDate: null,
              version: 0,
              synced: false,
            },
          };
        },
      });

      assert.deepEqual(
        requests.map((r) => `${r.method} ${r.path}`),
        ['GET /user/economy', 'PUT /user/economy']
      );
      assert.equal(JSON.parse(requests[1].body || '{}').iBalance, 35);
      assert.equal(reactState.iBalance, 35);
      assert.equal(reactState.version, 2);
    });
  });

  it('drops late hydration GET and PUT answers after a same-tab or cross-tab member switch', async () => {
    await withEconomyBrowserEnv({ [DEVICE_OWNER_STORAGE_KEY]: '101' }, async ({ storage }) => {
      setCurrentDeviceMemberId('101');
      let resolveGet!: (val: unknown) => void;
      let setCalls = 0;
      const calls: string[] = [];

      const getPromise = helpers.hydrateCalendarEconomyFromCloud({
        isCancelled: () => false,
        expectedOwnerId: '101',
        setEconomyState: () => {
          setCalls += 1;
        },
        requestApi: (reqPath, init) => {
          calls.push(`${init?.method || 'GET'} ${reqPath}`);
          return new Promise((resolve) => {
            resolveGet = resolve;
          });
        },
      });

      setCurrentDeviceMemberId('202');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '202');
      saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 40, version: 2 })
      );
      const memberBKey = getEconomyStorageKeyForOwner('202');
      const memberBRaw = storage.getRaw(memberBKey);

      resolveGet({
        state: {
          iBalance: 999,
          attendanceDates: ['2026-12-26'],
          ownedBackgroundIds: [DEFAULT_STAGE_BACKGROUND_ID],
          ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 1 },
          guaranteedPrisms: { B: 0, A: 0, S: 0 },
          freeDrawDate: null,
          version: 9,
          synced: true,
        },
      });
      await getPromise;

      assert.deepEqual(calls, ['GET /user/economy']);
      assert.equal(setCalls, 0);
      assert.equal(storage.getRaw(memberBKey), memberBRaw);
    });

    await withEconomyBrowserEnv({ [DEVICE_OWNER_STORAGE_KEY]: '202' }, async ({ storage }) => {
      setCurrentDeviceMemberId('202');
      saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 30, version: 1 })
      );
      const member202Key = getEconomyStorageKeyForOwner('202');
      const member202Raw = storage.getRaw(member202Key);
      let resolvePut!: (val: unknown) => void;
      const seenBalances: number[] = [];

      const putPromise = helpers.hydrateCalendarEconomyFromCloud({
        isCancelled: () => false,
        expectedOwnerId: '202',
        setEconomyState: (next) => {
          seenBalances.push(next.iBalance);
        },
        requestApi: (_reqPath, init) => {
          if (init?.method === 'PUT') {
            return new Promise((resolve) => {
              resolvePut = resolve;
            });
          }
          return Promise.resolve({
            state: {
              iBalance: 0,
              attendanceDates: [],
              ownedBackgroundIds: [],
              ownedCounts: {},
              guaranteedPrisms: { B: 0, A: 0, S: 0 },
              freeDrawDate: null,
              version: 0,
              synced: false,
            },
          });
        },
      });

      // Wait until the PUT request has been dispatched, then simulate another tab signing in as 303.
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(typeof resolvePut, 'function');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '303');

      resolvePut({
        state: {
          iBalance: 777,
          attendanceDates: ['2026-12-26'],
          ownedBackgroundIds: [DEFAULT_STAGE_BACKGROUND_ID],
          ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 1 },
          guaranteedPrisms: { B: 0, A: 0, S: 0 },
          freeDrawDate: null,
          version: 8,
          synced: true,
        },
      });
      await putPromise;

      assert.deepEqual(seenBalances, [30]);
      assert.equal(storage.getRaw(member202Key), member202Raw);
    });
  });

  it('shows no reward text and updates nothing when member changes or save returns null during attendance claim', async () => {
    await withEconomyBrowserEnv({ [DEVICE_OWNER_STORAGE_KEY]: '101' }, async ({ storage }) => {
      setCurrentDeviceMemberId('101');
      saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 10, version: 1 })
      );
      let resolveTx!: (val: unknown) => void;
      let setCalls = 0;
      let rewardCalls = 0;
      const toasts: string[] = [];

      const claimPromise = helpers.claimCalendarAttendanceForMember({
        expectedOwnerId: '101',
        todayStr: '2026-12-26',
        waitForHydration: Promise.resolve(),
        setEconomyState: () => {
          setCalls += 1;
        },
        showAttendanceToast: () => {
          rewardCalls += 1;
        },
        lang: 'ko',
        showToast: (msg) => {
          toasts.push(msg);
        },
        requestApi: () =>
          new Promise((resolve) => {
            resolveTx = resolve;
          }),
      });

      await new Promise((resolve) => setTimeout(resolve, 0));
      setCurrentDeviceMemberId('202');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '202');
      saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 55, version: 4 })
      );
      const memberBKey = getEconomyStorageKeyForOwner('202');
      const memberBRaw = storage.getRaw(memberBKey);

      resolveTx({
        ok: true,
        totalAwardedI: 10,
        dailyRewardI: 10,
        newStreak: 1,
        state: {
          iBalance: 20,
          attendanceDates: ['2026-12-26'],
          ownedBackgroundIds: [DEFAULT_STAGE_BACKGROUND_ID],
          ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 1 },
          guaranteedPrisms: { B: 0, A: 0, S: 0 },
          freeDrawDate: null,
          version: 2,
          synced: true,
        },
      });
      await claimPromise;

      assert.equal(setCalls, 0);
      assert.equal(rewardCalls, 0);
      assert.equal(toasts.length, 0);
      assert.equal(storage.getRaw(memberBKey), memberBRaw);

      // Late 409 conflict after member switch also leaves member B and toasts untouched.
      setCurrentDeviceMemberId('101');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
      let rejectTx!: (err: unknown) => void;
      const conflictPromise = helpers.claimCalendarAttendanceForMember({
        expectedOwnerId: '101',
        todayStr: '2026-12-26',
        waitForHydration: Promise.resolve(),
        setEconomyState: () => {
          setCalls += 1;
        },
        showAttendanceToast: () => {
          rewardCalls += 1;
        },
        lang: 'ko',
        showToast: (msg) => {
          toasts.push(msg);
        },
        requestApi: () =>
          new Promise((_resolve, reject) => {
            rejectTx = reject;
          }),
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      setCurrentDeviceMemberId('202');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '202');
      rejectTx(
        Object.assign(new Error('conflict'), {
          status: 409,
          data: {
            state: {
              iBalance: 99,
              attendanceDates: ['2026-12-26'],
              ownedBackgroundIds: [DEFAULT_STAGE_BACKGROUND_ID],
              ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 1 },
              guaranteedPrisms: { B: 0, A: 0, S: 0 },
              freeDrawDate: null,
              version: 9,
              synced: true,
            },
          },
        })
      );
      await conflictPromise;

      assert.equal(setCalls, 0);
      assert.equal(rewardCalls, 0);
      assert.equal(toasts.length, 0);
      assert.equal(storage.getRaw(memberBKey), memberBRaw);
    });

    // When saveStoredEconomyState returns null, nothing is updated and no reward or error toast is shown.
    await withEconomyBrowserEnv({ [DEVICE_OWNER_STORAGE_KEY]: '101' }, async () => {
      setCurrentDeviceMemberId('101');
      const seenOwnerIds: Array<string | undefined> = [];
      let setCalls = 0;
      let rewardCalls = 0;
      const toasts: string[] = [];

      await helpers.claimCalendarAttendanceForMember({
        expectedOwnerId: '101',
        todayStr: '2026-12-26',
        waitForHydration: Promise.resolve(),
        setEconomyState: () => {
          setCalls += 1;
        },
        showAttendanceToast: () => {
          rewardCalls += 1;
        },
        lang: 'ko',
        showToast: (msg) => {
          toasts.push(msg);
        },
        saveState: (_state, options) => {
          seenOwnerIds.push(options?.expectedOwnerId);
          return null;
        },
        requestApi: async () => ({
          ok: true,
          totalAwardedI: 10,
          dailyRewardI: 10,
          newStreak: 1,
          state: {
            iBalance: 20,
            attendanceDates: ['2026-12-26'],
            ownedBackgroundIds: [DEFAULT_STAGE_BACKGROUND_ID],
            ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 1 },
            guaranteedPrisms: { B: 0, A: 0, S: 0 },
            freeDrawDate: null,
            version: 2,
            synced: true,
          },
        }),
      });

      assert.deepEqual(seenOwnerIds, ['101']);
      assert.equal(setCalls, 0);
      assert.equal(rewardCalls, 0);
      assert.equal(toasts.length, 0);
    });
  });

  it('ignores cached and queued economy answers on calendar startup read and seed write', async () => {
    const staleCached = {
      iBalance: 5,
      attendanceDates: [],
      ownedBackgroundIds: [DEFAULT_STAGE_BACKGROUND_ID],
      ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 1 },
      guaranteedPrisms: { B: 0, A: 0, S: 0 },
      freeDrawDate: null,
      version: 1,
      synced: true,
    };

    for (const answer of [
      { ok: true, _fromOfflineCache: true, state: staleCached },
      { ok: true, offlineQueued: true, state: staleCached },
      { ok: true, state: { ...staleCached, _fromOfflineCache: true } },
      { ok: true, state: { ...staleCached, offlineQueued: true } },
    ]) {
      await withEconomyBrowserEnv({ [DEVICE_OWNER_STORAGE_KEY]: '202' }, async ({ storage }) => {
        setCurrentDeviceMemberId('202');
        saveStoredEconomyState(
          normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 90, version: 4 })
        );
        const memberKey = getEconomyStorageKeyForOwner('202');
        const beforeRaw = storage.getRaw(memberKey);
        let setCalls = 0;

        await helpers.hydrateCalendarEconomyFromCloud({
          isCancelled: () => false,
          expectedOwnerId: '202',
          setEconomyState: () => {
            setCalls += 1;
          },
          requestApi: async () => answer,
        });

        assert.equal(setCalls, 0);
        assert.equal(storage.getRaw(memberKey), beforeRaw);
        assert.equal(loadStoredEconomyState().iBalance, 90);
      });
    }

    for (const putAnswer of [
      { ok: true, _fromOfflineCache: true, state: staleCached },
      { ok: true, offlineQueued: true, state: staleCached },
    ]) {
      await withEconomyBrowserEnv({ [DEVICE_OWNER_STORAGE_KEY]: '202' }, async ({ storage }) => {
        setCurrentDeviceMemberId('202');
        saveStoredEconomyState(
          normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 90, version: 1 })
        );
        const memberKey = getEconomyStorageKeyForOwner('202');
        const beforeRaw = storage.getRaw(memberKey);
        const seenBalances: number[] = [];

        await helpers.hydrateCalendarEconomyFromCloud({
          isCancelled: () => false,
          expectedOwnerId: '202',
          setEconomyState: (next) => {
            seenBalances.push(next.iBalance);
          },
          requestApi: async (_reqPath, init) =>
            init?.method === 'PUT'
              ? putAnswer
              : {
                  state: {
                    iBalance: 0,
                    attendanceDates: [],
                    ownedBackgroundIds: [],
                    ownedCounts: {},
                    guaranteedPrisms: { B: 0, A: 0, S: 0 },
                    freeDrawDate: null,
                    version: 0,
                    synced: false,
                  },
                },
        });

        assert.deepEqual(seenBalances, [90]);
        assert.equal(storage.getRaw(memberKey), beforeRaw);
      });
    }
  });

  it('only shows and saves an attendance reward when ok is true, state is present, and awarded amount is explicit', async () => {
    const serverState = {
      iBalance: 20,
      attendanceDates: ['2026-12-26'],
      ownedBackgroundIds: [DEFAULT_STAGE_BACKGROUND_ID],
      ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 1 },
      guaranteedPrisms: { B: 0, A: 0, S: 0 },
      freeDrawDate: null,
      version: 2,
      synced: true,
    };

    const unconfirmedAnswers: unknown[] = [
      {},
      { ok: true },
      { ok: true, state: serverState },
      { ok: true, state: serverState, totalAwardedI: '10' },
      { ok: true, state: serverState, totalAwardedI: 0 },
      { ok: false, state: serverState, totalAwardedI: 10 },
      { ok: true, _fromOfflineCache: true, state: serverState, totalAwardedI: 10 },
      { ok: true, offlineQueued: true, state: serverState, totalAwardedI: 10 },
    ];

    for (const lang of ['ko', 'en'] as const) {
      for (const answer of unconfirmedAnswers) {
        await withEconomyBrowserEnv({ [DEVICE_OWNER_STORAGE_KEY]: '101' }, async ({ storage }) => {
          setCurrentDeviceMemberId('101');
          saveStoredEconomyState(
            normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 10, version: 1 })
          );
          const memberKey = getEconomyStorageKeyForOwner('101');
          const beforeRaw = storage.getRaw(memberKey);
          let setCalls = 0;
          let rewardCalls = 0;
          const toasts: string[] = [];

          await helpers.claimCalendarAttendanceForMember({
            expectedOwnerId: '101',
            todayStr: '2026-12-26',
            waitForHydration: Promise.resolve(),
            setEconomyState: () => {
              setCalls += 1;
            },
            showAttendanceToast: () => {
              rewardCalls += 1;
            },
            lang,
            showToast: (msg) => {
              toasts.push(msg);
            },
            requestApi: async () => answer,
          });

          assert.equal(setCalls, 0);
          assert.equal(rewardCalls, 0);
          assert.equal(storage.getRaw(memberKey), beforeRaw);
          assert.deepEqual(toasts, [
            lang === 'ko'
              ? '보상을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.'
              : 'Could not confirm the reward. Please try again shortly.',
          ]);
        });
      }
    }

    // Valid confirmed reward still saves and shows the reward toast.
    await withEconomyBrowserEnv({ [DEVICE_OWNER_STORAGE_KEY]: '101' }, async () => {
      setCurrentDeviceMemberId('101');
      let savedBalance = -1;
      let awarded = -1;
      await helpers.claimCalendarAttendanceForMember({
        expectedOwnerId: '101',
        todayStr: '2026-12-26',
        waitForHydration: Promise.resolve(),
        setEconomyState: (next) => {
          savedBalance = next.iBalance;
        },
        showAttendanceToast: (reward) => {
          awarded = reward.totalAwardedI;
        },
        lang: 'ko',
        requestApi: async () => ({
          ok: true,
          alreadyClaimed: false,
          dailyRewardI: 10,
          streak7BonusI: 0,
          streak30BonusI: 0,
          totalAwardedI: 10,
          newStreak: 1,
          state: serverState,
        }),
      });
      assert.equal(savedBalance, 20);
      assert.equal(awarded, 10);
    });
  });

  it('wires member-change reload and expectedOwnerId guards in CalendarView.jsx', () => {
    const src = fs.readFileSync(CALENDAR_VIEW_PATH, 'utf8');
    assert.match(src, /hasOwnedStoredEconomyState/);
    assert.match(src, /isOfflineEconomyResponse/);
    assert.match(src, /getCurrentDeviceMemberId/);
    assert.match(src, /matchesExpectedDeviceOwner/);
    assert.match(src, /trackedMemberKey !== memberKey/);
    assert.match(src, /\}, \[isMemberAccount, user\?\.id\]\);/);
    assert.match(
      src,
      /const saved = saveStoredEconomyState\(res\.nextState, \{ expectedOwnerId \}\);\s*if \(!saved \|\| !matchesExpectedDeviceOwner\(expectedOwnerId\)\) return;/
    );
  });
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import {
  GUEST_DEVICE_OWNER_ID,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';
import {
  ApiError,
  apiFetch,
  setSampleDemoMode,
  setStoredToken,
} from '../../src/utils/api.ts';
import { localizeApiMessage, tx } from '../../src/utils/i18n.ts';
import {
  getQueuedMutationCount,
  purgeAllLocalUserData,
} from '../../src/utils/offlineSync.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function createMemoryStorage(): Storage {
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
}

interface NotifPrefsState {
  loaded: boolean;
  prefsKnown: boolean;
  saving: boolean;
  dailyWeatherEnabled: boolean;
  dailyWeatherHourKst: number;
  sleeperWeeklyEnabled: boolean;
  subscriptionCount: number;
  vapidPublicKey: string | null;
  dailyWeatherLive: boolean;
}

function createNotificationHarness(
  lang: 'ko' | 'en',
  initialPrefs: NotifPrefsState,
  apiFetchImpl: (reqPath: string, opts?: Record<string, unknown>) => Promise<Record<string, unknown>>
) {
  const src = readRepoFile('src/components/AccountSettingsSheet.jsx');
  const start = src.indexOf('const registerWebPushIfAvailable =');
  const end = src.indexOf(
    'useEffect(() => {\n    if (!canManageLinkedAccounts || isAdminUser)',
    start
  );
  assert.ok(start > 0 && end > start, 'Could not locate notification handlers');

  let state: NotifPrefsState = { ...initialPrefs };
  const capsules: string[] = [];
  const haptics: string[] = [];

  const mockWindow = {
    Notification: {
      permission: 'granted',
      requestPermission: async () => 'granted',
    },
    PushManager: function PushManager() {},
    atob: (input: string) => Buffer.from(input, 'base64').toString('binary'),
    setTimeout,
    clearTimeout,
  };
  const mockNavigator = {
    serviceWorker: {
      ready: Promise.resolve({
        pushManager: {
          getSubscription: async () => ({
            toJSON: () => ({
              endpoint: 'https://push.example/sub-01',
              keys: { p256dh: 'p256', auth: 'auth-secret' },
            }),
          }),
        },
      }),
    },
  };

  const fns = vm.runInNewContext(
    `${src.slice(start, end)}\n;({ registerWebPushIfAvailable, handleToggleNotification })`,
    {
      window: mockWindow,
      navigator: mockNavigator,
      Uint8Array,
      apiFetch: apiFetchImpl,
      notifPrefs: state,
      setNotifPrefs: (updater: NotifPrefsState | ((prev: NotifPrefsState) => NotifPrefsState)) => {
        state = typeof updater === 'function' ? updater(state) : updater;
      },
      triggerHaptic: (kind: string) => haptics.push(kind),
      emitStatusCapsule: (msg: string) => capsules.push(msg),
      tx,
      lang,
      localizeApiMessage,
    }
  ) as {
    registerWebPushIfAvailable: (vapidPublicKey: string) => Promise<boolean>;
    handleToggleNotification: (field: 'daily_weather' | 'sleeper_weekly') => Promise<void>;
  };

  return {
    ...fns,
    getState: () => state,
    capsules,
    haptics,
  };
}

describe('Wave 4 Native iOS/Android Packaging, Service Worker Push & Humanized Notification UI', () => {
  it('registers Web Push and notificationclick handlers in both public and site service workers', () => {
    for (const swPath of ['public/sw.js', 'site/public/sw.js']) {
      const src = readRepoFile(swPath);
      assert.match(src, /addEventListener\('push'/);
      assert.match(src, /addEventListener\('notificationclick'/);
      assert.match(src, /showNotification/);
      // Preserve strict API / IR / uploads bypass
      assert.match(src, /\/api/);
    }
  });

  it('configures AndroidManifest with POST_NOTIFICATIONS, App Links, and OAuth custom URI schemes', () => {
    const manifest = readRepoFile('android/app/src/main/AndroidManifest.xml');
    assert.match(manifest, /android\.permission\.POST_NOTIFICATIONS/);
    assert.match(manifest, /android:host="ainvtry\.com"/);
    assert.match(manifest, /android:pathPrefix="\/app"/);
    assert.match(manifest, /android:scheme="ainventory"/);
    assert.match(manifest, /android:scheme="com\.ainventory\.app"/);
  });

  it('configures iOS Capacitor project Info.plist permissions, URL schemes, and SwiftPM manifest', () => {
    const plist = readRepoFile('ios/App/App/Info.plist');
    assert.match(plist, /NSCameraUsageDescription/);
    assert.match(plist, /NSPhotoLibraryUsageDescription/);
    assert.match(plist, /NSLocationWhenInUseUsageDescription/);
    assert.match(plist, /CFBundleURLTypes/);
    assert.match(plist, /<string>ainventory<\/string>/);
    assert.match(plist, /<string>com\.ainventory\.app<\/string>/);

    const spmPath = path.join(REPO_ROOT, 'ios/App/CapApp-SPM/Package.swift');
    assert.equal(fs.existsSync(spmPath), true, 'Expected Capacitor 8 SwiftPM Package.swift in ios/');
  });

  it('wires nativeBridge @capacitor/browser OAuth helper and Apple Sign-In JS SDK cleanly', () => {
    const bridgeSrc = readRepoFile('src/utils/nativeBridge.ts');
    assert.match(bridgeSrc, /export async function isNativeCapacitorApp/);
    assert.match(bridgeSrc, /export async function openExternalOAuthUrl/);
    assert.match(bridgeSrc, /export async function initNativeDeepLinkListener/);
    assert.match(bridgeSrc, /@capacitor\/browser/);

    const loginSrc = readRepoFile('src/components/LoginView.jsx');
    assert.match(loginSrc, /openExternalOAuthUrl\(startUrl\)/);
    assert.match(
      loginSrc,
      /https:\/\/appleid\.cdn-apple\.com\/appleauth\/static\/jsapi\/appleid\/1\/en_US\/appleid\.auth\.js/
    );
    assert.match(loginSrc, /appleAuth\.signIn\(\)/);

    const appSrc = readRepoFile('src/App.jsx');
    assert.match(appSrc, /initNativeDeepLinkListener\(\)/);
  });

  it('renders AccountSettingsSheet notifications card with Humanized monochrome copy', () => {
    const src = readRepoFile('src/components/AccountSettingsSheet.jsx');
    assert.match(src, /data-account-notifications-card="true"/);
    assert.match(src, /data-notif-toggle=\{item\.field\}/);
    assert.match(src, /매일 아침 날씨 코디 알림 \(07:30\)/);
    assert.match(src, /잠자는 옷 주간 알림/);
    assert.ok(src.includes('(준비 중)'));
    assert.ok(src.includes('아직 보내지 않아요'));

    const overview = readRepoFile('site/public/overview/index.html');
    for (const stale of ['미착용 알림', 'idle-item (unworn) alerts', 'Alerts point out idle']) {
      assert.equal(overview.includes(stale), false, `Stale alert copy found in overview: ${stale}`);
    }

    // Humanizer UI gate: ensure newly added notification section contains zero forbidden copy
    const startIdx = src.indexOf('data-account-notifications-card="true"');
    const endIdx = src.indexOf('Light / Dark / System Appearance');
    assert.ok(startIdx > 0 && endIdx > startIdx);
    const notifSection = src.slice(startIdx, endIdx);
    for (const forbidden of ['누끼', '모달', '원천 차단', '파편화된', '혁신적', 'effortlessly', 'seamless', 'leverage']) {
      assert.equal(notifSection.includes(forbidden), false, `Forbidden copy found: ${forbidden}`);
    }
  });

  it('ships GitHub Actions workflows for iOS TestFlight and daily weather push reminders', () => {
    const iosWf = readRepoFile('.github/workflows/ios-testflight.yml');
    assert.match(iosWf, /macos-/);
    assert.match(iosWf, /cap sync ios/);

    const pushWf = readRepoFile('.github/workflows/daily-weather-push.yml');
    assert.match(pushWf, /workflow_dispatch:/);
    assert.doesNotMatch(pushWf, /^\s*schedule:/m);
    assert.doesNotMatch(pushWf, /30 22 \* \* \*/);
    assert.match(pushWf, /if: github\.event_name == 'workflow_dispatch'/);
    assert.match(pushWf, /AUDIENCE="owner"/);
    assert.doesNotMatch(pushWf, /AUDIENCE="all"/);
    assert.match(pushWf, /scripts\/send-daily-reminders\.mjs/);

    const schedulerScript = readRepoFile('scripts/setup-gcp-scheduler.sh');
    assert.match(schedulerScript, /"ainventory-daily-weather-push"/);
    assert.match(schedulerScript, /"30 7 \* \* \*"/);
    assert.match(schedulerScript, /--time-zone="Asia\/Seoul"/);
    assert.match(schedulerScript, /"\/api\/ops\/daily-reminders"/);
    assert.match(schedulerScript, /"120s"/);
  });

  it('never queues push subscription or notification preference writes offline or on 503', async () => {
    const prevFetch = globalThis.fetch;
    const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { sessionStorage: createMemoryStorage(), location: { hostname: '', search: '' } },
      configurable: true,
      writable: true,
    });

    try {
      await purgeAllLocalUserData();
      setCurrentDeviceMemberId(404);
      setSampleDemoMode(false);
      setStoredToken('tok_notif_noqueue_1234567890');

      let fetchCalls = 0;
      globalThis.fetch = (async () => {
        fetchCalls += 1;
        return new Response(JSON.stringify({ error: 'service unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: false },
        configurable: true,
        writable: true,
      });

      for (const req of [
        { path: '/notifications/push/subscribe', method: 'POST', body: { endpoint: 'https://push.example/1' } },
        { path: '/notifications/push/subscribe', method: 'DELETE', body: { endpoint: 'https://push.example/1' } },
        { path: '/notifications/prefs', method: 'PUT', body: { dailyWeatherEnabled: true } },
      ]) {
        await assert.rejects(
          () => apiFetch(req.path, { method: req.method, body: JSON.stringify(req.body) }),
          (err: unknown) => err instanceof ApiError && Boolean(err.isBackendUnavailable)
        );
      }
      assert.equal(fetchCalls, 0);
      assert.equal(await getQueuedMutationCount(), 0);

      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: true },
        configurable: true,
        writable: true,
      });

      for (const req of [
        { path: '/notifications/push/subscribe', method: 'POST', body: { endpoint: 'https://push.example/1' } },
        { path: '/notifications/prefs', method: 'PUT', body: { dailyWeatherEnabled: true } },
      ]) {
        await assert.rejects(
          () => apiFetch(req.path, { method: req.method, body: JSON.stringify(req.body) }),
          (err: unknown) =>
            err instanceof ApiError && err.status === 503 && Boolean(err.isBackendUnavailable)
        );
      }
      assert.equal(fetchCalls, 2);
      assert.equal(await getQueuedMutationCount(), 0);

      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ ok: true, prefs: { dailyWeatherEnabled: false } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      const prefs = await apiFetch<{ ok: boolean }>('/notifications/prefs');
      assert.equal(prefs.ok, true);
    } finally {
      await purgeAllLocalUserData();
      setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
      setStoredToken(null);
      setSampleDemoMode(false);
      globalThis.fetch = prevFetch;
      if (prevLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorage);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).localStorage;
      }
      if (prevWindow) {
        Object.defineProperty(globalThis, 'window', prevWindow);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).window;
      }
      if (prevNavigator) {
        Object.defineProperty(globalThis, 'navigator', prevNavigator);
      } else {
        delete (globalThis as unknown as Record<string, unknown>).navigator;
      }
    }
  });

  it('treats offlineQueued and backend-unavailable notification answers as not enabled and reverts the switch', async () => {
    const basePrefs: NotifPrefsState = {
      loaded: true,
      prefsKnown: true,
      saving: false,
      dailyWeatherEnabled: false,
      dailyWeatherHourKst: 7,
      sleeperWeeklyEnabled: false,
      subscriptionCount: 0,
      vapidPublicKey: 'AQAB',
      dailyWeatherLive: true,
    };

    let calls = 0;
    const notLive = createNotificationHarness('ko', { ...basePrefs, dailyWeatherLive: false }, async () => {
      calls += 1;
      return { ok: true, prefs: {} };
    });
    await notLive.handleToggleNotification('daily_weather');
    assert.equal(calls, 0, 'an alert that is not sent yet cannot be switched on');
    const wasOn = createNotificationHarness(
      'ko',
      { ...basePrefs, dailyWeatherLive: false, dailyWeatherEnabled: true },
      async () => {
        calls += 1;
        return { ok: true, prefs: { dailyWeatherEnabled: false } };
      }
    );
    await wasOn.handleToggleNotification('daily_weather');
    assert.equal(calls, 1);
    assert.equal(wasOn.getState().dailyWeatherEnabled, false);

    const queuedKo = createNotificationHarness('ko', basePrefs, async () => ({
      ok: true,
      offlineQueued: true,
    }));
    await queuedKo.handleToggleNotification('daily_weather');
    assert.equal(queuedKo.getState().dailyWeatherEnabled, false);
    assert.equal(queuedKo.getState().saving, false);
    assert.equal(queuedKo.getState().subscriptionCount, 0);
    assert.deepEqual(queuedKo.capsules, [
      '연결되면 다시 시도해 주세요. 알림이 아직 켜지지 않았어요.',
    ]);
    assert.deepEqual(queuedKo.haptics, ['selection', 'warning']);

    const offlineEn = createNotificationHarness('en', basePrefs, async () => {
      throw new ApiError('unavailable', { status: 0, isBackendUnavailable: true });
    });
    await offlineEn.handleToggleNotification('daily_weather');
    assert.equal(offlineEn.getState().dailyWeatherEnabled, false);
    assert.equal(offlineEn.getState().saving, false);
    assert.equal(offlineEn.getState().subscriptionCount, 0);
    assert.deepEqual(offlineEn.capsules, ['Try again when online. Alerts are not on yet.']);
    assert.deepEqual(offlineEn.haptics, ['selection', 'warning']);

    const disableQueuedKo = createNotificationHarness(
      'ko',
      { ...basePrefs, dailyWeatherEnabled: true, subscriptionCount: 1 },
      async () => ({ ok: true, offlineQueued: true })
    );
    await disableQueuedKo.handleToggleNotification('daily_weather');
    assert.equal(disableQueuedKo.getState().dailyWeatherEnabled, true);
    assert.equal(disableQueuedKo.getState().saving, false);
    assert.deepEqual(disableQueuedKo.capsules, [
      '연결되면 다시 시도해 주세요. 알림 설정이 아직 바뀌지 않았어요.',
    ]);

    const okKo = createNotificationHarness('ko', basePrefs, async (reqPath) =>
      reqPath === '/notifications/push/subscribe'
        ? { ok: true }
        : {
            ok: true,
            prefs: {
              dailyWeatherEnabled: true,
              sleeperWeeklyEnabled: false,
              subscriptionCount: 1,
            },
          }
    );
    await okKo.handleToggleNotification('daily_weather');
    assert.equal(okKo.getState().dailyWeatherEnabled, true);
    assert.equal(okKo.getState().saving, false);
    assert.equal(okKo.getState().subscriptionCount, 1);
    assert.deepEqual(okKo.capsules, ['알림 설정을 켰어요']);

    let sleeperEnableCalls = 0;
    const sleeperOffKo = createNotificationHarness('ko', basePrefs, async () => {
      sleeperEnableCalls += 1;
      return { ok: true };
    });
    await sleeperOffKo.handleToggleNotification('sleeper_weekly');
    assert.equal(sleeperEnableCalls, 0);
    assert.equal(sleeperOffKo.getState().sleeperWeeklyEnabled, false);

    const sleeperOnKo = createNotificationHarness(
      'ko',
      { ...basePrefs, sleeperWeeklyEnabled: true },
      async () => ({
        ok: true,
        prefs: {
          dailyWeatherEnabled: false,
          sleeperWeeklyEnabled: false,
          subscriptionCount: 0,
        },
      })
    );
    await sleeperOnKo.handleToggleNotification('sleeper_weekly');
    assert.equal(sleeperOnKo.getState().sleeperWeeklyEnabled, false);
    assert.equal(sleeperOnKo.getState().saving, false);
  });
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { createWorkerHandler, resetWorkerRateLimitsForTests } from '../../worker/index.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function readText(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function readPngDimensions(relPath: string): { width: number; height: number; bytes: number } {
  const fullPath = path.join(REPO_ROOT, relPath);
  assert.ok(fs.existsSync(fullPath), `Missing PNG asset: ${relPath}`);
  const buf = fs.readFileSync(fullPath);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(buf.subarray(0, 8).equals(sig), true, `${relPath} must have a valid PNG signature`);
  assert.equal(buf.toString('ascii', 12, 16), 'IHDR', `${relPath} must start with IHDR chunk`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bytes: buf.byteLength,
  };
}

function loadServiceWorkerSandbox(relPath: string) {
  const code = readText(relPath);
  const listeners = new Map<string, Array<(ev: Record<string, unknown>) => void>>();
  const cacheStore = new Map<string, Map<string, Response>>();

  const makeCache = (name: string) => {
    if (!cacheStore.has(name)) cacheStore.set(name, new Map());
    const bucket = cacheStore.get(name)!;
    return {
      async put(reqOrUrl: string | Request, res: Response) {
        const key = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
        const resolved = new URL(key, 'https://ainvtry.com').href;
        bucket.set(resolved, res.clone());
      },
      async match(reqOrUrl: string | Request, opts?: { ignoreSearch?: boolean }) {
        const key = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
        const target = new URL(key, 'https://ainvtry.com');
        if (bucket.has(target.href)) return bucket.get(target.href)!.clone();
        if (opts?.ignoreSearch) {
          const stripped = `${target.origin}${target.pathname}`;
          if (bucket.has(stripped)) return bucket.get(stripped)!.clone();
        }
        return undefined;
      },
    };
  };

  let fetchImpl: (req: Request | string) => Promise<Response> = async () =>
    new Response('<!doctype html><title>Live</title>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });

  const selfObj: Record<string, unknown> = {
    location: new URL('https://ainvtry.com/sw.js'),
    registration: { scope: 'https://ainvtry.com/' },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    addEventListener(type: string, fn: (ev: Record<string, unknown>) => void) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type)!.push(fn);
    },
  };

  const sandbox = {
    self: selfObj,
    URL,
    Response,
    Request,
    Headers,
    caches: {
      open: async (name: string) => makeCache(name),
      keys: async () => Array.from(cacheStore.keys()),
      delete: async (name: string) => cacheStore.delete(name),
    },
    fetch: (input: Request | string) => fetchImpl(input),
  };

  vm.runInNewContext(code, sandbox, { filename: relPath });

  return {
    setFetch(fn: (req: Request | string) => Promise<Response>) {
      fetchImpl = fn;
    },
    async dispatchFetch(
      url: string,
      options?: { mode?: string; method?: string }
    ): Promise<{ intercepted: boolean; response: Response | null }> {
      const state: { promise: Promise<Response> | null } = { promise: null };
      const req = {
        url,
        method: options?.method ?? 'GET',
        mode: options?.mode ?? 'navigate',
      };
      const event = {
        request: req,
        respondWith(promise: Promise<Response>) {
          state.promise = Promise.resolve(promise);
        },
      };
      for (const fn of listeners.get('fetch') ?? []) {
        fn(event);
      }
      if (!state.promise) return { intercepted: false, response: null };
      return { intercepted: true, response: await state.promise };
    },
  };
}

describe('P0 Frontend Stability, Privacy, PWA, CORS & Spec Hygiene', () => {
  it('mounts root AppErrorBoundary in App.jsx and main.tsx with humanized KO/EN recovery and direct /api/cbt/feedback crash reporting', () => {
    const boundarySrc = readText('src/components/AppErrorBoundary.tsx');
    const appSrc = readText('src/App.jsx');
    const mainSrc = readText('src/app/main.tsx');

    assert.match(boundarySrc, /localStorage\.getItem\('ainventory_lang_v1'\)/);
    assert.match(boundarySrc, /getAttribute\('data-theme'\)/);
    assert.match(boundarySrc, /잠시 화면을 불러오지 못했어요/);
    assert.match(boundarySrc, /Something went wrong loading this screen/);
    assert.match(boundarySrc, /다시 시도/);
    assert.match(boundarySrc, /이 오류 바로 제보하기/);
    assert.match(boundarySrc, /오류 내용을 전달했어요\. 빠르게 확인할게요\./);
    assert.match(boundarySrc, /\/cbt\/feedback/);
    assert.match(boundarySrc, /category:\s*'crash'/);
    assert.match(boundarySrc, /severity:\s*'p0_crash'/);

    assert.match(appSrc, /import AppErrorBoundary from '\.\/components\/AppErrorBoundary\.tsx';/);
    assert.match(appSrc, /return \(\s*<AppErrorBoundary>/);
    assert.match(appSrc, /<\/AppErrorBoundary>\s*\);/);
    assert.match(mainSrc, /<AppErrorBoundary>\s*<App \/>\s*<\/AppErrorBoundary>/);
  });

  it('fixes empty-closet StatsView bug by passing activeCloset from App.jsx and prioritizing it over sample fallback', () => {
    const appSrc = readText('src/App.jsx');
    const statsSrc = readText('src/components/StatsView.jsx');

    assert.match(appSrc, /<StatsView[\s\S]*?activeCloset=\{activeCloset\}/);
    assert.match(statsSrc, /export default function StatsView\(\{[\s\S]*?activeCloset,/);
    assert.match(
      statsSrc,
      /const closetOwner = activeCloset \|\| closetGarments\[0\]\?\.closet_owner \|\| 'sample';/
    );
  });

  it('guards production Apple Sign-In, adds inline Forgot Password flow, and fetches conditional CBT gate status in LoginView.jsx', () => {
    const loginSrc = readText('src/components/LoginView.jsx');

    // 1) Production Apple button guard
    assert.match(
      loginSrc,
      /const showAppleSignIn = !\(\s*import\.meta\.env\.PROD &&\s*!import\.meta\.env\.VITE_APPLE_CLIENT_ID &&\s*!serverAuthConfig\?\.appleClientId\s*\);/
    );
    assert.match(loginSrc, /\{showAppleSignIn && \(\s*<button\s+id=\{CARBON_DOM_CONTRACT\.appleSignInBtnId\}/);

    // 2) Inline Forgot Password flow
    assert.match(loginSrc, /비밀번호를 잊으셨나요\?/);
    assert.match(loginSrc, /Forgot password\?/);
    assert.match(loginSrc, /apiFetch\('\/auth\/password-reset\/request'/);
    assert.match(loginSrc, /apiFetch\('\/auth\/password-reset\/confirm'/);
    assert.match(loginSrc, /newPassword:\s*resetNewPassword/);

    // 3) Conditional CBT Invite Code via GET /api/cbt/gate-status
    assert.match(loginSrc, /apiFetch\('\/cbt\/gate-status'/);
    assert.match(loginSrc, /setCbtGateStatus\(\{ gateEnabled: false, required: false \}\)/);
    assert.match(loginSrc, /CBT 초대 코드/);
    assert.match(loginSrc, /CBT Invite Code/);
    assert.match(loginSrc, /inviteCode=\$\{encodeURIComponent\(trimmedInviteCode\)\}/);
    assert.match(loginSrc, /trimmedInviteCode \? \{ inviteCode: trimmedInviteCode \} : \{\}/);
  });

  it('strips room backgrounds on-device before calling /garments/vision-analyze in AddGarmentModal.jsx with safe fallback', () => {
    const modalSrc = readText('src/components/AddGarmentModal.jsx');

    const cutoutIdx = modalSrc.indexOf('await runOnDeviceMlCutout(frontPreview');
    const backCutoutIdx = modalSrc.indexOf('await runOnDeviceMlCutout(backPreview');
    const visionIdx = modalSrc.indexOf("apiFetch('/garments/vision-analyze'", cutoutIdx);

    assert.ok(cutoutIdx > 0, 'Expected front on-device cutout call');
    assert.ok(backCutoutIdx > cutoutIdx, 'Expected back on-device cutout call after front');
    assert.ok(
      visionIdx > backCutoutIdx,
      'Vision analysis upload must run after on-device cutout resolves so room backgrounds are stripped first'
    );

    assert.match(modalSrc, /const visionFrontImage = frontCutoutPreview \|\| frontPreview;/);
    assert.match(modalSrc, /const visionBackImage = backCutoutPreview \|\| backPreview;/);
    assert.match(modalSrc, /front_image:\s*visionFrontImage/);
    assert.match(modalSrc, /back_image:\s*visionBackImage/);
    assert.match(modalSrc, /const labelFrontImage = frontCutout\?\.cutoutDataUrl \|\| frontPreview \|\| null;/);
    assert.match(modalSrc, /front_image:\s*labelFrontImage/);
  });

  it('externalizes Google Maps mapId away from hardcoded DEMO_MAP_ID in StageStreetViewMapSheet and NearbyCareMapModal', () => {
    const svSrc = readText('src/components/StageStreetViewMapSheet.tsx');
    const careSrc = readText('src/components/NearbyCareMapModal.jsx');

    assert.ok(!svSrc.includes('DEMO_MAP_ID'), 'StageStreetViewMapSheet must not hardcode DEMO_MAP_ID');
    assert.ok(!careSrc.includes('DEMO_MAP_ID'), 'NearbyCareMapModal must not hardcode DEMO_MAP_ID');
    assert.match(svSrc, /import\.meta\.env\.VITE_GOOGLE_MAPS_MAP_ID/);
    assert.match(careSrc, /import\.meta\.env\.VITE_GOOGLE_MAPS_MAP_ID/);
  });

  it('allows Capacitor Android https://localhost CORS origin in worker/index.js while rejecting untrusted origins', async () => {
    resetWorkerRateLimitsForTests();
    const worker = createWorkerHandler(async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const preflightRes = await worker.fetch(
      new Request('https://ainvtry.com/api/garments', {
        method: 'OPTIONS',
        headers: { Origin: 'https://localhost' },
      }),
      {}
    );
    assert.equal(preflightRes.status, 204);
    assert.equal(preflightRes.headers.get('access-control-allow-origin'), 'https://localhost');

    const healthRes = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/health', {
        method: 'GET',
        headers: { Origin: 'https://localhost' },
      }),
      {}
    );
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('access-control-allow-origin'), 'https://localhost');

    const proxyRes = await worker.fetch(
      new Request('https://ainvtry.com/api/health', {
        method: 'GET',
        headers: { Origin: 'https://localhost' },
      }),
      {}
    );
    assert.equal(proxyRes.status, 200);
    assert.equal(proxyRes.headers.get('access-control-allow-origin'), 'https://localhost');

    const evilRes = await worker.fetch(
      new Request('https://ainvtry.com/api/newsletter/health', {
        method: 'GET',
        headers: { Origin: 'https://evil.example' },
      }),
      {}
    );
    assert.equal(evilRes.headers.get('access-control-allow-origin'), null);
  });

  it('ships valid 192/512/180 PNG PWA icons with a maskable pair, manifest entries, apple-touch-icon, safe SW registration, and /app offline shell caching', async () => {
    assert.deepEqual(
      {
        pub192: readPngDimensions('public/icons/iv-192.png'),
        pub512: readPngDimensions('public/icons/iv-512.png'),
        site192: readPngDimensions('site/public/icons/iv-192.png'),
        site512: readPngDimensions('site/public/icons/iv-512.png'),
        apple180: readPngDimensions('site/public/icons/iv-180.png'),
      },
      {
        pub192: { width: 192, height: 192, bytes: fs.statSync(path.join(REPO_ROOT, 'public/icons/iv-192.png')).size },
        pub512: { width: 512, height: 512, bytes: fs.statSync(path.join(REPO_ROOT, 'public/icons/iv-512.png')).size },
        site192: { width: 192, height: 192, bytes: fs.statSync(path.join(REPO_ROOT, 'site/public/icons/iv-192.png')).size },
        site512: { width: 512, height: 512, bytes: fs.statSync(path.join(REPO_ROOT, 'site/public/icons/iv-512.png')).size },
        apple180: { width: 180, height: 180, bytes: fs.statSync(path.join(REPO_ROOT, 'site/public/icons/iv-180.png')).size },
      }
    );

    const manifest = JSON.parse(readText('site/public/app-manifest.webmanifest')) as {
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };
    assert.ok(
      manifest.icons.some((i) => i.src === '/icons/iv-192.png' && i.sizes === '192x192' && i.type === 'image/png'),
      'Manifest must declare 192x192 PNG icon'
    );
    assert.ok(
      manifest.icons.some((i) => i.src === '/icons/iv-512.png' && i.sizes === '512x512' && i.type === 'image/png'),
      'Manifest must declare 512x512 PNG icon'
    );

    // Every icon that a manifest or a page names is a file, and a round crop cuts nothing off the maskable ones.
    for (const [file, folder] of [
      ['public/manifest.webmanifest', 'public'],
      ['site/public/app-manifest.webmanifest', 'site/public'],
    ]) {
      const icons = (JSON.parse(readText(file)) as { icons: Array<{ src: string; purpose: string }> }).icons;
      assert.deepEqual(icons.map((i) => i.purpose).sort(), ['any', 'any', 'maskable', 'maskable'], file);
      for (const icon of icons) {
        assert.equal(icon.src.includes('maskable'), icon.purpose === 'maskable', icon.src);
        assert.ok(fs.existsSync(path.join(REPO_ROOT, folder, icon.src.replace(/^\.?\//, ''))), icon.src);
      }
    }
    for (const page of ['site/index.html', 'site/app/index.html', 'site/public/overview/index.html', 'site/public/privacy/index.html', 'site/public/ceo/index.html', 'site/public/ir/index.html']) {
      const html = readText(page);
      assert.match(html, /\/icons\/tab-v\.svg/, page);
      assert.doesNotMatch(html, /["']\/icon\.svg|invtry-logo-dark\.png/, page);
    }
    assert.match(readText('site/public/icons/tab-v.svg'), /prefers-color-scheme:dark/);

    const appHtml = readText('site/app/index.html');
    assert.match(
      appHtml,
      /<link\s+rel="apple-touch-icon"[^>]*href="\/icons\/iv-180\.png"/
    );

    const mainSrc = readText('src/app/main.tsx');
    assert.match(mainSrc, /import\.meta\.env\.PROD/);
    assert.match(mainSrc, /'serviceWorker' in navigator/);
    assert.match(mainSrc, /register\('\/sw\.js'/);

    for (const swPath of ['site/public/sw.js', 'public/sw.js']) {
      const sw = loadServiceWorkerSandbox(swPath);

      // Online `/app` navigation caches the HTML shell
      sw.setFetch(async () =>
        new Response('<!doctype html><title>iNVTRY App Shell</title>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        })
      );
      const onlineApp = await sw.dispatchFetch('https://ainvtry.com/app/closet', { mode: 'navigate' });
      assert.equal(onlineApp.intercepted, true, `${swPath} should handle /app navigation`);
      assert.equal(onlineApp.response?.status, 200);

      // Online `/minigame/` navigation caches the minigame shell
      sw.setFetch(async () =>
        new Response('<!doctype html><title>APPLE 10 Minigame</title>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        })
      );
      const onlineMini = await sw.dispatchFetch('https://ainvtry.com/minigame/', { mode: 'navigate' });
      assert.equal(onlineMini.intercepted, true);
      assert.equal(onlineMini.response?.status, 200);

      // Offline `/app/stats` falls back to cached `/app` HTML shell
      sw.setFetch(async () => {
        throw new Error('offline');
      });
      const offlineApp = await sw.dispatchFetch('https://ainvtry.com/app/stats', { mode: 'navigate' });
      assert.equal(offlineApp.intercepted, true);
      assert.equal(offlineApp.response?.status, 200);
      assert.match(await offlineApp.response!.text(), /iNVTRY App Shell/);

      // Offline `/minigame/` still falls back to cached minigame shell
      const offlineMini = await sw.dispatchFetch('https://ainvtry.com/minigame/', { mode: 'navigate' });
      assert.equal(offlineMini.intercepted, true);
      assert.equal(offlineMini.response?.status, 200);
      assert.match(await offlineMini.response!.text(), /APPLE 10 Minigame/);

      // Excluded paths (`/api/*`, `/ir/*`, `/uploads/*`) must never be intercepted
      for (const excludedUrl of [
        'https://ainvtry.com/api/health',
        'https://ainvtry.com/ir/',
        'https://ainvtry.com/uploads/item.webp',
      ]) {
        const res = await sw.dispatchFetch(excludedUrl, { mode: 'cors' });
        assert.equal(res.intercepted, false, `${swPath} must bypass ${excludedUrl}`);
      }
    }
  });

  it('keeps architectureTechCatalog.ts aligned with shipped MVP capabilities', () => {
    const catalogSrc = readText('src/site/hud/architectureTechCatalog.ts');
    assert.ok(!catalogSrc.includes('Streaming 8-Cut Job'), 'Must not include legacy unshipped 8-cut streaming claim');
    assert.ok(
      catalogSrc.includes('Idle AI · 1-Tap Export') || catalogSrc.includes('Sleeper Detection'),
      'Must describe idle garment resale export or sleeper detection'
    );
    assert.ok(
      fs.existsSync(path.join(REPO_ROOT, 'src/components/ResaleListingKitModal.tsx')),
      '1-Tap Export must be backed by shipped ResaleListingKitModal.tsx'
    );
    assert.match(catalogSrc, /(?:Offline Mutation Queue|Idempotent Retry)/);
  });
});

it('allows map gestures and ignores late care shop results and errors', async () => {
  const src = readText('src/components/NearbyCareMapModal.jsx');
  assert.match(src, /defaultCenter=\{mapCenter\}/);
  assert.match(src, /panTo\(/);
  const pending: Array<{ resolve(value: unknown): void; reject(err: Error): void }> = [];
  const writes: unknown[] = [];
  const record = (value: unknown) => writes.push(value);
  const load = vm.runInNewContext(
    src.slice(src.indexOf('const loadShops ='), src.indexOf('useEffect(', src.indexOf('const loadShops ='))) + 'loadShops',
    {
      useCallback: (fn: unknown) => fn, requestSeqRef: { current: 0 }, lang: 'en',
      fetchNearbyCareShops: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
      setLoadingShops: record, setErrorMsg: record, setShops: record, setSelectedShopId: record,
      setRequestFailed: record, isSampleAccount: false, resolveNearbyCareErrorMessage: () => 'failed',
    }
  );
  const first = load({}, 'dry_clean');
  const second = load({}, 'laundry');
  const latest = load({}, 'repair');
  writes.length = 0;
  pending[0].reject(new Error('late'));
  await first;
  assert.deepEqual(writes, []);
  const shops = [{ placeId: 'latest' }];
  pending[2].resolve({ shops });
  await latest;
  pending[1].resolve({ shops: [] });
  await second;
  assert.deepEqual(writes, [shops, 'latest', false]);
});

it('requests silent permission checks for batch vision analysis', () => {
  const batch = readText('src/components/BatchGarmentUploadSheet.tsx');
  assert.match(batch, /'\/garments\/vision-analyze', \{\s*method: 'POST',\s*headers: \{\s*'X-Silent-Permission-Check': '1',\s*'X-Idempotency-Key': requestId,\s*\}/);
});

it('checks profile and outfit permissions before committing changes', () => {
  const avatar = readText('src/components/SkinToneAnalysisModal.jsx');
  const commitStart = avatar.indexOf('const commitAvatarStudioChanges');
  assert.ok(commitStart >= 0, 'Expected commitAvatarStudioChanges in SkinToneAnalysisModal.jsx');
  const commit = avatar.slice(commitStart);
  const bodyStart = commit.indexOf('{');
  const stopIdx = commit.indexOf('if (savingProfile');
  assert.ok(bodyStart >= 0 && stopIdx > bodyStart, 'Expected savingProfile guard in commitAvatarStudioChanges');
  for (const missing of ['btn:profile:edit', 'profile:write', null]) {
    const canProceed = vm.runInNewContext(
      '(function () {' + commit.slice(bodyStart + 1, stopIdx) + 'return true; })()',
      {
        isSignedAccount: true, user: {}, isSiteDemoUser: () => false,
        guardUserPermission: (_: unknown, key: string) => key !== missing,
      },
    );
    assert.equal(canProceed, missing ? undefined : true);
  }
  const studio = readText('src/components/OutfitStudioView.jsx');
  assert.match(studio, /const handleDeleteSavedOutfit = async .*?=> \{\s*if \(!guardUserPermission\(user, 'btn:outfits:save'\)\) return;/);
});

it('plans owned garments only, with permission and a local calendar date', async () => {
  const studio = readText('src/components/OutfitStudioView.jsx');
  const requests: { item_ids: number[]; worn_date: string }[] = [];
  let allowed = false;
  const log = vm.runInNewContext(
    studio.slice(studio.indexOf('const handleLogTomorrowCalendar'), studio.indexOf('const handleToggleEquip =')) + 'handleLogTomorrowCalendar',
    {
      user: {}, guardUserPermission: (_: unknown, key: string) => allowed && key === 'btn:calendar:log_wear',
      equippedItems: [{ id: 2 }, { id: 3, is_wishlist: true }, { id: -1 }, { id: 0 }],
      weather: {}, getKnownStudioTemps: () => ({ current: null, avg: null, min: null, max: null }), dayTarget: 'tomorrow', activeRecommendation: {}, lang: 'en', activeCloset: 'me',
      setLoggingTomorrow() {}, triggerHaptic() {}, onClosetUpdated: null, showToast: null,
      localizeOutfitTitle: () => 'Look', getLocalDateKey: () => 'local-day',
      localDateKey: 'local-day', setLocalDateKey() {}, resolveCalendarWeatherRecord: () => ({ weather_summary: '', temp_c: null }),
      apiFetch: (_: string, { body }: { body: string }) => requests.push(JSON.parse(body)),
    }
  );
  await log();
  assert.equal(requests.length, 0);
  allowed = true;
  await log();
  assert.deepEqual(requests[0].item_ids, [2]);
  assert.equal(requests[0].worn_date, 'local-day');
});

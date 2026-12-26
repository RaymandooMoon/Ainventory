/**
 * Ainvtry Offline-First App Shell & Minigame Service Worker (`site/public/sw.js`)
 * ---------------------------------------------------------------------------
 * - Provides Network-First `/app` SPA shell caching with offline HTML fallback.
 * - Preserves Chrome Dino / Edge Surf style offline play for `/minigame` (3D Apple Box).
 * - Uses Cache-First for immutable `/assets/*`, `/icons/*`, and manifest assets.
 * - Strictly bypasses `/api/*`, `/ir/*`, and `/uploads/*` to preserve security & freshness.
 */

const CACHE_NAME = 'ainvtry-offline-v6';
const APP_SHELL_CACHE_KEY = '/app';
const EXCLUDED_SEGMENTS = ['/api', '/ir', '/uploads'];
const BILINGUAL_OFFLINE_HTML =
  '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="background:#ffffff;color:#1d1d1f;font-family:-apple-system,BlinkMacSystemFont,system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px"><div style="max-width:360px;text-align:center"><h1 style="font-size:20px;margin:0 0 8px">연결되어 있지 않아요</h1><p style="font-size:14px;color:#58585d;margin:0 0 12px">인터넷 연결을 확인한 뒤 다시 시도해 주세요.</p><p style="font-size:13px;color:#636366;margin:0">You are offline. Check your connection and try again.</p></div></body></html>';

function isCacheableStaticResponse(res) {
  return Boolean(
    res &&
      res.status === 200 &&
      res.type !== 'opaque' &&
      res.type !== 'opaqueredirect'
  );
}

function isCacheableAssetResponse(res) {
  const contentType = (res?.headers?.get?.('content-type') || '').toLowerCase();
  return isCacheableStaticResponse(res) && !contentType.includes('text/html');
}

function hasContentHashInFilename(pathname) {
  if (!pathname.startsWith('/assets/') && !pathname.includes('/assets/')) return false;
  const fileName = pathname.slice(pathname.lastIndexOf('/') + 1);
  // Treat Vite/bundler asset hashes (8+ chars with a digit, excluding WxH dimensions) as immutable.
  return /[-.](?=[A-Za-z0-9_]*\d)(?!\d+x\d+\.)[A-Za-z0-9_]{8,}\.[A-Za-z0-9]+$/.test(fileName);
}

function isExcludedPath(pathname) {
  return EXCLUDED_SEGMENTS.some(
    (seg) => pathname === seg || pathname.startsWith(`${seg}/`)
  );
}

function isAppNavigationPath(pathname) {
  return (
    pathname === '/app' ||
    pathname === '/app/' ||
    pathname.startsWith('/app/')
  );
}

function isMinigameNavigationPath(pathname) {
  return (
    pathname === '/minigame' ||
    pathname === '/minigame/' ||
    pathname === '/minigame/index.html' ||
    /\/minigame(?:\/|\/index\.html)?$/i.test(pathname)
  );
}

function extractAssetUrlsFromHtml(htmlText, baseUrl) {
  const urls = new Set();
  const attrRe = /(?:src|href)=["']([^"']+)["']/gi;
  let match;
  while ((match = attrRe.exec(htmlText)) !== null) {
    const raw = match[1];
    if (!raw || raw.startsWith('data:') || raw.startsWith('mailto:') || raw.startsWith('#')) {
      continue;
    }
    try {
      const resolved = new URL(raw, baseUrl);
      if (resolved.origin !== self.location.origin) continue;
      if (isExcludedPath(resolved.pathname)) continue;
      if (/\.(?:js|mjs|css|svg|png|webp|woff2?)$/i.test(resolved.pathname)) {
        urls.add(resolved.href);
      }
    } catch {
      // Ignore malformed relative hrefs
    }
  }
  return Array.from(urls);
}

async function warmHtmlAndAssets(targetPath, aliasPaths = []) {
  try {
    const cache = await caches.open(CACHE_NAME);
    const targetUrl = new URL(targetPath, self.location.origin).href;
    const htmlRes = await fetch(targetUrl, {
      credentials: 'same-origin',
      cache: 'no-cache',
    });
    if (!isCacheableStaticResponse(htmlRes)) return;

    await cache.put(targetUrl, htmlRes.clone());
    for (const alias of aliasPaths) {
      const aliasUrl = new URL(alias, self.location.origin).href;
      await cache.put(aliasUrl, htmlRes.clone());
    }

    const htmlText = await htmlRes.text();
    const assetUrls = extractAssetUrlsFromHtml(htmlText, targetUrl);
    await Promise.allSettled(
      assetUrls.map(async (assetUrl) => {
        const res = await fetch(assetUrl, { credentials: 'same-origin' });
        if (isCacheableAssetResponse(res)) {
          await cache.put(assetUrl, res);
        }
      })
    );
  } catch {
    // Offline or transient failure during background pre-warm
  }
}

async function warmMinigameCache(minigamePath = '/minigame/') {
  const aliases = minigamePath.endsWith('/minigame/') ? [minigamePath.slice(0, -1)] : [];
  await warmHtmlAndAssets(minigamePath, aliases);
}

async function warmAppShellCache(appPath = APP_SHELL_CACHE_KEY) {
  await warmHtmlAndAssets(appPath, ['/app', '/app/']);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    warmMinigameCache('/minigame/').then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) =>
                (k.startsWith('ainvtry-minigame-') || k.startsWith('ainvtry-offline-')) &&
                k !== CACHE_NAME
            )
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (data && data.type === 'WARM_MINIGAME') {
    const path = typeof data.minigameUrl === 'string' ? data.minigameUrl : '/minigame/';
    event.waitUntil(warmMinigameCache(path));
  } else if (data && data.type === 'WARM_APP_SHELL') {
    const path = typeof data.appUrl === 'string' ? data.appUrl : APP_SHELL_CACHE_KEY;
    event.waitUntil(warmAppShellCache(path));
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (isExcludedPath(url.pathname)) return;

  // 1) Navigation requests: Network-first so online builds stay fresh; fall back to cached shell offline
  if (request.mode === 'navigate') {
    if (isAppNavigationPath(url.pathname)) {
      event.respondWith(
        fetch(request)
          .then((networkRes) => {
            if (networkRes.ok && networkRes.status === 200) {
              const shellCopy = networkRes.clone();
              const slashCopy = networkRes.clone();
              const appKeyUrl = new URL(APP_SHELL_CACHE_KEY, self.location.origin).href;
              const appSlashUrl = new URL('/app/', self.location.origin).href;
              void caches.open(CACHE_NAME)
                .then((cache) =>
                  Promise.all([cache.put(appKeyUrl, shellCopy), cache.put(appSlashUrl, slashCopy)])
                )
                .catch(() => {});
            }
            return networkRes;
          })
          .catch(async () => {
            const cache = await caches.open(CACHE_NAME);
            const appShellCached =
              (await cache.match(APP_SHELL_CACHE_KEY, { ignoreVary: true, ignoreSearch: true })) ||
              (await cache.match('/app/', { ignoreVary: true, ignoreSearch: true }));
            if (appShellCached) return appShellCached;
            return new Response(
              '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="background:#ffffff;color:#1d1d1f;font-family:-apple-system,BlinkMacSystemFont,system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px"><div style="max-width:340px;text-align:center"><h1 style="font-size:20px;margin:0 0 8px">오프라인 상태예요</h1><p style="font-size:14px;color:#58585d;margin:0">네트워크에 다시 연결한 뒤 화면을 새로고침해 주세요.</p></div></body></html>',
              { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
            );
          })
      );
      return;
    }

    event.respondWith(
      fetch(request)
        .then((networkRes) => {
          if (isCacheableStaticResponse(networkRes) && isMinigameNavigationPath(url.pathname)) {
            const copy = networkRes.clone();
            void caches.open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .catch(() => {});
          }
          return networkRes;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          if (isMinigameNavigationPath(url.pathname)) {
            const exact =
              (await cache.match(request, { ignoreVary: true, ignoreSearch: true })) ||
              (await cache.match(url.href, { ignoreVary: true, ignoreSearch: true }));
            if (exact) return exact;
            const minigameCached =
              (await cache.match('/minigame/', { ignoreVary: true, ignoreSearch: true })) ||
              (await cache.match('/minigame', { ignoreVary: true, ignoreSearch: true }));
            if (minigameCached) return minigameCached;
            return new Response(
              '<!doctype html><html><body style="background:#070510;color:#fff;font-family:system-ui;display:grid;place-items:center;min-height:100vh;margin:0"><div style="text-align:center"><h1>Offline</h1><p>Reconnect briefly to cache the 3D Apple Box minigame.</p></div></body></html>',
              { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
            );
          }
          if (url.pathname === '/' || url.pathname === '/login' || url.pathname === '/login/') {
            const appShellCached =
              (await cache.match(APP_SHELL_CACHE_KEY, { ignoreVary: true, ignoreSearch: true })) ||
              (await cache.match('/app/', { ignoreVary: true, ignoreSearch: true }));
            if (appShellCached) return appShellCached;
          } else {
            const exact =
              (await cache.match(request, { ignoreVary: true, ignoreSearch: true })) ||
              (await cache.match(url.href, { ignoreVary: true, ignoreSearch: true }));
            if (exact) return exact;
          }
          return new Response(BILINGUAL_OFFLINE_HTML, {
            status: 503,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        })
    );
    return;
  }

  // 2) Static assets (`/assets/*`, `/icons/*`, icons, manifests): Cache-first for hashed assets, SWR for the rest
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.includes('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.includes('/icons/') ||
    url.pathname.endsWith('/icon.svg') ||
    url.pathname.endsWith('.webmanifest')
  ) {
    const isHashedAsset = hasContentHashInFilename(url.pathname);
    const revalidate = async (cache) => {
      let networkRes;
      try {
        networkRes = await fetch(request);
      } catch {
        return null;
      }
      if (isCacheableAssetResponse(networkRes)) {
        try {
          await cache.put(url.href, networkRes.clone());
        } catch {
          // Keep returning the fetched response when cache storage fails.
        }
      }
      return networkRes;
    };
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached =
          (await cache.match(request, { ignoreVary: true })) ||
          (await cache.match(url.href, { ignoreVary: true }));
        if (cached) {
          if (!isHashedAsset) {
            event.waitUntil(revalidate(cache));
          }
          return cached;
        }
        const networkRes = await revalidate(cache);
        return networkRes || new Response('', { status: 504 });
      })
    );
  }
});

const PUSH_STATE_CACHE_NAME = 'ainvtry-push-state-v1';
const PUSH_SIGNED_OUT_CACHE_KEY = '/__ainvtry_push_signed_out__';
const PUSH_STATE_IDB_NAME = 'ainvtry_push_state_v1';
const PUSH_STATE_IDB_STORE = 'state';
const PUSH_STATE_IDB_KEY = 'signed_out';

async function readPushSignedOutFromCache() {
  if (typeof caches === 'undefined') return 'unavailable';
  try {
    const cache = await caches.open(PUSH_STATE_CACHE_NAME);
    const res = await cache.match(PUSH_SIGNED_OUT_CACHE_KEY);
    if (!res) return 'clear';
    try {
      const data = await res.json();
      return !data || data.signedOut !== false ? 'marked' : 'clear';
    } catch {
      return 'marked';
    }
  } catch {
    return 'error';
  }
}

function readPushSignedOutFromIdb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve('unavailable');
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(PUSH_STATE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PUSH_STATE_IDB_STORE)) {
          db.createObjectStore(PUSH_STATE_IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const done = (status) => {
          try {
            db.close();
          } catch {
            // ignore close error
          }
          resolve(status);
        };
        try {
          const tx = db.transaction(PUSH_STATE_IDB_STORE, 'readonly');
          const getReq = tx.objectStore(PUSH_STATE_IDB_STORE).get(PUSH_STATE_IDB_KEY);
          getReq.onsuccess = () => {
            const val = getReq.result;
            if (!val) {
              done('clear');
              return;
            }
            done(typeof val !== 'object' || val.signedOut !== false ? 'marked' : 'clear');
          };
          getReq.onerror = () => done('error');
          tx.onabort = () => done('error');
        } catch {
          done('error');
        }
      };
      req.onerror = () => resolve('error');
      req.onblocked = () => resolve('error');
    } catch {
      resolve('error');
    }
  });
}

async function isPushSignedOut() {
  const [cacheStatus, idbStatus] = await Promise.all([
    readPushSignedOutFromCache(),
    readPushSignedOutFromIdb(),
  ]);
  if (cacheStatus === 'marked' || idbStatus === 'marked') return true;
  if (cacheStatus === 'error' || idbStatus === 'error') return true;
  if (cacheStatus === 'unavailable' && idbStatus === 'unavailable') return true;
  return false;
}

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      if (await isPushSignedOut()) {
        // userVisibleOnly 환경에서는 내용 없는 중립 알림만 표시해 이전 회원 정보 노출을 막습니다.
        return self.registration.showNotification('iNVTRY', {
          body: '새 알림이 있어요. 로그인해서 확인해 주세요.',
          icon: '/icons/iv-192.png',
          badge: '/icons/badge-v-96.png',
          tag: 'ainventory-push-signed-out',
          data: { url: '/app/login' },
        });
      }
      let payload = {
        title: 'iNVTRY 오늘의 코디 알림',
        body: '오늘 날씨에 맞는 추천 코디를 확인해 보세요.',
        url: '/app#outfits',
        tag: 'ainventory-push',
      };
      try {
        if (event.data) {
          const parsed = event.data.json();
          if (parsed && typeof parsed === 'object') {
            payload = { ...payload, ...parsed };
          }
        }
      } catch {
        if (event.data) {
          payload.body = event.data.text();
        }
      }
      return self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: '/icons/iv-192.png',
        badge: '/icons/badge-v-96.png',
        tag: payload.tag || 'ainventory-push',
        data: { url: payload.url || '/app' },
      });
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = String(event.notification?.data?.url || '/app');
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client && client.url.includes('/app')) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

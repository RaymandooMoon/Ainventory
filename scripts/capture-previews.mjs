#!/usr/bin/env node
/**
 * Manual preview screenshot capture script for existing loopback app and site servers.
 * Starts no servers, blocks external HTTP/WebSocket hosts (except fixed Seoul weather mocks),
 * stops if either server redirects to another origin, and writes WebP outputs strictly into --out.
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const SEOUL_TIME_ZONE = 'Asia/Seoul';
const SEOUL_LAT = 37.5665;
const SEOUL_LON = 126.978;
const SCENE_SUNRISE = '07:30';
const SCENE_SUNSET = '17:15';
const SCENE_EVENING_TIME = '19:00';
// Past SNOW_SEASON_ALWAYS_UNTIL_MS (2027-01-02T00:00:00+09:00) so clear weather shows no snow.
const SITE_NO_SNOW_DAY = '2027-02-01';
const WEBP_QUALITY = 0.82;
const SHARP_WEBP_QUALITY = 82;
const DEFAULT_TIMEOUT_MS = 30_000;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

const LANGS = ['ko', 'en'];
const THEMES = ['dark', 'light'];

const CHROMIUM_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROMIUM_PATH || '',
  '/usr/bin/chromium',
  '/opt/google/chrome/chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
].filter(Boolean);

const SWIFTSHADER_WEBGL_ARGS = [
  // 브라우저가 이 컴퓨터 밖의 주소는 아예 찾지 못하게 해요. 바깥으로 넘기는 응답이 와도 요청이 나가지 않아요.
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost, EXCLUDE ::1',
  '--no-proxy-server',
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--ignore-certificate-errors',
  '--enable-webgl',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
];

const APP_HIDE_CSS = `
.cbt-cloud-widget-root,
[data-testid="cbt-cloud-fab"],
[data-testid="first-guide-bar"],
[data-weather-discover-hint],
.hig-status-capsule-wrap,
[data-studio-status-capsule="true"],
[data-vton-status-toast="true"],
[data-vton-first-look-pill="true"],
[data-vton-front-only-toast="true"],
[data-store-free-draw-bubble="true"] {
  display: none !important;
  visibility: hidden !important;
}
`;

const SITE_HIDE_CSS = `
.site-hero-motion-strip,
.site-stage-motion-banner {
  display: none !important;
  visibility: hidden !important;
}
`;

const FIRST_GUIDE_DISMISSED_MAP = JSON.stringify({
  sample: {
    version: 1,
    step: 'dismissed',
    selectedItemIds: [],
    lookConfirmedAt: null,
    result: null,
    updatedAt: null,
  },
});

const APP_TAB_PATHS = {
  outfits: '/',
  closet: '/closet',
  stats: '/stats',
  calendar: '/calendar',
};

const APP_SHOT_IDS = [
  'app-closet',
  'app-fitting-live',
  'app-weather',
  'app-stats',
  'app-calendar',
  'app-profile',
];

const CEO_SHOT_DEFS = [
  { id: 'p-clos', sourceId: 'app-closet', width: 640, height: 1142 },
  { id: 'p-fitt', sourceId: 'app-fitting-live', width: 640, height: 1142 },
];

const SITE_SHOT_DEFS = [
  { id: 'site-hero', width: 1280, height: 800, scale: 1 },
  { id: 'site-about-loop', width: 1280, height: 800, scale: 1 },
  { id: 'site-specs-pillars', width: 1280, height: 800, scale: 1 },
  { id: 'site-live-studio', width: 1440, height: 900, scale: 2 },
];

function buildCatalog() {
  const entries = [];
  for (const base of APP_SHOT_IDS) {
    for (const lang of LANGS) {
      for (const theme of THEMES) {
        const stem = `${base}-${lang}-${theme}`;
        entries.push({
          group: 'app',
          base,
          stem,
          filename: `${stem}.webp`,
          lang,
          theme,
          width: 860,
          height: 1712,
        });
      }
    }
  }
  for (const def of CEO_SHOT_DEFS) {
    for (const lang of LANGS) {
      for (const theme of THEMES) {
        const shortTheme = theme === 'dark' ? 'd' : 'l';
        const stem = `${def.id}-${lang}-${shortTheme}`;
        entries.push({
          group: 'ceo',
          base: def.id,
          sourceId: def.sourceId,
          stem,
          filename: `${stem}.webp`,
          lang,
          theme,
          width: def.width,
          height: def.height,
        });
      }
    }
  }
  for (const def of SITE_SHOT_DEFS) {
    for (const lang of LANGS) {
      for (const theme of THEMES) {
        const stem = `${def.id}-${lang}-${theme}`;
        entries.push({
          group: 'site',
          base: def.id,
          stem,
          filename: `${stem}.webp`,
          lang,
          theme,
          viewportWidth: def.width,
          viewportHeight: def.height,
          scale: def.scale,
          width: def.width * def.scale,
          height: def.height * def.scale,
        });
      }
    }
  }
  return entries;
}

const VALID_BASE_IDS = [
  ...APP_SHOT_IDS,
  ...CEO_SHOT_DEFS.map((d) => d.id),
  ...SITE_SHOT_DEFS.map((d) => d.id),
];

function usageText() {
  return [
    'Usage: node scripts/capture-previews.mjs --app <url> --site <url> --out <dir> [--only name,name]',
    `Valid base names: ${VALID_BASE_IDS.join(', ')}`,
    'Full stems without .webp (e.g. app-closet-ko-dark, p-clos-ko-d) are also accepted.',
  ].join('\n');
}

function parseHttpUrl(raw, flagName) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid URL for ${flagName}: ${raw}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${flagName} must use http or https: ${raw}`);
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`${flagName} must use a loopback address (127.0.0.1, localhost, or ::1): ${raw}`);
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return {
    origin: parsed.origin,
    baseUrl: `${parsed.origin}${cleanPath}`,
  };
}

function parseArgs(argv) {
  let appRaw = '';
  let siteRaw = '';
  let outRaw = '';
  let onlyRaw = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      process.stdout.write(`${usageText()}\n`);
      process.exit(0);
    }
    if (arg === '--app' || arg === '--site' || arg === '--out' || arg === '--only') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error(`Missing value for ${arg}\n${usageText()}`);
      }
      if (arg === '--app') appRaw = value;
      else if (arg === '--site') siteRaw = value;
      else if (arg === '--out') outRaw = value;
      else onlyRaw = value;
      i += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}\n${usageText()}`);
  }

  if (!outRaw) {
    throw new Error(`--out is required.\n${usageText()}`);
  }

  const catalog = buildCatalog();
  let selected = catalog;

  if (onlyRaw !== null) {
    const tokens = onlyRaw
      .split(',')
      .map((s) => s.trim().replace(/\.webp$/i, ''))
      .filter(Boolean);
    if (tokens.length === 0) {
      throw new Error(`--only requires at least one valid name.\n${usageText()}`);
    }
    const chosenSet = new Set();
    for (const token of tokens) {
      const matches = catalog.filter((entry) => entry.base === token || entry.stem === token);
      if (matches.length === 0) {
        throw new Error(`Unknown --only target "${token}".\n${usageText()}`);
      }
      for (const match of matches) chosenSet.add(match.stem);
    }
    selected = catalog.filter((entry) => chosenSet.has(entry.stem));
  }

  const needsApp = selected.some((e) => e.group === 'app' || e.group === 'ceo');
  const needsSite = selected.some((e) => e.group === 'site');

  if (needsApp && !appRaw) {
    throw new Error(`--app is required for the selected shots.\n${usageText()}`);
  }
  if (needsSite && !siteRaw) {
    throw new Error(`--site is required for the selected shots.\n${usageText()}`);
  }

  return {
    app: appRaw ? parseHttpUrl(appRaw, '--app') : null,
    site: siteRaw ? parseHttpUrl(siteRaw, '--site') : null,
    outDir: path.resolve(outRaw),
    selected,
    needsApp,
    needsSite,
  };
}

function formatSeoulDay(ms) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: SEOUL_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms));
}

function addCalendarDays(dayStr, offset) {
  const [year, month, day] = dayStr.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + offset));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function buildForecastPayload(anchorDay) {
  const days = [0, 1, 2].map((offset) => addCalendarDays(anchorDay, offset));
  return {
    latitude: SEOUL_LAT,
    longitude: SEOUL_LON,
    timezone: SEOUL_TIME_ZONE,
    current: {
      temperature_2m: 12,
      relative_humidity_2m: 60,
      weather_code: 1,
      wind_speed_10m: 8,
      cloud_cover: 30,
      visibility: 20000,
      is_day: 0,
      precipitation: 0,
      snowfall: 0,
      direct_radiation: 0,
      diffuse_radiation: 0,
    },
    daily: {
      time: days,
      sunrise: days.map((day) => `${day}T${SCENE_SUNRISE}`),
      sunset: days.map((day) => `${day}T${SCENE_SUNSET}`),
      weather_code: [1, 2, 0],
      temperature_2m_max: [15, 14, 15],
      temperature_2m_min: [6, 6, 5],
      precipitation_probability_max: [10, 10, 0],
      wind_speed_10m_max: [10, 10, 8],
      shortwave_radiation_sum: [10, 12, 14],
    },
  };
}

const AIR_QUALITY_PAYLOAD = {
  current: { pm10: 30, pm2_5: 12, dust: 5 },
};

function buildAppUrl(appBaseUrl, subPath) {
  const suffix = subPath === '/' ? '/' : subPath;
  if (!appBaseUrl.endsWith('/app') && suffix === '/') {
    return `${appBaseUrl}/?try=sample`;
  }
  return `${appBaseUrl}${suffix}?try=sample`;
}

function buildSiteUrl(siteBaseUrl, lang, theme) {
  const params = new URLSearchParams({
    lang,
    theme,
    visual: 'real',
  });
  return `${siteBaseUrl}/?${params.toString()}`;
}

function readWebpSize(buf) {
  if (buf.length < 16) {
    throw new Error('WebP buffer is too short.');
  }
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('Encoded output is not a valid RIFF/WEBP file.');
  }

  let offset = 12;
  while (offset + 8 <= buf.length) {
    const fourcc = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const dataStart = offset + 8;

    if (fourcc === 'VP8X' && chunkSize >= 10 && dataStart + 10 <= buf.length) {
      const width = 1 + (buf[dataStart + 4] | (buf[dataStart + 5] << 8) | (buf[dataStart + 6] << 16));
      const height = 1 + (buf[dataStart + 7] | (buf[dataStart + 8] << 8) | (buf[dataStart + 9] << 16));
      return { width, height };
    }
    if (fourcc === 'VP8L' && chunkSize >= 5 && dataStart + 5 <= buf.length && buf[dataStart] === 0x2f) {
      const bits = buf.readUInt32LE(dataStart + 1);
      const width = 1 + (bits & 0x3fff);
      const height = 1 + ((bits >>> 14) & 0x3fff);
      return { width, height };
    }
    if (
      fourcc === 'VP8 ' &&
      chunkSize >= 10 &&
      dataStart + 10 <= buf.length &&
      buf[dataStart + 3] === 0x9d &&
      buf[dataStart + 4] === 0x01 &&
      buf[dataStart + 5] === 0x2a
    ) {
      const width = buf.readUInt16LE(dataStart + 6) & 0x3fff;
      const height = buf.readUInt16LE(dataStart + 8) & 0x3fff;
      return { width, height };
    }

    offset = dataStart + chunkSize + (chunkSize & 1);
  }
  throw new Error('Could not find WebP dimensions header (VP8X/VP8L/VP8).');
}

async function loadSharp() {
  try {
    const mod = await import('sharp');
    return mod.default ?? mod;
  } catch {
    return null;
  }
}

async function createWebpEncoder(browser, sharpLib) {
  if (sharpLib) {
    return {
      mode: 'sharp',
      async encode(pngBuffer, crop = null) {
        let pipeline = sharpLib(pngBuffer);
        if (crop) {
          pipeline = pipeline
            .resize({ width: crop.width })
            .extract({ left: 0, top: 0, width: crop.width, height: crop.height });
        }
        return pipeline.webp({ quality: SHARP_WEBP_QUALITY }).toBuffer();
      },
      async metadata(webpBuffer) {
        const meta = await sharpLib(webpBuffer).metadata();
        if (meta.format !== 'webp' || !meta.width || !meta.height) {
          throw new Error(`Invalid WebP output metadata: ${JSON.stringify(meta)}`);
        }
        return { width: meta.width, height: meta.height };
      },
      async close() {},
    };
  }

  const encContext = await browser.newContext({ viewport: { width: 64, height: 64 } });
  const encPage = await encContext.newPage();
  await encPage.setContent('<!doctype html><html><body></body></html>');

  return {
    mode: 'canvas',
    async encode(pngBuffer, crop = null) {
      const dataUrl = `data:image/png;base64,${pngBuffer.toString('base64')}`;
      const base64Webp = await encPage.evaluate(
        async ({ src, cropSpec, quality }) => {
          const img = new Image();
          img.src = src;
          await img.decode();
          const outW = cropSpec ? cropSpec.width : img.naturalWidth;
          const outH = cropSpec ? cropSpec.height : img.naturalHeight;
          const canvas = document.createElement('canvas');
          canvas.width = outW;
          canvas.height = outH;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('2D canvas context unavailable.');
          if (cropSpec) {
            const srcCropH = Math.min(img.naturalHeight, cropSpec.height * (img.naturalWidth / cropSpec.width));
            ctx.drawImage(img, 0, 0, img.naturalWidth, srcCropH, 0, 0, outW, outH);
          } else {
            ctx.drawImage(img, 0, 0, outW, outH);
          }
          const blob = await new Promise((resolve, reject) => {
            canvas.toBlob(
              (result) => (result ? resolve(result) : reject(new Error('canvas.toBlob returned null.'))),
              'image/webp',
              quality
            );
          });
          if (blob.type !== 'image/webp') {
            throw new Error(`Browser encoded ${blob.type || 'unknown'} instead of image/webp.`);
          }
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let binary = '';
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
          }
          return btoa(binary);
        },
        { src: dataUrl, cropSpec: crop, quality: WEBP_QUALITY }
      );
      return Buffer.from(base64Webp, 'base64');
    },
    async metadata(webpBuffer) {
      return readWebpSize(webpBuffer);
    },
    async close() {
      await encContext.close();
    },
  };
}

function toAllowedWsOrigins(allowedOrigins) {
  const wsOrigins = new Set();
  for (const origin of allowedOrigins) {
    const parsed = new URL(origin);
    if (parsed.protocol === 'http:') {
      wsOrigins.add(`ws://${parsed.host}`);
    } else if (parsed.protocol === 'https:') {
      wsOrigins.add(`wss://${parsed.host}`);
    }
  }
  return wsOrigins;
}

function isAllowedWebSocketUrl(rawUrl, allowedWsOrigins) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    return false;
  }
  return allowedWsOrigins.has(parsed.origin);
}

function checkCrossOriginRedirect(response, allowedOrigins) {
  const status = response.status();
  if (status < 300 || status >= 400 || status === 304) {
    return null;
  }
  const location = response.headers().location?.trim();
  if (!location) {
    return null;
  }
  const responseUrl = response.url();
  let responseOrigin;
  try {
    responseOrigin = new URL(responseUrl).origin;
  } catch {
    return null;
  }
  if (!allowedOrigins.has(responseOrigin)) {
    return null;
  }
  let targetOrigin;
  try {
    targetOrigin = new URL(location, responseUrl).origin;
  } catch {
    return new Error(
      `Blocked redirect (${status}) from ${responseOrigin} with invalid Location header.`
    );
  }
  if (targetOrigin !== responseOrigin) {
    return new Error(
      `Blocked cross-origin redirect (${status}) from ${responseOrigin} to ${targetOrigin}.`
    );
  }
  return null;
}

function createRedirectGuard() {
  let error = null;
  const waiters = new Set();
  return {
    trigger(nextError) {
      if (error) return;
      error = nextError;
      for (const reject of waiters) {
        reject(error);
      }
      waiters.clear();
    },
    throwIfTriggered() {
      if (error) throw error;
    },
    run(workPromise) {
      if (error) {
        workPromise.catch(() => {});
        return Promise.reject(error);
      }
      return new Promise((resolve, reject) => {
        waiters.add(reject);
        workPromise.then(
          (value) => {
            waiters.delete(reject);
            if (error) reject(error);
            else resolve(value);
          },
          (err) => {
            waiters.delete(reject);
            reject(error ?? err);
          }
        );
      });
    },
  };
}

async function setupContext(browser, options) {
  const {
    kind,
    lang,
    theme,
    viewport,
    scale,
    allowedOrigins,
    anchorDay,
  } = options;

  const targetMs = Date.parse(`${anchorDay}T${SCENE_EVENING_TIME}:00+09:00`);
  const shiftMs = targetMs - Date.now();
  const forecastPayload = buildForecastPayload(anchorDay);
  const allowedWsOrigins = toAllowedWsOrigins(allowedOrigins);
  const redirectGuard = createRedirectGuard();

  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: scale,
    locale: lang === 'ko' ? 'ko-KR' : 'en-US',
    timezoneId: SEOUL_TIME_ZONE,
    geolocation: { latitude: SEOUL_LAT, longitude: SEOUL_LON },
    permissions: ['geolocation'],
    colorScheme: theme,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });

  context.on('response', (response) => {
    const redirectError = checkCrossOriginRedirect(response, allowedOrigins);
    if (redirectError) {
      redirectGuard.trigger(redirectError);
    }
  });

  await context.routeWebSocket(
    (wsUrl) => !isAllowedWebSocketUrl(String(wsUrl), allowedWsOrigins),
    (ws) => ws.close({ code: 1008, reason: 'Blocked external WebSocket' })
  );

  // Catch-all registered first so the Open-Meteo mocks registered below take precedence.
  await context.route('**/*', (route) => {
    const rawUrl = route.request().url();
    if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:') || rawUrl.startsWith('about:')) {
      return route.continue();
    }
    let reqOrigin;
    try {
      reqOrigin = new URL(rawUrl).origin;
    } catch {
      return route.abort('blockedbyclient');
    }
    if (allowedOrigins.has(reqOrigin)) {
      return route.continue();
    }
    return route.abort('blockedbyclient');
  });

  await context.route('https://api.open-meteo.com/v1/forecast*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(forecastPayload),
    })
  );

  await context.route('https://air-quality-api.open-meteo.com/v1/air-quality*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(AIR_QUALITY_PAYLOAD),
    })
  );

  await context.addInitScript(
    ({ shift, mode, nextLang, nextTheme, dayKey, guideJson }) => {
      const RealDate = Date;
      const shiftedNow = () => RealDate.now() + shift;
      window.Date = new Proxy(RealDate, {
        construct: (target, args, newTarget) =>
          Reflect.construct(target, args.length === 0 ? [shiftedNow()] : args, newTarget),
        apply: () => new RealDate(shiftedNow()).toString(),
        get: (target, key, receiver) =>
          key === 'now' ? shiftedNow : Reflect.get(target, key, receiver),
      });

      try {
        localStorage.setItem('ainventory_lang', nextLang);
        localStorage.setItem('ainventory_theme_pref', nextTheme);
        localStorage.setItem('ainventory_morning_auto_open', 'off');
        localStorage.setItem('ainventory_weather_island_hint_seen_v1', '1');
        if (mode === 'site') {
          localStorage.setItem('ainvtry_site_lang', nextLang);
          localStorage.setItem('invtry-site-theme', nextTheme);
          localStorage.setItem('ainvtry_site_visual', 'real');
          localStorage.setItem('invtry_snow_intro_day', dayKey);
        }
      } catch {
        // Ignore storage errors on opaque frames.
      }

      try {
        sessionStorage.setItem('ainventory_first_guide_sample_v1', guideJson);
      } catch {
        // Ignore storage errors on opaque frames.
      }
    },
    {
      shift: shiftMs,
      mode: kind,
      nextLang: lang,
      nextTheme: theme,
      dayKey: anchorDay,
      guideJson: FIRST_GUIDE_DISMISSED_MAP,
    }
  );

  return { context, redirectGuard };
}

async function settleFrames(target, extraMs = 250) {
  await target.evaluate(async (delayMs) => {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, extraMs);
}

async function waitForVisibleImagesAndCleanState(target, options = {}) {
  const { scopeSelector = null, minImages = 0, label = 'view' } = options;
  const timeout = DEFAULT_TIMEOUT_MS;

  await target.waitForFunction(
    ({ scopeSel, minImgCount }) => {
      const isVisible = (el) => {
        if (!el) return false;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') <= 0.01) {
          return false;
        }
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };

      const blockers = [
        '.hig-boot-screen',
        '.hig-spinner',
        '.hig-squircle-skeleton',
        '.hig-skeleton',
        '[data-vton-loading="true"]',
        '[data-calendar-range-loading="true"]',
        '.site-live-app-loader',
      ];
      for (const sel of blockers) {
        const nodes = document.querySelectorAll(sel);
        for (const node of nodes) {
          // 화면 아래쪽 카드는 스크롤해야 사진을 불러와서, 보이는 곳만 봐요.
          const box = node.getBoundingClientRect();
          if (box.top >= window.innerHeight || box.bottom <= 0) continue;
          if (isVisible(node)) return false;
        }
      }

      const forbiddenOverlays = [
        '[data-testid="first-guide-bar"]',
        '[data-testid="cbt-cloud-fab"]',
        '.hig-status-capsule-wrap',
        '[data-studio-status-capsule="true"]',
        '[data-vton-status-toast="true"]',
        '[data-vton-front-only-toast="true"]',
      ];
      for (const sel of forbiddenOverlays) {
        const nodes = document.querySelectorAll(sel);
        for (const node of nodes) {
          if (isVisible(node)) return false;
        }
      }

      const root = scopeSel ? document.querySelector(scopeSel) : document;
      if (!root) return false;

      const imgs = Array.from(root.querySelectorAll('img'));
      let visibleLoaded = 0;
      for (const img of imgs) {
        if (img.getAttribute('aria-hidden') === 'true') continue;
        if (!isVisible(img)) continue;
        const rect = img.getBoundingClientRect();
        const inViewport =
          rect.bottom > 0 &&
          rect.right > 0 &&
          rect.top < window.innerHeight &&
          rect.left < window.innerWidth;
        if (!inViewport) continue;
        if (!img.complete || img.naturalWidth === 0) return false;
        visibleLoaded += 1;
      }

      return visibleLoaded >= minImgCount;
    },
    { scopeSel: scopeSelector, minImgCount: minImages },
    { timeout }
  ).catch((err) => {
    throw new Error(`Timed out waiting for clean loaded images on ${label}: ${err.message}`);
  });
}

async function ensureSampleShell(page, targetTab) {
  const shell = page.locator('.hig-native-shell');
  const sampleBtn = page.locator('#enter-sample-demo-btn');

  await shell.or(sampleBtn).first().waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT_MS });
  if (await sampleBtn.isVisible().catch(() => false)) {
    await sampleBtn.click();
    await shell.waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT_MS });
  }

  const targetBtn = page.locator(`[data-nav-tab="${targetTab}"]`);
  await targetBtn.waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT_MS });
  const isActive = (await targetBtn.getAttribute('data-active')) === 'true';
  if (!isActive) {
    await targetBtn.click();
    await page.locator(`[data-nav-tab="${targetTab}"][data-active="true"]`).waitFor({
      state: 'visible',
      timeout: DEFAULT_TIMEOUT_MS,
    });
  }
}

async function waitForStudioModel(target, label) {
  const canvas = target.locator('#studio-25d-canvas');
  await canvas.waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT_MS });
  await target.waitForFunction(
    () => {
      const stage = document.querySelector('#studio-25d-canvas');
      if (!stage) return false;
      if (stage.getAttribute('data-vton-loading') === 'true') return false;
      const modelImg = stage.querySelector('[data-ai-vton-img="true"]');
      if (!modelImg) return false;
      const style = window.getComputedStyle(modelImg);
      if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') <= 0.01) {
        return false;
      }
      const rect = modelImg.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && modelImg.complete && modelImg.naturalWidth > 0;
    },
    null,
    { timeout: DEFAULT_TIMEOUT_MS }
  ).catch((err) => {
    throw new Error(`Timed out waiting for dressed model on ${label}: ${err.message}`);
  });
  await waitForVisibleImagesAndCleanState(target, {
    scopeSelector: '#studio-25d-canvas',
    minImages: 1,
    label,
  });
}

async function capturePngBuffer(page, expectedWidth, expectedHeight, label) {
  const buf = await page.screenshot({ type: 'png', animations: 'disabled' });
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') {
    throw new Error(`Screenshot for ${label} did not return a valid PNG.`);
  }
  const pngW = buf.readUInt32BE(16);
  const pngH = buf.readUInt32BE(20);
  if (pngW !== expectedWidth || pngH !== expectedHeight) {
    throw new Error(
      `Captured PNG size mismatch for ${label}: got ${pngW}x${pngH}, expected ${expectedWidth}x${expectedHeight}.`
    );
  }
  return buf;
}

async function writeVerifiedWebp(
  outDir,
  filename,
  pngBuffer,
  encoder,
  expectedWidth,
  expectedHeight,
  crop = null,
  redirectGuard = null
) {
  if (path.basename(filename) !== filename) {
    throw new Error(`Refusing unsafe output filename: ${filename}`);
  }
  const webp = await encoder.encode(pngBuffer, crop);
  const { width, height } = await encoder.metadata(webp);
  if (width !== expectedWidth || height !== expectedHeight) {
    throw new Error(
      `WebP size mismatch for ${filename}: got ${width}x${height}, expected ${expectedWidth}x${expectedHeight}.`
    );
  }
  redirectGuard?.throwIfTriggered();
  const outPath = path.join(outDir, filename);
  fs.writeFileSync(outPath, webp);
  const kb = (webp.length / 1024).toFixed(1);
  process.stdout.write(`${filename}  ${kb} KB  ${width}x${height}\n`);
}

async function waitForSite3dStage(page, label) {
  const canvas = page.locator('.site-marble-stage canvas');
  await canvas.waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT_MS }).catch(() => {
    throw new Error(`3D WebGL canvas did not mount for ${label}.`);
  });
  await page.waitForFunction(
    () => {
      const stage = document.querySelector('.site-marble-stage');
      if (!stage || stage.classList.contains('is-webgl-fallback')) return false;
      const cv = stage.querySelector('canvas');
      if (!cv) return false;
      const rect = cv.getBoundingClientRect();
      return rect.width > 100 && rect.height > 100;
    },
    null,
    { timeout: DEFAULT_TIMEOUT_MS }
  ).catch((err) => {
    throw new Error(`3D stage stayed in fallback mode for ${label}: ${err.message}`);
  });
  await settleFrames(page, 450);
}

async function assertNoSnow(page, label) {
  const hasSnow = await page.evaluate(() => {
    const candidates = document.querySelectorAll('.site-snow-layer, [data-snow-layer], canvas[data-snow="true"]');
    for (const el of candidates) {
      const style = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      if (style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0) {
        return true;
      }
    }
    return false;
  });
  if (hasSnow) {
    throw new Error(`Snow layer was visible on ${label}.`);
  }
}

async function captureAppPair({ browser, appBaseUrl, allowedOrigins, outDir, encoder, lang, theme, wantedEntries, anchorDay }) {
  const neededAppWrites = new Set(wantedEntries.filter((e) => e.group === 'app').map((e) => e.base));
  const neededCeoEntries = wantedEntries.filter((e) => e.group === 'ceo');
  const needCloset = neededAppWrites.has('app-closet') || neededCeoEntries.some((e) => e.sourceId === 'app-closet');
  const needStudio = neededAppWrites.has('app-fitting-live') || neededAppWrites.has('app-weather') || neededCeoEntries.some((e) => e.sourceId === 'app-fitting-live');
  const needStats = neededAppWrites.has('app-stats') || neededAppWrites.has('app-profile');
  const needCalendar = neededAppWrites.has('app-calendar');

  if (!needCloset && !needStudio && !needStats && !needCalendar) return;

  const { context, redirectGuard } = await setupContext(browser, {
    kind: 'app',
    lang,
    theme,
    viewport: { width: 430, height: 856 },
    scale: 2,
    allowedOrigins,
    anchorDay,
  });

  try {
    await redirectGuard.run((async () => {
      const page = await context.newPage();
      page.setDefaultTimeout(DEFAULT_TIMEOUT_MS);

      const openAppRoute = async (tab) => {
        await page.goto(buildAppUrl(appBaseUrl, APP_TAB_PATHS[tab]), { waitUntil: 'domcontentloaded' });
        await page.addStyleTag({ content: APP_HIDE_CSS });
        await ensureSampleShell(page, tab);
        await page.addStyleTag({ content: APP_HIDE_CSS });
      };

      if (needCloset) {
        await openAppRoute('closet');
        await page.locator('#wardrobe-squircle-grid .hig-wardrobe-card').first().waitFor({
          state: 'visible',
          timeout: DEFAULT_TIMEOUT_MS,
        });
        await page.waitForFunction(
          () => {
            const countEl = document.querySelector('#wardrobe-item-count');
            return Boolean(countEl && /[1-9]\d*/.test(countEl.textContent || ''));
          },
          null,
          { timeout: DEFAULT_TIMEOUT_MS }
        );
        await waitForVisibleImagesAndCleanState(page, {
          scopeSelector: '#wardrobe-squircle-grid',
          minImages: 1,
          label: `app-closet-${lang}-${theme}`,
        });
        await settleFrames(page, 250);
        const closetPng = await capturePngBuffer(page, 860, 1712, `app-closet-${lang}-${theme}`);
        if (neededAppWrites.has('app-closet')) {
          await writeVerifiedWebp(outDir, `app-closet-${lang}-${theme}.webp`, closetPng, encoder, 860, 1712, null, redirectGuard);
        }
        for (const ceo of neededCeoEntries.filter((e) => e.sourceId === 'app-closet')) {
          await writeVerifiedWebp(
            outDir,
            ceo.filename,
            closetPng,
            encoder,
            ceo.width,
            ceo.height,
            {
              width: ceo.width,
              height: ceo.height,
            },
            redirectGuard
          );
        }
      }

      if (needStudio) {
        await openAppRoute('outfits');
        await waitForStudioModel(page, `app-fitting-live-${lang}-${theme}`);
        await settleFrames(page, 300);

        const needFittingPng = neededAppWrites.has('app-fitting-live') || neededCeoEntries.some((e) => e.sourceId === 'app-fitting-live');
        if (needFittingPng) {
          const fittingPng = await capturePngBuffer(page, 860, 1712, `app-fitting-live-${lang}-${theme}`);
          if (neededAppWrites.has('app-fitting-live')) {
            await writeVerifiedWebp(outDir, `app-fitting-live-${lang}-${theme}.webp`, fittingPng, encoder, 860, 1712, null, redirectGuard);
          }
          for (const ceo of neededCeoEntries.filter((e) => e.sourceId === 'app-fitting-live')) {
            await writeVerifiedWebp(
              outDir,
              ceo.filename,
              fittingPng,
              encoder,
              ceo.width,
              ceo.height,
              {
                width: ceo.width,
                height: ceo.height,
              },
              redirectGuard
            );
          }
        }

        if (neededAppWrites.has('app-weather')) {
          await page.locator('[data-atelier-weather-capsule="true"]').click();
          await page.locator('#weather-recommend-panel[data-weather-island-expanded="true"]').waitFor({
            state: 'visible',
            timeout: DEFAULT_TIMEOUT_MS,
          });
          await waitForVisibleImagesAndCleanState(page, {
            scopeSelector: '#weather-recommend-panel',
            minImages: 0,
            label: `app-weather-${lang}-${theme}`,
          });
          await settleFrames(page, 350);
          const weatherPng = await capturePngBuffer(page, 860, 1712, `app-weather-${lang}-${theme}`);
          await writeVerifiedWebp(outDir, `app-weather-${lang}-${theme}.webp`, weatherPng, encoder, 860, 1712, null, redirectGuard);
        }
      }

      if (needCalendar) {
        await openAppRoute('calendar');
        await page.locator('[data-calendar-date]').first().waitFor({
          state: 'visible',
          timeout: DEFAULT_TIMEOUT_MS,
        });
        await waitForVisibleImagesAndCleanState(page, {
          minImages: 0,
          label: `app-calendar-${lang}-${theme}`,
        });
        await settleFrames(page, 250);
        const calendarPng = await capturePngBuffer(page, 860, 1712, `app-calendar-${lang}-${theme}`);
        await writeVerifiedWebp(outDir, `app-calendar-${lang}-${theme}.webp`, calendarPng, encoder, 860, 1712, null, redirectGuard);
      }

      if (needStats) {
        await openAppRoute('stats');
        await page.locator('[data-stats-mindful-bento="true"]').waitFor({
          state: 'visible',
          timeout: DEFAULT_TIMEOUT_MS,
        });
        await page.waitForFunction(
          () => {
            const card = document.querySelector('[data-stats-utilization-card="true"]');
            if (!card || card.getAttribute('aria-busy') === 'true') return false;
            const pct = card.querySelector('.stats-mini-ring-pct');
            return Boolean(pct && /\d+%/.test(pct.textContent || ''));
          },
          null,
          { timeout: DEFAULT_TIMEOUT_MS }
        );
        await waitForVisibleImagesAndCleanState(page, {
          minImages: 0,
          label: `app-stats-${lang}-${theme}`,
        });
        await settleFrames(page, 250);

        if (neededAppWrites.has('app-stats')) {
          const statsPng = await capturePngBuffer(page, 860, 1712, `app-stats-${lang}-${theme}`);
          await writeVerifiedWebp(outDir, `app-stats-${lang}-${theme}.webp`, statsPng, encoder, 860, 1712, null, redirectGuard);
        }

        if (neededAppWrites.has('app-profile')) {
          await page.locator('#open-profile-studio-btn').click();
          await page.locator('#profile-studio-sheet').waitFor({
            state: 'visible',
            timeout: DEFAULT_TIMEOUT_MS,
          });
          await waitForVisibleImagesAndCleanState(page, {
            scopeSelector: '#profile-studio-sheet',
            minImages: 0,
            label: `app-profile-${lang}-${theme}`,
          });
          await settleFrames(page, 350);
          const profilePng = await capturePngBuffer(page, 860, 1712, `app-profile-${lang}-${theme}`);
          await writeVerifiedWebp(outDir, `app-profile-${lang}-${theme}.webp`, profilePng, encoder, 860, 1712, null, redirectGuard);
        }
      }
    })());
  } finally {
    await context.close();
  }
}

async function captureSiteEntry({ browser, siteBaseUrl, allowedOrigins, outDir, encoder, entry }) {
  const { context, redirectGuard } = await setupContext(browser, {
    kind: 'site',
    lang: entry.lang,
    theme: entry.theme,
    viewport: { width: entry.viewportWidth, height: entry.viewportHeight },
    scale: entry.scale,
    allowedOrigins,
    anchorDay: SITE_NO_SNOW_DAY,
  });

  try {
    await redirectGuard.run((async () => {
      const page = await context.newPage();
      page.setDefaultTimeout(DEFAULT_TIMEOUT_MS);

      await page.goto(buildSiteUrl(siteBaseUrl, entry.lang, entry.theme), { waitUntil: 'domcontentloaded' });
      await page.addStyleTag({ content: `${SITE_HIDE_CSS}\n${APP_HIDE_CSS}` });
      await page.locator('[data-stage-pill="studio"]').waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT_MS });
      await assertNoSnow(page, entry.stem);

      if (entry.base === 'site-hero') {
        await page.locator('.site-landing-title').waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT_MS });
        await waitForVisibleImagesAndCleanState(page, {
          minImages: 1,
          label: entry.stem,
        });
        await settleFrames(page, 300);
        await assertNoSnow(page, entry.stem);
      } else if (entry.base === 'site-about-loop') {
        await page.locator('[data-stage-pill="about"]').click();
        await page.locator('.site-hud-panel[data-stage="about"]').waitFor({
          state: 'visible',
          timeout: DEFAULT_TIMEOUT_MS,
        });
        // About defaults to the team tab; switch to the business model tab alongside the 3D loop.
        await page.locator('#hud-about-tab-founder').click();
        await page.locator('#hud-about-tab-founder[aria-selected="true"]').waitFor({
          state: 'visible',
          timeout: DEFAULT_TIMEOUT_MS,
        });
        await waitForSite3dStage(page, entry.stem);
        await waitForVisibleImagesAndCleanState(page, {
          minImages: 0,
          label: entry.stem,
        });
        await assertNoSnow(page, entry.stem);
      } else if (entry.base === 'site-specs-pillars') {
        await page.locator('[data-stage-pill="architecture"]').click();
        await page.locator('.site-hud-panel[data-stage="architecture"]').waitFor({
          state: 'visible',
          timeout: DEFAULT_TIMEOUT_MS,
        });
        // The 6 ascending pillars sit under architecture -> metrics (kpi mode).
        await page.locator('#hud-arch-tab-metrics').click();
        await page.locator('#hud-arch-tab-metrics[aria-selected="true"]').waitFor({
          state: 'visible',
          timeout: DEFAULT_TIMEOUT_MS,
        });
        await waitForSite3dStage(page, entry.stem);
        await waitForVisibleImagesAndCleanState(page, {
          minImages: 0,
          label: entry.stem,
        });
        await assertNoSnow(page, entry.stem);
      } else if (entry.base === 'site-live-studio') {
        await page.locator('[data-stage-pill="studio"]').click();
        await page.locator('.site-live-app-stage[data-hidden="false"]').waitFor({
          state: 'visible',
          timeout: DEFAULT_TIMEOUT_MS,
        });
        await page.locator('.site-live-app-iframe.is-ready').waitFor({
          state: 'visible',
          timeout: DEFAULT_TIMEOUT_MS,
        });
        await page.waitForFunction(
          () => {
            const loader = document.querySelector('.site-live-app-loader');
            if (!loader) return true;
            const style = window.getComputedStyle(loader);
            return style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') <= 0.01;
          },
          null,
          { timeout: DEFAULT_TIMEOUT_MS }
        );
        const iframeEl = await page.locator('.site-live-app-iframe').elementHandle({ timeout: DEFAULT_TIMEOUT_MS });
        const frame = await iframeEl?.contentFrame();
        if (!frame) {
          throw new Error(`Could not attach to studio iframe for ${entry.stem}.`);
        }
        await frame.addStyleTag({ content: APP_HIDE_CSS });
        await waitForStudioModel(frame, entry.stem);
        await settleFrames(frame, 300);
        await settleFrames(page, 200);
        await assertNoSnow(page, entry.stem);
      } else {
        throw new Error(`Unhandled site shot: ${entry.base}`);
      }

      const pngBuf = await capturePngBuffer(page, entry.width, entry.height, entry.stem);
      await writeVerifiedWebp(outDir, entry.filename, pngBuf, encoder, entry.width, entry.height, null, redirectGuard);
    })());
  } finally {
    await context.close();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const allowedOrigins = new Set();
  if (args.app) allowedOrigins.add(args.app.origin);
  if (args.site) allowedOrigins.add(args.site.origin);

  fs.mkdirSync(args.outDir, { recursive: true });

  const sharpLib = await loadSharp();
  const executablePath = CHROMIUM_CANDIDATES.find((candidate) => fs.existsSync(candidate));
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: SWIFTSHADER_WEBGL_ARGS,
  });

  try {
    const encoder = await createWebpEncoder(browser, sharpLib);
    try {
      const appAnchorDay = formatSeoulDay(Date.now());
      for (const lang of LANGS) {
        for (const theme of THEMES) {
          const pairEntries = args.selected.filter(
            (e) => (e.group === 'app' || e.group === 'ceo') && e.lang === lang && e.theme === theme
          );
          if (pairEntries.length > 0) {
            await captureAppPair({
              browser,
              appBaseUrl: args.app.baseUrl,
              allowedOrigins,
              outDir: args.outDir,
              encoder,
              lang,
              theme,
              wantedEntries: pairEntries,
              anchorDay: appAnchorDay,
            });
          }
        }
      }

      const siteEntries = args.selected.filter((e) => e.group === 'site');
      for (const entry of siteEntries) {
        await captureSiteEntry({
          browser,
          siteBaseUrl: args.site.baseUrl,
          allowedOrigins,
          outDir: args.outDir,
          encoder,
          entry,
        });
      }
    } finally {
      await encoder.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`capture-previews failed: ${message}\n`);
  process.exit(1);
});

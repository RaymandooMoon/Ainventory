import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { grantAiConsentForE2e } from './liveAuth.ts';
import { openMeteoDays } from './openMeteoMock.ts';
import { sceneHasDaylight } from './sceneClock.ts';

export type FirstScreenStateKey = 'first-run' | 'finished' | 'sample';
export type FirstScreenWeatherKey = 'cold' | 'snow' | 'sleet' | 'rain' | 'clear';
export type FirstScreenLang = 'ko' | 'en';
export type FirstScreenTheme = 'dark' | 'light';

export interface FirstScreenWeatherFixture {
  readonly key: FirstScreenWeatherKey;
  readonly weatherCode: number;
  readonly temp: number;
  readonly tempMin: number;
  readonly tempMax: number;
  readonly precip: number;
  readonly precipProb: number;
  readonly cloudCover: number;
  readonly directRadiation: number;
  readonly windSpeed: number;
  readonly humidity: number;
  readonly conditionKo: string;
  readonly isRainy: boolean;
  readonly isRaining: boolean;
  readonly isSnowy: boolean;
  readonly isWindy: boolean;
}

export const WEATHER_FIXTURES: Readonly<Record<FirstScreenWeatherKey, FirstScreenWeatherFixture>> = {
  cold: {
    key: 'cold',
    weatherCode: 0,
    temp: -8,
    tempMin: -11,
    tempMax: -4,
    precip: 0,
    precipProb: 0,
    cloudCover: 10,
    directRadiation: 350,
    windSpeed: 10,
    humidity: 40,
    conditionKo: '쾌청함',
    isRainy: false,
    isRaining: false,
    isSnowy: false,
    isWindy: false,
  },
  snow: {
    key: 'snow',
    weatherCode: 75,
    temp: -2,
    tempMin: -5,
    tempMax: 0,
    precip: 2.0,
    precipProb: 85,
    cloudCover: 92,
    directRadiation: 15,
    windSpeed: 10,
    humidity: 80,
    conditionKo: '눈 예보',
    isRainy: false,
    isRaining: false,
    isSnowy: true,
    isWindy: false,
  },
  sleet: {
    key: 'sleet',
    weatherCode: 67,
    temp: 1,
    tempMin: -1,
    tempMax: 3,
    precip: 1.5,
    precipProb: 85,
    cloudCover: 95,
    directRadiation: 10,
    windSpeed: 12,
    humidity: 86,
    conditionKo: '진눈깨비',
    isRainy: true,
    isRaining: true,
    isSnowy: true,
    isWindy: false,
  },
  rain: {
    key: 'rain',
    weatherCode: 63,
    temp: 12,
    tempMin: 9,
    tempMax: 15,
    precip: 2.4,
    precipProb: 85,
    cloudCover: 95,
    directRadiation: 12,
    windSpeed: 12,
    humidity: 86,
    conditionKo: '비 예보',
    isRainy: true,
    isRaining: true,
    isSnowy: false,
    isWindy: false,
  },
  clear: {
    key: 'clear',
    weatherCode: 0,
    temp: 18,
    tempMin: 12,
    tempMax: 21,
    precip: 0,
    precipProb: 0,
    cloudCover: 5,
    directRadiation: 500,
    windSpeed: 5,
    humidity: 45,
    conditionKo: '쾌청함',
    isRainy: false,
    isRaining: false,
    isSnowy: false,
    isWindy: false,
  },
};

const CLEAN_AIR_QUALITY = { pm10: 25, pm2_5: 10, dust: 5, grade: 'good' } as const;
export const ICY_SURFACES = ['snow', 'blizzard_coldwave', 'sleet_freezing', 'frost_morning'] as const;
export const ICY_RIMS = ['snow-drift', 'sleet-mix', 'ice-glaze', 'frost-rime'] as const;
export const ICY_VEILS = ['frost-veins', 'sleet-frost'] as const;
export const ICY_PARTICLES = ['snowflakes', 'sleet-mix', 'ice-diamonds'] as const;
const ICY_PRESETS = ['snow', 'coldwave', 'sleet'] as const;

export function buildOpenMeteoFixturePayload(fixture: FirstScreenWeatherFixture) {
  return {
    latitude: 37.5665,
    longitude: 126.978,
    timezone: 'Asia/Seoul',
    current: {
      temperature_2m: fixture.temp,
      relative_humidity_2m: fixture.humidity,
      weather_code: fixture.weatherCode,
      wind_speed_10m: fixture.windSpeed,
      cloud_cover: fixture.cloudCover,
      visibility: 12000,
      is_day: sceneHasDaylight() ? 1 : 0,
      precipitation: fixture.precip,
      snowfall: fixture.isSnowy ? fixture.precip : 0,
      direct_radiation: fixture.directRadiation,
      diffuse_radiation: 35,
    },
    daily: {
      ...openMeteoDays(),
      weather_code: [fixture.weatherCode, 1, 0],
      temperature_2m_max: [fixture.tempMax, fixture.tempMax + 1, fixture.tempMax + 2],
      temperature_2m_min: [fixture.tempMin, fixture.tempMin + 1, fixture.tempMin + 2],
      precipitation_probability_max: [fixture.precipProb, 10, 0],
      wind_speed_10m_max: [fixture.windSpeed, 10, 8],
      shortwave_radiation_sum: [10, 12, 14],
    },
  };
}

export function buildApiRecommendationsPayload(
  fixture: FirstScreenWeatherFixture,
  state: FirstScreenStateKey
) {
  const days = openMeteoDays();
  return {
    weather: {
      cityKey: 'seoul',
      cityName: '서울',
      latitude: 37.5665,
      longitude: 126.978,
      date: days.time[0],
      timezone: 'Asia/Seoul',
      dayTarget: 'today',
      scenarioKey: 'live',
      source: 'open-meteo',
      condition: fixture.conditionKo,
      weatherCode: fixture.weatherCode,
      currentWeatherCode: fixture.weatherCode,
      tempMin: fixture.tempMin,
      tempMax: fixture.tempMax,
      avgTemp: Math.round(fixture.tempMin * 0.45 + fixture.tempMax * 0.55),
      tempC: fixture.temp,
      currentTemp: fixture.temp,
      diurnalSwing: fixture.tempMax - fixture.tempMin,
      precipProb: fixture.precipProb,
      windSpeed: fixture.windSpeed,
      currentWindSpeed: fixture.windSpeed,
      humidity: fixture.humidity,
      sunrise: days.sunrise[0],
      sunset: days.sunset[0],
      cloudCover: fixture.cloudCover,
      visibilityM: 12000,
      directRadiation: fixture.directRadiation,
      diffuseRadiation: 35,
      currentPrecipitation: fixture.precip,
      isDay: sceneHasDaylight(),
      airQuality: CLEAN_AIR_QUALITY,
      isRainy: fixture.isRainy,
      isRaining: fixture.isRaining,
      isSnowy: fixture.isSnowy,
      isWindy: fixture.isWindy,
      isSimulated: false,
      fallbackUsed: false,
      weatherUnavailable: false,
      recommendedMotion: fixture.isRainy || fixture.isSnowy ? 'umbrella' : 'idle',
    },
    isClosetEmpty: state === 'first-run',
    isSampleDemo: state === 'sample',
    isPremiumAccess: state === 'sample',
    recommendations: [],
  };
}

function readArgFlag(name: string): string {
  const eqPrefix = `${name}=`;
  for (let i = 0; i < process.argv.length; i += 1) {
    const arg = process.argv[i];
    if (arg.startsWith(eqPrefix)) return arg.slice(eqPrefix.length);
    if (arg === name && i + 1 < process.argv.length) return process.argv[i + 1];
  }
  return '';
}

function getMemberTokenCachePath(): string {
  const runId = process.env.GITHUB_RUN_ID;
  const key = runId
    ? `${runId}-${process.env.GITHUB_RUN_ATTEMPT || '1'}-${readArgFlag('--shard') || 'all'}-${readArgFlag('--project') || 'default'}`
    : `local-${process.ppid}`;
  const safeKey = key.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(os.tmpdir(), `ainventory-fs-e2e-members-${safeKey}.json`);
}

function readCachedMembers(
  cachePath: string
): Partial<Record<'first-run' | 'finished', { token: string; userId: number }>> {
  try {
    if (!fs.existsSync(cachePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Partial<Record<'first-run' | 'finished', { token: string; userId: number }>>)
      : {};
  } catch {
    return {};
  }
}

function writeCachedMembers(
  cachePath: string,
  entries: Partial<Record<'first-run' | 'finished', { token: string; userId: number }>>
): void {
  const tmpPath = `${cachePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(entries), 'utf8');
    fs.renameSync(tmpPath, cachePath);
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup errors
    }
  }
}

export async function createRealMemberForFirstScreen(
  request: APIRequestContext,
  mode: 'first-run' | 'finished'
): Promise<{ token: string; userId: number }> {
  const cachePath = getMemberTokenCachePath();
  const cachedEntries = readCachedMembers(cachePath);
  const existing = cachedEntries[mode];
  if (existing && existing.token && Number.isFinite(existing.userId)) {
    const meRes = await request.get('/api/auth/me', {
      headers: { Authorization: `Bearer ${existing.token}` },
    });
    if (meRes.ok()) {
      return existing;
    }
  }

  const email = `first-screen-${mode}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const otpRes = await request.post('/api/auth/send-verification', { data: { email } });
  expect(otpRes.ok(), `send-verification failed (${otpRes.status()})`).toBeTruthy();
  const otpBody = (await otpRes.json()) as { devPreviewCode?: string; code?: string };
  const code = String(otpBody.devPreviewCode || otpBody.code || '');
  expect(code.length, 'Missing dev OTP code').toBeGreaterThanOrEqual(4);

  const regRes = await request.post('/api/auth/register-email', {
    data: {
      email,
      code,
      password: 'Password123!',
      displayName: mode === 'first-run' ? 'FirstRunE2E' : 'FinishedE2E',
      gender: 'female',
    },
  });
  expect(regRes.ok(), `register-email failed (${regRes.status()})`).toBeTruthy();
  const regBody = (await regRes.json()) as { token: string; user: { id: number } };
  const authHeaders = { Authorization: `Bearer ${regBody.token}` };

  if (mode === 'first-run') {
    const deferRes = await request.patch('/api/auth/onboarding', {
      headers: authHeaders,
      data: { status: 'deferred' },
    });
    expect(deferRes.ok(), `onboarding defer failed (${deferRes.status()})`).toBeTruthy();
  } else {
    const seedRes = await request.post('/api/auth/onboarding/starter-capsule', {
      headers: authHeaders,
      data: { gender: 'female', personalColor: 'winter_cool', style: 'minimal_daily' },
    });
    expect(seedRes.ok(), `starter-capsule failed (${seedRes.status()})`).toBeTruthy();

    const completeRes = await request.post('/api/auth/onboarding/complete', {
      headers: authHeaders,
      data: {
        stepsPatch: {
          photo_capture: 'manual',
          identity_body: true,
          closet_seed: 'capsule',
          first_tryon: true,
        },
      },
    });
    expect(completeRes.ok(), `onboarding complete failed (${completeRes.status()})`).toBeTruthy();
  }

  await grantAiConsentForE2e(request, regBody.token);
  const created = { token: regBody.token, userId: Number(regBody.user.id) };
  writeCachedMembers(cachePath, { ...readCachedMembers(cachePath), [mode]: created });
  return created;
}

export interface WeatherMockController {
  setFixture(nextKey: FirstScreenWeatherKey): void;
}

export async function installWeatherMocks(
  page: Page,
  state: FirstScreenStateKey,
  initialFixture: FirstScreenWeatherKey
): Promise<WeatherMockController> {
  let activeKey: FirstScreenWeatherKey = initialFixture;

  await page.route('https://api.open-meteo.com/v1/forecast*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildOpenMeteoFixturePayload(WEATHER_FIXTURES[activeKey])),
    });
  });

  await page.route('https://air-quality-api.open-meteo.com/v1/air-quality*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ current: { pm10: 25, pm2_5: 10, dust: 5 } }),
    });
  });

  await page.route('**/api/weather/recommendations*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildApiRecommendationsPayload(WEATHER_FIXTURES[activeKey], state)),
    });
  });

  return {
    setFixture(nextKey: FirstScreenWeatherKey) {
      activeKey = nextKey;
    },
  };
}

export async function installSessionInitScript(
  page: Page,
  options: {
    state: FirstScreenStateKey;
    token?: string;
    initialLang: FirstScreenLang;
    initialTheme: FirstScreenTheme;
    seedLegacyCloudCenter?: boolean;
    preserveWeatherCache?: boolean;
  }
): Promise<void> {
  await page.addInitScript(
    ({ state, token, initialLang, initialTheme, seedLegacyCloudCenter, preserveWeatherCache }) => {
      if (state === 'sample') {
        window.localStorage.removeItem('ainventory_auth_token');
        window.localStorage.setItem('ainventory_sample_demo_mode', '1');
      } else if (token) {
        window.localStorage.setItem('ainventory_auth_token', token);
        window.localStorage.setItem('ainventory_sample_demo_mode', '0');
      }
      window.localStorage.setItem('ainventory_morning_auto_open', 'off');
      if (!preserveWeatherCache) {
        window.localStorage.removeItem('ainventory_live_weather_surface_v1');
      }
      window.localStorage.removeItem('ainventory_weather_glass_disabled_v1');
      if (!window.sessionStorage.getItem('__e2e_keep_cloud_v2')) {
        window.localStorage.removeItem('ainventory_cbt_cloud_pos_v2');
      }

      if (seedLegacyCloudCenter && !window.sessionStorage.getItem('__e2e_legacy_seeded')) {
        window.sessionStorage.setItem('__e2e_legacy_seeded', '1');
        window.localStorage.setItem(
          'ainventory_cbt_cloud_pos_v1',
          JSON.stringify({ xRatio: 0.5, yRatio: 0.5 })
        );
      }

      const langOverride = window.sessionStorage.getItem('__e2e_lang');
      window.localStorage.setItem(
        'ainventory_lang',
        langOverride === 'ko' || langOverride === 'en' ? langOverride : initialLang
      );
      const themeOverride = window.sessionStorage.getItem('__e2e_theme');
      window.localStorage.setItem(
        'ainventory_theme_pref',
        themeOverride === 'dark' || themeOverride === 'light' ? themeOverride : initialTheme
      );
    },
    options
  );
}

export async function waitForFirstScreenReady(
  page: Page,
  options: {
    state: FirstScreenStateKey;
    weather: FirstScreenWeatherKey;
    lang: FirstScreenLang;
    theme: FirstScreenTheme;
    /** The member closed the first-steps bar: the bare stage with its notices. */
    guideDismissed?: boolean;
  }
): Promise<void> {
  const fixture = WEATHER_FIXTURES[options.weather];

  await expect(page.locator('#floating-glass-tabbar')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#studio-25d-canvas')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('[data-atelier-weather-capsule="true"]')).toBeVisible({
    timeout: 15000,
  });
  await expect(page.locator('[data-testid="cbt-cloud-fab"]')).toBeVisible({
    timeout: 15000,
  });

  if (options.state === 'first-run') {
    await expect(page.locator('[data-testid="onboarding-resume-banner"]')).toBeVisible({
      timeout: 15000,
    });
    await expect(page.locator('[data-testid="first-guide-bar"]')).toBeVisible({
      timeout: 15000,
    });
  } else if (options.guideDismissed) {
    await expect(page.locator('[data-testid="first-guide-bar"]')).toHaveCount(0);
  } else {
    await expect(page.locator('[data-testid="first-guide-bar"]')).toBeVisible({
      timeout: 15000,
    });
  }

  await expect
    .poll(
      async () =>
        page.evaluate(() => ({
          lang: document.documentElement.lang,
          theme: document.documentElement.dataset.theme,
        })),
      { timeout: 10000 }
    )
    .toEqual({ lang: options.lang, theme: options.theme });

  await expect
    .poll(
      async () =>
        (await page.locator('.atelier-weather-capsule-temp').textContent()) ?? '',
      { timeout: 10000 }
    )
    .toContain(`${fixture.temp}°C`);

  // Allow ResizeObserver / MutationObserver layout sync to settle two frames.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve());
        });
      })
  );
}

export async function runFirstScreenChecks(
  page: Page,
  options: {
    label: string;
    state: FirstScreenStateKey;
    weather: FirstScreenWeatherKey;
    lang: FirstScreenLang;
    theme: FirstScreenTheme;
    width: number;
    height: number;
  }
): Promise<void> {
  const fixture = WEATHER_FIXTURES[options.weather];

  const issues = await page.evaluate(
    async ({
      state,
      weather,
      lang,
      expectedTemp,
      icySurfaces,
      icyRims,
      icyVeils,
      icyParticles,
      icyPresets,
    }) => {
      const errors: string[] = [];
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const shellEl = document.querySelector<HTMLElement>('.hig-native-shell');
      const isInlineFlow = shellEl?.getAttribute('data-first-guide-flow') === 'inline';
      const nextFrame = () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => resolve());
        });

      const isShown = (el: Element | null): el is HTMLElement => {
        if (!(el instanceof HTMLElement)) return false;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        if (Number.parseFloat(style.opacity || '1') <= 0.02) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };

      const elementMap: ReadonlyArray<{ name: string; selector: string }> = [
        { name: 'guideBar', selector: '[data-testid="first-guide-bar"]' },
        { name: 'setupBar', selector: '[data-testid="onboarding-resume-banner"]' },
        { name: 'tabBar', selector: '#floating-glass-tabbar' },
        { name: 'aiBtn', selector: '#floating-ai-chat-btn' },
        { name: 'weatherChip', selector: '[data-atelier-weather-capsule="true"]' },
        { name: 'feedbackBtn', selector: '[data-testid="cbt-cloud-fab"]' },
        { name: 'stageAddBtn', selector: '[data-studio-add-garment-btn="true"]' },
        { name: 'faceNotice', selector: '[data-device-face-banner="true"]' },
        { name: 'statusBar', selector: '[data-studio-status-capsule="true"]' },
      ];

      const visibleBoxes: Array<{ name: string; el: HTMLElement; rect: DOMRect }> = [];
      for (const item of elementMap) {
        const el = document.querySelector(item.selector);
        if (isShown(el)) {
          visibleBoxes.push({ name: item.name, el, rect: el.getBoundingClientRect() });
        }
      }

      const inlineScrollNames = new Set([
        'guideBar',
        'setupBar',
        'stageAddBtn',
        'faceNotice',
        'statusBar',
      ]);

      // 3a. Fully inside window & no pair overlaps
      if (!isInlineFlow) {
        for (const entry of visibleBoxes) {
          const { rect, name } = entry;
          if (rect.left < -1 || rect.top < -1 || rect.right > vw + 1 || rect.bottom > vh + 1) {
            errors.push(
              `[a:bounds] ${name} outside viewport ${vw}x${vh}: (${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.right)},${Math.round(rect.bottom)})`
            );
          }
        }

        for (let i = 0; i < visibleBoxes.length; i += 1) {
          for (let j = i + 1; j < visibleBoxes.length; j += 1) {
            const a = visibleBoxes[i];
            const b = visibleBoxes[j];
            const overlapW = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
            const overlapH = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
            if (overlapW > 1 && overlapH > 1) {
              errors.push(
                `[a:overlap] ${a.name} overlaps ${b.name} by ${overlapW.toFixed(1)}x${overlapH.toFixed(1)}px`
              );
            }
          }
        }
      } else {
        const fixedDockEntries = visibleBoxes.filter((x) => x.name === 'tabBar' || x.name === 'aiBtn');
        for (const entry of visibleBoxes) {
          if (inlineScrollNames.has(entry.name)) {
            entry.el.scrollIntoView({ block: 'center', inline: 'nearest' });
            await nextFrame();
          }
          const rect = entry.el.getBoundingClientRect();
          if (rect.left < -1 || rect.top < -1 || rect.right > vw + 1 || rect.bottom > vh + 1) {
            errors.push(
              `[a:bounds] ${entry.name} outside viewport ${vw}x${vh} after scroll: (${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.right)},${Math.round(rect.bottom)})`
            );
          }
          if (inlineScrollNames.has(entry.name)) {
            for (const dock of fixedDockEntries) {
              const dr = dock.el.getBoundingClientRect();
              const overlapW = Math.min(rect.right, dr.right) - Math.max(rect.left, dr.left);
              const overlapH = Math.min(rect.bottom, dr.bottom) - Math.max(rect.top, dr.top);
              if (overlapW > 1 && overlapH > 1) {
                errors.push(
                  `[a:overlap] ${entry.name} overlaps ${dock.name} after scroll by ${overlapW.toFixed(1)}x${overlapH.toFixed(1)}px`
                );
              }
            }
          }
        }
        window.scrollTo(0, 0);
        await nextFrame();
      }

      // 3a. Guide bar edges align with stage card within 2px and centered
      const guideBar = visibleBoxes.find((x) => x.name === 'guideBar');
      const stageCardEl = document.querySelector('#studio-25d-canvas');
      if (guideBar && isShown(stageCardEl)) {
        const guideRect = guideBar.el.getBoundingClientRect();
        const stageRect = stageCardEl.getBoundingClientRect();
        const leftDiff = Math.abs(guideRect.left - stageRect.left);
        const rightDiff = Math.abs(guideRect.right - stageRect.right);
        const centerDiff = Math.abs(
          (guideRect.left + guideRect.right) / 2 - (stageRect.left + stageRect.right) / 2
        );
        if (leftDiff > 2) {
          errors.push(`[a:guide-edge] guideBar left differs from stage by ${leftDiff.toFixed(1)}px`);
        }
        if (rightDiff > 2) {
          errors.push(`[a:guide-edge] guideBar right differs from stage by ${rightDiff.toFixed(1)}px`);
        }
        if (centerDiff > 2) {
          errors.push(`[a:guide-center] guideBar center differs from stage by ${centerDiff.toFixed(1)}px`);
        }
      }

      // 3a extra sanity: state expectations
      if (state === 'first-run' && !visibleBoxes.some((x) => x.name === 'setupBar')) {
        errors.push('[state] setupBar must be visible in first-run state');
      }
      if (state === 'first-run' && !guideBar) {
        errors.push('[state] guideBar must be visible in first-run state');
      }

      // 3b. Touch target >= 44x44 (count ::after only if elementFromPoint proves it) & center uncovered
      const hitTestInside = (target: HTMLElement, x: number, y: number): boolean => {
        if (x < 0 || y < 0 || x >= vw || y >= vh) return false;
        const hit = document.elementFromPoint(x, y);
        return Boolean(hit && (hit === target || target.contains(hit)));
      };

      const touchButtons: Array<{ label: string; el: HTMLElement; scrollOnInline: boolean }> = [];
      const addBtns = (selector: string, labelPrefix: string, scrollOnInline: boolean) => {
        const nodes = document.querySelectorAll(selector);
        nodes.forEach((node, idx) => {
          if (isShown(node)) {
            touchButtons.push({
              label: nodes.length > 1 ? `${labelPrefix}[${idx}]` : labelPrefix,
              el: node,
              scrollOnInline,
            });
          }
        });
      };
      addBtns('[data-testid="first-guide-cta-btn"]', 'guideCta', true);
      addBtns('[data-testid="first-guide-skip-btn"]', 'guideClose', true);
      addBtns('#onboarding-resume-banner-btn', 'setupContinue', true);
      addBtns('#floating-glass-tabbar [data-nav-tab]', 'tabBtn', false);
      addBtns('#floating-ai-chat-btn', 'aiBtn', false);
      addBtns('[data-atelier-weather-capsule="true"]', 'weatherChip', true);
      addBtns('[data-testid="cbt-cloud-fab"]', 'feedbackBtn', false);
      addBtns('[data-studio-add-garment-btn="true"]', 'stageAddBtn', true);
      addBtns('[data-device-face-register-btn="true"]', 'faceRegister', true);
      addBtns('[data-device-face-dismiss-btn="true"]', 'faceClose', true);
      addBtns('[data-studio-status-capsule="true"] button', 'statusBarBtn', true);

      for (const { label, el, scrollOnInline } of touchButtons) {
        if (isInlineFlow && scrollOnInline) {
          el.scrollIntoView({ block: 'center', inline: 'nearest' });
          await nextFrame();
        }
        const rect = el.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const hitCenter = document.elementFromPoint(cx, cy);
        if (!hitCenter || (hitCenter !== el && !el.contains(hitCenter))) {
          const hitDesc = hitCenter
            ? `${hitCenter.tagName.toLowerCase()}${hitCenter.className ? `.${String(hitCenter.className).trim().replace(/\s+/g, '.')}` : ''}`
            : 'null';
          errors.push(`[b:covered] ${label} center (${cx.toFixed(1)},${cy.toFixed(1)}) covered by ${hitDesc}`);
        }
        const meetsBox = rect.width >= 43.5 && rect.height >= 43.5;
        if (!meetsBox) {
          const probesOk =
            hitTestInside(el, cx - 21.5, cy) &&
            hitTestInside(el, cx + 21.5, cy) &&
            hitTestInside(el, cx, cy - 21.5) &&
            hitTestInside(el, cx, cy + 21.5);
          if (!probesOk) {
            errors.push(
              `[b:target-size] ${label} is ${rect.width.toFixed(1)}x${rect.height.toFixed(1)}px (< 44x44 and ::after hit area unconfirmed)`
            );
          }
        }
      }
      if (isInlineFlow) {
        window.scrollTo(0, 0);
        await nextFrame();
      }

      // FS5(b). Feedback button must not overlap any visible stage control or bar.
      const feedbackEntry = visibleBoxes.find((x) => x.name === 'feedbackBtn');
      if (feedbackEntry) {
        const fr = feedbackEntry.el.getBoundingClientRect();
        const stageObstacles = document.querySelectorAll(
          [
            '#studio-25d-canvas button',
            '#studio-25d-canvas [role="button"]',
            '#studio-25d-canvas a[href]',
            '#studio-25d-canvas input',
            '.studio-angle-scroll-dock:not(.is-hidden)',
            '[data-studio-status-capsule="true"]',
            '.editorial-flatlay-header',
            '.studio-worn-slots-dock-shell',
          ].join(',')
        );
        for (const obs of stageObstacles) {
          if (!isShown(obs) || obs === feedbackEntry.el || feedbackEntry.el.contains(obs)) continue;
          const or = obs.getBoundingClientRect();
          const overlapW = Math.min(fr.right, or.right) - Math.max(fr.left, or.left);
          const overlapH = Math.min(fr.bottom, or.bottom) - Math.max(fr.top, or.top);
          if (overlapW > 1 && overlapH > 1) {
            const desc =
              obs.getAttribute('data-testid') ||
              obs.getAttribute('aria-label') ||
              obs.className?.toString().trim().split(/\s+/)[0] ||
              obs.tagName.toLowerCase();
            errors.push(
              `[fs5:b:feedback-overlap] feedbackBtn overlaps stage control/bar "${desc}" by ${overlapW.toFixed(1)}x${overlapH.toFixed(1)}px`
            );
          }
        }
      }

      // FS5(c). Weather chip slider cue icon must have >= 3:1 contrast against the chip background.
      const parseRgba = (raw: string): [number, number, number, number] | null => {
        const m = raw.match(/rgba?\(([^)]+)\)/i);
        if (!m) return null;
        const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
        if (parts.length < 3 || parts.slice(0, 3).some((n) => !Number.isFinite(n))) return null;
        return [parts[0], parts[1], parts[2], parts.length >= 4 && Number.isFinite(parts[3]) ? parts[3] : 1];
      };
      const compositeOver = (
        fg: [number, number, number, number],
        bg: [number, number, number]
      ): [number, number, number] => [
        fg[0] * fg[3] + bg[0] * (1 - fg[3]),
        fg[1] * fg[3] + bg[1] * (1 - fg[3]),
        fg[2] * fg[3] + bg[2] * (1 - fg[3]),
      ];
      const luminance = (rgb: [number, number, number]): number => {
        const toLinear = (c: number) => {
          const s = c / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);
      };
      const chipEl = document.querySelector('[data-atelier-weather-capsule="true"]');
      const cueEl = document.querySelector('.atelier-weather-capsule-action-cue');
      if (isShown(chipEl) && isShown(cueEl)) {
        const pageBgParsed = parseRgba(window.getComputedStyle(document.body).backgroundColor);
        const pageBg: [number, number, number] =
          pageBgParsed && pageBgParsed[3] > 0.5
            ? [pageBgParsed[0], pageBgParsed[1], pageBgParsed[2]]
            : document.documentElement.dataset.theme === 'dark'
              ? [18, 18, 20]
              : [255, 255, 255];
        const chipBgRaw = parseRgba(window.getComputedStyle(chipEl).backgroundColor) ?? [16, 16, 18, 0.9];
        const chipBg = compositeOver(chipBgRaw, pageBg);
        const cueBgRaw = parseRgba(window.getComputedStyle(cueEl).backgroundColor) ?? [0, 0, 0, 0];
        const effectiveBg = compositeOver(cueBgRaw, chipBg);
        const svgEl = cueEl.querySelector('svg');
        const iconColorRaw = parseRgba(
          window.getComputedStyle(svgEl ?? cueEl).color
        ) ?? [255, 255, 255, 1];
        const effectiveFg = compositeOver(iconColorRaw, effectiveBg);
        const l1 = luminance(effectiveFg);
        const l2 = luminance(effectiveBg);
        const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        if (ratio < 3.0) {
          errors.push(
            `[fs5:c:chip-cue-contrast] weather chip icon contrast ${ratio.toFixed(2)}:1 (< 3:1)`
          );
        }
      }

      // FS5(d). Weather chip and look switcher must not overlap, keep >= 6px gap, and keep switcher uncut.
      const switcherEl = document.querySelector('[data-stage-look-switcher="true"]');
      if (isShown(chipEl) && isShown(switcherEl)) {
        const cr = chipEl.getBoundingClientRect();
        const sr = switcherEl.getBoundingClientRect();
        const horizOverlap = Math.min(cr.right, sr.right) - Math.max(cr.left, sr.left);
        const vertOverlap = Math.min(cr.bottom, sr.bottom) - Math.max(cr.top, sr.top);
        if (horizOverlap > 0.5 && vertOverlap > 0.5) {
          errors.push(
            `[fs5:d:chip-switcher-overlap] weather chip overlaps look switcher by ${horizOverlap.toFixed(1)}px`
          );
        } else {
          const gap = Math.max(sr.left - cr.right, cr.left - sr.right);
          if (gap < 5.5) {
            errors.push(`[fs5:d:chip-switcher-gap] gap ${gap.toFixed(1)}px (< 6px)`);
          }
        }
        if (switcherEl.scrollWidth > switcherEl.clientWidth + 1) {
          errors.push(
            `[fs5:d:switcher-cut] look switcher scrollWidth ${switcherEl.scrollWidth} > clientWidth ${switcherEl.clientWidth}`
          );
        }
      }

      // FS5(e). At most one hint visible at once, and hints must not overlap any visible control.
      const hintSelectors = ['.atelier-weather-capsule-hint', '[data-store-free-draw-bubble="true"]'];
      const visibleHints: HTMLElement[] = [];
      for (const sel of hintSelectors) {
        document.querySelectorAll(sel).forEach((node) => {
          if (isShown(node)) visibleHints.push(node);
        });
      }
      if (visibleHints.length > 1) {
        errors.push(`[fs5:e:two-hints] ${visibleHints.length} hints visible at the same time`);
      }
      const allControls = document.querySelectorAll(
        'button, a[href], input, select, textarea, [role="button"]'
      );
      for (const hint of visibleHints) {
        const hr = hint.getBoundingClientRect();
        for (const ctrl of allControls) {
          if (!isShown(ctrl) || ctrl === hint || hint.contains(ctrl)) continue;
          const cr = ctrl.getBoundingClientRect();
          const overlapW = Math.min(hr.right, cr.right) - Math.max(hr.left, cr.left);
          const overlapH = Math.min(hr.bottom, cr.bottom) - Math.max(hr.top, cr.top);
          if (overlapW > 1 && overlapH > 1) {
            const desc =
              ctrl.getAttribute('data-testid') ||
              ctrl.getAttribute('aria-label') ||
              ctrl.className?.toString().trim().split(/\s+/)[0] ||
              ctrl.tagName.toLowerCase();
            errors.push(
              `[fs5:e:hint-overlap] hint "${hint.className}" overlaps control "${desc}" by ${overlapW.toFixed(1)}x${overlapH.toFixed(1)}px`
            );
          }
        }
      }

      // FS5(f). Outfit name field placeholder must fit inside its inner width.
      const nameInput = document.querySelector('.editorial-flatlay-save-input');
      if (nameInput instanceof HTMLInputElement && isShown(nameInput) && nameInput.placeholder) {
        const cs = window.getComputedStyle(nameInput);
        const padL = Number.parseFloat(cs.paddingLeft || '0');
        const padR = Number.parseFloat(cs.paddingRight || '0');
        const availW = nameInput.clientWidth - padL - padR;
        const measureCanvas = document.createElement('canvas');
        const ctx = measureCanvas.getContext('2d');
        if (ctx) {
          ctx.font = cs.font || `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          const textW = ctx.measureText(nameInput.placeholder).width;
          if (textW > availW + 1) {
            errors.push(
              `[fs5:f:placeholder-cut] placeholder "${nameInput.placeholder}" (${textW.toFixed(1)}px) exceeds input inner width (${availW.toFixed(1)}px)`
            );
          }
        }
      }

      // 3b2. Weather over the outfit picture stays below every button and text of the first screen
      const weatherLayers = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-weather-foreground-canvas="true"], [data-weather-rain-tint="true"], .studio-three-stage-canvas'
        )
      ).filter((node) => isShown(node));
      const savedPointerEvents = weatherLayers.map((node) => node.style.pointerEvents);
      for (const node of weatherLayers) node.style.pointerEvents = 'auto';
      const aboveWeather: Array<{ label: string; el: HTMLElement }> = [...touchButtons];
      for (const [label, selector] of [
        ['setupTitle', '.ob-resume-title'],
        ['guideMessage', '[data-testid="first-guide-message"]'],
        ['chipTemp', '.atelier-weather-capsule-temp'],
      ] as const) {
        const node = document.querySelector(selector);
        if (isShown(node)) aboveWeather.push({ label, el: node });
      }
      for (const { label, el } of aboveWeather) {
        const rect = el.getBoundingClientRect();
        const stack = document.elementsFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        const own = stack.findIndex((node) => node === el || el.contains(node));
        const layer = stack.findIndex((node) => weatherLayers.includes(node as HTMLElement));
        if (layer !== -1 && own !== -1 && layer < own) {
          errors.push(`[b:weather-over] ${label} lies under the weather of the outfit picture`);
        }
      }
      weatherLayers.forEach((node, idx) => {
        node.style.pointerEvents = savedPointerEvents[idx];
      });

      // 3c. No cut text in setup bar, guide bar, tab names
      const textChecks: ReadonlyArray<{ label: string; selector: string }> = [
        { label: 'setupTitle', selector: '.ob-resume-title' },
        { label: 'setupDesc', selector: '.ob-resume-desc' },
        { label: 'setupBtn', selector: '#onboarding-resume-banner-btn' },
        { label: 'guideMessage', selector: '[data-testid="first-guide-message"]' },
        { label: 'guideProgress', selector: '[data-testid="first-guide-progress"]' },
        { label: 'guideSamplePill', selector: '[data-testid="first-guide-sample-label"]' },
        { label: 'guideCta', selector: '[data-testid="first-guide-cta-btn"]' },
        { label: 'tabLabel', selector: '#floating-glass-tabbar .ui-bottom-tab-label' },
      ];
      for (const item of textChecks) {
        const nodes = document.querySelectorAll(item.selector);
        nodes.forEach((node, idx) => {
          if (!isShown(node)) return;
          const style = window.getComputedStyle(node);
          const tag = nodes.length > 1 ? `${item.label}[${idx}]` : item.label;
          if (node.scrollWidth > node.clientWidth) {
            errors.push(
              `[c:overflow-x] ${tag} scrollWidth ${node.scrollWidth} > clientWidth ${node.clientWidth} ("${node.textContent?.trim()}")`
            );
          }
          if (node.scrollHeight > node.clientHeight + 1) {
            errors.push(
              `[c:overflow-y] ${tag} scrollHeight ${node.scrollHeight} > clientHeight ${node.clientHeight} ("${node.textContent?.trim()}")`
            );
          }
          const clips =
            style.overflowX === 'hidden' ||
            style.overflowX === 'clip' ||
            style.overflow === 'hidden' ||
            style.overflow === 'clip';
          if (style.textOverflow === 'ellipsis' && clips) {
            errors.push(`[c:ellipsis] ${tag} has text-overflow: ellipsis in effect`);
          }
        });
      }

      // 3d. Visible text language purity
      const collectVisibleText = (rootSelector: string): string => {
        const root = document.querySelector(rootSelector);
        if (!isShown(root)) return '';
        const parts: string[] = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let current = walker.nextNode();
        while (current) {
          const text = current.nodeValue?.trim() ?? '';
          const parent = current.parentElement;
          if (text && parent) {
            let hidden = false;
            let cursor: HTMLElement | null = parent;
            while (cursor && cursor !== root.parentElement) {
              const st = window.getComputedStyle(cursor);
              if (
                cursor.getAttribute('aria-hidden') === 'true' ||
                cursor.classList.contains('sr-only') ||
                cursor.classList.contains('fg-sr-only') ||
                st.display === 'none' ||
                st.visibility === 'hidden' ||
                Number.parseFloat(st.fontSize || '12') <= 0.1
              ) {
                hidden = true;
                break;
              }
              cursor = cursor.parentElement;
            }
            if (!hidden) parts.push(text);
          }
          current = walker.nextNode();
        }
        return parts.join(' ');
      };

      if (lang === 'ko') {
        const tabText = [
          collectVisibleText('#floating-glass-tabbar'),
          collectVisibleText('#floating-ai-chat-btn'),
        ].join(' ');
        const latinTokens = tabText.match(/[A-Za-z]+/g) ?? [];
        const badLatin = latinTokens.filter((token) => token !== 'AI');
        if (badLatin.length > 0) {
          errors.push(`[d:ko-latin] tab bar has non-AI Latin words: ${badLatin.join(', ')}`);
        }
      } else {
        const hangulRe = /[\uAC00-\uD7A3\u3131-\u318E]/;
        for (const [area, sel] of [
          ['tabBar', '#floating-glass-tabbar'],
          ['aiBtn', '#floating-ai-chat-btn'],
          ['guideBar', '[data-testid="first-guide-bar"]'],
          ['setupBar', '[data-testid="onboarding-resume-banner"]'],
        ] as const) {
          const text = collectVisibleText(sel);
          if (hangulRe.test(text)) {
            errors.push(`[d:en-hangul] ${area} contains Hangul in English mode: "${text}"`);
          }
        }
      }

      // 3e (viewport alignment): both glass canvases must match window inner size (fails with 100vh).
      for (const [label, selector] of [
        ['weatherGlassScissor', '[data-weather-scissor-glass-canvas="true"]'],
        ['weatherGlassThree', '[data-wg-three-scissor="true"]'],
      ] as const) {
        const canvas = document.querySelector(selector);
        if (!(canvas instanceof HTMLElement)) continue;
        const cs = window.getComputedStyle(canvas);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const rect = canvas.getBoundingClientRect();
        if (
          Math.abs(rect.width - vw) > 1 ||
          Math.abs(rect.height - vh) > 1 ||
          Math.abs(rect.top) > 1 ||
          Math.abs(rect.left) > 1
        ) {
          errors.push(
            `[e:glass-box] ${label} rect ${rect.width.toFixed(1)}x${rect.height.toFixed(1)} at (${rect.left.toFixed(1)},${rect.top.toFixed(1)}) != inner ${vw}x${vh}`
          );
        }
      }

      // 3e. Cold, snow, sleet: the glass of buttons and bars never freezes (the outfit picture may show weather)
      const chipTempText = document.querySelector('.atelier-weather-capsule-temp')?.textContent ?? '';
      if (!chipTempText.includes(`${expectedTemp}°C`)) {
        errors.push(`[e:chip-temp] weather chip "${chipTempText}" missing "${expectedTemp}°C"`);
      }

      if (weather === 'cold' || weather === 'snow' || weather === 'sleet') {
        const ds = document.documentElement.dataset;
        if (ds.weatherGlassScope && ds.weatherGlassScope !== 'app') {
          errors.push(`[e:scope] expected data-weather-glass-scope="app", got "${ds.weatherGlassScope}"`);
        }
        if (icySurfaces.includes(ds.weatherSurface as (typeof icySurfaces)[number])) {
          errors.push(`[e:dataset] icy weatherSurface="${ds.weatherSurface}"`);
        }
        if (icyRims.includes(ds.weatherRim as (typeof icyRims)[number])) {
          errors.push(`[e:dataset] icy weatherRim="${ds.weatherRim}"`);
        }
        if (icyVeils.includes(ds.weatherVeil as (typeof icyVeils)[number])) {
          errors.push(`[e:dataset] icy weatherVeil="${ds.weatherVeil}"`);
        }
        if (icyParticles.includes(ds.weatherParticles as (typeof icyParticles)[number])) {
          errors.push(`[e:dataset] icy weatherParticles="${ds.weatherParticles}"`);
        }

        const scissorCanvas = document.querySelector('[data-weather-scissor-glass-canvas="true"]');
        if (scissorCanvas instanceof HTMLElement) {
          const preset = scissorCanvas.dataset.weatherGlassPreset || '';
          if (icyPresets.includes(preset as (typeof icyPresets)[number])) {
            errors.push(`[e:scissor-preset] icy weather scissor preset="${preset}"`);
          }
        }

        if (weather === 'cold' || weather === 'snow' || weather === 'sleet') {
          const threeGlass = document.querySelector('[data-wg-three-scissor="true"]');
          if (isShown(threeGlass)) {
            errors.push('[e:glass-canvas] WeatherGlassThreeOverlay must not be visible on cold/snow/sleet');
          }
        }

        if (weather === 'sleet') {
          if (ds.weatherSurface === 'rain') {
            errors.push('[e:sleet-rain] sleet must render overcast glass, not rain');
          }
          if (ds.weatherVeil === 'condensation-beads') {
            errors.push('[e:sleet-rain] sleet must not use condensation-beads veil');
          }
          if (ds.weatherParticles === 'rain-streaks') {
            errors.push('[e:sleet-rain] sleet must not use rain-streaks particles');
          }
          if (scissorCanvas instanceof HTMLElement && scissorCanvas.dataset.weatherGlassPreset === 'rain') {
            errors.push('[e:sleet-scissor-rain] sleet scissor preset must not be rain');
          }
        }
      }

      // 3f edge rest invariant across all frames (12px inside stage when shown, else content column)
      const feedback = visibleBoxes.find((x) => x.name === 'feedbackBtn');
      if (feedback) {
        const stageRect = isShown(stageCardEl) ? stageCardEl.getBoundingClientRect() : null;
        const colEl = document.querySelector('.hig-screen-container');
        const anchorRect = stageRect ?? (isShown(colEl) ? colEl.getBoundingClientRect() : null);
        const edgeLeft = anchorRect ? anchorRect.left : 0;
        const edgeRight = anchorRect ? anchorRect.right : vw;
        const distLeft = Math.abs(feedback.rect.left - (edgeLeft + 12));
        const distRight = Math.abs(edgeRight - feedback.rect.right - 12);
        if (distLeft > 4 && distRight > 4) {
          errors.push(
            `[f:edge-rest] feedbackBtn not 12px inside ${stageRect ? 'stage' : 'content'} edge (left=${feedback.rect.left.toFixed(1)}, right=${feedback.rect.right.toFixed(1)}, edgeLeft=${edgeLeft.toFixed(1)}, edgeRight=${edgeRight.toFixed(1)})`
          );
        }
        if (stageRect) {
          const fr = feedback.rect;
          if (
            fr.left < stageRect.left - 1 ||
            fr.top < stageRect.top - 1 ||
            fr.right > stageRect.right + 1 ||
            fr.bottom > stageRect.bottom + 1
          ) {
            errors.push(
              `[f:inside-stage] feedbackBtn (${fr.left.toFixed(1)},${fr.top.toFixed(1)},${fr.right.toFixed(1)},${fr.bottom.toFixed(1)}) outside stage (${stageRect.left.toFixed(1)},${stageRect.top.toFixed(1)},${stageRect.right.toFixed(1)},${stageRect.bottom.toFixed(1)})`
            );
          }
        }
      }

      return errors;
    },
    {
      state: options.state,
      weather: options.weather,
      lang: options.lang,
      expectedTemp: fixture.temp,
      icySurfaces: [...ICY_SURFACES],
      icyRims: [...ICY_RIMS],
      icyVeils: [...ICY_VEILS],
      icyParticles: [...ICY_PARTICLES],
      icyPresets: [...ICY_PRESETS],
    }
  );

  // Soft, so that one failing size still leaves the pictures of all the others.
  expect.soft(issues, `[${options.label}] layout/weather checks failed:\n${issues.join('\n')}`).toEqual(
    []
  );
}

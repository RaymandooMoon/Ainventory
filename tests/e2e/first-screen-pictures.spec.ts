import fs from 'node:fs';
import path from 'node:path';
import { expect, type Route } from '@playwright/test';
import {
  ICY_PARTICLES,
  ICY_RIMS,
  ICY_SURFACES,
  ICY_VEILS,
  type FirstScreenLang,
  type FirstScreenStateKey,
  type FirstScreenTheme,
  type FirstScreenWeatherKey,
  buildApiRecommendationsPayload,
  buildOpenMeteoFixturePayload,
  createRealMemberForFirstScreen,
  installSessionInitScript,
  installWeatherMocks,
  runFirstScreenChecks,
  waitForFirstScreenReady,
} from './helpers/firstScreenChecks.ts';
import { sceneNowMs, test, type SceneTime } from './helpers/sceneClock.ts';

const SCREENSHOT_DIR = path.join(process.cwd(), 'test-results', 'first-screen');
const SMALL_SCREENSHOT_DIR = path.join(process.cwd(), 'test-results', 'first-screen-small');
const COLD_VIEWPORTS: ReadonlyArray<{ width: number; height: number; capture: boolean }> = [
  { width: 360, height: 740, capture: true },
  { width: 393, height: 852, capture: true },
  { width: 412, height: 846, capture: true },
  { width: 320, height: 640, capture: false },
];

// Keep deviceScaleFactor from ios-notch intact; do not override retries.
test.use({ serviceWorkers: 'block' });

function ensureShotDir(): void {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  fs.mkdirSync(SMALL_SCREENSHOT_DIR, { recursive: true });
}

async function applyReloadPrefs(
  page: import('@playwright/test').Page,
  width: number,
  height: number,
  lang: FirstScreenLang,
  theme: FirstScreenTheme
): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.evaluate(
    ({ nextLang, nextTheme }) => {
      window.sessionStorage.setItem('__e2e_lang', nextLang);
      window.sessionStorage.setItem('__e2e_theme', nextTheme);
      window.localStorage.setItem('ainventory_lang', nextLang);
      window.localStorage.setItem('ainventory_theme_pref', nextTheme);
      window.localStorage.removeItem('ainventory_live_weather_surface_v1');
      window.localStorage.removeItem('ainventory_cbt_cloud_pos_v2');
    },
    { nextLang: lang, nextTheme: theme }
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
}

async function captureAndVerify(
  page: import('@playwright/test').Page,
  options: {
    state: FirstScreenStateKey;
    weather: FirstScreenWeatherKey;
    width: number;
    height: number;
    lang: FirstScreenLang;
    theme: FirstScreenTheme;
    capture: boolean;
    guideDismissed?: boolean;
  }
): Promise<void> {
  await waitForFirstScreenReady(page, options);

  const label = `${options.guideDismissed ? 'notice' : options.state}-${options.weather}-${options.width}-${options.lang}-${options.theme}`;
  if (options.capture) {
    ensureShotDir();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `${label}.png`),
      animations: 'disabled',
      fullPage: false,
    });
    await page.screenshot({
      path: path.join(SMALL_SCREENSHOT_DIR, `${label}.jpg`),
      type: 'jpeg',
      quality: 45,
      scale: 'css',
      animations: 'disabled',
      fullPage: false,
    });
  }

  await runFirstScreenChecks(page, { ...options, label });
}

test.describe('First-screen pictures & layout rules (FS2)', () => {
  test.describe.configure({ mode: 'parallel' });
  let firstRunToken = '';
  let finishedToken = '';

  test.beforeAll(async ({ request }, testInfo) => {
    if (testInfo.project.name !== 'ios-notch') return;
    const firstRun = await createRealMemberForFirstScreen(request, 'first-run');
    firstRunToken = firstRun.token;
    const finished = await createRealMemberForFirstScreen(request, 'finished');
    finishedToken = finished.token;
  });

  test('first-run cold Korean across 360, 393, 412, and 320 (dark & light)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    test.setTimeout(105_000);
    await installWeatherMocks(page, 'first-run', 'cold');
    await installSessionInitScript(page, {
      state: 'first-run',
      token: firstRunToken,
      initialLang: 'ko',
      initialTheme: 'dark',
    });

    let loaded = false;
    for (const vp of COLD_VIEWPORTS) {
      for (const theme of ['dark', 'light'] as const) {
        if (!loaded) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await page.goto('/app', { waitUntil: 'domcontentloaded' });
          loaded = true;
        } else {
          await applyReloadPrefs(page, vp.width, vp.height, 'ko', theme);
        }
        await captureAndVerify(page, {
          state: 'first-run',
          weather: 'cold',
          width: vp.width,
          height: vp.height,
          lang: 'ko',
          theme,
          capture: vp.capture,
        });
      }
    }
  });

  test('first-run cold English across 360, 393, 412, and 320 (dark & light)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    test.setTimeout(105_000);
    await installWeatherMocks(page, 'first-run', 'cold');
    await installSessionInitScript(page, {
      state: 'first-run',
      token: firstRunToken,
      initialLang: 'en',
      initialTheme: 'dark',
    });

    let loaded = false;
    for (const vp of COLD_VIEWPORTS) {
      for (const theme of ['dark', 'light'] as const) {
        if (!loaded) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await page.goto('/app', { waitUntil: 'domcontentloaded' });
          loaded = true;
        } else {
          await applyReloadPrefs(page, vp.width, vp.height, 'en', theme);
        }
        await captureAndVerify(page, {
          state: 'first-run',
          weather: 'cold',
          width: vp.width,
          height: vp.height,
          lang: 'en',
          theme,
          capture: vp.capture,
        });
      }
    }
  });

  test('first-run snow, sleet, rain and clear at 412 Korean (dark & light)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    test.setTimeout(90_000);
    const weatherMock = await installWeatherMocks(page, 'first-run', 'snow');
    await installSessionInitScript(page, {
      state: 'first-run',
      token: firstRunToken,
      initialLang: 'ko',
      initialTheme: 'dark',
    });

    let loaded = false;
    for (const weather of ['snow', 'sleet', 'rain', 'clear'] as const) {
      weatherMock.setFixture(weather);
      for (const theme of ['dark', 'light'] as const) {
        if (!loaded) {
          await page.setViewportSize({ width: 412, height: 846 });
          await page.goto('/app', { waitUntil: 'domcontentloaded' });
          loaded = true;
        } else {
          await applyReloadPrefs(page, 412, 846, 'ko', theme);
        }
        await captureAndVerify(page, {
          state: 'first-run',
          weather,
          width: 412,
          height: 846,
          lang: 'ko',
          theme,
          capture: true,
        });
      }
    }
  });

  test('first-run snow, rain and clear at 360 and 393 Korean', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    test.setTimeout(90_000);
    const weatherMock = await installWeatherMocks(page, 'first-run', 'snow');
    await installSessionInitScript(page, {
      state: 'first-run',
      token: firstRunToken,
      initialLang: 'ko',
      initialTheme: 'dark',
    });

    let loaded = false;
    for (const weather of ['snow', 'rain', 'clear'] as const) {
      weatherMock.setFixture(weather);
      for (const vp of [
        { width: 360, height: 740, theme: 'dark' },
        { width: 393, height: 852, theme: 'light' },
      ] as const) {
        if (!loaded) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await page.goto('/app', { waitUntil: 'domcontentloaded' });
          loaded = true;
        } else {
          await applyReloadPrefs(page, vp.width, vp.height, 'ko', vp.theme);
        }
        await captureAndVerify(page, {
          state: 'first-run',
          weather,
          width: vp.width,
          height: vp.height,
          lang: 'ko',
          theme: vp.theme,
          capture: true,
        });
      }
    }
  });

  test('first-run feedback button ignores legacy v1 middle position and short touch swipe (<350ms)', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    await installWeatherMocks(page, 'first-run', 'cold');
    await installSessionInitScript(page, {
      state: 'first-run',
      token: firstRunToken,
      initialLang: 'ko',
      initialTheme: 'dark',
      seedLegacyCloudCenter: true,
    });

    await page.setViewportSize({ width: 412, height: 846 });
    await page.goto('/app', { waitUntil: 'domcontentloaded' });
    await waitForFirstScreenReady(page, {
      state: 'first-run',
      weather: 'cold',
      lang: 'ko',
      theme: 'dark',
    });

    const fab = page.locator('[data-testid="cbt-cloud-fab"]');
    await expect(fab).toBeVisible();

    const legacyValue = await page.evaluate(() =>
      window.localStorage.getItem('ainventory_cbt_cloud_pos_v1')
    );
    expect(legacyValue, 'Legacy v1 feedback position key must be removed on boot').toBeNull();

    // The button makes room for the guide card, which can still grow on a slow machine: the widget looks once a second.
    let lastY = Number.NaN;
    let steadySince = 0;
    await expect
      .poll(
        async () => {
          const y = (await fab.boundingBox())?.y ?? Number.NaN;
          if (!(Math.abs(y - lastY) <= 1)) {
            lastY = y;
            steadySince = Date.now();
          }
          return Date.now() - steadySince;
        },
        { message: 'Feedback button must come to rest before the swipe', timeout: 20000, intervals: [200] }
      )
      .toBeGreaterThan(2200);

    const stage = page.locator('#studio-25d-canvas');
    const stageBox = await stage.boundingBox();
    expect(stageBox, 'Stage bounding box missing').not.toBeNull();
    const before = await fab.boundingBox();
    expect(before, 'Feedback button bounding box missing').not.toBeNull();
    expect(
      Math.abs(before!.x - (stageBox!.x + 12)),
      'Legacy middle position must be ignored; button should start 12px inside stage left edge'
    ).toBeLessThanOrEqual(4);
    expect(before!.x).toBeGreaterThanOrEqual(stageBox!.x - 1);
    expect(before!.y).toBeGreaterThanOrEqual(stageBox!.y - 1);
    expect(before!.x + before!.width).toBeLessThanOrEqual(stageBox!.x + stageBox!.width + 1);
    expect(before!.y + before!.height).toBeLessThanOrEqual(stageBox!.y + stageBox!.height + 1);

    const startX = before!.x + before!.width / 2;
    const startY = before!.y + before!.height / 2;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: startX, y: startY, id: 1 }],
    });
    for (let step = 1; step <= 3; step += 1) {
      await page.waitForTimeout(25);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: startX + step * 30, y: startY - step * 20, id: 1 }],
      });
    }
    await page.waitForTimeout(25);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await page.waitForTimeout(150);

    const after = await fab.boundingBox();
    expect(after, 'Feedback button missing after short touch swipe').not.toBeNull();
    expect(Math.abs(after!.x - before!.x), 'Short touch swipe must not move feedback button horizontally').toBeLessThanOrEqual(2);
    expect(Math.abs(after!.y - before!.y), 'Short touch swipe must not move feedback button vertically').toBeLessThanOrEqual(2);
    await expect(page.locator('[data-testid="cbt-feedback-sheet"]')).toHaveCount(0);

    // 3(a) Tap opens the sheet
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: startX, y: startY, id: 2 }],
    });
    await page.waitForTimeout(60);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await expect(page.locator('[data-testid="cbt-feedback-sheet"]')).toBeVisible({ timeout: 5000 });
    await page.locator('.cbt-sheet-close').click();
    await expect(page.locator('[data-testid="cbt-feedback-sheet"]')).toHaveCount(0);
    await expect(fab).toBeVisible();

    // 3(a) Hold 450ms, move 200px up and right, release -> snaps to right edge and persists on reload
    const dragStart = await fab.boundingBox();
    expect(dragStart, 'Feedback button missing before hold drag').not.toBeNull();
    const dragX = dragStart!.x + dragStart!.width / 2;
    const dragY = dragStart!.y + dragStart!.height / 2;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: dragX, y: dragY, id: 3 }],
    });
    await page.waitForTimeout(450);
    for (let step = 1; step <= 4; step += 1) {
      await page.waitForTimeout(25);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: dragX + step * 50, y: dragY - step * 50, id: 3 }],
      });
    }
    await page.waitForTimeout(25);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await expect(page.locator('[data-testid="cbt-feedback-sheet"]')).toHaveCount(0);

    await expect
      .poll(
        async () => {
          const box = await fab.boundingBox();
          const sb = await stage.boundingBox();
          return box && sb ? Math.abs(sb.x + sb.width - 12 - (box.x + box.width)) : 999;
        },
        { timeout: 3000 }
      )
      .toBeLessThanOrEqual(4);
    const draggedStage = await stage.boundingBox();
    expect(draggedStage, 'Stage bounding box missing after drag').not.toBeNull();
    const dragged = await fab.boundingBox();
    expect(dragged, 'Feedback button missing after drag release').not.toBeNull();
    expect(
      Math.abs(draggedStage!.x + draggedStage!.width - 12 - (dragged!.x + dragged!.width)),
      'Feedback button must snap 12px inside stage right edge'
    ).toBeLessThanOrEqual(4);
    expect(dragged!.x).toBeGreaterThanOrEqual(draggedStage!.x - 1);
    expect(dragged!.y).toBeGreaterThanOrEqual(draggedStage!.y - 1);
    expect(dragged!.x + dragged!.width).toBeLessThanOrEqual(draggedStage!.x + draggedStage!.width + 1);
    expect(dragged!.y + dragged!.height).toBeLessThanOrEqual(draggedStage!.y + draggedStage!.height + 1);
    expect(dragged!.y, 'Feedback button must move upward after dragging up 200px').toBeLessThan(dragStart!.y - 120);

    await page.evaluate(() => {
      window.sessionStorage.setItem('__e2e_keep_cloud_v2', '1');
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForFirstScreenReady(page, {
      state: 'first-run',
      weather: 'cold',
      lang: 'ko',
      theme: 'dark',
    });
    const reloadedStage = await stage.boundingBox();
    expect(reloadedStage, 'Stage bounding box missing after reload').not.toBeNull();
    const reloaded = await fab.boundingBox();
    expect(reloaded, 'Feedback button missing after reload').not.toBeNull();
    expect(
      Math.abs(reloadedStage!.x + reloadedStage!.width - 12 - (reloaded!.x + reloaded!.width)),
      'Feedback button must stay 12px inside stage right edge after reload'
    ).toBeLessThanOrEqual(4);
    expect(reloaded!.x).toBeGreaterThanOrEqual(reloadedStage!.x - 1);
    expect(reloaded!.y).toBeGreaterThanOrEqual(reloadedStage!.y - 1);
    expect(reloaded!.x + reloaded!.width).toBeLessThanOrEqual(reloadedStage!.x + reloadedStage!.width + 1);
    expect(reloaded!.y + reloaded!.height).toBeLessThanOrEqual(reloadedStage!.y + reloadedStage!.height + 1);
    expect(Math.abs(reloaded!.y - dragged!.y), 'Feedback button must keep its dragged height after reload').toBeLessThanOrEqual(4);
  });

  test('first-run first paint with cached cold snow weather never exposes an icy surface', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    const heldRoutes: Route[] = [];
    const holdRoute = async (route: Route) => {
      heldRoutes.push(route);
    };
    await page.route('https://api.open-meteo.com/v1/forecast*', holdRoute);
    await page.route('https://air-quality-api.open-meteo.com/v1/air-quality*', holdRoute);
    await page.route('**/api/weather/recommendations*', holdRoute);

    await installSessionInitScript(page, {
      state: 'first-run',
      token: firstRunToken,
      initialLang: 'ko',
      initialTheme: 'dark',
      preserveWeatherCache: true,
    });
    await page.addInitScript(
      ({ fetchedAt, icySurfaces, icyRims, icyVeils, icyParticles }) => {
        window.localStorage.setItem(
          'ainventory_live_weather_surface_v1',
          JSON.stringify({
            fetchedAt,
            input: {
              scenarioKey: 'live',
              isSimulated: false,
              cityKey: 'seoul',
              cityName: '서울',
              latitude: 37.5665,
              longitude: 126.978,
              weatherCode: 75,
              currentWeatherCode: 75,
              tempC: -8,
              currentTemp: -8,
              currentPrecipitation: 2.0,
              windSpeed: 28,
              cloudCover: 92,
              isDay: true,
              isSnowy: true,
              condition: '한파',
            },
          })
        );
        const observations: string[] = [];
        (window as unknown as { __e2eIcyObservations: string[] }).__e2eIcyObservations = observations;
        const recordState = () => {
          const ds = document.documentElement.dataset;
          if (ds.weatherGlassScope && ds.weatherGlassScope !== 'app') {
            observations.push(`scope=${ds.weatherGlassScope}`);
          }
          if (ds.weatherSurface && (icySurfaces as readonly string[]).includes(ds.weatherSurface)) {
            observations.push(`surface=${ds.weatherSurface}`);
          }
          if (ds.weatherRim && (icyRims as readonly string[]).includes(ds.weatherRim)) {
            observations.push(`rim=${ds.weatherRim}`);
          }
          if (ds.weatherVeil && (icyVeils as readonly string[]).includes(ds.weatherVeil)) {
            observations.push(`veil=${ds.weatherVeil}`);
          }
          if (ds.weatherParticles && (icyParticles as readonly string[]).includes(ds.weatherParticles)) {
            observations.push(`particles=${ds.weatherParticles}`);
          }
        };
        recordState();
        new MutationObserver(recordState).observe(document.documentElement, {
          attributes: true,
          attributeFilter: [
            'data-weather-surface',
            'data-weather-rim',
            'data-weather-veil',
            'data-weather-particles',
            'data-weather-glass-scope',
          ],
        });
      },
      {
        fetchedAt: sceneNowMs(),
        icySurfaces: [...ICY_SURFACES],
        icyRims: [...ICY_RIMS],
        icyVeils: [...ICY_VEILS],
        icyParticles: [...ICY_PARTICLES],
      }
    );

    try {
      await page.setViewportSize({ width: 412, height: 846 });
      await page.goto('/app', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('#floating-glass-tabbar')).toBeVisible({ timeout: 15000 });
      await expect(page.locator('#studio-25d-canvas')).toBeVisible({ timeout: 15000 });
      await expect
        .poll(
          async () =>
            page.evaluate(() => document.documentElement.dataset.weatherSurface ?? ''),
          { timeout: 10000 }
        )
        .toBe('cloudy_overcast');
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => {
              requestAnimationFrame(() => resolve());
            });
          })
      );

      const snapshot = await page.evaluate(() => ({
        observations:
          (window as unknown as { __e2eIcyObservations?: string[] }).__e2eIcyObservations ?? [],
        surface: document.documentElement.dataset.weatherSurface ?? '',
        scope: document.documentElement.dataset.weatherGlassScope ?? '',
      }));
      expect(snapshot.observations, 'html must never expose an icy surface from first paint').toEqual([]);
      expect(snapshot.scope, 'app scope must stay app on cached cold first paint').toBe('app');
      expect(snapshot.surface, 'cached cold snow weather must render cloudy_overcast glass').toBe('cloudy_overcast');
    } finally {
      await Promise.all(heldRoutes.map((route) => route.abort().catch(() => {})));
    }
  });

  test('first-run short window 360x560 moves guide bar inline and every stage button can be scrolled to uncovered', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    await installWeatherMocks(page, 'first-run', 'cold');
    await installSessionInitScript(page, {
      state: 'first-run',
      token: firstRunToken,
      initialLang: 'ko',
      initialTheme: 'dark',
    });

    await page.setViewportSize({ width: 360, height: 560 });
    await page.goto('/app', { waitUntil: 'domcontentloaded' });
    await waitForFirstScreenReady(page, {
      state: 'first-run',
      weather: 'cold',
      lang: 'ko',
      theme: 'dark',
    });

    const flowState = await page.evaluate(() => {
      const shell = document.querySelector<HTMLElement>('.hig-native-shell');
      const bar = document.querySelector<HTMLElement>('[data-testid="first-guide-bar"]');
      return {
        flow: shell?.getAttribute('data-first-guide-flow') ?? '',
        barPosition: bar ? window.getComputedStyle(bar).position : '',
      };
    });
    expect(flowState.flow, 'Short window 360x560 must switch guide bar to inline flow').toBe('inline');
    expect(flowState.barPosition, 'Guide bar must not stay fixed on short window 360x560').not.toBe('fixed');

    const result = await page.evaluate(async () => {
      const stage = document.querySelector('#studio-25d-canvas');
      if (!stage) return { checked: 0, failures: ['missing #studio-25d-canvas'] };
      const controls = Array.from(
        stage.querySelectorAll<HTMLElement>('button, [role="button"]')
      ).filter((el) => {
        const st = window.getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') return false;
        if (Number.parseFloat(st.opacity || '1') <= 0.02) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      const failures: string[] = [];
      for (let i = 0; i < controls.length; i += 1) {
        const el = controls[i];
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const label =
          el.getAttribute('data-studio-add-garment-btn') === 'true'
            ? 'stageAddBtn'
            : el.getAttribute('aria-label') || el.textContent?.trim() || `stageBtn[${i}]`;
        if (cy < 0 || cy > window.innerHeight || cx < 0 || cx > window.innerWidth) {
          failures.push(`${label} out of viewport after scroll (${cx.toFixed(1)},${cy.toFixed(1)})`);
          continue;
        }
        const hit = document.elementFromPoint(cx, cy);
        if (!hit || (hit !== el && !el.contains(hit))) {
          const hitDesc = hit
            ? `${hit.tagName.toLowerCase()}${hit.className ? `.${String(hit.className).trim().replace(/\s+/g, '.')}` : ''}`
            : 'null';
          failures.push(`${label} covered by ${hitDesc} at (${cx.toFixed(1)},${cy.toFixed(1)})`);
        }
      }
      return { checked: controls.length, failures };
    });

    expect(result.checked, 'Expected visible stage buttons on 360x560').toBeGreaterThan(0);
    expect(result.failures, `Uncovered scroll check failed on 360x560:\n${result.failures.join('\n')}`).toEqual([]);

    const barChecks = await page.evaluate(async () => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const failures: string[] = [];
      for (const sel of ['[data-testid="first-guide-cta-btn"]', '[data-testid="first-guide-skip-btn"]']) {
        const el = document.querySelector<HTMLElement>(sel);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const hit = document.elementFromPoint(cx, cy);
        if (!hit || (hit !== el && !el.contains(hit))) {
          failures.push(`${sel} covered after scrolling guide bar into view`);
        }
      }
      return failures;
    });
    expect(barChecks, `Inline guide bar buttons covered at 360x560:\n${barChecks.join('\n')}`).toEqual([]);
  });

  test('finished setup with clothes cold at 393 (ko dark & en light)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    await installWeatherMocks(page, 'finished', 'cold');
    await installSessionInitScript(page, {
      state: 'finished',
      token: finishedToken,
      initialLang: 'ko',
      initialTheme: 'dark',
    });

    const combos: ReadonlyArray<{ lang: FirstScreenLang; theme: FirstScreenTheme }> = [
      { lang: 'ko', theme: 'dark' },
      { lang: 'en', theme: 'light' },
    ];
    let loaded = false;
    for (const combo of combos) {
      if (!loaded) {
        await page.setViewportSize({ width: 393, height: 852 });
        await page.goto('/app', { waitUntil: 'domcontentloaded' });
        loaded = true;
      } else {
        await applyReloadPrefs(page, 393, 852, combo.lang, combo.theme);
      }
      await captureAndVerify(page, {
        state: 'finished',
        weather: 'cold',
        width: 393,
        height: 852,
        lang: combo.lang,
        theme: combo.theme,
        capture: true,
      });
    }
  });

  test('face notice and first-steps bar together at 560 (ko light)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    await installWeatherMocks(page, 'finished', 'cold');
    await installSessionInitScript(page, {
      state: 'finished',
      token: finishedToken,
      initialLang: 'ko',
      initialTheme: 'light',
    });
    await page.setViewportSize({ width: 560, height: 800 });
    await page.goto('/app', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-device-face-banner="true"]')).toBeVisible({ timeout: 15000 });
    await captureAndVerify(page, {
      state: 'finished',
      weather: 'cold',
      width: 560,
      height: 800,
      lang: 'ko',
      theme: 'light',
      capture: true,
    });
  });

  test('face notice open: the status bar stays clear of the tab bar from 360 to 430', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    test.setTimeout(150_000);
    await installWeatherMocks(page, 'finished', 'cold');
    await installSessionInitScript(page, {
      state: 'finished',
      token: finishedToken,
      initialLang: 'ko',
      initialTheme: 'light',
    });

    const faceNotice = page.locator('[data-device-face-banner="true"]');
    const statusBar = page.locator('[data-studio-status-capsule="true"]');
    const views: ReadonlyArray<{
      width: number;
      height: number;
      lang: FirstScreenLang;
      theme: FirstScreenTheme;
    }> = [
      { width: 360, height: 740, lang: 'ko', theme: 'light' },
      { width: 360, height: 640, lang: 'ko', theme: 'dark' },
      { width: 390, height: 844, lang: 'ko', theme: 'dark' },
      { width: 412, height: 846, lang: 'en', theme: 'light' },
      { width: 430, height: 932, lang: 'ko', theme: 'light' },
    ];
    let loaded = false;
    for (const view of views) {
      if (!loaded) {
        await page.setViewportSize({ width: view.width, height: view.height });
        await page.goto('/app', { waitUntil: 'domcontentloaded' });
        await page.locator('[data-testid="first-guide-skip-btn"]').click({ timeout: 20000 });
        loaded = true;
      } else {
        await applyReloadPrefs(page, view.width, view.height, view.lang, view.theme);
      }
      await expect(faceNotice).toBeVisible({ timeout: 15000 });
      await expect(statusBar).toBeVisible({ timeout: 20000 });
      await statusBar.evaluate((el) =>
        Promise.all(el.getAnimations().map((animation) => animation.finished.catch(() => null)))
      );
      await captureAndVerify(page, {
        state: 'finished',
        weather: 'cold',
        ...view,
        capture: true,
        guideDismissed: true,
      });
    }

    // Closing the notice gives its height back to the stage.
    const stage = page.locator('#studio-25d-canvas');
    const before = (await stage.boundingBox())?.height ?? 0;
    await page.locator('[data-device-face-dismiss-btn="true"]').click();
    await expect(faceNotice).toHaveCount(0);
    await expect
      .poll(async () => (await stage.boundingBox())?.height ?? 0, { timeout: 5000 })
      .toBeGreaterThan(before);
  });

  test('sample closet cold at 393 (ko dark & en light)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    await installWeatherMocks(page, 'sample', 'cold');
    await installSessionInitScript(page, {
      state: 'sample',
      initialLang: 'ko',
      initialTheme: 'dark',
    });

    const combos: ReadonlyArray<{ lang: FirstScreenLang; theme: FirstScreenTheme }> = [
      { lang: 'ko', theme: 'dark' },
      { lang: 'en', theme: 'light' },
    ];
    let loaded = false;
    for (const combo of combos) {
      if (!loaded) {
        await page.setViewportSize({ width: 393, height: 852 });
        await page.goto('/outfits?try=sample', { waitUntil: 'domcontentloaded' });
        loaded = true;
      } else {
        await applyReloadPrefs(page, 393, 852, combo.lang, combo.theme);
      }
      await captureAndVerify(page, {
        state: 'sample',
        weather: 'cold',
        width: 393,
        height: 852,
        lang: combo.lang,
        theme: combo.theme,
        capture: true,
      });
    }
  });

  type StreetFixtureOverride = {
    key: 'clear' | 'rain';
    weatherCode: number;
    temp: number;
    tempMin: number;
    tempMax: number;
    precip: number;
    precipProb: number;
    cloudCover: number;
    directRadiation: number;
    windSpeed: number;
    humidity: number;
    conditionKo: string;
    isRainy: boolean;
    isRaining: boolean;
    isSnowy: boolean;
    isWindy: boolean;
  };

  const STREET_WIND_FIXTURE: StreetFixtureOverride = {
    key: 'clear',
    weatherCode: 1,
    temp: 18,
    tempMin: 12,
    tempMax: 21,
    precip: 0,
    precipProb: 0,
    cloudCover: 35,
    directRadiation: 380,
    windSpeed: 36,
    humidity: 48,
    conditionKo: '강풍',
    isRainy: false,
    isRaining: false,
    isSnowy: false,
    isWindy: true,
  };

  const STREET_LIGHT_RAIN_FIXTURE: StreetFixtureOverride = {
    key: 'rain',
    weatherCode: 63,
    temp: 12,
    tempMin: 9,
    tempMax: 15,
    precip: 0.4,
    precipProb: 80,
    cloudCover: 90,
    directRadiation: 20,
    windSpeed: 12,
    humidity: 86,
    conditionKo: '약한 비',
    isRainy: true,
    isRaining: true,
    isSnowy: false,
    isWindy: false,
  };

  const STREET_HEAVY_RAIN_FIXTURE: StreetFixtureOverride = {
    key: 'rain',
    weatherCode: 63,
    temp: 12,
    tempMin: 9,
    tempMax: 15,
    precip: 6.0,
    precipProb: 95,
    cloudCover: 100,
    directRadiation: 5,
    windSpeed: 12,
    humidity: 90,
    conditionKo: '강한 비',
    isRainy: true,
    isRaining: true,
    isSnowy: false,
    isWindy: false,
  };

  async function installStreetOverrideRoutes(
    page: import('@playwright/test').Page,
    getOverride: () => StreetFixtureOverride | null
  ): Promise<void> {
    await page.route('https://api.open-meteo.com/v1/forecast*', async (route) => {
      const ov = getOverride();
      if (!ov) {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildOpenMeteoFixturePayload(ov)),
      });
    });
    await page.route('**/api/weather/recommendations*', async (route) => {
      const ov = getOverride();
      if (!ov) {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildApiRecommendationsPayload(ov, 'sample')),
      });
    });
  }

  async function expectStageTimeOfDay(
    page: import('@playwright/test').Page,
    scene: SceneTime,
    label: string
  ): Promise<void> {
    await expect(
      page.locator('#studio-25d-canvas [data-backdrop-tod]').first(),
      `[${label}] the street must show ${scene}`
    ).toHaveAttribute('data-backdrop-tod', scene);
  }

  async function captureFullPngOnce(
    page: import('@playwright/test').Page,
    label: string,
    saveFiles = true
  ): Promise<string> {
    const buffer = await page.screenshot({ animations: 'disabled', fullPage: false });
    const base64 = buffer.toString('base64');
    if (saveFiles) {
      ensureShotDir();
      fs.writeFileSync(path.join(SCREENSHOT_DIR, `${label}.png`), buffer);
      const jpgBase64 = await page.evaluate(async (pngBase64) => {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Failed to decode screenshot for JPEG'));
          el.src = `data:image/png;base64,${pngBase64}`;
        });
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(window.innerWidth));
        c.height = Math.max(1, Math.round(window.innerHeight));
        const ctx = c.getContext('2d');
        if (!ctx) return '';
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const url = c.toDataURL('image/jpeg', 0.45);
        return url.includes(',') ? url.split(',')[1] : '';
      }, base64);
      if (jpgBase64) {
        fs.writeFileSync(
          path.join(SMALL_SCREENSHOT_DIR, `${label}.jpg`),
          Buffer.from(jpgBase64, 'base64')
        );
      }
    }
    return base64;
  }

  async function waitForStreetCanvas(
    page: import('@playwright/test').Page,
    weather: 'clear' | 'snow' | 'rain' | 'wind',
    label: string
  ): Promise<void> {
    const stageLocator = page.locator('#studio-25d-canvas');
    await expect(stageLocator, `[${label}] sample closet stage must be outdoor`).toHaveAttribute(
      'data-stage-outdoor',
      'true'
    );
    if (weather === 'snow' || weather === 'rain' || weather === 'wind') {
      await expect
        .poll(
          async () =>
            page.evaluate((expectedWeather) => {
              const threeLayer = document.querySelector(
                `[data-testid="studio-three-stage-layer"][data-stage-outdoor="true"][data-weather-mode="${expectedWeather}"] .studio-three-stage-canvas`
              );
              const fallback2d = document.querySelector(
                `canvas[data-weather-foreground-canvas="true"][data-weather-mode="${expectedWeather}"]`
              );
              return Boolean(threeLayer || fallback2d);
            }, weather),
          {
            timeout: 15_000,
            message: `[${label}] expected mounted ${weather} weather canvas layer`,
          }
        )
        .toBe(true);
    } else {
      await expect
        .poll(
          async () =>
            page.evaluate(() =>
              Boolean(
                document.querySelector(
                  '[data-testid="studio-three-stage-layer"][data-stage-outdoor="true"] .studio-three-stage-canvas'
                )
              )
            ),
          { timeout: 15_000, message: `[${label}] expected mounted clear stage canvas` }
        )
        .toBe(true);
    }
    await page.evaluate(() => {
      window.dispatchEvent(new Event('ainvtry:before-screenshot'));
    });
  }

  /**
   * Share of small bright marks (drops, flakes, glints) on the calm floor left and right of the figure.
   * A pixel counts when it is clearly brighter than the median of its 13 px surroundings, so light,
   * colour and a figure that turned a little do not count.
   * With `againstBase64` it counts pixels whose small detail, bright or dark, differs from that picture:
   * a clear stage has glints of its own, and wind shows leaves and trails instead of white marks.
   */
  async function measureStageParticles(
    page: import('@playwright/test').Page,
    pngBase64: string,
    stageBox: { x: number; y: number; width: number; height: number },
    againstBase64: string | null = null
  ): Promise<number> {
    return page.evaluate(
      async ({ base, box, against }) => {
        const read = async (png: string) => {
          const img = new Image();
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = () => reject(new Error('Failed to decode stage screenshot'));
            img.src = `data:image/png;base64,${png}`;
          });
          const canvas = document.createElement('canvas');
          canvas.width = window.innerWidth;
          canvas.height = window.innerHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('No 2D context');
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const luma = (x: number, y: number) => {
            const p = (y * canvas.width + x) * 4;
            return data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
          };
          return (x: number, y: number) => {
            const around: number[] = [];
            for (let dy = -6; dy <= 6; dy += 1) {
              for (let dx = -6; dx <= 6; dx += 1) around.push(luma(x + dx, y + dy));
            }
            around.sort((m, n) => m - n);
            return luma(x, y) - around[84];
          };
        };
        const detail = await read(base);
        const other = against ? await read(against) : null;
        const y0 = Math.round(box.y + box.height * 0.41);
        const y1 = Math.round(box.y + box.height * 0.84);
        let bright = 0;
        let total = 0;
        for (const [from, to] of [
          [0.16, 0.33],
          [0.65, 0.79],
        ]) {
          const x0 = Math.round(box.x + box.width * from);
          const x1 = Math.round(box.x + box.width * to);
          for (let y = y0; y < y1; y += 1) {
            for (let x = x0; x < x1; x += 1) {
              const mark = detail(x, y);
              if (other ? Math.abs(mark - other(x, y)) > 14 : mark > 14) bright += 1;
              total += 1;
            }
          }
        }
        return total > 0 ? bright / total : 0;
      },
      { base: pngBase64, box: stageBox, against: againstBase64 }
    );
  }

  async function checkTabLabelContrastInRain(
    page: import('@playwright/test').Page,
    fullPngBase64: string,
    label: string
  ): Promise<void> {
    const result = await page.evaluate(async (pngBase64) => {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode tabbar rain screenshot'));
        el.src = `data:image/png;base64,${pngBase64}`;
      });
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d');
      if (!ctx) return { checked: 0, failures: ['no 2d canvas context'] };
      ctx.drawImage(img, 0, 0);
      const sx = img.width / window.innerWidth;
      const sy = img.height / window.innerHeight;
      const toLin = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      const lum = (r: number, g: number, b: number) =>
        0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
      const parseRgba = (raw: string): [number, number, number, number] | null => {
        const m = raw.match(/rgba?\(([^)]+)\)/i);
        if (!m) return null;
        const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
        if (parts.length < 3 || parts.slice(0, 3).some((n) => !Number.isFinite(n))) return null;
        return [parts[0], parts[1], parts[2], parts.length >= 4 && Number.isFinite(parts[3]) ? parts[3] : 1];
      };
      const blend = (fg: [number, number, number, number], bg: [number, number, number]): [number, number, number] => [
        fg[0] * fg[3] + bg[0] * (1 - fg[3]),
        fg[1] * fg[3] + bg[1] * (1 - fg[3]),
        fg[2] * fg[3] + bg[2] * (1 - fg[3]),
      ];

      const labels = Array.from(
        document.querySelectorAll<HTMLElement>('#floating-glass-tabbar .ui-bottom-tab-label')
      );
      const failures: string[] = [];
      for (const el of labels) {
        const r = el.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) continue;
        const px = Math.max(0, Math.floor(r.left * sx));
        const py = Math.max(0, Math.floor(r.top * sy));
        const pw = Math.max(1, Math.min(img.width - px, Math.ceil(r.width * sx)));
        const ph = Math.max(1, Math.min(img.height - py, Math.ceil(r.height * sy)));
        const data = ctx.getImageData(px, py, pw, ph).data;
        let minL = 1;
        let maxL = 0;
        for (let i = 0; i < data.length; i += 4) {
          const l = lum(data[i], data[i + 1], data[i + 2]);
          if (l < minL) minL = l;
          if (l > maxL) maxL = l;
        }
        const pixelRatio = (maxL + 0.05) / (minL + 0.05);
        if (pixelRatio < 4.5) {
          failures.push(`tab "${el.textContent?.trim()}" rendered pixel contrast ${pixelRatio.toFixed(2)}:1 < 4.5:1`);
        }

        const cs = window.getComputedStyle(el);
        const fg = parseRgba(cs.color);
        if (fg) {
          const layers: Array<[number, number, number, number]> = [];
          for (let cur: HTMLElement | null = el; cur; cur = cur.parentElement) {
            const bg = parseRgba(window.getComputedStyle(cur).backgroundColor);
            if (bg && bg[3] > 0) {
              layers.push(bg);
              if (bg[3] >= 0.99) break;
            }
          }
          let bgRgb: [number, number, number] =
            document.documentElement.dataset.theme === 'dark' ? [0, 0, 0] : [255, 255, 255];
          for (let i = layers.length - 1; i >= 0; i -= 1) bgRgb = blend(layers[i], bgRgb);
          const fgRgb = blend(fg, bgRgb);
          const l1 = lum(fgRgb[0], fgRgb[1], fgRgb[2]);
          const l2 = lum(bgRgb[0], bgRgb[1], bgRgb[2]);
          const domRatio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          if (domRatio < 4.5) {
            failures.push(`tab "${el.textContent?.trim()}" computed contrast ${domRatio.toFixed(2)}:1 < 4.5:1`);
          }
        }
      }
      return { checked: labels.length, failures };
    }, fullPngBase64);

    expect(result.checked, `[${label}] expected tab bar labels`).toBeGreaterThanOrEqual(3);
    expect(result.failures, `[${label}] tab bar label contrast failed in rain:\n${result.failures.join('\n')}`).toEqual([]);
  }

  test('sample closet outdoor clear, snow, rain and wind at 393 on the street', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    test.setTimeout(240_000);
    const weatherMock = await installWeatherMocks(page, 'sample', 'clear');
    let overrideFixture: StreetFixtureOverride | null = null;
    await installStreetOverrideRoutes(page, () => overrideFixture);
    await installSessionInitScript(page, {
      state: 'sample',
      initialLang: 'ko',
      initialTheme: 'light',
    });

    const weathers: ReadonlyArray<'clear' | 'snow' | 'rain' | 'wind'> = [
      'clear',
      'snow',
      'rain',
      'wind',
    ];
    let clearPngBase64 = '';
    let loaded = false;
    for (const weather of weathers) {
      overrideFixture = weather === 'wind' ? STREET_WIND_FIXTURE : null;
      const baseFixture: FirstScreenWeatherKey = weather === 'wind' ? 'clear' : weather;
      weatherMock.setFixture(baseFixture);
      if (!loaded) {
        await page.setViewportSize({ width: 393, height: 852 });
        await page.goto('/outfits?try=sample', { waitUntil: 'domcontentloaded' });
        loaded = true;
      } else {
        await applyReloadPrefs(page, 393, 852, 'ko', 'light');
      }
      await waitForFirstScreenReady(page, {
        state: 'sample',
        weather: baseFixture,
        lang: 'ko',
        theme: 'light',
      });
      const label = `sample-${weather}-393-ko-light`;
      await waitForStreetCanvas(page, weather, label);
      await expectStageTimeOfDay(page, 'day', label);
      const stageBox = await page.locator('#studio-25d-canvas').boundingBox();
      expect(stageBox, `[${label}] stage bounding box missing`).not.toBeNull();
      const fullPngBase64 = await captureFullPngOnce(page, label, true);

      if (weather === 'clear') {
        clearPngBase64 = fullPngBase64;
      } else {
        expect(clearPngBase64.length, 'missing clear baseline screenshot').toBeGreaterThan(0);
        const against = weather === 'wind' ? clearPngBase64 : null;
        const clearShare = await measureStageParticles(page, clearPngBase64, stageBox!, against);
        // Against itself the clear picture scores 0, so 0.3% of the floor is a real difference.
        const minExtra = weather === 'wind' ? 0.003 : 0.001;
        // One frame shows a random moment: up to three frames may show the particles.
        let share = await measureStageParticles(page, fullPngBase64, stageBox!, against);
        for (let extra = 0; extra < 2 && share < clearShare + minExtra; extra += 1) {
          const next = await captureFullPngOnce(page, label, false);
          share = Math.max(share, await measureStageParticles(page, next, stageBox!, against));
        }
        expect(
          share,
          `[${label}] ${(share * 100).toFixed(2)}% bright marks on the floor, clear has ${(clearShare * 100).toFixed(2)}%`
        ).toBeGreaterThanOrEqual(clearShare + minExtra);
      }

      if (weather === 'rain') {
        await checkTabLabelContrastInRain(page, fullPngBase64, label);
      }

      await runFirstScreenChecks(page, {
        state: 'sample',
        weather: baseFixture,
        width: 393,
        height: 852,
        lang: 'ko',
        theme: 'light',
        label,
      });
    }
  });

  test('sample closet outdoor snow, rain and wind at 360 and 412 on the street', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    test.setTimeout(240_000);
    const weatherMock = await installWeatherMocks(page, 'sample', 'snow');
    let overrideFixture: StreetFixtureOverride | null = null;
    await installStreetOverrideRoutes(page, () => overrideFixture);
    await installSessionInitScript(page, {
      state: 'sample',
      initialLang: 'ko',
      initialTheme: 'dark',
    });

    const views: ReadonlyArray<{
      weather: 'snow' | 'rain' | 'wind';
      width: number;
      height: number;
      lang: FirstScreenLang;
      theme: FirstScreenTheme;
    }> = [
      { weather: 'snow', width: 360, height: 740, lang: 'ko', theme: 'dark' },
      { weather: 'rain', width: 412, height: 846, lang: 'en', theme: 'dark' },
      { weather: 'wind', width: 360, height: 740, lang: 'ko', theme: 'dark' },
    ];
    let loaded = false;
    for (const vp of views) {
      overrideFixture = vp.weather === 'wind' ? STREET_WIND_FIXTURE : null;
      const baseFixture: FirstScreenWeatherKey = vp.weather === 'wind' ? 'clear' : vp.weather;
      weatherMock.setFixture(baseFixture);
      if (!loaded) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto('/outfits?try=sample', { waitUntil: 'domcontentloaded' });
        loaded = true;
      } else {
        await applyReloadPrefs(page, vp.width, vp.height, vp.lang, vp.theme);
      }
      await waitForFirstScreenReady(page, {
        state: 'sample',
        weather: baseFixture,
        lang: vp.lang,
        theme: vp.theme,
      });
      const label = `sample-${vp.weather}-${vp.width}-${vp.lang}-${vp.theme}`;
      await waitForStreetCanvas(page, vp.weather, label);
      const fullPngBase64 = await captureFullPngOnce(page, label, true);

      if (vp.weather === 'rain') {
        await checkTabLabelContrastInRain(page, fullPngBase64, label);
      }
      if (vp.width === 360 && vp.lang === 'ko') {
        const singleLine = await page.evaluate(() => {
          const msg = document.querySelector<HTMLElement>('[data-testid="first-guide-message"]');
          if (!msg || !msg.textContent?.trim()) return false;
          const cs = window.getComputedStyle(msg);
          const lh = Number.parseFloat(cs.lineHeight) || Number.parseFloat(cs.fontSize) * 1.3;
          return msg.getBoundingClientRect().height <= lh * 1.45;
        });
        expect(singleLine, `[${label}] first-guide-message must fit on one line at 360`).toBe(true);
      }

      await runFirstScreenChecks(page, {
        state: 'sample',
        weather: baseFixture,
        width: vp.width,
        height: vp.height,
        lang: vp.lang,
        theme: vp.theme,
        label,
      });
    }
  });

  test('sample closet outdoor heavy rain shows more drops than light rain at 393', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    test.setTimeout(240_000);
    const weatherMock = await installWeatherMocks(page, 'sample', 'clear');
    let overrideFixture: StreetFixtureOverride | null = null;
    await installStreetOverrideRoutes(page, () => overrideFixture);
    await installSessionInitScript(page, {
      state: 'sample',
      initialLang: 'ko',
      initialTheme: 'light',
    });

    const stage = page.locator('#studio-25d-canvas');
    await page.setViewportSize({ width: 393, height: 852 });
    await page.goto('/outfits?try=sample', { waitUntil: 'domcontentloaded' });
    await waitForFirstScreenReady(page, {
      state: 'sample',
      weather: 'clear',
      lang: 'ko',
      theme: 'light',
    });
    await waitForStreetCanvas(page, 'clear', 'sample-rain-compare-clear-393');
    const stageBox = await stage.boundingBox();
    expect(stageBox, 'clear stage bounding box missing').not.toBeNull();
    const clearPngBase64 = await captureFullPngOnce(page, 'sample-rain-compare-clear-393', false);

    const shares: Record<'light' | 'heavy', number> = { light: 0, heavy: 0 };
    for (const [level, fixture] of [
      ['light', STREET_LIGHT_RAIN_FIXTURE],
      ['heavy', STREET_HEAVY_RAIN_FIXTURE],
    ] as const) {
      overrideFixture = fixture;
      weatherMock.setFixture('rain');
      await applyReloadPrefs(page, 393, 852, 'ko', 'light');
      await waitForFirstScreenReady(page, {
        state: 'sample',
        weather: 'rain',
        lang: 'ko',
        theme: 'light',
      });
      const label = `sample-rain-${level}-393-ko-light`;
      await waitForStreetCanvas(page, 'rain', label);
      const pngBase64 = await captureFullPngOnce(page, label, true);
      const frames = [await measureStageParticles(page, pngBase64, stageBox!)];
      for (let extra = 0; extra < 2; extra += 1) {
        const next = await captureFullPngOnce(page, label, false);
        frames.push(await measureStageParticles(page, next, stageBox!));
      }
      shares[level] = frames.reduce((sum, value) => sum + value, 0) / frames.length;
      await runFirstScreenChecks(page, {
        state: 'sample',
        weather: 'rain',
        width: 393,
        height: 852,
        lang: 'ko',
        theme: 'light',
        label,
      });
    }

    const clearShare = await measureStageParticles(page, clearPngBase64, stageBox!);
    const text = `clear ${(clearShare * 100).toFixed(2)}%, light ${(shares.light * 100).toFixed(2)}%, heavy ${(shares.heavy * 100).toFixed(2)}%`;
    expect(shares.heavy, `heavy rain must be plainly visible: ${text}`).toBeGreaterThan(clearShare + 0.008);
    expect(shares.heavy, `heavy rain must show more than light rain: ${text}`).toBeGreaterThan(shares.light);
  });

  for (const scene of ['sunset', 'night'] as const) {
    test.describe(`at ${scene}`, () => {
      test.use({ scene });

      test(`sample closet outdoor rain at 393 on the street`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
        await installWeatherMocks(page, 'sample', 'rain');
        await installSessionInitScript(page, {
          state: 'sample',
          initialLang: 'ko',
          initialTheme: 'dark',
        });
        await page.setViewportSize({ width: 393, height: 852 });
        await page.goto('/outfits?try=sample', { waitUntil: 'domcontentloaded' });
        await waitForFirstScreenReady(page, {
          state: 'sample',
          weather: 'rain',
          lang: 'ko',
          theme: 'dark',
        });
        const label = `sample-rain-${scene}-393-ko-dark`;
        await waitForStreetCanvas(page, 'rain', label);
        await expectStageTimeOfDay(page, scene, label);
        const fullPngBase64 = await captureFullPngOnce(page, label, true);
        await checkTabLabelContrastInRain(page, fullPngBase64, label);
        await runFirstScreenChecks(page, {
          state: 'sample',
          weather: 'rain',
          width: 393,
          height: 852,
          lang: 'ko',
          theme: 'dark',
          label,
        });
      });
    });
  }

  test('closet and add-clothes sheet control contrast at 393 (ko light & en dark)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'First-screen pictures run only in ios-notch');
    test.setTimeout(90_000);
    await installWeatherMocks(page, 'finished', 'cold');
    await installSessionInitScript(page, {
      state: 'finished',
      token: finishedToken,
      initialLang: 'ko',
      initialTheme: 'light',
    });

    async function collectContrastFailures(
      scopeSelector: string,
      controlSelector: string,
      contextLabel: string
    ): Promise<{ checked: number; failures: string[] }> {
      // Sheets fade in: measure only when the opacity of every control stands still.
      const readOpacities = () =>
        page.evaluate(
          ({ scope, selector }) =>
            Array.from(document.querySelectorAll(`${scope}`))
              .flatMap((root) => Array.from(root.querySelectorAll(selector)))
              .map((el) => {
                let opacity = 1;
                for (let node: Element | null = el; node; node = node.parentElement) {
                  opacity *= Number.parseFloat(window.getComputedStyle(node).opacity || '1');
                }
                return opacity.toFixed(3);
              })
              .join(','),
          { scope: scopeSelector, selector: controlSelector }
        );
      let previous = '';
      let still = 0;
      for (let tries = 0; tries < 25 && still < 3; tries += 1) {
        const current = await readOpacities();
        still = current === previous ? still + 1 : 0;
        previous = current;
        await page.waitForTimeout(150);
      }
      return page.evaluate(
        ({ scope, selector, ctx }) => {
          type Rgba = { r: number; g: number; b: number; a: number };

          function clamp01(n: number): number {
            return Math.min(1, Math.max(0, n));
          }

          function parseColor(raw: string): Rgba | null {
            const val = raw.trim().toLowerCase();
            if (!val || val === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
            const rgbMatch = val.match(
              /^rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/
            );
            if (rgbMatch) {
              const aRaw = rgbMatch[4];
              const a = aRaw
                ? aRaw.endsWith('%')
                  ? clamp01(Number.parseFloat(aRaw) / 100)
                  : clamp01(Number.parseFloat(aRaw))
                : 1;
              return {
                r: Number.parseFloat(rgbMatch[1]),
                g: Number.parseFloat(rgbMatch[2]),
                b: Number.parseFloat(rgbMatch[3]),
                a,
              };
            }
            const srgbMatch = val.match(
              /^color\(srgb\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)(?:\s*\/\s*([0-9.]+%?))?\)$/
            );
            if (srgbMatch) {
              const aRaw = srgbMatch[4];
              const a = aRaw
                ? aRaw.endsWith('%')
                  ? clamp01(Number.parseFloat(aRaw) / 100)
                  : clamp01(Number.parseFloat(aRaw))
                : 1;
              return {
                r: clamp01(Number.parseFloat(srgbMatch[1])) * 255,
                g: clamp01(Number.parseFloat(srgbMatch[2])) * 255,
                b: clamp01(Number.parseFloat(srgbMatch[3])) * 255,
                a,
              };
            }
            return null;
          }

          function blend(src: Rgba, dst: Rgba): Rgba {
            const a = src.a + dst.a * (1 - src.a);
            if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
            return {
              r: (src.r * src.a + dst.r * dst.a * (1 - src.a)) / a,
              g: (src.g * src.a + dst.g * dst.a * (1 - src.a)) / a,
              b: (src.b * src.a + dst.b * dst.a * (1 - src.a)) / a,
              a,
            };
          }

          function channelToLinear(c: number): number {
            const v = c / 255;
            return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          }

          function luminance(c: Rgba): number {
            return (
              0.2126 * channelToLinear(c.r) +
              0.7152 * channelToLinear(c.g) +
              0.0722 * channelToLinear(c.b)
            );
          }

          function contrastRatio(fg: Rgba, bg: Rgba): number {
            const l1 = luminance(fg);
            const l2 = luminance(bg);
            const hi = Math.max(l1, l2);
            const lo = Math.min(l1, l2);
            return (hi + 0.05) / (lo + 0.05);
          }

          function isElementVisible(el: HTMLElement): boolean {
            if (el.closest('[hidden]')) return false;
            const cs = window.getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden') return false;
            if (Number.parseFloat(cs.opacity || '1') <= 0.01) return false;
            const r = el.getBoundingClientRect();
            if (r.width <= 1 || r.height <= 1) return false;
            return true;
          }

          function effectiveBackground(startEl: HTMLElement | null): Rgba {
            const theme = document.documentElement.getAttribute('data-theme');
            const fallback: Rgba =
              theme === 'dark' ? { r: 0, g: 0, b: 0, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
            const layers: Rgba[] = [];
            let cur: HTMLElement | null = startEl;
            while (cur) {
              const bg = parseColor(window.getComputedStyle(cur).backgroundColor);
              if (bg && bg.a > 0) {
                layers.push(bg);
                if (bg.a >= 0.99) break;
              }
              cur = cur.parentElement;
            }
            let out = fallback;
            for (let i = layers.length - 1; i >= 0; i -= 1) {
              out = blend(layers[i], out);
            }
            return out;
          }

          function describeElement(el: HTMLElement): string {
            const tag = el.tagName.toLowerCase();
            const id = el.id ? `#${el.id}` : '';
            const cls =
              typeof el.className === 'string' && el.className.trim()
                ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}`
                : '';
            const rawText = (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 28);
            return `${tag}${id}${cls}${rawText ? `("${rawText}")` : ''}`;
          }

          const root = document.querySelector<HTMLElement>(scope);
          if (!root) {
            return { checked: 0, failures: [`[${ctx}] Missing container ${scope}`] };
          }
          const nodes = Array.from(root.querySelectorAll<HTMLElement>(selector));
          const seen = new Set<HTMLElement>();
          const failures: string[] = [];
          let checked = 0;

          for (const el of nodes) {
            if (seen.has(el)) continue;
            seen.add(el);
            if (!isElementVisible(el)) continue;
            if (el.tagName === 'INPUT') {
              const type = (el.getAttribute('type') || 'text').toLowerCase();
              if (type === 'file' || type === 'hidden' || type === 'checkbox' || type === 'radio') {
                continue;
              }
            }
            const isFormControl =
              el.tagName === 'SELECT' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
            const hasText = Boolean((el.textContent || '').trim()) || isFormControl;
            if (!hasText) continue;

            const cs = window.getComputedStyle(el);
            const fillRaw = cs.getPropertyValue('-webkit-text-fill-color');
            const fgRaw =
              fillRaw && fillRaw !== 'inherit' && fillRaw !== 'initial' ? fillRaw : cs.color;
            const fg = parseColor(fgRaw);
            if (!fg) continue;

            const bg = effectiveBackground(el);
            const parentBg = effectiveBackground(el.parentElement);
            let opacity = 1;
            let cur: HTMLElement | null = el;
            while (cur) {
              const op = Number.parseFloat(window.getComputedStyle(cur).opacity || '1');
              if (Number.isFinite(op)) opacity *= op;
              cur = cur.parentElement;
            }
            const fgOnBg = blend(fg, bg);
            const compositedFg =
              opacity < 0.99 ? blend({ ...fgOnBg, a: opacity }, parentBg) : fgOnBg;
            const compositedBg =
              opacity < 0.99 ? blend({ ...bg, a: opacity }, parentBg) : bg;
            const ratio = contrastRatio(compositedFg, compositedBg);

            const isDisabled =
              el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true';
            const minRatio = isDisabled ? 2.5 : 4.5;
            checked += 1;

            if (ratio < minRatio) {
              failures.push(
                `[${ctx}] ${describeElement(el)} ${isDisabled ? '(disabled) ' : ''}contrast ${ratio.toFixed(2)}:1 < ${minRatio}:1 (fg=${fgRaw}, bg=rgb(${Math.round(compositedBg.r)},${Math.round(compositedBg.g)},${Math.round(compositedBg.b)}), op=${opacity.toFixed(2)})`
              );
            }
          }

          return { checked, failures };
        },
        { scope: scopeSelector, selector: controlSelector, ctx: contextLabel }
      );
    }

    const combos: ReadonlyArray<{ lang: FirstScreenLang; theme: FirstScreenTheme }> = [
      { lang: 'ko', theme: 'light' },
      { lang: 'en', theme: 'dark' },
    ];
    const closetSelector = [
      'select',
      '[role="combobox"]',
      '.inv-rarity-filter-chip',
      '.hig-filter-pill',
      '.hig-wardrobe-sub-pill',
      '.hig-wardrobe-sort-pill',
      '.sc-owner-chip',
      '.inv-mastery-trigger-pill',
      '.ai-closet-trigger-pill',
      '.store-check-entry-btn',
      '.sc-mode-segment-btn',
      '.sc-switcher-btn',
      '[role="radio"]',
      '[role="tab"]',
    ].join(', ');
    const sheetFieldSelector =
      'select, input, textarea, [role="combobox"], [role="tab"], [role="radio"], button, .acq-locked-badge';

    let loaded = false;
    for (const combo of combos) {
      if (!loaded) {
        await page.setViewportSize({ width: 393, height: 852 });
        await page.goto('/closet', { waitUntil: 'domcontentloaded' });
        loaded = true;
      } else {
        await applyReloadPrefs(page, 393, 852, combo.lang, combo.theme);
      }

      await expect
        .poll(
          async () =>
            page.evaluate(() => ({
              lang: document.documentElement.lang,
              theme: document.documentElement.dataset.theme,
            })),
          { timeout: 10_000 }
        )
        .toEqual({ lang: combo.lang, theme: combo.theme });
      await page.locator('.hig-closet-screen').waitFor({ state: 'visible', timeout: 15_000 });
      await page
        .locator('[data-rarity-filter-bar="true"] .inv-rarity-filter-chip')
        .first()
        .waitFor({ state: 'visible', timeout: 10_000 });
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          )
      );

      const label = `closet-393-${combo.lang}-${combo.theme}`;
      ensureShotDir();
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `${label}.png`),
        animations: 'disabled',
        fullPage: false,
      });
      await page.screenshot({
        path: path.join(SMALL_SCREENSHOT_DIR, `${label}.jpg`),
        type: 'jpeg',
        quality: 45,
        scale: 'css',
        animations: 'disabled',
        fullPage: false,
      });

      const closetRes = await collectContrastFailures('.hig-closet-screen', closetSelector, label);
      expect.soft(closetRes.checked, `[${label}] Expected visible closet controls`).toBeGreaterThan(0);

      const searchToggle = page.locator('[data-wardrobe-search-toggle="true"]');
      let toolbarRes = { checked: 0, failures: [] as string[] };
      if ((await searchToggle.count()) > 0 && (await searchToggle.isVisible())) {
        await searchToggle.click();
        await page.locator('#wardrobe-search-toolbar').waitFor({ state: 'visible', timeout: 5_000 });
        toolbarRes = await collectContrastFailures(
          '#wardrobe-search-toolbar',
          '.hig-wardrobe-sort-pill, .hig-wardrobe-search-input',
          `${label}-toolbar`
        );
        await searchToggle.click();
      }

      await page.locator('#open-add-garment-btn').click();
      await page.locator('[data-acq-entry-chooser="true"]').waitFor({ state: 'visible', timeout: 10_000 });
      const chooserRes = await collectContrastFailures(
        '[data-acq-entry-chooser="true"]',
        sheetFieldSelector,
        `${label}-add-chooser`
      );
      expect.soft(chooserRes.checked, `[${label}] Expected visible add-chooser controls`).toBeGreaterThan(0);

      await page.locator('[data-acq-entry="existing"]').click();
      await page.locator('[data-acq-existing-flow="true"]').waitFor({ state: 'visible', timeout: 10_000 });
      const existingRes = await collectContrastFailures(
        '[data-acq-existing-flow="true"]',
        sheetFieldSelector,
        `${label}-add-existing`
      );
      expect.soft(existingRes.checked, `[${label}] Expected visible add-existing controls`).toBeGreaterThan(0);

      await page.keyboard.press('Escape');
      const allFailures = [
        ...closetRes.failures,
        ...toolbarRes.failures,
        ...chooserRes.failures,
        ...existingRes.failures,
      ];
      expect
        .soft(allFailures, `[${label}] Control contrast violations:\n${allFailures.join('\n')}`)
        .toEqual([]);
    }
  });
});

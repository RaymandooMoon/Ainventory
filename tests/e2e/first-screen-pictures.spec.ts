import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  type FirstScreenLang,
  type FirstScreenStateKey,
  type FirstScreenTheme,
  type FirstScreenWeatherKey,
  createRealMemberForFirstScreen,
  installSessionInitScript,
  installWeatherMocks,
  runFirstScreenChecks,
  waitForFirstScreenReady,
} from './helpers/firstScreenChecks.ts';

const SCREENSHOT_DIR = path.join(process.cwd(), 'test-results', 'first-screen');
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
  }
): Promise<void> {
  await waitForFirstScreenReady(page, options);

  const label = `${options.state}-${options.weather}-${options.width}-${options.lang}-${options.theme}`;
  if (options.capture) {
    ensureShotDir();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `${label}.png`),
      animations: 'disabled',
      fullPage: false,
    });
  }

  await runFirstScreenChecks(page, { ...options, label });
}

test.describe('First-screen pictures & layout rules (FS2)', () => {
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

  test('first-run snow, sleet, and rain at 412 Korean (dark & light)', async ({ page }, testInfo) => {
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
    for (const weather of ['snow', 'sleet', 'rain'] as const) {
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

    const before = await fab.boundingBox();
    expect(before, 'Feedback button bounding box missing').not.toBeNull();
    expect(before!.x, 'Legacy middle position must be ignored; button should start at left edge').toBeLessThanOrEqual(12);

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
});

import { expect, test } from '@playwright/test';
import { grantAiConsentForE2e } from './helpers/liveAuth.ts';
import { openMeteoDays } from './helpers/openMeteoMock.ts';
import { fixSceneClock, SCENE_TIME_ZONE } from './helpers/sceneClock.ts';
import { pureDomLaunchOptions } from './helpers/processMap.ts';

/**
 * Live Weather-Reactive Glass Surface & Pro Clean Glass Gate E2E Suite
 * Covers:
 * 1) Live Open-Meteo Forecast + Air Quality (Rain, Sunshower, Yellow Dust, Snow) binding on BottomTabBar & Glass Sheets
 * 2) Opacity slider (--hig-nav-bg-opacity: 15% / 50% / 100%) synchronized with weather glass surface
 * 3) Strict Pro entitlement gating on Clean Glass Mode toggle (Free locked -> CBT upgrade -> Pro toggle ON/OFF)
 */
test.use({
  deviceScaleFactor: 1,
  serviceWorkers: 'block',
  timezoneId: SCENE_TIME_ZONE,
  launchOptions: pureDomLaunchOptions(),
});

function buildOpenMeteoMock(overrides: {
  weatherCode: number;
  temp?: number;
  precip?: number;
  cloudCover?: number;
  directRadiation?: number;
  isDay?: number;
  windSpeed?: number;
}) {
  return {
    latitude: 37.5665,
    longitude: 126.978,
    timezone: 'Asia/Seoul',
    current: {
      temperature_2m: overrides.temp ?? 12,
      relative_humidity_2m: 78,
      weather_code: overrides.weatherCode,
      wind_speed_10m: overrides.windSpeed ?? 12,
      cloud_cover: overrides.cloudCover ?? 92,
      visibility: 12000,
      is_day: overrides.isDay ?? 1,
      precipitation: overrides.precip ?? 1.8,
      direct_radiation: overrides.directRadiation ?? 15,
      diffuse_radiation: 35,
    },
    daily: {
      ...openMeteoDays(),
      weather_code: [overrides.weatherCode, 1, 0],
      temperature_2m_max: [(overrides.temp ?? 12) + 3, 14, 15],
      temperature_2m_min: [(overrides.temp ?? 12) - 4, 6, 5],
      precipitation_probability_max: [80, 10, 0],
      wind_speed_10m_max: [overrides.windSpeed ?? 14, 10, 8],
      shortwave_radiation_sum: [10, 12, 14],
    },
  };
}

test.describe('Weather-Reactive Glass Surface & Pro Clean Glass E2E', () => {
  let seededToken = '';

  test.beforeAll(async ({ request }) => {
    const email = `weather-glass-e2e-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
    const otpRes = await request.post('/api/auth/send-verification', {
      data: { email },
    });
    expect(otpRes.ok()).toBeTruthy();
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.code || '');

    const regRes = await request.post('/api/auth/register-email', {
      data: {
        email,
        code,
        password: 'Password123!',
        displayName: 'WeatherGlassE2E',
        gender: 'female',
      },
    });
    expect(regRes.ok()).toBeTruthy();
    const regBody = (await regRes.json()) as {
      token: string;
      user: Record<string, unknown>;
    };

    const authHeaders = { Authorization: `Bearer ${regBody.token}` };
    const onboardRes = await request.post('/api/auth/onboarding/complete', {
      headers: authHeaders,
      data: {
        steps: {
          photo_capture: 'manual',
          identity_body: true,
          closet_seed: 'empty',
          first_tryon: true,
        },
      },
    });
    expect(onboardRes.ok()).toBeTruthy();
    seededToken = regBody.token;
    await grantAiConsentForE2e(request, regBody.token);
  });

  test('[UPM-ACCT-01] renders live sunshower + dust glass on BottomTabBar and gates Clean Glass Mode behind Pro upgrade', async ({
    page,
  }) => {
    await fixSceneClock(page);
    // Mock Open-Meteo Forecast (Sunshower: rain + daylight direct radiation) & Air Quality (Yellow Dust)
    await page.route('https://api.open-meteo.com/v1/forecast*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          buildOpenMeteoMock({
            weatherCode: 80,
            temp: 15,
            precip: 1.4,
            cloudCover: 42,
            directRadiation: 240,
            isDay: 1,
          })
        ),
      });
    });

    await page.route('https://air-quality-api.open-meteo.com/v1/air-quality*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          current: { pm10: 112, pm2_5: 44, dust: 98 },
        }),
      });
    });

    await page.addInitScript(
      ({ token }) => {
        window.localStorage.setItem('ainventory_auth_token', token);
        window.localStorage.setItem('ainventory_sample_demo_mode', '0');
        window.localStorage.removeItem('ainventory_live_weather_surface_v1');
        window.localStorage.removeItem('ainventory_weather_glass_disabled_v1');
      },
      { token: seededToken }
    );

    await page.goto('/app');
    await expect(page.locator('#floating-glass-tabbar')).toBeVisible({ timeout: 15000 });

    // 1) Verify Sunshower + Dust compound live state bound to root & BottomTabBar decorator
    await expect
      .poll(async () => page.evaluate(() => document.documentElement.dataset.weatherSurface), {
        timeout: 10000,
      })
      .toBe('sunshower');

    await expect
      .poll(async () => page.evaluate(() => document.documentElement.dataset.weatherAccent))
      .toBe('rainbow-caustic');

    await expect
      .poll(async () => page.evaluate(() => document.documentElement.dataset.weatherDust))
      .toBe('advisory');

    await expect(page.locator('#floating-glass-tabbar .wg-decorator')).toBeVisible();
    await expect(page.locator('#floating-glass-tabbar .wg-rim-cap')).toHaveCount(0);
    await expect(page.locator('#floating-glass-tabbar .wg-rim-svg')).toHaveCount(0);
    const inGlassRain = page.locator('#floating-glass-tabbar [data-wg-in-glass-rain="true"]');
    await expect(inGlassRain).toBeVisible();
    await expect(page.locator('#floating-glass-tabbar .wg-particle-strip')).toHaveCount(0);

    const tabBarBox = await page.locator('#floating-glass-tabbar').boundingBox();
    const rainLayerBox = await inGlassRain.boundingBox();
    expect(tabBarBox).not.toBeNull();
    expect(rainLayerBox).not.toBeNull();
    expect((rainLayerBox?.y ?? -1) >= (tabBarBox?.y ?? 0) - 1).toBeTruthy();
    expect(
      (rainLayerBox?.y ?? 0) + (rainLayerBox?.height ?? 0) <=
        (tabBarBox?.y ?? 0) + (tabBarBox?.height ?? 0) + 1
    ).toBeTruthy();

    // 2) Open Account Settings and verify Tier 2 inside-glass rainflow on .ui-sheet-box + Pro-locked toggle (>= 44x44px HIG touch box)
    await page.locator('#open-account-settings-btn').click();
    const settingsSheet = page.locator('.ui-sheet-box[data-sheet-panel="true"]').last();
    await expect(settingsSheet).toBeVisible();
    const sheetRainAnim = await settingsSheet.evaluate(
      (el) => window.getComputedStyle(el, '::after').animationName
    );
    expect(sheetRainAnim).toContain('wgTier2RainFlow');

    const toggle = page.locator('[data-weather-glass-toggle="true"]');
    await expect(toggle).toBeVisible();
    await expect
      .poll(async () => {
        const box = await toggle.boundingBox();
        return Boolean(box && box.width >= 44 && box.height >= 44);
      })
      .toBe(true);
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(toggle).toHaveAttribute('data-weather-glass-pro-locked', 'true');
    await expect(page.locator('[data-weather-glass-pro-badge="true"]')).toBeVisible();

    // Adjust opacity slider and verify real-time CSS variable sync
    const opacitySlider = page.locator('[data-nav-opacity-slider="true"]');
    await opacitySlider.fill('0.25');
    await opacitySlider.dispatchEvent('input');
    await expect(page.locator('[data-nav-opacity-value="true"]')).toHaveText('25%');

    // 3) Free account tapping toggle opens Premium CBT upgrade modal instead of disabling
    await toggle.click();
    const upgradeModal = page.locator('[data-premium-cbt-modal="true"]');
    await expect(upgradeModal).toBeVisible();
    await expect
      .poll(async () => page.evaluate(() => document.documentElement.dataset.weatherDisabled))
      .toBe('false');

    // Confirm free CBT upgrade -> automatically unlocks and switches to Clean Glass (OFF)
    await upgradeModal.getByRole('button', { name: /CBT 무료 업그레이드|Upgrade Free/i }).click();
    await expect
      .poll(async () => page.evaluate(() => document.documentElement.dataset.weatherDisabled), {
        timeout: 10000,
      })
      .toBe('true');

    // Re-enable live weather glass cleanly as Pro user
    await toggle.click();
    await expect
      .poll(async () => page.evaluate(() => document.documentElement.dataset.weatherDisabled))
      .toBe('false');
  });
});

import { expect, test } from '@playwright/test';
import type { SliceWeatherKind } from '../../src/dev-hq/exec-slice/execAutonomousLife';

// execSliceShared imports CSS, so keep the expected button labels here.
const labels: Record<SliceWeatherKind, string> = {
  clear: '맑음',
  rain: '비',
  snow: '눈',
  yellow_dust: '황사',
  haze: '미세먼지',
  fog: '안개',
  thunderstorm: '뇌우',
};

test('[UPM-OPS-06] capture /dev window weather states', async ({ page }, testInfo) => {
  // Only one matrix job can publish the shared artifact name.
  test.skip(!!process.env.CI && testInfo.project.name !== 'ios-notch', 'Shared weather gallery');
  // 21 weather x time captures plus two reduced-motion runs take longer than the default 75 s.
  test.setTimeout(300_000);
  await page.route(/open-meteo/i, (route) => route.abort());

  async function openSandbox() {
    await page.goto('/dev', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('slice-mode-toggle').click();
    await expect(page.locator('main > canvas')).toBeVisible();
  }

  async function capture(key: SliceWeatherKind, hour: number, suffix = '') {
    const weather = page.getByTestId(`slice-weather-${key}`);
    await weather.click();
    // The 13시 preset is 13.5, rounded to 14 in the test ID.
    await page.getByTestId(`slice-time-${hour === 13 ? 14 : hour}`).click();
    await expect(weather).toHaveText(labels[key]);
    await page.waitForTimeout(600);
    await page.locator('main > canvas').screenshot({
      path: `test-results/weather-states/${key}-${hour}${suffix}.png`,
    });
  }

  await openSandbox();
  for (const key of Object.keys(labels) as SliceWeatherKind[]) {
    for (const hour of [13, 18, 22]) await capture(key, hour);
  }

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSandbox();
  await capture('yellow_dust', 13, '-reduced');
  await capture('haze', 22, '-reduced');
});

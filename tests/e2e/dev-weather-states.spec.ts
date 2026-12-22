import { expect, test } from '@playwright/test';
import type { SliceWeatherKind, SliceWeatherLevel } from '../../src/dev-hq/exec-slice/execAutonomousLife';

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
  // 21 weather x time + 12 level-comparison + 2 reduced-motion captures take longer than 75 s.
  test.setTimeout(300_000);
  await page.route(/open-meteo/i, (route) => route.abort());

  async function openSandbox() {
    await page.goto('/dev', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('slice-mode-toggle').click();
    await expect(page.locator('main > canvas')).toBeVisible();
  }

  async function capture(key: SliceWeatherKind, hour: number, suffix = '', level?: SliceWeatherLevel) {
    const weather = page.getByTestId(`slice-weather-${key}`);
    await weather.click();
    if (level !== undefined) {
      const levelBtn = page.getByTestId(`slice-level-${level}`);
      await levelBtn.click();
      await expect(levelBtn).toHaveAttribute('aria-pressed', 'true');
    }
    // The 13시 preset is 13.5, rounded to 14 in the test ID.
    await page.getByTestId(`slice-time-${hour === 13 ? 14 : hour}`).click();
    await expect(weather).toHaveText(labels[key]);
    // Shorter settle when only stepping levels on the same hour keeps total run well inside 5 min.
    await page.waitForTimeout(level !== undefined ? 350 : 500);
    await page.locator('main > canvas').screenshot({
      path: `test-results/weather-states/${key}-${hour}${suffix}.png`,
    });
  }

  await openSandbox();
  for (const key of Object.keys(labels) as SliceWeatherKind[]) {
    for (const hour of [13, 18, 22]) await capture(key, hour);
    if (key === 'clear') {
      await expect(page.getByTestId('slice-level-1')).toHaveCount(0);
    } else if (key === 'rain') {
      await expect(page.getByTestId('slice-level-2')).toHaveAttribute('aria-pressed', 'true');
    }
  }

  const levelComparisons: readonly { key: SliceWeatherKind; hour: number }[] = [
    { key: 'rain', hour: 18 },
    { key: 'yellow_dust', hour: 13 },
    { key: 'haze', hour: 13 },
    { key: 'snow', hour: 22 },
  ];
  for (const { key, hour } of levelComparisons) {
    for (const level of [1, 2, 3] as const) {
      await capture(key, hour, `-l${level}`, level);
    }
  }

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSandbox();
  await capture('yellow_dust', 13, '-reduced');
  await capture('haze', 22, '-reduced');
});

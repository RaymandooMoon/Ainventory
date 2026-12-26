import { expect } from '@playwright/test';
import { test } from './helpers/sceneClock.ts';

test.describe('First guide bar', () => {
  test('[UPM-STUDIO-01] on a PC window the guide bar covers neither the 360 slider nor the tab bar', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 813 });
    await page.goto('/outfits?try=sample');

    const bar = page.locator('.fg-bar');
    await expect(bar).toBeVisible({ timeout: 20_000 });
    const slider = page.getByRole('slider').first();
    await expect(slider).toBeVisible();

    const barBox = (await bar.boundingBox())!;
    const sliderBox = (await slider.boundingBox())!;
    const navBox = (await page.locator('.hig-bottom-tab-bar, nav').last().boundingBox())!;
    expect(sliderBox.y + sliderBox.height).toBeLessThanOrEqual(barBox.y);
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(navBox.y);
  });
});

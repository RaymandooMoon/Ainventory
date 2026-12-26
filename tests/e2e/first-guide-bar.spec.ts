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

  test('on a phone the feedback button leaves the guide card free and the top buttons stay on screen', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'phone widths need one project');
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.goto('/outfits?try=sample');
    const card = page.locator('[data-testid="first-guide-bar"]');
    const feedback = page.locator('[data-testid="cbt-cloud-fab"]');
    const account = page.getByRole('button', { name: '계정 설정' });
    await expect(card).toBeVisible({ timeout: 20_000 });

    for (const [width, height] of [
      [390, 844],
      [430, 932],
      [360, 740],
      [320, 640],
      [390, 560],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(async () => {
        const c = (await card.boundingBox())!;
        const f = (await feedback.boundingBox())!;
        const overlapW = Math.min(c.x + c.width, f.x + f.width) - Math.max(c.x, f.x);
        const overlapH = Math.min(c.y + c.height, f.y + f.height) - Math.max(c.y, f.y);
        const place = await page.evaluate(() => {
          const stage = document.getElementById('studio-25d-canvas')?.getBoundingClientRect();
          const flow = document.querySelector('.hig-native-shell')?.getAttribute('data-first-guide-flow');
          return `guide ${flow || 'fixed'}, stage ${Math.round(stage?.top ?? -1)}-${Math.round(stage?.bottom ?? -1)}, scrolled ${Math.round(window.scrollY)}, window ${window.innerWidth}x${window.innerHeight}`;
        });
        expect(
          Math.min(overlapW, overlapH),
          `button ${Math.round(f.x)},${Math.round(f.y)} over the guide card ${Math.round(c.y)}-${Math.round(c.y + c.height)} at ${width}x${height} (${place})`
        ).toBeLessThanOrEqual(0);
        const a = (await account.boundingBox())!;
        expect(a.x + a.width, `account button cut at ${width}`).toBeLessThanOrEqual(width);
      }).toPass({ timeout: 8_000 });
    }
  });
});

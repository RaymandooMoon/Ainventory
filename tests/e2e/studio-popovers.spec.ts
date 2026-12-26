import { expect } from '@playwright/test';
import { test } from './helpers/sceneClock.ts';

test('the style note and the density bubble stay inside a low stage', async ({ page }) => {
  // The size of the studio frame on the homepage of a PC
  await page.setViewportSize({ width: 926, height: 632 });
  await page.goto('/login?try=sample');
  const stage = page.locator('#studio-25d-canvas');
  await expect(stage).toBeVisible({ timeout: 40000 });
  const expectInside = async (bubble: string) => {
    await expect
      .poll(async () => {
        const [bubbleBox, stageBox] = [await page.locator(bubble).boundingBox(), await stage.boundingBox()];
        return bubbleBox!.y >= stageBox!.y;
      })
      .toBe(true);
  };
  for (const [button, bubble] of [
    ['[data-studio-rationale-trigger="true"]', '[data-outfit-rationale-card="true"]'],
    ['[data-studio-density-trigger="true"]', '[data-studio-density-bar="true"]'],
  ]) {
    await page.locator(button).click();
    await expect(page.locator(bubble)).toBeVisible();
    await expectInside(bubble);
    const openHeight = (await page.locator(bubble).boundingBox())!.height;
    // The window gets lower, then taller, while the bubble is open
    await page.setViewportSize({ width: 926, height: 520 });
    await expectInside(bubble);
    await page.setViewportSize({ width: 926, height: 632 });
    await expectInside(bubble);
    await expect.poll(async () => (await page.locator(bubble).boundingBox())!.height).toBe(openHeight);
    await page.keyboard.press('Escape');
    await expect(page.locator(bubble)).toBeHidden();
  }
});

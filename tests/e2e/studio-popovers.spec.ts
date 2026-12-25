import { expect, test } from '@playwright/test';

test('the style note and the density bubble stay inside a low stage', async ({ page }) => {
  // The size of the studio frame on the homepage of a PC
  await page.setViewportSize({ width: 926, height: 632 });
  await page.goto('/login?try=sample');
  const stage = page.locator('#studio-25d-canvas');
  await expect(stage).toBeVisible({ timeout: 40000 });
  for (const [button, bubble] of [
    ['[data-studio-rationale-trigger="true"]', '[data-outfit-rationale-card="true"]'],
    ['[data-studio-density-trigger="true"]', '[data-studio-density-bar="true"]'],
  ]) {
    await page.locator(button).click();
    await expect(page.locator(bubble)).toBeVisible();
    const [bubbleBox, stageBox] = [await page.locator(bubble).boundingBox(), await stage.boundingBox()];
    expect(bubbleBox!.y).toBeGreaterThanOrEqual(stageBox!.y);
    await page.keyboard.press('Escape');
    await expect(page.locator(bubble)).toBeHidden();
  }
});

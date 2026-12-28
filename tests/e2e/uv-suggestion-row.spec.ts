import { expect } from '@playwright/test';
import { installSessionInitScript } from './helpers/firstScreenChecks.ts';
import { test } from './helpers/sceneClock.ts';

test.use({ serviceWorkers: 'block' });

for (const view of [
  { width: 390, height: 844, lang: 'ko' as const, heat: '폭염', bad: '쾌적' },
  { width: 1440, height: 813, lang: 'en' as const, heat: 'Heatwave', bad: 'comfortable' },
]) {
  test(`heatwave simulation keeps the UV row inside the stage at ${view.width}`, async ({ page }) => {
    // The simulated weather comes from the test server; the forecast service is not needed.
    await page.route(/open-meteo\.com/, (route) => route.abort());
    await installSessionInitScript(page, { state: 'sample', initialLang: view.lang, initialTheme: 'dark' });
    await page.setViewportSize({ width: view.width, height: view.height });
    await page.goto('/outfits?try=sample', { waitUntil: 'domcontentloaded' });
    const capsule = page.locator('[data-atelier-weather-capsule="true"]');
    await capsule.click();
    await page.locator('select[data-weather-scenario-select="true"]').selectOption({ label: view.heat });
    await expect(page.getByRole('dialog')).toContainText('UV 9');
    await expect(page.getByRole('dialog')).not.toContainText(view.bad);
    await page.keyboard.press('Escape');

    const row = page.locator('[data-uv-suggestion-card="true"]');
    await expect(row).toBeVisible();
    await expect(page.locator('body')).not.toContainText('[object Object]');
    const box = (await row.boundingBox())!;
    const stage = (await page.locator('.studio-2d-vton-viewer').boundingBox())!;
    const menu = (await page.locator('#floating-glass-tabbar').boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(60);
    expect(box.y + box.height).toBeLessThanOrEqual(stage.y + stage.height + 1);
    expect(box.y + box.height).toBeLessThanOrEqual(menu.y);

    const item = row.locator('button[aria-pressed]').first();
    await expect(item).toHaveAttribute('aria-pressed', 'false');
    await item.click();
    await expect(item).toHaveAttribute('aria-pressed', 'true');
  });
}

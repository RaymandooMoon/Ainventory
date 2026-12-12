// [UPM-OPS-06] /dev opens the executive suite; the former 16-person office moved to /dev-office
import { expect, test } from '@playwright/test';

test.describe('/dev is the executive suite', () => {
  test('[UPM-OPS-06] /dev renders the executive suite, not the old office', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.goto('/dev', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('slice-ops-strip')).toBeVisible();
    await expect(page.locator('[data-devhq-root]')).toHaveCount(0);
    expect(pageErrors.filter((m) => !/open-meteo|Failed to fetch/i.test(m))).toEqual([]);
  });

  test('[UPM-OPS-05] the former office still opens at /dev-office', async ({ page }) => {
    await page.goto('/dev-office', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-devhq-root="ready"]')).toBeVisible();
  });
});

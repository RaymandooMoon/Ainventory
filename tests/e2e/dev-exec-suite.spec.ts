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

  test('[UPM-OPS-06] /dev Avatar Casting Studio pre-selects the 3 existing executives and seats updated avatars', async ({ page }) => {
    await page.goto('/dev', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('slice-open-avatar-studio').click();
    const studio = page.getByTestId('avatar-casting-studio');
    await expect(studio).toBeVisible();
    await expect(studio.getByTestId('casting-slot-0')).toContainText('Anchor');
    await expect(studio.getByTestId('casting-slot-1')).toContainText('Mirror');
    await expect(studio.getByTestId('casting-slot-2')).toContainText('Forge');
    await studio.getByTestId('casting-avatar-pulse').click();
    await studio.getByTestId('casting-pose-seated').click();
    await studio.getByTestId('casting-slot-2').click();
    await studio.getByTestId('casting-avatar-voxel').click();
    await expect(studio.getByTestId('casting-submit-btn')).toContainText('3명 사무실에 앉히기');
    await studio.getByTestId('casting-submit-btn').click();
    await expect(studio).toHaveCount(0);
  });

  test('[UPM-OPS-06] spectator showcase mode hides ops chrome and exposes Mooncrew funnel card + avatar preview', async ({ page }) => {
    await page.goto('/dev', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('slice-spectator-toggle').click();
    await expect(page.getByTestId('slice-public-header')).toBeVisible();
    const funnel = page.getByTestId('slice-mooncrew-funnel-cta');
    await expect(funnel).toBeVisible();
    await expect(funnel.locator('a[href="/hq/"]')).toBeVisible();
    await page.getByTestId('slice-funnel-avatar-preview').click();
    await expect(page.getByTestId('avatar-casting-studio')).toBeVisible();
    await page.getByTestId('casting-close-btn').click();
    await page.getByTestId('slice-exit-public-view').click();
    await expect(page.getByTestId('slice-top-header')).toBeVisible();
  });

  test('[UPM-OPS-05] the former office still opens at /dev-office', async ({ page }) => {
    await page.goto('/dev-office', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-devhq-root="ready"]')).toBeVisible();
  });
});

// [UPM-HQ-06] /dev-slice?source=mooncrew shows a Mooncrew office and never the iNVTRY operator data
import { expect, test } from '@playwright/test';

test.describe('[UPM-HQ-06] Mooncrew office in the executive suite', () => {
  test('[UPM-HQ-06] customer mode stays public, branded and off the office-platform API', async ({ page }) => {
    const officePlatformCalls: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/office-platform/')) officePlatformCalls.push(req.url());
    });
    await page.goto('/dev-slice/?source=mooncrew');
    await expect(page).toHaveTitle(/^Mooncrew/);
    await expect(page.getByText('LIVE · 내 AI 동료들')).toBeVisible();
    await expect(page.getByTestId('slice-exit-public-view')).toHaveCount(0);
    await page.waitForTimeout(1500);
    expect(officePlatformCalls).toEqual([]);
  });

  test('[UPM-HQ-06] without an open Mooncrew the panel points back to /hq', async ({ page }) => {
    await page.goto('/dev-slice/?source=mooncrew');
    const panel = page.getByTestId('mooncrew-office-panel');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('mooncrew-office-cta')).toHaveAttribute('href', '/hq/');
    await expect(page.getByTestId('mooncrew-approval')).toHaveCount(0);
  });

  test('[UPM-HQ-06] the default executive suite is unchanged without the flag', async ({ page }) => {
    await page.goto('/dev-slice/');
    await expect(page).not.toHaveTitle(/^Mooncrew/);
  });
});

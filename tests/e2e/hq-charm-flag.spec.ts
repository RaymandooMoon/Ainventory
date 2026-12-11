// [UPM-HQ-04] Charm view stays behind VITE_HQ_CHARM: the default build keeps /hq on the connect page
import { expect, test } from '@playwright/test';

test.describe('[UPM-HQ-04] HQ Charm view flag', () => {
  test('[UPM-HQ-04] ?view=charm still opens /connect when the build has no VITE_HQ_CHARM', async ({ page }) => {
    await page.goto('/hq/?view=charm');
    await expect(page.getByTestId('hq-connect-page')).toBeVisible();
    await expect(page.getByTestId('hq-charm-page')).toHaveCount(0);
  });
});

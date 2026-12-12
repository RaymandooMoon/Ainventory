// [UPM-HQ-05] Mooncrew privacy policy and terms are reachable from /connect (decision D12)
import { expect, test } from '@playwright/test';

test.describe('[UPM-HQ-05] HQ legal pages', () => {
  test('[UPM-HQ-05] /connect links to the privacy policy, which switches language', async ({ page }) => {
    await page.goto('/hq/');
    await page.getByTestId('hq-connect-privacy').click();
    const privacy = page.getByTestId('hq-legal-privacy');
    await expect(privacy).toBeVisible();
    await expect(privacy.getByRole('heading', { level: 1 })).toContainText('Mooncrew');
    await expect(privacy).not.toContainText('{{');

    await page.goto('/hq/?view=terms&lang=ko');
    await expect(page.getByTestId('hq-legal-terms').getByRole('heading', { level: 1 })).toHaveText('Mooncrew 이용약관 (베타)');
  });
});

import { expect, test } from '@playwright/test';
import { CARBON_DOM_CONTRACT } from '../../src/contracts/carbonDesignContract.ts';
import { loginAsLiveMember } from './helpers/liveAuth.ts';

test.describe('Garment Life timeline', () => {
  test('[UPM-CLOSET-09] member opens garment life sheet, adds a wash, sees it, and deletes it', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const token = await loginAsLiveMember(page);
    const authHeaders = { Authorization: `Bearer ${token}` };

    const meRes = await page.request.get('/api/auth/me', { headers: authHeaders });
    expect(meRes.ok()).toBeTruthy();
    const meJson = (await meRes.json()) as { user?: { defaultCloset?: string } };
    const targetCloset = String(meJson.user?.defaultCloset || 'husband');

    const garmentName = `E2E 기록 테스트 코트 ${Date.now()}`;
    const createRes = await page.request.post('/api/garments', {
      headers: authHeaders,
      data: {
        closet_owner: targetCloset,
        name: garmentName,
        brand: 'TESTBRAND',
        category: 'outer',
        subcategory: 'coat',
        color_name: '블랙',
        color_hex: '#1D1D1F',
        fabric: 'Wool',
        price: 300000,
      },
    });
    expect(createRes.status()).toBe(201);
    const { garment: created } = (await createRes.json()) as { garment: { id: number } };
    expect(created?.id).toBeTruthy();

    try {
      await page.goto('/closet');
      const card = page
        .locator(`#${CARBON_DOM_CONTRACT.wardrobeGridId} .hig-wardrobe-card`, {
          hasText: garmentName,
        })
        .first();
      await expect(card).toBeVisible();
      await card.click();

      const detailSheet = page.locator(`#${CARBON_DOM_CONTRACT.garmentDetailSheetId}`);
      await expect(detailSheet).toBeVisible();

      const openLifeBtn = detailSheet.locator('[data-open-garment-life-btn="true"]');
      await expect(openLifeBtn).toBeVisible();
      await openLifeBtn.click();

      const lifeSheet = page.locator('[data-garment-life-sheet="true"]');
      await expect(lifeSheet).toBeVisible();
      await expect(lifeSheet).toContainText('이 옷의 시작과 끝');

      const washRow = lifeSheet.locator('[data-life-row="wash"]');
      await expect(washRow).toContainText('기록 없음');

      // Add a wash event
      await lifeSheet.locator('[data-life-add-wash-btn="true"]').click();
      const washForm = lifeSheet.locator('[data-life-inline-form="wash"]');
      await expect(washForm).toBeVisible();
      await washForm.locator('[data-life-wash-method="dry_clean"]').click();

      const createLifePromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/garments/${created.id}/life`) &&
          res.request().method() === 'POST'
      );
      await washForm.locator('[data-life-form-save-btn="true"]').click();
      const createLifeRes = await createLifePromise;
      expect(createLifeRes.status()).toBe(201);

      await expect(washRow).toContainText('1회');
      await expect(washRow).toContainText('드라이클리닝');

      // Delete the wash event with in-place confirm
      await washRow.locator('[data-life-event-delete-btn]').first().click();
      await expect(washRow).toContainText('지울까요?');

      const deleteLifePromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/garments/${created.id}/life/`) &&
          res.request().method() === 'DELETE'
      );
      await washRow.locator('[data-life-event-confirm-delete-btn]').first().click();
      const deleteLifeRes = await deleteLifePromise;
      expect(deleteLifeRes.status()).toBe(200);

      await expect(washRow).toContainText('기록 없음');
      expect(pageErrors).toEqual([]);
    } finally {
      await page.request.delete(`/api/garments/${created.id}`, { headers: authHeaders });
    }
  });
});

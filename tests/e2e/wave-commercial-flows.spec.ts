import { expect, test } from '@playwright/test';
import { grantAiConsentForE2e } from './helpers/liveAuth.ts';
import {
  assertJourneyEntry,
  assertJourneyExit,
  journeyTitle,
  pureDomLaunchOptions,
} from './helpers/processMap.ts';

/**
 * Official Wave 1–6 Commercial Flow E2E Regression Suite
 * Covers:
 * 1) [UPM-STATS-01][UPM-STATS-02] StatsView Mindful Savings KPI + Gap Recommendations + Stitch UI-7 A GapAffiliateSheet
 * 2) [UPM-ACCT-01] Account Settings -> Stitch UI-5 A ProSubscriptionModal + Legal Refund Disclosure
 * 3) [UPM-CARE-02] Account Settings -> Stitch UI-8 B WardrobeCareArchiveSheet (Care + Backup Tabs)
 */
test.use({
  deviceScaleFactor: 1,
  serviceWorkers: 'block',
  launchOptions: pureDomLaunchOptions(),
});

test.describe('Wave 1-6 Commercial Flows E2E', () => {

  let seededToken = '';
  let seededUser: ({ defaultCloset: string } & Record<string, unknown>) | null = null;

  test.beforeAll(async ({ request }) => {
    const email = `wave-e2e-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
    const otpRes = await request.post('/api/auth/send-verification', {
      data: { email },
    });
    expect(otpRes.ok()).toBeTruthy();
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.code || '');

    const regRes = await request.post('/api/auth/register-email', {
      data: {
        email,
        code,
        password: 'Password123!',
        displayName: 'WaveE2E',
        gender: 'female',
      },
    });
    expect(regRes.ok()).toBeTruthy();
    const regBody = (await regRes.json()) as {
      token: string;
      user: { defaultCloset: string } & Record<string, unknown>;
    };

    const authHeaders = { Authorization: `Bearer ${regBody.token}` };
    const onboardRes = await request.post('/api/auth/onboarding/complete', {
      headers: authHeaders,
      data: {
        steps: {
          photo_capture: 'manual',
          identity_body: true,
          closet_seed: 'empty',
          first_tryon: true,
        },
      },
    });
    expect(onboardRes.ok()).toBeTruthy();
    const onboardBody = (await onboardRes.json().catch(() => ({}))) as {
      user?: Record<string, unknown>;
    };
    seededToken = regBody.token;
    const aiProcessingConsentAt = await grantAiConsentForE2e(request, regBody.token);
    seededUser = {
      ...regBody.user,
      ...(onboardBody?.user || {}),
      aiProcessingConsentAt,
      onboardingCompleted: true,
      profileCompleted: true,
    };

    // Seed 3 real garments so Gap Recommendations always pair with owned closet items
    for (const item of [
      {
        name: '화이트 옥스포드 셔츠',
        category: 'top',
        subcategory: '셔츠',
        color_name: '화이트',
        color_hex: '#FFFFFF',
        fabric: '면 100%',
        price: 79000,
      },
      {
        name: '블랙 울 슬랙스',
        category: 'bottom',
        subcategory: '슬랙스',
        color_name: '블랙',
        color_hex: '#111111',
        fabric: '울 100%',
        price: 139000,
      },
      {
        name: '캐시미어 크루넥 니트',
        category: 'top',
        subcategory: '니트',
        color_name: '오트밀',
        color_hex: '#D8CFC4',
        fabric: '캐시미어 100%',
        price: 249000,
      },
    ]) {
      const gRes = await request.post('/api/garments', {
        headers: authHeaders,
        data: {
          closet_owner: regBody.user.defaultCloset,
          ...item,
          seasons: ['봄', '가을', '겨울'],
        },
      });
      expect(gRes.ok()).toBeTruthy();
    }
  });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(
      ({ token, user }) => {
        localStorage.setItem('ainventory_auth_token', token);
        localStorage.setItem('ainventory_token', token);
        localStorage.setItem('ainventory_user', JSON.stringify(user));
        localStorage.setItem('ainventory_lang_v1', 'ko');
        localStorage.setItem('ainventory_onboarding_done', '1');
        localStorage.setItem('ainventory_onboarding_v2_done', '1');
        localStorage.setItem('ainventory_studio_tutorial_seen', '1');
      },
      { token: seededToken, user: seededUser }
    );
  });

  test(
    journeyTitle(
      ['UPM-STATS-01', 'UPM-STATS-02'],
      'renders Mindful Savings bento, saves gap candidate to wishlist, and opens Stitch UI-7 A GapAffiliateSheet with 4 store links'
    ),
    async ({ page }) => {
      await page.goto('/stats', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-STATS-01');
      await expect(page.locator('.hig-item-count')).toContainText('3', { timeout: 15000 });
      await expect(page.locator('[data-stats-gap-cards="true"]')).toBeVisible({ timeout: 15000 });

      // Exercise real Step 2 of UPM-STATS-01: one-tap save gap candidate to wishlist (POST /api/garments)
      const firstSaveBtn = page.locator('[data-gap-save-btn]').first();
      const saveWishlistResPromise = page.waitForResponse(
        (res) => res.url().includes('/api/garments') && res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await firstSaveBtn.click();
      const saveWishlistRes = await saveWishlistResPromise;
      expect(saveWishlistRes.ok()).toBeTruthy();
      await assertJourneyExit(page, 'UPM-STATS-01', { timeout: 10000 });

      await assertJourneyEntry(page, 'UPM-STATS-02');
      const firstExplore = page.locator('[data-gap-open-sheet-btn]').first();
      await firstExplore.click();
      await assertJourneyExit(page, 'UPM-STATS-02', { timeout: 10000 });
      await expect(page.locator('[data-gap-matched-owned="true"]')).toBeVisible();
      await expect(
        page.locator('[data-gap-affiliate-links="true"] [data-affiliate-mall]')
      ).toHaveCount(4);
      await expect(page.locator('[data-gap-sheet-save-try-btn="true"]')).toBeVisible();

      await page.locator('[data-gap-affiliate-sheet="true"] .gap-sheet-close').click();
      await expect(page.locator('[data-gap-affiliate-sheet="true"]')).toHaveCount(0);
    }
  );

  test(
    journeyTitle(
      'UPM-ACCT-01',
      'opens Stitch UI-5 A ProSubscriptionModal, verifies usage meter & 7-day refund disclosure, and completes checkout flow'
    ),
    async ({ page }) => {
      await page.goto('/stats', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-STATS-01');
      await page.locator('button[aria-label*="계정"], button[aria-label*="Account"]').first().click();

      await assertJourneyEntry(page, 'UPM-ACCT-01', { timeout: 10000 });
      await page.locator('[data-account-pro-billing-btn="true"]').click();

      await expect(page.locator('[data-pro-subscription-modal="true"]')).toBeVisible({
        timeout: 10000,
      });
      await expect(page.locator('[data-pro-usage-meter="true"]')).toBeVisible();
      await expect(page.locator('[data-pro-legal-disclosure="true"]')).toBeVisible();

      const checkoutBtn = page.locator('[data-pro-checkout-btn="true"]');
      await expect(checkoutBtn).toBeVisible();

      const checkoutPromise = page.waitForResponse(
        (res) => res.url().includes('/api/billing/checkout') && res.request().method() === 'POST',
        { timeout: 15000 }
      );
      const confirmPromise = page.waitForResponse(
        (res) => res.url().includes('/api/billing/confirm') && res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await checkoutBtn.click();
      const [checkoutRes, confirmRes] = await Promise.all([checkoutPromise, confirmPromise]);
      expect(checkoutRes.ok()).toBeTruthy();
      expect(confirmRes.ok()).toBeTruthy();

      await assertJourneyExit(page, 'UPM-ACCT-01', { timeout: 10000 });
    }
  );

  test(
    journeyTitle(
      'UPM-CARE-02',
      'opens Stitch UI-8 B WardrobeCareArchiveSheet from Account Settings and verifies Care + Backup tabs'
    ),
    async ({ page }) => {
      await page.goto('/stats', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-STATS-01');
      await page.locator('button[aria-label*="계정"], button[aria-label*="Account"]').first().click();

      await assertJourneyEntry(page, 'UPM-CARE-02', { timeout: 10000 });
      await page.locator('[data-open-care-btn="true"]').click();
      await assertJourneyExit(page, 'UPM-CARE-02', { timeout: 10000 });
      await expect(page.locator('[data-care-archive-sheet="true"]')).toBeVisible();

      // Toggle seasonal checklist item & inspect fabric care pills + pickup partners
      await page.locator('[data-seasonal-check-id]').first().click();
      await expect(page.locator('[data-seasonal-checklist-progress="true"]')).toContainText('/3');
      await page.locator('[data-fabric-pill="cashmere"]').click();
      await expect(page.locator('[data-pickup-partner]')).toHaveCount(3);

      // Switch to Backup tab & verify JSON / CSV / Lookbook buttons
      await page.locator('[data-care-archive-tab="backup"]').click();
      await expect(page.locator('[data-wardrobe-backup-panel="true"]')).toBeVisible();
      await expect(page.locator('[data-export-btn="json"]')).toBeVisible();
      await expect(page.locator('[data-export-btn="csv"]')).toBeVisible();
      await expect(page.locator('[data-export-btn="lookbook"]')).toBeVisible();
    }
  );
});

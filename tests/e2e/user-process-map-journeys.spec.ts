import { expect, test, type APIRequestContext } from '@playwright/test';
import {
  assertJourneyEntry,
  assertJourneyExit,
  journeyTitle,
  pureDomLaunchOptions,
} from './helpers/processMap.ts';

interface SeededMemberSession {
  token: string;
  user: { defaultCloset: string } & Record<string, unknown>;
}

async function seedMemberViaApi(request: APIRequestContext): Promise<SeededMemberSession> {
  const unique = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const regRes = await request.post('/api/auth/apple', {
    data: {
      apple_sub: `upm_e2e_${unique}`,
      email: `upm-e2e-${unique}@example.com`,
      displayName: 'UPME2E',
    },
  });
  expect(regRes.ok()).toBeTruthy();
  const regBody = (await regRes.json()) as SeededMemberSession;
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

  const readyUser = {
    ...regBody.user,
    ...(onboardBody?.user || {}),
    onboardingCompleted: true,
    profileCompleted: true,
  };

  // Seed 3 unworn garments (wear_count=0) so Sleeper Radar, Packing & Laundry always have real closet data
  for (const item of [
    {
      name: '오트밀 캐시미어 니트',
      category: 'top',
      subcategory: '니트',
      color_name: '오트밀',
      color_hex: '#D8CFC4',
      fabric: '캐시미어 100%',
      price: 229000,
    },
    {
      name: '차콜 울 테일러드 슬랙스',
      category: 'bottom',
      subcategory: '슬랙스',
      color_name: '차콜',
      color_hex: '#3A3A3C',
      fabric: '울 100%',
      price: 149000,
    },
    {
      name: '네이비 트렌치 코트',
      category: 'outer',
      subcategory: '코트',
      color_name: '네이비',
      color_hex: '#1E2A3A',
      fabric: '면 100%',
      price: 319000,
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

  return { token: regBody.token, user: readyUser };
}

test.use({
  deviceScaleFactor: 1,
  serviceWorkers: 'block',
  launchOptions: pureDomLaunchOptions(),
});

test.describe('Executable User Process Map — 7 Core P0/P1 Journeys E2E', () => {

  let session: SeededMemberSession;

  test.beforeAll(async ({ request }) => {
    session = await seedMemberViaApi(request);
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
      { token: session.token, user: session.user }
    );
  });

  test(
    journeyTitle('UPM-CLOSET-04', 'opens In-Store Quick Duplicate Check modal and toggles history panel'),
    async ({ page }) => {
      await page.goto('/closet', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-CLOSET-04');

      await page.locator('[data-store-quick-check-btn="true"]').click();
      await assertJourneyExit(page, 'UPM-CLOSET-04', { timeout: 10000 });
      await expect(page.locator('[data-store-check-step="capture"]')).toBeVisible();

      await page.locator('[data-store-check-history-toggle="true"]').click();
      await expect(page.locator('[data-store-check-history-panel="true"]')).toBeVisible({
        timeout: 10000,
      });

      await page.locator('[data-store-check-close-btn="true"]').click();
      await expect(page.locator('[data-store-quick-check-modal="true"]')).toHaveCount(0);
    }
  );

  test(
    journeyTitle('UPM-STATS-03', 'opens Sleeper Resale Listing Kit, switches platform & OOTD Share Card ratio'),
    async ({ page }) => {
      await page.goto('/stats', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-STATS-03');

      await page.locator('[data-sleeper-resale-btn]').first().click();
      await assertJourneyExit(page, 'UPM-STATS-03', { timeout: 10000 });
      await expect(page.locator('[data-resale-spec-card="true"]')).toBeVisible();

      // Switch resale marketplace copy between Danggeun & KREAM
      await page.locator('[data-resale-platform="kream"]').click();
      await expect(page.locator('[data-resale-copy-btn="true"]')).toBeVisible();

      // Switch to OOTD Share Card tab and toggle 4:5 aspect ratio
      await page.locator('[data-resale-tab="ootd"]').click();
      await expect(page.locator('[data-ootd-preview-card="true"]')).toBeVisible({ timeout: 10000 });
      await page.locator('[data-ootd-ratio="4:5"]').click();
      await expect(page.locator('[data-ootd-download-btn="true"]')).toBeVisible();
    }
  );

  test(
    journeyTitle(
      'UPM-CAL-01',
      'creates, edits, and deletes a daily OOTD wear log with POST/PATCH/DELETE /api/calendar persistence'
    ),
    async ({ page }) => {
      await page.goto('/calendar', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-CAL-01');

      const todayCell = page.locator('[data-calendar-date].is-today').first();
      await expect(todayCell).toBeVisible({ timeout: 15000 });
      await todayCell.click();

      const drawer = page.locator('[data-testid="calendar-slideover-backdrop"]');
      await expect(drawer).toBeVisible({ timeout: 10000 });

      // 1) CREATE wear log (POST /api/calendar)
      const createPromise = page.waitForResponse(
        (res) => res.url().includes('/api/calendar') && res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await drawer.locator('.cal-ed-save-btn').click();
      const createRes = await createPromise;
      expect(createRes.ok()).toBeTruthy();

      await assertJourneyExit(page, 'UPM-CAL-01', { timeout: 15000 });

      // 2) EDIT wear log (PATCH /api/calendar/:id)
      await todayCell.click();
      await expect(drawer).toBeVisible({ timeout: 10000 });
      const noteInput = drawer.locator('textarea, input[type="text"]').first();
      if (await noteInput.isVisible().catch(() => false)) {
        await noteInput.fill('UPM-CAL-01 수정 검증');
      }
      const patchPromise = page.waitForResponse(
        (res) => res.url().includes('/api/calendar/') && res.request().method() === 'PATCH',
        { timeout: 15000 }
      );
      await drawer.locator('.cal-ed-save-btn').click();
      const patchRes = await patchPromise;
      expect(patchRes.ok()).toBeTruthy();

      // 3) DELETE wear log (DELETE /api/calendar/:id)
      await todayCell.click();
      await expect(drawer).toBeVisible({ timeout: 10000 });
      const deleteBtn = drawer.locator('.cal-ed-delete-btn');
      await expect(deleteBtn).toBeVisible({ timeout: 10000 });
      const deletePromise = page.waitForResponse(
        (res) => res.url().includes('/api/calendar/') && res.request().method() === 'DELETE',
        { timeout: 15000 }
      );
      await deleteBtn.click();
      const deleteRes = await deletePromise;
      expect(deleteRes.ok()).toBeTruthy();
    }
  );

  test(
    journeyTitle('UPM-CAL-03', 'creates an AI Travel Packing List and persists checklist to server'),
    async ({ page }) => {
      await page.goto('/calendar', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-CAL-03');

      await page.locator('[data-calendar-packing-btn="true"]').click();
      await expect(page.locator('[data-travel-packing-sheet="true"]')).toBeVisible({
        timeout: 10000,
      });

      const destInput = page
        .locator('[data-travel-packing-sheet="true"] input[type="text"]')
        .first();
      await destInput.fill('도쿄');

      const createResponsePromise = page.waitForResponse(
        (res) => res.url().includes('/api/packing-lists') && res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await page.locator('[data-packing-create-btn="true"]').click();
      const createRes = await createResponsePromise;
      expect(createRes.ok()).toBeTruthy();

      await assertJourneyExit(page, 'UPM-CAL-03', { timeout: 15000 });
      expect(await page.locator('[data-packing-day]').count()).toBeGreaterThan(0);

      // Verify real server persistence
      const listRes = await page.request.get('/api/packing-lists', {
        headers: { Authorization: `Bearer ${session.token}` },
      });
      expect(listRes.ok()).toBeTruthy();
      const listBody = (await listRes.json()) as { lists?: Array<{ destination?: string }> };
      expect((listBody.lists || []).some((l) => String(l.destination || '').includes('도쿄'))).toBe(
        true
      );
    }
  );

  test(
    journeyTitle(
      'UPM-CARE-01',
      'completes CBT free upgrade gate if shown, opens Smart Laundry Basket, and hands off to Care Archive'
    ),
    async ({ page }) => {
      await page.goto('/closet', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-CARE-01');

      await page.locator('[data-laundry-basket-toggle="true"]').click();

      // Standard members first pass through the 1-tap CBT free premium upgrade gate
      const cbtUpgradeBtn = page.getByRole('button', {
        name: /CBT 무료 업그레이드|Free CBT Upgrade/i,
      });
      const careArchiveBtn = page.locator('[data-laundry-open-care-archive="true"]');
      const winner = await Promise.race([
        cbtUpgradeBtn.waitFor({ state: 'visible', timeout: 10000 }).then(() => 'gate' as const),
        careArchiveBtn.waitFor({ state: 'visible', timeout: 10000 }).then(() => 'modal' as const),
      ]);
      if (winner === 'gate') {
        await cbtUpgradeBtn.click();
      }

      await assertJourneyExit(page, 'UPM-CARE-01', { timeout: 15000 });

      await careArchiveBtn.click();
      await expect(page.locator('[data-care-archive-sheet="true"]')).toBeVisible({
        timeout: 10000,
      });
    }
  );

  test(
    journeyTitle('UPM-ACCT-02', 'toggles 07:30 daily weather push preference and verifies server persistence'),
    async ({ page }) => {
      await page.goto('/stats', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-STATS-01');
      await page.locator('button[aria-label*="계정"], button[aria-label*="Account"]').first().click();

      await assertJourneyEntry(page, 'UPM-ACCT-02', { timeout: 10000 });
      const toggle = page.locator('[data-notif-toggle="daily_weather"]');
      await expect(toggle).toBeVisible({ timeout: 10000 });

      const before = (await toggle.getAttribute('aria-checked')) === 'true';
      const expectedAfter = !before;

      const putPromise = page.waitForResponse(
        (res) => res.url().includes('/api/notifications/prefs') && res.request().method() === 'PUT',
        { timeout: 15000 }
      );
      await toggle.click();
      const putRes = await putPromise;
      expect(putRes.ok()).toBeTruthy();

      await expect(toggle).toHaveAttribute('aria-checked', String(expectedAfter), {
        timeout: 10000,
      });
      await assertJourneyExit(page, 'UPM-ACCT-02', { timeout: 10000 });

      const prefsRes = await page.request.get('/api/notifications/prefs', {
        headers: { Authorization: `Bearer ${session.token}` },
      });
      expect(prefsRes.ok()).toBeTruthy();
      const prefsBody = (await prefsRes.json()) as {
        prefs?: { dailyWeatherEnabled?: boolean; daily_weather?: boolean };
      };
      const persisted = Boolean(
        prefsBody.prefs?.dailyWeatherEnabled ?? prefsBody.prefs?.daily_weather
      );
      expect(persisted).toBe(expectedAfter);
    }
  );

  test(
    journeyTitle('UPM-OPS-01', 'opens CBT Floating Cloud widget and submits live feedback note'),
    async ({ page }) => {
      await page.goto('/stats', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-OPS-01');

      await page.locator('[data-testid="cbt-cloud-fab"]').click();
      await assertJourneyExit(page, 'UPM-OPS-01', { timeout: 10000 });

      const sheet = page.locator('[data-testid="cbt-feedback-sheet"]');
      await sheet.locator('.cbt-textarea').fill('UPM-OPS-01 E2E 실행형 프로세스 맵 피드백 검증');

      const submitPromise = page.waitForResponse(
        (res) => res.url().includes('/api/cbt/feedback') && res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await sheet.locator('.cbt-submit-btn').click();
      const submitRes = await submitPromise;
      expect(submitRes.ok()).toBeTruthy();
    }
  );
});

test.describe('Executable User Process Map — Social OAuth E2E', () => {
  test.use({ reducedMotion: 'reduce' });

  test(
    journeyTitle('UPM-AUTH-02', 'renders Google OAuth entry on /?auth=1 and verifies live social auth session'),
    async ({ page }) => {
      await page.addInitScript(() => {
        localStorage.setItem('ainventory_lang_v1', 'ko');
      });
      await page.goto('/?auth=1&stage=auth', { waitUntil: 'domcontentloaded' });

      // Google OAuth button is always exposed in production build (Apple button gated on VITE_APPLE_CLIENT_ID)
      const googleBtn = page.locator('#google-sign-in-btn');
      await expect(googleBtn).toBeVisible({ timeout: 15000 });
      await expect(googleBtn).toBeEnabled();

      // Verify live server auth config + Apple social sign-in session issuance
      const cfgRes = await page.request.get('/api/auth/config');
      expect(cfgRes.ok()).toBeTruthy();

      const appleRes = await page.request.post('/api/auth/apple', {
        data: {
          apple_sub: `upm_oauth_e2e_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          email: `upm-apple-${Date.now()}@privaterelay.appleid.com`,
          displayName: 'UPM Social',
        },
      });
      expect(appleRes.ok()).toBeTruthy();
      const appleBody = (await appleRes.json()) as {
        token: string;
        user: Record<string, unknown>;
      };
      expect(appleBody.token).toBeTruthy();

      // Complete onboarding & land cleanly on authenticated app shell
      await page.request.post('/api/auth/onboarding/complete', {
        headers: { Authorization: `Bearer ${appleBody.token}` },
        data: {
          steps: {
            photo_capture: 'manual',
            identity_body: true,
            closet_seed: 'empty',
            first_tryon: true,
          },
        },
      });

      await page.evaluate(
        ({ token, user }) => {
          localStorage.setItem('ainventory_auth_token', token);
          localStorage.setItem('ainventory_token', token);
          localStorage.setItem(
            'ainventory_user',
            JSON.stringify({ ...user, onboardingCompleted: true, profileCompleted: true })
          );
          localStorage.setItem('ainventory_onboarding_done', '1');
          localStorage.setItem('ainventory_onboarding_v2_done', '1');
        },
        { token: appleBody.token, user: appleBody.user }
      );
      await page.goto('/stats', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-STATS-01');
    }
  );
});

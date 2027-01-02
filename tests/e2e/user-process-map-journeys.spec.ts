import { expect, test, type APIRequestContext } from '@playwright/test';
import { grantAiConsentForE2e } from './helpers/liveAuth.ts';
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

  const aiProcessingConsentAt = await grantAiConsentForE2e(request, regBody.token);
  const readyUser = {
    ...regBody.user,
    ...(onboardBody?.user || {}),
    aiProcessingConsentAt,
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

      // 1) CREATE wear log (POST /api/calendar) — pick a garment piece explicitly (no auto two-item default)
      const firstPieceTile = drawer.locator('.cal-ed-garment-pick-tile').first();
      await expect(firstPieceTile).toBeVisible({ timeout: 10000 });
      await firstPieceTile.click();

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
    journeyTitle(
      'UPM-ACCT-05',
      'asks for Google Gemini consent from Account Settings, saves it, then withdraws it'
    ),
    async ({ page }) => {
      // Seeded members start with consent so other journeys reach AI flows; start this one without it.
      const withdrawFirst = await page.request.post('/api/auth/ai-consent', {
        headers: { Authorization: `Bearer ${session.token}` },
        data: { granted: false },
      });
      expect(withdrawFirst.ok()).toBeTruthy();
      await page.addInitScript((user) => {
        localStorage.setItem('ainventory_user', JSON.stringify({ ...user, aiProcessingConsentAt: null }));
      }, session.user);

      await page.goto('/stats', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-STATS-01');
      await page.locator('button[aria-label*="계정"], button[aria-label*="Account"]').first().click();

      const toggle = page.locator('[data-ai-consent-toggle="true"]');
      await expect(toggle).toBeVisible({ timeout: 10000 });
      await expect(toggle).toHaveAttribute('aria-checked', 'false');

      // Turning it on shows the full one-time disclosure (what, to whom, why, how to say no).
      await toggle.click();
      await assertJourneyEntry(page, 'UPM-ACCT-05', { timeout: 10000 });
      const modal = page.locator('[data-ai-consent-modal="true"]');
      await expect(modal).toContainText('얼굴');
      await expect(modal).toContainText('Google Gemini API');

      const grantPromise = page.waitForResponse(
        (res) => res.url().includes('/api/auth/ai-consent') && res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await page.locator('[data-ai-consent-agree="true"]').click();
      expect((await grantPromise).ok()).toBeTruthy();
      await expect(modal).toHaveCount(0, { timeout: 10000 });
      await expect(toggle).toHaveAttribute('aria-checked', 'true', { timeout: 10000 });
      await assertJourneyExit(page, 'UPM-ACCT-05', { timeout: 10000 });

      const meRes = await page.request.get('/api/auth/me', {
        headers: { Authorization: `Bearer ${session.token}` },
      });
      expect(meRes.ok()).toBeTruthy();
      const meBody = (await meRes.json()) as { user?: { aiProcessingConsentAt?: string | null } };
      expect(meBody.user?.aiProcessingConsentAt).toBeTruthy();

      // Withdrawing is one tap.
      const withdrawPromise = page.waitForResponse(
        (res) => res.url().includes('/api/auth/ai-consent') && res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await toggle.click();
      expect((await withdrawPromise).ok()).toBeTruthy();
      await expect(toggle).toHaveAttribute('aria-checked', 'false', { timeout: 10000 });
    }
  );

  test(
    journeyTitle('UPM-ACCT-02', 'toggles 07:30 daily weather push preference and verifies server persistence'),
    async ({ page }) => {
      const openAccount = async () => {
        await page.goto('/stats', { waitUntil: 'domcontentloaded' });
        await assertJourneyEntry(page, 'UPM-STATS-01');
        await page.locator('button[aria-label*="계정"], button[aria-label*="Account"]').first().click();
        await assertJourneyEntry(page, 'UPM-ACCT-02', { timeout: 10000 });
      };
      const toggle = page.locator('[data-notif-toggle="daily_weather"]');

      // This server does not send the alert, so it can't be switched on.
      await openAccount();
      await expect(toggle).toBeVisible({ timeout: 10000 });
      await expect(toggle).toHaveAttribute('aria-label', /준비 중|coming later/);
      await expect(toggle).toBeDisabled();

      // With sending on, the switch works and the server keeps it.
      await page.route('**/api/notifications/prefs', async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        const response = await route.fetch();
        return route.fulfill({ response, json: { ...(await response.json()), dailyWeatherLive: true } });
      });
      await openAccount();
      await expect(toggle).toBeEnabled({ timeout: 10000 });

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

  test(
    journeyTitle(
      'UPM-CLOSET-07',
      'opens Live Camera Proof of Physical Possession, verifies dual-frame proof, and filters Magic grade in closet'
    ),
    async ({ page }) => {
      const authHeaders = { Authorization: `Bearer ${session.token}` };
      const benchRes = await page.request.get('/api/inventory/benchmarks', {
        headers: authHeaders,
      });
      expect(benchRes.ok()).toBeTruthy();
      const benchBody = (await benchRes.json()) as {
        ok: boolean;
        benchmarks?: Record<string, { p50: number; p75: number; p95: number }>;
      };
      expect(benchBody.ok).toBe(true);
      expect(benchBody.benchmarks?.outer?.p95).toBeGreaterThan(0);

      await page.goto('/closet', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-CLOSET-07');

      const firstCard = page.locator('[data-garment-id]').first();
      await expect(firstCard).toBeVisible({ timeout: 15000 });
      const garmentIdAttr = await firstCard.getAttribute('data-garment-id');
      const garmentId = Number(garmentIdAttr);
      expect(Number.isInteger(garmentId) && garmentId > 0).toBe(true);

      await firstCard.click();
      await expect(page.locator('[data-item-detail-rarity-panel="true"]')).toBeVisible({
        timeout: 10000,
      });
      const verifyBtn = page.locator('[data-verify-possession-btn="true"]');
      await expect(verifyBtn).toBeVisible({ timeout: 10000 });
      await verifyBtn.click();
      await expect(page.locator('[data-live-possession-camera="true"]')).toBeVisible({
        timeout: 10000,
      });
      await expect(page.locator('[data-live-camera-shutter="true"]')).toBeVisible({
        timeout: 10000,
      });

      // Execute real server-side dual-frame capture-proof session -> verify -> apply possession
      const sessRes = await page.request.post('/api/capture-proof/sessions', {
        headers: authHeaders,
        data: { purpose: 'possession_verify', garmentId },
      });
      expect(sessRes.status()).toBe(201);
      const sessBody = (await sessRes.json()) as { challengeId: string };

      const jpegMagic = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
      const frameA =
        'data:image/jpeg;base64,' +
        Buffer.concat([jpegMagic, Buffer.from('E2E-LIVE-FRAME-A-' + 'A'.repeat(240))]).toString('base64');
      const frameB =
        'data:image/jpeg;base64,' +
        Buffer.concat([jpegMagic, Buffer.from('E2E-LIVE-FRAME-B-' + 'B'.repeat(240))]).toString('base64');

      const verifyRes = await page.request.post('/api/capture-proof/verify', {
        headers: authHeaders,
        data: {
          challengeId: sessBody.challengeId,
          frameADataUrl: frameA,
          frameBDataUrl: frameB,
          cameraMeta: { deviceLabel: 'Back Triple Camera', liveStream: true },
          motionDelta: 0.41,
        },
      });
      expect(verifyRes.status()).toBe(200);
      const verifyBody = (await verifyRes.json()) as { captureProofToken: string };
      expect(verifyBody.captureProofToken).toMatch(/^pop1\./);

      const applyRes = await page.request.post(`/api/garments/${garmentId}/verify-possession`, {
        headers: authHeaders,
        data: { captureProofToken: verifyBody.captureProofToken },
      });
      expect(applyRes.status()).toBe(200);
      const applyBody = (await applyRes.json()) as {
        ok: boolean;
        garment: { possession_verified: boolean };
        rarity: { tier: string };
      };
      expect(applyBody.ok).toBe(true);
      expect(applyBody.garment.possession_verified).toBe(true);
      expect(applyBody.rarity.tier).toBe('magic');

      await page.goto('/closet', { waitUntil: 'domcontentloaded' });
      await page.locator('[data-rarity-filter="magic"]').click();
      await assertJourneyExit(page, 'UPM-CLOSET-07', { timeout: 15000 });
      await expect(
        page.locator(`[data-garment-id="${garmentId}"][data-inventory-grade="magic"]`)
      ).toBeVisible({ timeout: 15000 });
    }
  );

  test(
    journeyTitle(
      'UPM-CLOSET-08',
      'opens Atelier Mastery skill tree from closet pill, allocates a Tier 1 skill, and verifies progression sync'
    ),
    async ({ page }) => {
      const authHeaders = { Authorization: `Bearer ${session.token}` };
      await page.goto('/closet', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-CLOSET-08');

      await page.locator('[data-atelier-mastery-trigger="true"]').click();
      await assertJourneyExit(page, 'UPM-CLOSET-08', { timeout: 10000 });

      const skillNode = page.locator('[data-skill-node="archivist_tactile_proof"]');
      await expect(skillNode).toBeVisible({ timeout: 10000 });
      await skillNode.click();

      const allocateBtn = page.locator('[data-skill-allocate-btn="true"]');
      await expect(allocateBtn).toBeVisible({ timeout: 10000 });
      await expect(allocateBtn).toBeEnabled({ timeout: 10000 });
      const allocPromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/progression/skills/allocate') &&
          res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await allocateBtn.click();
      const allocRes = await allocPromise;
      expect(allocRes.ok()).toBeTruthy();

      await expect(skillNode).toHaveClass(/is-unlocked/, { timeout: 10000 });

      const progRes = await page.request.get('/api/progression', { headers: authHeaders });
      expect(progRes.ok()).toBeTruthy();
      const progBody = (await progRes.json()) as {
        ok: boolean;
        progression: { spentSkillPoints: number; activePerks: { tactileProof: boolean } };
      };
      expect(progBody.ok).toBe(true);
      expect(progBody.progression.activePerks.tactileProof).toBe(true);
      expect(progBody.progression.spentSkillPoints).toBeGreaterThanOrEqual(1);
    }
  );

  test(
    journeyTitle(
      'UPM-AI-01',
      'opens Always-On Closet AI chat from closet pill, runs live chat, and verifies OpenRouter PKCE connector panel'
    ),
    async ({ page }) => {
      const authHeaders = { Authorization: `Bearer ${session.token}` };
      await page.goto('/closet', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-AI-01');

      await page.locator('[data-closet-ai-trigger="true"]').click();
      await assertJourneyExit(page, 'UPM-AI-01', { timeout: 10000 });
      await expect(page.locator('[data-closet-ai-status-pill="true"]')).toBeVisible({
        timeout: 10000,
      });

      const chatInput = page.locator('[data-closet-ai-input="true"]');
      await expect(chatInput).toBeVisible({ timeout: 10000 });
      await chatInput.fill('오늘 출근 코디 추천해줘');

      const chatResPromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/ai/closet-chat/stream') && res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await chatInput.press('Enter');
      const chatRes = await chatResPromise;
      expect(chatRes.ok()).toBeTruthy();
      expect(String(chatRes.headers()['content-type'] || '')).toContain('text/event-stream');

      await expect(page.locator('[data-closet-ai-stream="true"] .ai-turn.is-assistant').first()).toBeVisible({
        timeout: 10000,
      });
      await expect(page.locator('[data-a2ui-renderer="v1.0"]').first()).toBeVisible({
        timeout: 10000,
      });
      await expect(page.locator('[data-a2ui-component="AtelierOutfitCard"]').first()).toBeVisible({
        timeout: 10000,
      });
      await expect(page.locator('[data-a2ui-action="equipOutfitInStudio"]').first()).toBeVisible({
        timeout: 10000,
      });
      await expect(page.locator('[data-closet-ai-refinement-rail="true"]')).toBeVisible({
        timeout: 10000,
      });

      // Verify persistent chat history panel, new chat, and server-backed restoring of a saved session
      await page.locator('[data-closet-ai-history-toggle="true"]').click();
      const historyPanel = page.locator('[data-closet-ai-history-panel="true"]');
      await expect(historyPanel).toBeVisible({ timeout: 10000 });
      const firstSessionRow = historyPanel.locator('[data-closet-ai-session-item]').first();
      await expect(firstSessionRow).toBeVisible({ timeout: 10000 });

      await page.locator('[data-closet-ai-new-chat="true"]').click();
      await expect(page.locator('[data-closet-ai-stream="true"] .ai-empty-state')).toBeVisible({
        timeout: 10000,
      });

      await page.locator('[data-closet-ai-history-toggle="true"]').click();
      const restoreResPromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/ai/closet-chat/sessions/') && res.request().method() === 'GET',
        { timeout: 15000 }
      );
      await firstSessionRow.locator('.ai-history-item-main').click();
      const restoreRes = await restoreResPromise;
      expect(restoreRes.ok()).toBeTruthy();
      await expect(page.locator('[data-closet-ai-stream="true"] .ai-turn.is-user').first()).toContainText(
        '오늘 출근 코디 추천해줘',
        { timeout: 10000 }
      );
      await expect(page.locator('[data-closet-ai-stream="true"] .ai-turn.is-assistant').first()).toBeVisible({
        timeout: 10000,
      });
      await expect(page.locator('[data-a2ui-renderer="v1.0"]').first()).toBeVisible({
        timeout: 10000,
      });

      // Open Account Settings AI Connector hub directly from Closet AI sheet
      await page.locator('[data-closet-ai-open-settings="true"]').click();
      await expect(page.locator('[data-ai-connector-panel="true"]')).toBeVisible({ timeout: 10000 });
      await expect(page.locator('[data-ai-openrouter-connect="true"]')).toBeVisible({ timeout: 10000 });

      // Close Account Settings and verify bottom-dock AI button sits right of Stats, reopens persisted chat, and supports UI deletion
      await page.keyboard.press('Escape');
      const statsTab = page.locator('[data-nav-tab="stats"]');
      const bottomAiBtn = page.locator('[data-bottom-ai-chat-btn="true"]');
      await expect(bottomAiBtn).toBeVisible({ timeout: 10000 });
      const [statsBox, aiBox] = await Promise.all([statsTab.boundingBox(), bottomAiBtn.boundingBox()]);
      expect(statsBox).not.toBeNull();
      expect(aiBox).not.toBeNull();
      expect((aiBox?.x ?? 0) >= (statsBox?.x ?? 0) + (statsBox?.width ?? 0) - 2).toBeTruthy();

      const reopenSessionsPromise = page.waitForResponse(
        (res) => res.url().includes('/api/ai/closet-chat/sessions') && res.request().method() === 'GET',
        { timeout: 15000 }
      );
      await bottomAiBtn.click();
      const dockedSheet = page.locator('[data-closet-ai-sheet="true"]');
      await expect(dockedSheet).toBeVisible({ timeout: 10000 });
      const reopenSessionsRes = await reopenSessionsPromise;
      expect(reopenSessionsRes.ok()).toBeTruthy();

      // Verify floating docked chat sits strictly ABOVE #floating-glass-tabbar without covering the dock
      const [dockBarBox, sheetBox] = await Promise.all([
        page.locator('#floating-glass-tabbar').boundingBox(),
        dockedSheet.boundingBox(),
      ]);
      expect(dockBarBox).not.toBeNull();
      expect(sheetBox).not.toBeNull();
      expect((sheetBox?.y ?? 0) + (sheetBox?.height ?? 0) <= (dockBarBox?.y ?? 0) + 4).toBeTruthy();

      await expect(page.locator('[data-closet-ai-stream="true"] .ai-turn.is-user').first()).toContainText(
        '오늘 출근 코디 추천해줘',
        { timeout: 10000 }
      );

      // Verify minimize-to-bar folds down into the slim input bar directly above the bottom dock
      await page.locator('[data-closet-ai-minimize="true"]').click();
      await expect(dockedSheet).toHaveAttribute('data-closet-ai-dock-mode', 'minimized');
      await expect(page.locator('[data-closet-ai-input="true"]')).toBeVisible();
      const miniBox = await dockedSheet.boundingBox();
      expect(miniBox).not.toBeNull();
      expect((miniBox?.height ?? 999) <= 76).toBeTruthy();
      expect((miniBox?.y ?? 0) + (miniBox?.height ?? 0) <= (dockBarBox?.y ?? 0) + 4).toBeTruthy();

      await page.locator('[data-closet-ai-history-toggle="true"]').click();
      await expect(historyPanel).toBeVisible({ timeout: 10000 });
      const deleteBtn = historyPanel.locator('[data-closet-ai-delete-session]').first();
      await expect(deleteBtn).toBeVisible({ timeout: 10000 });
      const deleteResPromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/ai/closet-chat/sessions/') && res.request().method() === 'DELETE',
        { timeout: 15000 }
      );
      await deleteBtn.click();
      const deleteRes = await deleteResPromise;
      expect(deleteRes.ok()).toBeTruthy();
      await expect(historyPanel.locator('[data-closet-ai-session-item]')).toHaveCount(0, {
        timeout: 10000,
      });

      // Tapping bottom AI button again toggles the docked chat closed cleanly
      await bottomAiBtn.click();
      await expect(dockedSheet).toHaveCount(0, { timeout: 10000 });

      // Verify OpenRouter PKCE start endpoint issues valid S256 authorize URL
      const startRes = await page.request.post('/api/ai/openrouter/start', {
        headers: authHeaders,
        data: {},
      });
      expect(startRes.ok()).toBeTruthy();
      const startBody = (await startRes.json()) as { ok: boolean; authorizeUrl: string };
      expect(startBody.ok).toBe(true);
      expect(startBody.authorizeUrl).toContain('https://openrouter.ai/');
      expect(startBody.authorizeUrl).toContain('code_challenge_method=S256');
    }
  );

  test(
    journeyTitle(
      'UPM-AI-02',
      'renders Remote MCP card in Account Settings, validates OAuth 2.1 metadata, and opens MCP consent modal'
    ),
    async ({ page }) => {
      // 1. Verify RFC 9728 + RFC 8414 discovery metadata
      const prmRes = await page.request.get('/.well-known/oauth-protected-resource');
      expect(prmRes.ok()).toBeTruthy();
      const prmBody = (await prmRes.json()) as { resource: string; authorization_servers: string[] };
      expect(prmBody.resource).toContain('/mcp');
      expect(prmBody.authorization_servers.length).toBeGreaterThan(0);

      const asmRes = await page.request.get('/.well-known/oauth-authorization-server');
      expect(asmRes.ok()).toBeTruthy();
      const asmBody = (await asmRes.json()) as {
        authorization_endpoint: string;
        token_endpoint: string;
        registration_endpoint: string;
        code_challenge_methods_supported: string[];
      };
      expect(asmBody.authorization_endpoint).toContain('/oauth/authorize');
      expect(asmBody.token_endpoint).toContain('/oauth/token');
      expect(asmBody.registration_endpoint).toContain('/oauth/register');
      expect(asmBody.code_challenge_methods_supported).toContain('S256');

      // 2. Verify Account Settings MCP card & endpoint copy button
      await page.goto('/stats', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-STATS-01');
      await page.locator('button[aria-label*="계정"], button[aria-label*="Account"]').first().click();

      await assertJourneyEntry(page, 'UPM-AI-02', { timeout: 10000 });
      await expect(page.locator('[data-ai-mcp-endpoint="true"]')).toContainText('/mcp');
      await expect(page.locator('[data-ai-mcp-copy="true"]')).toBeVisible({ timeout: 10000 });

      // 3. Dynamic Client Registration -> OAuth consent modal exit anchor
      const dcrRes = await page.request.post('/oauth/register', {
        data: {
          client_name: 'Claude Desktop E2E',
          redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        },
      });
      expect(dcrRes.status()).toBe(201);
      const dcrBody = (await dcrRes.json()) as { client_id: string };
      expect(dcrBody.client_id).toBeTruthy();

      const authzParams = new URLSearchParams({
        response_type: 'code',
        client_id: dcrBody.client_id,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
        code_challenge_method: 'S256',
        scope: 'closet:read closet:style',
        state: 'upm_ai_02_e2e',
      });
      await page.goto(`/oauth/authorize?${authzParams.toString()}`, { waitUntil: 'domcontentloaded' });
      await assertJourneyExit(page, 'UPM-AI-02', { timeout: 10000 });
      await expect(page.locator('[data-mcp-oauth-consent="true"]')).toContainText('Claude Desktop E2E');
      await expect(page.locator('[data-mcp-oauth-approve="true"]')).toBeVisible({ timeout: 10000 });
      await expect(page.locator('[data-mcp-oauth-approve="true"]')).toBeEnabled();
    }
  );

  test(
    journeyTitle(
      'UPM-AUTHGUARD-01',
      'opens Authenticity Guard from owned garment detail, verifies live-camera notice, LegitGrails partner & 4 angle slots, submits live proof, and issues sandbox certificate'
    ),
    async ({ page }) => {
      const authHeaders = { Authorization: `Bearer ${session.token}` };

      // Seed a dedicated owned luxury garment so retries stay isolated and start unverified
      const seedRes = await page.request.post('/api/garments', {
        headers: authHeaders,
        data: {
          closet_owner: session.user.defaultCloset,
          name: '헤리티지 더블페이스 캐시미어 코트',
          brand: 'Hermès',
          category: 'outer',
          subcategory: '코트',
          color_name: '카멜',
          color_hex: '#B68A57',
          fabric: '캐시미어 100%',
          price: 5800000,
          seasons: ['가을', '겨울'],
        },
      });
      expect(seedRes.ok()).toBeTruthy();
      const seedBody = (await seedRes.json()) as { id?: number; garment?: { id?: number } };
      const garmentId = Number(seedBody.id ?? seedBody.garment?.id ?? 0);
      expect(Number.isInteger(garmentId) && garmentId > 0).toBe(true);

      await page.goto('/closet', { waitUntil: 'domcontentloaded' });
      const targetCard = page.locator(`[data-garment-id="${garmentId}"]`).first();
      await expect(targetCard).toBeVisible({ timeout: 15000 });
      await targetCard.click();

      // 1) Entry anchor inside ItemDetailSheet
      await assertJourneyEntry(page, 'UPM-AUTHGUARD-01', { timeout: 15000 });

      const partnersPromise = page.waitForResponse(
        (res) => res.url().includes('/api/authenticity/partners') && res.request().method() === 'GET',
        { timeout: 15000 }
      );
      await page.locator('[data-open-authenticity-guard-btn="true"]').click();
      const partnersRes = await partnersPromise;
      expect(partnersRes.ok()).toBeTruthy();

      // 2) Exit anchor: AuthenticityGuardModal visible
      await assertJourneyExit(page, 'UPM-AUTHGUARD-01', { timeout: 15000 });

      // 3) Live-camera-only security notice (gallery uploads blocked)
      const policyNotice = page.locator('[data-auth-live-policy-notice="true"]');
      await expect(policyNotice).toBeVisible({ timeout: 10000 });
      await expect(policyNotice).toContainText(/라이브 카메라 전용|Live camera only/i);

      // 4) Selectable LegitGrails global partner option
      const legitGrailsBtn = page.locator('[data-auth-partner-option="legitgrails"]');
      await expect(legitGrailsBtn).toBeVisible({ timeout: 10000 });
      await expect(legitGrailsBtn).toBeEnabled();
      await legitGrailsBtn.click();
      await expect(legitGrailsBtn).toHaveClass(/is-selected/);

      // 5) 4 required live camera angle slots + submit button gated until all 4 are captured
      const angleGrid = page.locator('[data-auth-angle-grid="true"]');
      await expect(angleGrid).toBeVisible({ timeout: 10000 });
      const requiredAngleKeys = [
        'front_overall',
        'brand_neck_label',
        'care_wash_tag',
        'stitching_hardware',
      ] as const;
      await expect(angleGrid.locator('[data-auth-angle-slot]')).toHaveCount(4);
      for (const angleKey of requiredAngleKeys) {
        await expect(page.locator(`[data-auth-angle-slot="${angleKey}"]`)).toBeVisible();
      }
      const submitBtn = page.locator('[data-auth-submit-btn="true"]');
      await expect(submitBtn).toBeVisible();
      await expect(submitBtn).toBeDisabled();

      // 6) Execute real server-side 4-angle live capture proof -> submission -> sandbox certificate flow
      const jpegMagic = Buffer.from([
        0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
      ]);
      const capturedAngles: Array<{
        angleKey: string;
        imageDataUrl: string;
        possessionProofToken: string;
      }> = [];
      for (const angleKey of requiredAngleKeys) {
        const sessRes = await page.request.post('/api/capture-proof/sessions', {
          headers: authHeaders,
          data: { purpose: 'authenticity_check', garmentId },
        });
        expect(sessRes.status()).toBe(201);
        const sessBody = (await sessRes.json()) as { challengeId: string };

        const frameA =
          'data:image/jpeg;base64,' +
          Buffer.concat([
            jpegMagic,
            Buffer.from(`E2E-AUTH-${angleKey}-A-` + 'A'.repeat(240)),
          ]).toString('base64');
        const frameB =
          'data:image/jpeg;base64,' +
          Buffer.concat([
            jpegMagic,
            Buffer.from(`E2E-AUTH-${angleKey}-B-` + 'B'.repeat(240)),
          ]).toString('base64');

        const verifyRes = await page.request.post('/api/capture-proof/verify', {
          headers: authHeaders,
          data: {
            challengeId: sessBody.challengeId,
            frameADataUrl: frameA,
            frameBDataUrl: frameB,
            cameraMeta: { deviceLabel: 'Back Triple Camera', liveStream: true },
            motionDelta: 0.42,
          },
        });
        expect(verifyRes.status()).toBe(200);
        const verifyBody = (await verifyRes.json()) as { captureProofToken: string };
        expect(verifyBody.captureProofToken).toMatch(/^pop1\./);
        capturedAngles.push({
          angleKey,
          imageDataUrl: frameA,
          possessionProofToken: verifyBody.captureProofToken,
        });
      }

      const subRes = await page.request.post('/api/authenticity/submissions', {
        headers: authHeaders,
        data: {
          garmentId,
          partnerId: 'legitgrails',
          turnaroundTier: 'standard',
          useProCredit: false,
          capturedAngles,
        },
      });
      expect(subRes.status()).toBe(201);
      const subBody = (await subRes.json()) as {
        ok: boolean;
        submission?: { id: number; partnerMode?: string };
      };
      expect(subBody.ok).toBe(true);
      expect(subBody.submission?.id).toBeGreaterThan(0);

      // 7) Reopen garment detail -> open AuthenticityCertificateSheet -> apply sandbox authentic verdict
      await page.goto('/closet', { waitUntil: 'domcontentloaded' });
      const updatedCard = page.locator(`[data-garment-id="${garmentId}"]`).first();
      await expect(updatedCard).toBeVisible({ timeout: 15000 });
      await updatedCard.click();

      const openCertBtn = page.locator('[data-open-auth-certificate-btn="true"]');
      await expect(openCertBtn).toBeVisible({ timeout: 15000 });
      await openCertBtn.click();

      const certSheet = page.locator('[data-authenticity-certificate-sheet="true"]');
      await expect(certSheet).toBeVisible({ timeout: 15000 });

      if (subBody.submission?.partnerMode === 'sandbox') {
        const simBtn = page.locator('[data-auth-sandbox-complete-btn="true"]');
        await expect(simBtn).toBeVisible({ timeout: 10000 });
        const simPromise = page.waitForResponse(
          (res) =>
            res.url().includes('/api/authenticity/submissions/') &&
            res.url().includes('/simulate-verdict') &&
            res.request().method() === 'POST',
          { timeout: 15000 }
        );
        await simBtn.click();
        const simRes = await simPromise;
        expect(simRes.ok()).toBeTruthy();

        await expect(page.locator('[data-auth-cert-verified="true"]')).toBeVisible({
          timeout: 10000,
        });
        await expect(page.locator('[data-auth-cert-code="true"]')).toBeVisible({
          timeout: 10000,
        });
      }
    }
  );

  test(
    journeyTitle(
      'UPM-CLOSET-02',
      'opens BatchGarmentUploadSheet, queues 2 garments, and persists them via POST /api/garments'
    ),
    async ({ page }) => {
      // Short-circuit ONNX/CDN download and vision AI so batch queue settles deterministically
      await page.route('**/*imgly*', (route) => route.abort());
      await page.route('**/api/garments/vision-analyze', async (route) => {
        expect(route.request().postDataJSON()).toEqual({
          front_image: expect.any(String),
          back_image: null,
          tag_images: [],
          lang: expect.stringMatching(/^(ko|en)$/),
          purpose: 'register',
        });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            analysis: {
              name_ko: '배치 테스트 울 니트',
              name_en: 'Batch wool knit',
              brand: 'COS',
              category: 'top',
              subcategory: '니트',
              color_name: '차콜',
              color_hex: '#3A3A3C',
              material: 'Wool 100%',
              seasons: ['가을', '겨울'],
            },
          }),
        });
      });

      await page.goto('/closet', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-CLOSET-02', { timeout: 15000 });
      await page.locator('[data-batch-upload-btn="true"]').click();

      const sheet = page.locator('[data-batch-upload-sheet="true"]');
      await expect(sheet).toBeVisible({ timeout: 10000 });

      // Minimal valid 1x1 PNG buffer
      const tinyPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64'
      );
      await sheet.locator('[data-batch-file-input="true"]').setInputFiles([
        { name: 'batch-knit-1.png', mimeType: 'image/png', buffer: tinyPng },
        { name: 'batch-knit-2.png', mimeType: 'image/png', buffer: tinyPng },
      ]);

      await expect(sheet.locator('[data-batch-item-card="0"]')).toBeVisible({ timeout: 15000 });
      await expect(sheet.locator('[data-batch-item-card="1"]')).toBeVisible({ timeout: 15000 });

      const submitBtn = sheet.locator('[data-batch-submit-btn="true"]');
      await expect(submitBtn).toBeEnabled({ timeout: 25000 });

      const savePromise = page.waitForResponse(
        (res) => res.url().includes('/api/garments') && res.request().method() === 'POST',
        { timeout: 20000 }
      );
      await submitBtn.click();
      const saveRes = await savePromise;
      expect(saveRes.ok()).toBeTruthy();
      expect(saveRes.request().postDataJSON()).toMatchObject({
        name: expect.stringMatching(/^(배치 테스트 울 니트|Batch wool knit)$/),
        fabric: 'Wool 100%',
      });

      await expect(sheet).toHaveCount(0, { timeout: 15000 });
      await assertJourneyExit(page, 'UPM-CLOSET-02', { timeout: 15000 });
    }
  );

  test(
    journeyTitle(
      'UPM-CLOSET-03',
      'imports an online product via NewAcquisitionWizard URL ingest and saves official specs'
    ),
    async ({ page }) => {
      const tinyPngDataUrl =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

      await page.route('**/api/garments/url-ingest', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            status: 'ready',
            official_lookup_token: 'e2e_mock_url_token',
            snapshot: {
              source_channel: 'online_url',
              official_name: '르메르 릴랙스 울 코트',
              brand: 'LEMAIRE',
              category: 'outer',
              subcategory: '코트',
              color_name: '다크 브라운',
              color_hex: '#3E2F27',
              fabric: 'Wool 100%',
              material_composition: '버진 울 100%',
              care_tip: '드라이클리닝 권장',
              retail_price_krw: 1480000,
              official_source_url: 'https://www.lemaire.fr/products/relaxed-wool-coat',
              available_sizes: ['S', 'M', 'L'],
              size_measurements: {
                M: { chest_cm: 60, shoulder_cm: 49, length_cm: 112 },
              },
              front_image_data: tinyPngDataUrl,
            },
            duplicate_check: {
              similar_count: 0,
              max_similarity: 0,
              similar_items: [],
            },
          }),
        });
      });

      // Forward official snapshot fields to real POST /api/garments (replacing synthetic lookup token) so DB persistence runs end-to-end
      await page.route('**/api/garments', async (route) => {
        if (route.request().method() === 'POST') {
          const payload = route.request().postDataJSON() as Record<string, unknown> | null;
          if (payload && payload.official_lookup_token === 'e2e_mock_url_token') {
            const { official_lookup_token: _ignored, ...rest } = payload;
            await route.continue({
              postData: JSON.stringify({
                ...rest,
                name: '르메르 릴랙스 울 코트',
                brand: 'LEMAIRE',
                category: 'outer',
                subcategory: '코트',
                color_name: '다크 브라운',
                color_hex: '#3E2F27',
                fabric: 'Wool 100%',
                price: 1480000,
                official_source_url: 'https://www.lemaire.fr/products/relaxed-wool-coat',
              }),
            });
            return;
          }
        }
        await route.continue();
      });

      await page.goto('/closet', { waitUntil: 'domcontentloaded' });
      const addBtn = page.locator('#open-add-garment-btn');
      await expect(addBtn).toBeVisible({ timeout: 15000 });
      await addBtn.click();

      await assertJourneyEntry(page, 'UPM-CLOSET-03', { timeout: 15000 });
      await page.locator('[data-acq-entry="new_acquisition"]').click();

      await page.locator('[data-acq-channel="online"]').click();
      await expect(page.locator('[data-acq-online-url-panel="true"]')).toBeVisible({ timeout: 10000 });
      await page
        .locator('[data-acq-online-url-input="true"]')
        .fill('https://www.lemaire.fr/products/relaxed-wool-coat');
      await page.locator('[data-acq-online-url-submit="true"]').click();

      await expect(page.locator('[data-official-locked-specs="true"]')).toBeVisible({ timeout: 15000 });
      await expect(page.locator('[data-official-locked-specs="true"]')).toContainText('LEMAIRE');

      await page.locator('[data-official-size-option="M"]').click();

      const saveBtn = page.locator('[data-official-save-btn="true"]');
      // My closet is preselected and asks for proof of ownership first; the wishlist needs none.
      await expect(page.locator('[data-official-save-target="closet"]')).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await expect(saveBtn).toBeDisabled();
      await page.locator('[data-official-save-target="wishlist"]').click();
      await expect(saveBtn).toBeEnabled({ timeout: 10000 });
      const postPromise = page.waitForResponse(
        (res) => res.url().endsWith('/api/garments') && res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await saveBtn.click();
      const postRes = await postPromise;
      expect(postRes.ok()).toBeTruthy();

      await assertJourneyExit(page, 'UPM-CLOSET-03', { timeout: 15000 });
    }
  );

  test(
    journeyTitle(
      'UPM-CLOSET-06',
      'opens ClosetSwitcherDropdown & SharedClosetModal and issues a live shared-closet invitation link'
    ),
    async ({ page }) => {
      await page.goto('/closet', { waitUntil: 'domcontentloaded' });

      const switcherBtn = page.locator('[data-closet-switcher-btn="true"]');
      await expect(switcherBtn).toBeVisible({ timeout: 15000 });
      await switcherBtn.click();
      await expect(page.locator('[data-closet-switcher-menu="true"], [role="menu"]').first()).toBeVisible({
        timeout: 10000,
      });
      // Close switcher menu before clicking share button
      await page.keyboard.press('Escape');

      await assertJourneyEntry(page, 'UPM-CLOSET-06', { timeout: 15000 });
      await page.locator('[data-open-shared-closet-btn="true"]').click();

      await expect(page.locator('[data-invite-mode="invite"]')).toBeVisible({ timeout: 10000 });
      await expect(page.locator('[data-invite-mode="merge"]')).toBeVisible({ timeout: 10000 });
      await page.locator('[data-invite-mode="invite"]').click();

      // Switch to message-link tab and generate real invitation via POST /api/closets/invitations
      await page.locator('[role="tab"]', { hasText: /메시지로 공유|Share via message/ }).click();
      const invitePromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/closets/invitations') && res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await page.locator('button', { hasText: /초대 링크 복사|Copy link/ }).click();
      const inviteRes = await invitePromise;
      expect(inviteRes.ok()).toBeTruthy();
      const inviteBody = (await inviteRes.json()) as { invitation?: { token?: string }; inviteUrl?: string };
      expect(inviteBody.invitation?.token || inviteBody.inviteUrl).toBeTruthy();
      await expect(page.locator('.sc-inline-link-box').last()).toContainText('/invite/', {
        timeout: 10000,
      });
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

test.describe('Executable User Process Map — CBT Founder 1-Click Approval E2E', () => {
  test.use({ reducedMotion: 'reduce' });

  test(
    journeyTitle(
      'UPM-OPS-04',
      'renders Admin approval block and executes signed 1-click founder approval flow'
    ),
    async ({ page }) => {
      // 1. Authenticate as seeded admin
      const loginRes = await page.request.post('/api/auth/login', {
        data: { username: 'admin', password: 'admin' },
      });
      expect(loginRes.ok()).toBeTruthy();
      const loginBody = (await loginRes.json()) as {
        token: string;
        user: Record<string, unknown>;
      };
      expect(loginBody.token).toBeTruthy();
      const adminHeaders = { Authorization: `Bearer ${loginBody.token}` };

      // 2. Seed a CBT feedback item + structured improvement plan
      const uniqueTag = `UPM-OPS-04-${Date.now()}`;
      const createRes = await page.request.post('/api/cbt/feedback', {
        data: {
          category: 'improvement',
          severity: 'normal',
          message: `[${uniqueTag}] 설정을 변경해도 하단 문구는 바뀌지 않음`,
          route: '/app#outfits',
          viewport: '393x852',
          deviceInfo: 'Playwright Mobile',
          appVersion: '0.1.0-cbt',
        },
      });
      expect(createRes.status()).toBe(201);
      const created = (await createRes.json()) as { ok: boolean; id: number };
      expect(created.ok).toBe(true);

      const patchRes = await page.request.patch(`/api/admin/cbt-feedback/${created.id}/triage`, {
        headers: adminHeaders,
        data: {
          status: 'triaged',
          triageBucket: 'founder_required',
          triageSummary: `[${uniqueTag}] 설정 변경 시 하단 문구 미갱신`,
          triageRecommendation: '승인 시 안티그라비티가 상태 바인딩을 수정합니다.',
          triagePlan: {
            rootCauseKo: '설정 변경 상태가 하단 문구 계산식에 반영되지 않습니다.',
            proposedFixKo: '단일 파생 상태로 연결해 즉시 갱신합니다.',
            implementationSteps: ['상태 확인', '바인딩 수정', '검증 후 배포'],
            targetFiles: ['src/components/OutfitStudioView.jsx'],
            deployImpactKo: '프론트엔드 UI만 반영',
            riskLevel: 'low',
          },
        },
      });
      expect(patchRes.ok()).toBeTruthy();

      // 2b. Seed a second untriaged CBT report to exercise on-demand POST /api/admin/cbt-feedback/a2ui-triage & C3 error resilience
      const untriagedRes = await page.request.post('/api/cbt/feedback', {
        data: {
          category: 'bug',
          severity: 'high',
          message: `[${uniqueTag}-UNTRIAGED] 썸네일 로딩 지연 확인 필요`,
          route: '/app',
          viewport: '393x852',
          deviceInfo: 'Playwright Mobile',
          appVersion: '0.1.0-cbt',
        },
      });
      expect(untriagedRes.status()).toBe(201);
      const untriaged = (await untriagedRes.json()) as { ok: boolean; id: number };
      expect(untriaged.ok).toBe(true);

      // 3. Fetch single-report detail with signed 7-day approvalUrl
      const detailRes = await page.request.get(`/api/admin/cbt-feedback/${created.id}`, {
        headers: adminHeaders,
      });
      expect(detailRes.ok()).toBeTruthy();
      const detail = (await detailRes.json()) as {
        ok: boolean;
        report: { approvalUrl?: string; approval_status?: string | null };
      };
      expect(detail.ok).toBe(true);
      expect(detail.report.approvalUrl).toMatch(
        /\/api\/admin\/cbt-feedback\/\d+\/approve\?sig=.+&exp=\d+/
      );

      // 4. Verify Admin Console /admin CBT feedback tab exposes Wave 2 A2UI ApprovalActionCard, ChecklistGroup & on-demand triage
      await page.addInitScript(
        ({ token, user }) => {
          localStorage.setItem('ainventory_auth_token', token);
          localStorage.setItem('ainventory_token', token);
          localStorage.setItem(
            'ainventory_user',
            JSON.stringify({ ...user, onboardingCompleted: true, profileCompleted: true })
          );
          localStorage.setItem('ainventory_onboarding_done', '1');
          localStorage.setItem('ainventory_onboarding_v2_done', '1');
          localStorage.setItem('ainventory_lang_v1', 'ko');
        },
        { token: loginBody.token, user: loginBody.user }
      );
      await page.goto('/admin', { waitUntil: 'domcontentloaded' });
      const feedbackTab = page.locator('[data-admin-subtab="feedback"]');
      await expect(feedbackTab).toBeVisible({ timeout: 15000 });
      await feedbackTab.click();
      await assertJourneyEntry(page, 'UPM-OPS-04', { timeout: 15000 });
      await assertJourneyExit(page, 'UPM-OPS-04', { timeout: 15000 });

      const approvalBlock = page.locator(`[data-cbt-approval-block="${created.id}"][data-cbt-approval-a2ui="true"]`);
      await expect(approvalBlock).toBeVisible({ timeout: 15000 });
      await expect(approvalBlock.locator('[data-a2ui-component="ApprovalActionCard"]')).toBeVisible();
      await expect(
        page.locator(`[data-cbt-approve-deploy-btn="${created.id}"]`)
      ).toBeVisible({ timeout: 15000 });

      // Toggle embedded ChecklistGroup checkbox and verify aria-checked flips cleanly
      const firstChecklistBox = approvalBlock
        .locator('[data-a2ui-component="ChecklistGroup"] button[role="checkbox"]')
        .first();
      await expect(firstChecklistBox).toBeVisible();
      const beforeChecked = await firstChecklistBox.getAttribute('aria-checked');
      await firstChecklistBox.click();
      await expect(firstChecklistBox).toHaveAttribute(
        'aria-checked',
        beforeChecked === 'true' ? 'false' : 'true'
      );

      // Click on-demand "AI 개선 방안 생성" button on untriaged report -> POST /api/admin/cbt-feedback/a2ui-triage
      const generateBtn = page.locator(`[data-cbt-generate-a2ui-btn="${untriaged.id}"]`);
      await expect(generateBtn).toBeVisible({ timeout: 15000 });
      const triageRespPromise = page.waitForResponse(
        (resp) => resp.url().includes('/api/admin/cbt-feedback/a2ui-triage') && resp.request().method() === 'POST'
      );
      await generateBtn.click();
      const triageResp = await triageRespPromise;
      expect(triageResp.status()).toBe(200);
      const untriagedBlock = page.locator(`[data-cbt-approval-block="${untriaged.id}"]`);
      await expect(untriagedBlock.locator('[data-a2ui-component="ChecklistGroup"]')).toBeVisible({ timeout: 15000 });
      await expect(generateBtn).toBeHidden();

      // C3 Error-resilience: simulate HTTP 500 on approve -> await response, assert card stays unlocked & button re-enabled
      const failApproveRoute = `**/api/admin/cbt-feedback/${untriaged.id}/approve`;
      await page.route(failApproveRoute, async (route) => {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, error: 'Simulated approval error' }),
        });
      });
      const prBtn = page.locator(`[data-cbt-approve-pr-btn="${untriaged.id}"]`);
      const fail500Promise = page.waitForResponse(
        (resp) => resp.url().includes(`/api/admin/cbt-feedback/${untriaged.id}/approve`) && resp.request().method() === 'POST'
      );
      await prBtn.click();
      const fail500Resp = await fail500Promise;
      expect(fail500Resp.status()).toBe(500);
      await expect(prBtn).toBeEnabled({ timeout: 10000 });
      await expect(untriagedBlock.locator('[data-a2ui-component="ApprovalActionCard"]')).toHaveAttribute(
        'data-a2ui-approval-status',
        'pending'
      );
      await page.unroute(failApproveRoute);

      // QC Gap #1: simulate HTTP 200 missing_github_dispatch_token after on-demand a2ui-triage
      // Card MUST transition to 'approved_pending_token' (NOT falsely lock as 'approved') and stay enabled for retry
      await page.route(failApproveRoute, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            alreadyApproved: false,
            dispatched: false,
            dispatchReason: 'missing_github_dispatch_token',
            report: {
              id: untriaged.id,
              category: 'bug',
              severity: 'high',
              status: 'approved_for_dev',
              approval_status: 'approved',
              message: `[${uniqueTag}-UNTRIAGED] 썸네일 로딩 지연 확인 필요`,
              created_at: new Date().toISOString(),
            },
          }),
        });
      });
      const pendingTokenPromise = page.waitForResponse(
        (resp) => resp.url().includes(`/api/admin/cbt-feedback/${untriaged.id}/approve`) && resp.request().method() === 'POST'
      );
      await prBtn.click();
      const pendingTokenResp = await pendingTokenPromise;
      expect(pendingTokenResp.status()).toBe(200);
      await expect(untriagedBlock.locator('[data-a2ui-component="ApprovalActionCard"]')).toHaveAttribute(
        'data-a2ui-approval-status',
        'approved_pending_token',
        { timeout: 10000 }
      );
      await expect(prBtn).toBeEnabled({ timeout: 10000 });
      await page.unroute(failApproveRoute);

      // QC Gaps #2 & #3: retrying from approved_pending_token MUST send forceRetry=true,
      // and HTTP 200 approval_status='failed' MUST clear stale override and render 'failed' (enabled)
      let sawForceRetry = false;
      await page.route(failApproveRoute, async (route) => {
        const postPayload = route.request().postDataJSON() as { forceRetry?: boolean } | null;
        sawForceRetry = postPayload?.forceRetry === true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            alreadyApproved: false,
            dispatched: false,
            dispatchReason: 'HTTP_502',
            report: {
              id: untriaged.id,
              category: 'bug',
              severity: 'high',
              status: 'approved_for_dev',
              approval_status: 'failed',
              message: `[${uniqueTag}-UNTRIAGED] 썸네일 로딩 지연 확인 필요`,
              created_at: new Date().toISOString(),
            },
          }),
        });
      });
      const fail200Promise = page.waitForResponse(
        (resp) => resp.url().includes(`/api/admin/cbt-feedback/${untriaged.id}/approve`) && resp.request().method() === 'POST'
      );
      await prBtn.click();
      const fail200Resp = await fail200Promise;
      expect(fail200Resp.status()).toBe(200);
      expect(sawForceRetry).toBe(true);
      await expect(untriagedBlock.locator('[data-a2ui-component="ApprovalActionCard"]')).toHaveAttribute(
        'data-a2ui-approval-status',
        'failed',
        { timeout: 10000 }
      );
      await expect(prBtn).toBeEnabled({ timeout: 10000 });
      await page.unroute(failApproveRoute);

      // 4b. Open Analytics subtab -> verify Wave 2 AI Diagnostic Brief A2UI 1.0 KPIs & feedback tab jump
      const analyticsTab = page.locator('[data-admin-subtab="analytics"]');
      await expect(analyticsTab).toBeVisible();
      await analyticsTab.click();
      const briefCard = page.locator('[data-analytics-a2ui-brief="true"]');
      await expect(briefCard).toBeVisible({ timeout: 15000 });
      const briefMetrics = briefCard.locator('[data-a2ui-component="AtelierMetricStrip"]');
      await expect(briefMetrics).toBeVisible();
      await expect(briefMetrics).toContainText('%');
      await expect(briefMetrics).toContainText('건');
      const jumpToFeedbackBtn = briefCard.locator('[data-a2ui-component="Button"]').first();
      await expect(jumpToFeedbackBtn).toBeVisible();
      await jumpToFeedbackBtn.click();
      await expect(approvalBlock).toBeVisible({ timeout: 15000 });

      // 5. Open read-only signed confirmation page (CSP script-free & prefetcher-safe GET)
      const parsedApproval = new URL(String(detail.report.approvalUrl));
      await page.goto(`${parsedApproval.pathname}${parsedApproval.search}`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(page.locator('body')).toContainText('안티 개선 방안 (제안)');
      expect(await page.locator('script').count()).toBe(0);

      const afterGetRes = await page.request.get(`/api/admin/cbt-feedback/${created.id}`, {
        headers: adminHeaders,
      });
      const afterGetBody = (await afterGetRes.json()) as {
        report: { approval_status?: string | null };
      };
      expect(afterGetBody.report.approval_status).toBeNull();

      // 6. Submit real HTML form POST to approve & verify persisted status
      await page.locator('#founderNote').fill('UPM-OPS-04 E2E 승인 테스트');
      await page.locator('button[name="decision"][value="approve"]').click();
      await expect(page.locator('.banner')).toBeVisible({ timeout: 15000 });
      await expect(page.locator('body')).toContainText('이미 승인되어 처리 중이거나 배포가 완료된 항목입니다.');

      const afterPostRes = await page.request.get(`/api/admin/cbt-feedback/${created.id}`, {
        headers: adminHeaders,
      });
      const afterPostBody = (await afterPostRes.json()) as {
        report: { status?: string; approval_status?: string; founder_note?: string };
      };
      expect(afterPostBody.report.status).toBe('approved_for_dev');
      expect(afterPostBody.report.approval_status).toBe('approved');
      expect(afterPostBody.report.founder_note).toBe('UPM-OPS-04 E2E 승인 테스트');
    }
  );

  test(
    journeyTitle(
      'UPM-OPS-02',
      'opens /admin RBAC roles matrix, CBT gate tab, and cohort analytics dashboard with live API verification'
    ),
    async ({ page }) => {
      const loginRes = await page.request.post('/api/auth/login', {
        data: { username: 'admin', password: 'admin' },
      });
      expect(loginRes.ok()).toBeTruthy();
      const loginBody = (await loginRes.json()) as {
        token: string;
        user: Record<string, unknown>;
      };
      const adminHeaders = { Authorization: `Bearer ${loginBody.token}` };

      // Verify live Admin RBAC & Cohort Analytics endpoints
      const [rolesRes, analyticsRes] = await Promise.all([
        page.request.get('/api/admin/roles', { headers: adminHeaders }),
        page.request.get('/api/admin/cbt-analytics', { headers: adminHeaders }),
      ]);
      expect(rolesRes.ok()).toBeTruthy();
      expect(analyticsRes.ok()).toBeTruthy();

      await page.addInitScript(
        ({ token, user }) => {
          localStorage.setItem('ainventory_auth_token', token);
          localStorage.setItem('ainventory_token', token);
          localStorage.setItem(
            'ainventory_user',
            JSON.stringify({ ...user, onboardingCompleted: true, profileCompleted: true })
          );
          localStorage.setItem('ainventory_onboarding_done', '1');
          localStorage.setItem('ainventory_onboarding_v2_done', '1');
          localStorage.setItem('ainventory_lang_v1', 'ko');
        },
        { token: loginBody.token, user: loginBody.user }
      );

      await page.goto('/admin', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-OPS-02', { timeout: 15000 });

      // Switch through Roles -> CBT Gate -> Cohort Analytics subtabs
      await page.locator('[data-admin-subtab="roles"]').click();
      await expect(page.locator('[data-admin-subtab="roles"]')).toHaveAttribute('aria-selected', 'true');

      await page.locator('[data-admin-subtab="cbt_gate"]').click();
      await expect(page.locator('[data-admin-subtab="cbt_gate"]')).toHaveAttribute('aria-selected', 'true');

      await page.locator('[data-admin-subtab="analytics"]').click();
      await assertJourneyExit(page, 'UPM-OPS-02', { timeout: 15000 });
    }
  );

  test(
    journeyTitle(
      'UPM-OPS-03',
      'enforces ops scheduler auth and executes dry-run founder briefing, health watchdog, and daily CBT health endpoints'
    ),
    async ({ page }) => {
      const opsToken = ['e2e', 'ops', 'cron', 'token', 'local'].join('-');

      // 1. Unauthenticated scheduler requests MUST fail closed with 401
      const unauthBriefing = await page.request.post('/api/ops/founder-briefing', {
        data: { slot: 'morning', dryRun: true },
      });
      expect(unauthBriefing.status()).toBe(401);

      const unauthWatchdog = await page.request.post('/api/ops/health-watchdog', {
        data: { dryRun: true },
      });
      expect(unauthWatchdog.status()).toBe(401);

      // 2. Authenticated Admin daily-health API returns live CBT metrics
      const loginRes = await page.request.post('/api/auth/login', {
        data: { username: 'admin', password: 'admin' },
      });
      expect(loginRes.ok()).toBeTruthy();
      const loginBody = (await loginRes.json()) as { token: string };
      const dailyHealthRes = await page.request.get('/api/admin/cbt-feedback/daily-health', {
        headers: { Authorization: `Bearer ${loginBody.token}` },
      });
      expect(dailyHealthRes.ok()).toBeTruthy();

      // 3. Authenticated dry-run founder briefing & local health watchdog execute cleanly
      const briefingRes = await page.request.post('/api/ops/founder-briefing', {
        headers: { 'X-Ops-Token': opsToken },
        data: { slot: 'morning', dryRun: true },
      });
      expect(briefingRes.ok()).toBeTruthy();
      const briefingJson = (await briefingRes.json()) as { ok: boolean; emailSent?: boolean };
      expect(briefingJson.ok).toBe(true);
      expect(briefingJson.emailSent).toBe(false);

      const watchdogRes = await page.request.post('/api/ops/health-watchdog', {
        headers: { 'X-Ops-Token': opsToken },
        data: { dryRun: true },
      });
      expect(watchdogRes.ok()).toBeTruthy();
      const watchdogJson = (await watchdogRes.json()) as { ok: boolean; status?: string };
      expect(watchdogJson.ok).toBe(true);
      expect(watchdogJson.status).toBe('healthy');
    }
  );
});

test.describe('Executable User Process Map — Onboarding Wizard & Shared Closet Invite E2E', () => {
  test.use({ reducedMotion: 'reduce' });

  test(
    journeyTitle(
      'UPM-AUTH-04',
      'completes the 4-step new member onboarding wizard end-to-end via POST /api/auth/onboarding/complete'
    ),
    async ({ page }) => {
      const unique = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const regRes = await page.request.post('/api/auth/apple', {
        data: {
          apple_sub: `upm_onboard_${unique}`,
          email: `upm-onboard-${unique}@example.com`,
          displayName: 'OnboardUser',
        },
      });
      expect(regRes.ok()).toBeTruthy();
      const regBody = (await regRes.json()) as SeededMemberSession;

      await page.addInitScript(
        ({ token, user }) => {
          localStorage.setItem('ainventory_auth_token', token);
          localStorage.setItem('ainventory_token', token);
          localStorage.setItem(
            'ainventory_user',
            JSON.stringify({ ...user, onboardingCompleted: false, profileCompleted: false })
          );
          localStorage.setItem('ainventory_lang_v1', 'ko');
          localStorage.removeItem('ainventory_onboarding_done');
          localStorage.removeItem('ainventory_onboarding_v2_done');
        },
        { token: regBody.token, user: regBody.user }
      );

      // New-signup redirect param opens the 4-step Onboarding Wizard gate automatically
      await page.goto('/?auth_result=google_new', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-AUTH-04', { timeout: 15000 });

      // Step 1: Select personal color manually and continue
      await expect(page.locator('[data-onboarding-step="photo_capture"]')).toBeVisible({ timeout: 10000 });
      await page.locator('[data-onboarding-season="autumn_warm"]').click();
      await page.locator('#onboarding-primary-cta-btn').click();

      // Step 2: Select gender + age group and continue
      await expect(page.locator('[data-onboarding-step="identity_body"]')).toBeVisible({ timeout: 15000 });
      await page.locator('[data-onboarding-gender="male"]').click();
      await page.locator('[data-onboarding-age="30s"]').click();
      await page.locator('#onboarding-primary-cta-btn').click();

      // Step 3: Select empty closet seed and continue
      await expect(page.locator('[data-onboarding-step="closet_seed"]')).toBeVisible({ timeout: 15000 });
      const emptyClosetBtn = page.locator('[data-onboarding-closet="empty"]');
      await expect(emptyClosetBtn).toBeVisible({ timeout: 10000 });
      await emptyClosetBtn.scrollIntoViewIfNeeded();
      await emptyClosetBtn.click({ position: { x: 24, y: 20 } });
      await expect(emptyClosetBtn).toHaveClass(/is-selected/, { timeout: 10000 });
      await page.locator('#onboarding-primary-cta-btn').click();

      // Step 4: Live preview step -> complete onboarding via real POST /api/auth/onboarding/complete
      await expect(page.locator('[data-onboarding-step="first_tryon"]')).toBeVisible({ timeout: 15000 });
      await expect(page.locator('[data-onboarding-live-preview="true"]')).toBeVisible({
        timeout: 15000,
      });
      const completePromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/auth/onboarding/complete') &&
          res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await page.locator('#onboarding-primary-cta-btn').click();
      const completeRes = await completePromise;
      expect(completeRes.ok()).toBeTruthy();

      await expect(page.locator('[data-onboarding-gate="true"]')).toHaveCount(0, {
        timeout: 15000,
      });
    }
  );

  test(
    journeyTitle(
      'UPM-AUTH-05',
      'opens /invite/:token as an authenticated invitee and accepts the shared closet invitation'
    ),
    async ({ page }) => {
      // Seed Inviter (Member A) and Invitee (Member B)
      const inviter = await seedMemberViaApi(page.request);
      const invitee = await seedMemberViaApi(page.request);

      const createInvRes = await page.request.post('/api/closets/invitations', {
        headers: { Authorization: `Bearer ${inviter.token}` },
        data: {
          closetKey: inviter.user.defaultCloset,
          mode: 'invite',
          channel: 'link',
        },
      });
      expect(createInvRes.ok()).toBeTruthy();
      const createInvBody = (await createInvRes.json()) as {
        invitePath?: string;
        inviteUrl?: string;
      };
      const rawInvitePath = String(createInvBody.invitePath || createInvBody.inviteUrl || '');
      const tokenMatch = rawInvitePath.match(/\/invite\/([^/?#]+)/);
      const inviteToken = tokenMatch ? decodeURIComponent(tokenMatch[1]) : '';
      expect(inviteToken.length).toBeGreaterThan(8);

      // Sign in as Invitee (Member B) and visit /invite/:token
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
        { token: invitee.token, user: invitee.user }
      );

      await page.goto(`/invite/${inviteToken}`, { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-AUTH-05', { timeout: 15000 });

      const acceptPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/closets/invitations/${inviteToken}/accept`) &&
          res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await page.locator('[data-invite-accept-btn="true"]').click();
      const acceptRes = await acceptPromise;
      expect(acceptRes.ok()).toBeTruthy();

      // Overlay closes cleanly after acceptance
      await expect(page.locator('[data-invite-accept-btn="true"]')).toHaveCount(0, {
        timeout: 15000,
      });
    }
  );
});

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
        (res) => res.url().includes('/api/ai/closet-chat') && res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await chatInput.press('Enter');
      const chatRes = await chatResPromise;
      expect(chatRes.ok()).toBeTruthy();

      await expect(page.locator('[data-closet-ai-stream="true"] .ai-turn.is-assistant').first()).toBeVisible({
        timeout: 10000,
      });

      // Open Account Settings AI Connector hub directly from Closet AI sheet
      await page.locator('[data-closet-ai-open-settings="true"]').click();
      await expect(page.locator('[data-ai-connector-panel="true"]')).toBeVisible({ timeout: 10000 });
      await expect(page.locator('[data-ai-openrouter-connect="true"]')).toBeVisible({ timeout: 10000 });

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

      // 4. Verify Admin Console /admin CBT feedback tab exposes the real approval block & CTA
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
      await expect(
        page.locator(`[data-cbt-approval-block="${created.id}"]`)
      ).toBeVisible({ timeout: 15000 });
      await expect(
        page.locator(`[data-cbt-approve-deploy-btn="${created.id}"]`)
      ).toBeVisible({ timeout: 15000 });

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
});

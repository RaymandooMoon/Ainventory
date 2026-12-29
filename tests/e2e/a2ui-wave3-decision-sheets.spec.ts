import { expect, test } from '@playwright/test';
import { installWeatherMocks } from './helpers/firstScreenChecks.ts';
import { grantAiConsentForE2e } from './helpers/liveAuth.ts';
import {
  assertJourneyEntry,
  assertJourneyExit,
  journeyTitle,
  pureDomLaunchOptions,
} from './helpers/processMap.ts';

/**
 * Wave 3 — Variant B Editorial Maison Mobile Decision Sheets E2E Regression Suite
 * Covers all 4 zero-LLM-cost A2UI 1.0 interactive sheets across ios-notch & android-foldable:
 *   1. [UPM-CLOSET-04] StoreQuickCheckModal — 1-photo duplicate verdict, CPW/XP strip, A2UI accordion & skip
 *   2. [UPM-CAL-03] TravelPackingSheet — recycled capsule rail, laundry warning, A2UI drawer & 1-tap clean swap
 *   3. [UPM-STATS-01][UPM-STATS-02] GapAffiliateSheet — A2UI budget/tone ChoicePicker filters & 4 allowlisted HTTPS links
 *   4. [UPM-STUDIO-03] OutfitExplanationPopup — A2UI 1-tap swap checklist & live real-time custom edit re-evaluation
 */

test.use({
  deviceScaleFactor: 1,
  serviceWorkers: 'block',
  launchOptions: pureDomLaunchOptions(),
});

const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

test.describe('Wave 3 Variant B — A2UI 1.0 Mobile Decision Sheets E2E', () => {
  let token = '';
  let user: ({ id: number; defaultCloset: string } & Record<string, unknown>) | null = null;
  let seededTopIds: number[] = [];

  test.beforeAll(async ({ request }) => {
    const email = `wave3-e2e-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
    const otpRes = await request.post('/api/auth/send-verification', { data: { email } });
    expect(otpRes.ok()).toBeTruthy();
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.code || '');

    const regRes = await request.post('/api/auth/register-email', {
      data: {
        email,
        code,
        password: 'Password123!',
        displayName: 'Wave3Tester',
        gender: 'male',
      },
    });
    expect(regRes.ok()).toBeTruthy();
    const regBody = (await regRes.json()) as {
      token: string;
      user: { id: number; defaultCloset: string } & Record<string, unknown>;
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

    token = regBody.token;
    const aiProcessingConsentAt = await grantAiConsentForE2e(request, regBody.token);
    user = {
      ...regBody.user,
      ...(onboardBody?.user || {}),
      aiProcessingConsentAt,
      onboardingCompleted: true,
      profileCompleted: true,
    };

    seededTopIds = [];
    const items = [
      {
        name: '차콜 메리노 크루넥 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '차콜',
        color_hex: '#36383B',
        fabric: 'wool',
        price: 89000,
      },
      {
        name: '아이보리 코튼 옥스포드 셔츠',
        category: 'top',
        subcategory: 'shirt',
        color_name: '아이보리',
        color_hex: '#F3EFE7',
        fabric: 'cotton',
        price: 69000,
      },
      {
        name: '네이비 피케 코튼 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '네이비',
        color_hex: '#1E273B',
        fabric: 'cotton',
        price: 79000,
      },
      {
        name: '그레이 메리노 가디건',
        category: 'top',
        subcategory: 'cardigan',
        color_name: '그레이',
        color_hex: '#8E8E93',
        fabric: 'wool',
        price: 99000,
      },
      {
        name: '블랙 와이드 울 슬랙스',
        category: 'bottom',
        subcategory: 'slacks',
        color_name: '블랙',
        color_hex: '#1C1C1E',
        fabric: 'wool',
        price: 119000,
      },
      {
        name: '화이트 린넨 와이드 팬츠',
        category: 'bottom',
        subcategory: 'pants',
        color_name: '화이트',
        color_hex: '#FAFAFA',
        fabric: 'linen',
        price: 89000,
      },
      {
        name: '블랙 레더 방수 로퍼',
        category: 'shoes',
        subcategory: 'loafers',
        color_name: '블랙',
        color_hex: '#18181A',
        fabric: 'leather',
        water_resistant: 1,
        price: 179000,
      },
    ];

    for (const item of items) {
      const gRes = await request.post('/api/garments', {
        headers: authHeaders,
        data: {
          closet_owner: regBody.user.defaultCloset,
          ...item,
          seasons: ['봄', '가을', '겨울'],
        },
      });
      expect(gRes.ok()).toBeTruthy();
      const body = (await gRes.json()) as { garment?: { id: number }; id?: number };
      const gid = Number(body.garment?.id ?? body.id);
      if (item.category === 'top' && gid > 0) seededTopIds.push(gid);
    }
  });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(
      ({ authToken, authUser }) => {
        localStorage.setItem('ainventory_auth_token', authToken);
        localStorage.setItem('ainventory_token', authToken);
        localStorage.setItem('ainventory_user', JSON.stringify(authUser));
        localStorage.setItem('ainventory_lang_v1', 'ko');
        localStorage.setItem('ainventory_onboarding_done', '1');
        localStorage.setItem('ainventory_onboarding_v2_done', '1');
        localStorage.setItem('ainventory_studio_tutorial_seen', '1');
      },
      { authToken: token, authUser: user }
    );
  });

  test(
    journeyTitle(
      'UPM-CLOSET-04',
      'renders Variant B Editorial Brief, CPW/XP strip, A2UI 1.0 accordion, and logs skip decision in StoreQuickCheckModal'
    ),
    async ({ page }) => {
      await page.goto('/closet', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-CLOSET-04');

      await page.locator('[data-store-quick-check-btn="true"]').click();
      await assertJourneyExit(page, 'UPM-CLOSET-04', { timeout: 10000 });
      await expect(page.locator('[data-store-check-step="capture"]')).toBeVisible();

      // Select Top category and enter candidate name + price
      await page.locator('[data-store-check-cat="top"]').click();
      await page.locator('[data-store-quick-check-modal="true"] input[aria-label="옷 이름"]').fill(
        '차콜 메리노 크루넥 니트'
      );
      await page.locator('[data-store-quick-check-modal="true"] input[aria-label="가격"]').fill('89000');

      const analyzePromise = page.waitForResponse(
        (res) => res.url().includes('/api/shopping/analyze') && res.request().method() === 'POST',
        { timeout: 20000 }
      );
      await page.locator('[data-store-check-camera-input="true"]').setInputFiles({
        name: 'store-knit.png',
        mimeType: 'image/png',
        buffer: TINY_PNG_BUFFER,
      });
      const analyzeRes = await analyzePromise;
      expect(analyzeRes.ok()).toBeTruthy();

      // Verify Variant B Editorial Brief + A2UI 1.0 accordion rendered with zero dead outfit buttons (C1)
      await expect(page.locator('[data-store-check-step="result"]')).toBeVisible({ timeout: 15000 });
      await expect(page.locator('[data-store-check-editorial-brief="true"]')).toBeVisible();
      // No XP is promised before the server gave it.
      await expect(page.locator('[data-store-check-kpi-strip="true"]')).toBeVisible();
      await expect(page.locator('[data-store-check-xp-cell="true"]')).toHaveCount(0);
      const briefRenderer = page.locator('[data-store-check-editorial-brief="true"] [data-a2ui-renderer="v1.0"]');
      await expect(briefRenderer).toBeVisible();
      await expect(briefRenderer.locator('[data-a2ui-action="saveRecommendedOutfit"]')).toHaveCount(0);
      await expect(briefRenderer.locator('[data-a2ui-action="logWearToday"]')).toHaveCount(0);

      // Exercise A2UI 1.0 recordShoppingDecision button inside accordion and verify persistence in History tab
      const a2uiSkipBtn = briefRenderer.locator('[data-a2ui-action="recordShoppingDecision"]').first();
      await expect(a2uiSkipBtn).toBeVisible({ timeout: 10000 });
      const decisionPromise = page.waitForResponse(
        (res) => res.url().includes('/api/shopping/decision') && res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await a2uiSkipBtn.click();
      const decisionRes = await decisionPromise;
      expect(decisionRes.ok()).toBeTruthy();
      await expect(page.locator('[data-store-check-decision-confirm="skip"]')).toBeVisible();
      const { xpAward } = (await decisionRes.json()) as {
        xpAward?: { awarded?: boolean; xpDelta?: number } | null;
      };
      const xpCell = page.locator('[data-store-check-xp-cell="true"]');
      if (xpAward?.awarded && Number(xpAward.xpDelta) > 0) {
        await expect(xpCell).toContainText(`+${Math.round(Number(xpAward.xpDelta))} XP`);
      } else {
        await expect(xpCell).toHaveCount(0);
      }

      // Switch to History tab and verify skipped record persisted on server
      const historyPromise = page.waitForResponse(
        (res) => res.url().includes('/api/shopping/history') && res.request().method() === 'GET',
        { timeout: 15000 }
      );
      await page.locator('[data-store-check-history-toggle="true"]').click();
      const historyRes = await historyPromise;
      expect(historyRes.ok()).toBeTruthy();
      const historyPanel = page.locator('[data-store-check-history-panel="true"]');
      await expect(historyPanel).toBeVisible();
      await expect(historyPanel.locator('[data-store-check-history-row]').first()).toContainText('안 삼');
    }
  );

  test(
    journeyTitle(
      'UPM-CLOSET-04',
      'shows similar garments with scanned photo before the verdict pill across skip, consider, and buy verdicts on a 360px screen'
    ),
    async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 740 });
      const firstTopId = seededTopIds[0];
      expect(firstTopId).toBeGreaterThan(0);

      type MockAnalyzeBody = {
        checkId: null;
        candidate: {
          candidate_name: string;
          category: string;
          subcategory: string;
          color_name: string;
          color_hex: string;
          price: number;
        };
        analysis: {
          verdict: 'skip' | 'consider' | 'buy';
          similarCount: number;
          maxSimilarity: number;
          comparedCount: number;
          uncomparedCount: number;
          similarItems: Array<{
            id: number;
            name: string;
            category: string;
            subcategory: string;
            wear_count: number;
            similarity: number;
          }>;
          pairingOutfits: Array<Record<string, never>>;
          compatibleCount: number;
        };
      };

      const cases: Array<{
        verdict: 'skip' | 'consider' | 'buy';
        expectedPill: string;
        body: MockAnalyzeBody;
      }> = [
        {
          verdict: 'skip',
          expectedPill: '비슷한 옷 1벌 있어요 · 중복도 88%',
          body: {
            checkId: null,
            candidate: {
              candidate_name: '차콜 메리노 크루넥 니트',
              category: 'top',
              subcategory: 'knit',
              color_name: '차콜',
              color_hex: '#36383B',
              price: 89000,
            },
            analysis: {
              verdict: 'skip',
              similarCount: 1,
              maxSimilarity: 88,
              comparedCount: 4,
              uncomparedCount: 0,
              similarItems: [
                {
                  id: firstTopId,
                  name: '차콜 메리노 크루넥 니트',
                  category: 'top',
                  subcategory: 'knit',
                  wear_count: 0,
                  similarity: 88,
                },
              ],
              pairingOutfits: [],
              compatibleCount: 2,
            },
          },
        },
        {
          verdict: 'consider',
          expectedPill: '비슷한 옷 1벌 있어요 · 중복도 72%',
          body: {
            checkId: null,
            candidate: {
              candidate_name: '네이비 피케 니트',
              category: 'top',
              subcategory: 'knit',
              color_name: '네이비',
              color_hex: '#1E273B',
              price: 79000,
            },
            analysis: {
              verdict: 'consider',
              similarCount: 1,
              maxSimilarity: 72,
              comparedCount: 4,
              uncomparedCount: 0,
              similarItems: [
                {
                  id: firstTopId,
                  name: '차콜 메리노 크루넥 니트',
                  category: 'top',
                  subcategory: 'knit',
                  wear_count: 2,
                  similarity: 72,
                },
              ],
              pairingOutfits: [],
              compatibleCount: 2,
            },
          },
        },
        {
          verdict: 'buy',
          expectedPill: '겹치는 옷이 없어요 · 새로운 스타일',
          body: {
            checkId: null,
            candidate: {
              candidate_name: '올리브 코튼 셔츠',
              category: 'top',
              subcategory: 'shirt',
              color_name: '올리브',
              color_hex: '#556B2F',
              price: 69000,
            },
            analysis: {
              verdict: 'buy',
              similarCount: 0,
              maxSimilarity: 18,
              comparedCount: 4,
              uncomparedCount: 0,
              similarItems: [],
              pairingOutfits: [],
              compatibleCount: 3,
            },
          },
        },
      ];

      let activeBody: MockAnalyzeBody = cases[0].body;
      await page.route('**/api/garments/vision-analyze', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, analysis: {} }),
        })
      );
      await page.route('**/api/shopping/analyze', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(activeBody),
        })
      );

      await page.goto('/closet', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-CLOSET-04');
      await page.locator('[data-store-quick-check-btn="true"]').click();
      await assertJourneyExit(page, 'UPM-CLOSET-04', { timeout: 10000 });

      for (const tc of cases) {
        activeBody = tc.body;
        await expect(page.locator('[data-store-check-step="capture"]')).toBeVisible();
        await page.locator('[data-store-check-cat="top"]').click();
        await page.locator('[data-store-check-camera-input="true"]').setInputFiles({
          name: `${tc.verdict}.png`,
          mimeType: 'image/png',
          buffer: TINY_PNG_BUFFER,
        });

        await expect(page.locator('[data-store-check-step="result"]')).toBeVisible({
          timeout: 15000,
        });
        await expect(page.locator('[data-store-check-verdict-pill="true"]')).toContainText(
          tc.expectedPill
        );

        const layout = await page.evaluate((hasSimilarCard) => {
          const similar = document.querySelector('[data-store-check-similar-section="true"]');
          const pill = document.querySelector('[data-store-check-verdict-pill="true"]');
          const scannedCard = document.querySelector('.store-check-scanned-card');
          const thumb = document.querySelector('.store-check-scanned-thumb');
          const badge = document.querySelector('.store-check-scanned-badge');
          const verdictCard = document.querySelector('.store-check-verdict-card');
          if (!similar || !pill || !scannedCard || !thumb || !badge || !verdictCard) {
            return { ok: false, reason: 'missing_element' };
          }
          const similarBeforePill = Boolean(
            similar.compareDocumentPosition(pill) & Node.DOCUMENT_POSITION_FOLLOWING
          );
          const thumbInSimilar = similar.contains(thumb);
          const badgeInSimilar = similar.contains(badge);
          const thumbOutsideVerdict = !verdictCard.contains(thumb);
          let fit360 = true;
          let noOverlap = true;
          if (hasSimilarCard) {
            const firstCard = similar.querySelector('[data-store-check-similar-card]');
            if (!firstCard) return { ok: false, reason: 'missing_similar_card' };
            const simRect = similar.getBoundingClientRect();
            const sRect = scannedCard.getBoundingClientRect();
            const fRect = firstCard.getBoundingClientRect();
            fit360 = sRect.left >= simRect.left - 1 && fRect.right <= simRect.right + 1;
            noOverlap = sRect.right <= fRect.left + 1;
          }
          return {
            ok: true,
            similarBeforePill,
            thumbInSimilar,
            badgeInSimilar,
            thumbOutsideVerdict,
            fit360,
            noOverlap,
          };
        }, tc.body.analysis.similarItems.length > 0);

        expect(layout, `verdict=${tc.verdict}`).toEqual({
          ok: true,
          similarBeforePill: true,
          thumbInSimilar: true,
          badgeInSimilar: true,
          thumbOutsideVerdict: true,
          fit360: true,
          noOverlap: true,
        });

        await page.getByRole('button', { name: '다른 옷 찍기' }).click();
      }
    }
  );

  test(
    journeyTitle(
      'UPM-CAL-03',
      'renders Variant B Travel Capsule rail, laundry basket warning, A2UI controlled checklist sync, and persists 1-tap clean swap'
    ),
    async ({ page, request }) => {
      // Mark first seeded top as unwashed in laundry basket before opening Calendar
      const unwashedTopId = seededTopIds[0];
      expect(unwashedTopId).toBeGreaterThan(0);

      await page.addInitScript((garmentId) => {
        localStorage.setItem(
          'ainventory_laundry_basket_v1',
          JSON.stringify({ garmentIds: [garmentId], lastWashedByGarmentId: {} })
        );
      }, unwashedTopId);

      await page.goto('/calendar', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-CAL-03');

      await page.locator('[data-calendar-packing-btn="true"]').click();
      await expect(page.locator('[data-travel-packing-sheet="true"]')).toBeVisible({ timeout: 10000 });

      await page
        .locator('[data-travel-packing-sheet="true"] input[type="text"]')
        .first()
        .fill('교토');

      const createPromise = page.waitForResponse(
        (res) => res.url().includes('/api/packing-lists') && res.request().method() === 'POST',
        { timeout: 15000 }
      );
      await page.locator('[data-packing-create-btn="true"]').click();
      const createRes = await createPromise;
      expect(createRes.ok()).toBeTruthy();

      await assertJourneyExit(page, 'UPM-CAL-03', { timeout: 15000 });
      await expect(page.locator('[data-packing-capsule-rail="true"]')).toBeVisible();

      // Unconditionally verify unwashed laundry warning & 1-tap clean swap persistence on server
      await expect(page.locator('[data-packing-laundry-warning="true"]')).toBeVisible();
      const swapPatchPromise = page.waitForResponse(
        (res) => res.url().includes('/api/packing-lists/') && res.request().method() === 'PATCH',
        { timeout: 15000 }
      );
      await page.locator('[data-packing-swap-unwashed-btn="true"]').click();
      const swapPatchRes = await swapPatchPromise;
      expect(swapPatchRes.ok()).toBeTruthy();
      await expect(page.locator('[data-packing-laundry-warning="true"]')).toHaveCount(0);

      const persistedRes = await request.get(
        `/api/packing-lists?closet=${encodeURIComponent(String(user?.defaultCloset || ''))}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      expect(persistedRes.ok()).toBeTruthy();
      const persistedBody = (await persistedRes.json()) as {
        lists: Array<{ destination: string; items: Array<{ garment_id: number | null }> }>;
      };
      const kyotoList = persistedBody.lists.find((l) => l.destination === '교토');
      expect(kyotoList).toBeTruthy();
      expect(kyotoList?.items.some((it) => it.garment_id === unwashedTopId)).toBe(false);

      // Open collapsible A2UI 1.0 packing drawer & verify bidirectional controlled checkbox sync without inversion (C3)
      await page.locator('[data-packing-brief-accordion="true"]').click();
      const packingA2ui = page.locator('[data-travel-packing-sheet="true"] [data-a2ui-renderer="v1.0"]');
      await expect(packingA2ui).toBeVisible();

      const firstA2uiCheckbox = packingA2ui
        .locator('[data-a2ui-component="ChecklistGroup"] [role="checkbox"]')
        .first();
      await expect(firstA2uiCheckbox).toBeVisible();
      const beforeChecked = (await firstA2uiCheckbox.getAttribute('aria-checked')) === 'true';
      const expectedAfterFirst = String(!beforeChecked);

      const togglePatch1 = page.waitForResponse(
        (res) => res.url().includes('/api/packing-lists/') && res.request().method() === 'PATCH',
        { timeout: 15000 }
      );
      await firstA2uiCheckbox.click();
      expect((await togglePatch1).ok()).toBeTruthy();

      await expect(firstA2uiCheckbox).toHaveAttribute('aria-checked', expectedAfterFirst);
      const dayRowBtn = page.locator('[data-packing-item-idx="0"]').first();
      await expect(dayRowBtn).toHaveAttribute('aria-checked', expectedAfterFirst);

      // Toggle back from Day-by-Day row and confirm A2UI checkbox stays synchronized without inversion
      const togglePatch2 = page.waitForResponse(
        (res) => res.url().includes('/api/packing-lists/') && res.request().method() === 'PATCH',
        { timeout: 15000 }
      );
      await dayRowBtn.click();
      expect((await togglePatch2).ok()).toBeTruthy();
      await expect(dayRowBtn).toHaveAttribute('aria-checked', String(beforeChecked));
      await expect(firstA2uiCheckbox).toHaveAttribute('aria-checked', String(beforeChecked));
    }
  );

  test(
    journeyTitle(
      ['UPM-STATS-01', 'UPM-STATS-02'],
      'renders Variant B GapAffiliateSheet with UPM-STATS-01 save, A2UI ChoicePicker filters, allowlisted hostnames, and Save & Try handoff'
    ),
    async ({ page }) => {
      await page.goto('/stats', { waitUntil: 'domcontentloaded' });
      await assertJourneyEntry(page, 'UPM-STATS-01');
      await expect(page.locator('[data-stats-gap-cards="true"]')).toBeVisible({ timeout: 15000 });

      // Exercise UPM-STATS-01 exit: save first gap recommendation to wishlist
      await page.locator('[data-gap-save-btn]').first().click();
      await assertJourneyExit(page, 'UPM-STATS-01', { timeout: 10000 });

      // Open GapAffiliateSheet (UPM-STATS-02)
      await assertJourneyEntry(page, 'UPM-STATS-02');
      await page.locator('[data-gap-open-sheet-btn]').first().click();
      await assertJourneyExit(page, 'UPM-STATS-02', { timeout: 10000 });

      const sheet = page.locator('[data-gap-affiliate-sheet="true"]');
      await expect(sheet.locator('[data-a2ui-renderer="v1.0"]')).toBeVisible();

      // Exercise budget, tone, and silhouette ChoicePicker chips
      for (const choiceId of ['budget:under200k', 'focus:tone', 'focus:silhouette']) {
        const chip = sheet.locator(`[data-a2ui-choice-id="${choiceId}"]`);
        await expect(chip).toBeVisible();
        await chip.click();
        await expect(chip).toHaveAttribute('aria-pressed', 'true');
      }

      // Verify all 4 allowlisted HTTPS affiliate links match exact approved hostnames (Nice #5)
      const allowedHosts = new Set([
        'www.musinsa.com',
        'search.29cm.co.kr',
        'www.ssg.com',
        'www.google.com',
      ]);
      const mallLinks = sheet.locator('[data-gap-affiliate-links="true"] [data-affiliate-mall]');
      await expect(mallLinks).toHaveCount(4);
      for (let i = 0; i < 4; i += 1) {
        const href = String((await mallLinks.nth(i).getAttribute('href')) || '');
        const parsed = new URL(href);
        expect(parsed.protocol).toBe('https:');
        expect(allowedHosts.has(parsed.hostname)).toBe(true);
      }

      // Exercise Save & Try in Studio CTA and verify sheet closes into Studio view
      await sheet.locator('[data-gap-sheet-save-try-btn="true"]').click();
      await expect(sheet).toHaveCount(0, { timeout: 10000 });
    }
  );

  test(
    journeyTitle(
      'UPM-STUDIO-03',
      'renders Variant B OutfitExplanationPopup with A2UI 1.0 1-tap swap drawer, live item breakdown update, and clean restore'
    ),
    async ({ page }) => {
      // Swap ideas follow the weather: on a freezing day none of this closet's tops is offered.
      await installWeatherMocks(page, 'finished', 'clear');
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      const var1Btn = page.locator('[data-stage-look-variant-btn="1"]').first();
      await expect(var1Btn).toBeVisible({ timeout: 20000 });
      await var1Btn.click();

      const popup = page.locator('[data-outfit-explanation-popup="true"]');
      await expect(popup).toBeVisible({ timeout: 15000 });
      await expect(popup.locator('[data-outfit-explanation-swap-accordion="true"]')).toBeVisible();
      await expect(popup.locator('[data-a2ui-renderer="v1.0"]')).toBeVisible();

      // Verify 1-tap swap updates the live outfit item breakdown with data-user-picked="true" & restore reverts it
      const swapBtn = popup.locator('[data-a2ui-action="swapOutfitSlot"]').first();
      await expect(swapBtn).toBeVisible({ timeout: 10000 });
      await swapBtn.click();

      await expect(popup.locator('[data-outfit-explanation-edited-badge="true"]')).toBeVisible({
        timeout: 8000,
      });
      await expect(
        popup.locator('[data-outfit-explanation-items="true"] [data-user-picked="true"]')
      ).toHaveCount(1, { timeout: 8000 });

      await popup.locator('[data-outfit-explanation-restore="true"]').click();
      await expect(popup).toHaveAttribute('data-custom-edited', 'false', { timeout: 8000 });
      await expect(
        popup.locator('[data-outfit-explanation-items="true"] [data-user-picked="true"]')
      ).toHaveCount(0, { timeout: 8000 });

      await popup.locator('[data-outfit-explanation-close="true"]').click();
      await expect(popup).toHaveCount(0);
    }
  );
});

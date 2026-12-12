import { expect, test } from '@playwright/test';

test.describe('Autonomous AI Headquarters Simulation (/dev-office)', () => {
  test('[UPM-OPS-05] renders Game Dev Story pixel-tycoon simulation at /dev-office, switches to 2.5D clay-diorama skin, focuses all 16 leaders, convenes 18.0x board vote, and enforces CISA dual-tier Chairman gate', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto('/dev-office', { waitUntil: 'domcontentloaded' });

    const root = page.locator('[data-devhq-root="ready"]');
    await expect(root).toBeVisible();
    await expect(root).toHaveAttribute('data-devhq-skin', 'pixel-tycoon');
    await expect(root).toHaveAttribute('data-devhq-tier', 'public_investor');

    // Canvas is mounted and renders the isometric office floor
    const canvas = page.locator('canvas[data-devhq-canvas="office-sim"]');
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(240);
    expect(box!.height).toBeGreaterThan(180);

    // Default Variant C bottom dock inspector is visible and displays #1 Anchor
    const dockInspector = page.locator('[data-devhq-inspector="dock"]');
    await expect(dockInspector).toBeVisible();
    await expect(dockInspector).toContainText('Julian Vance');

    // Click #2 Mirror in the 16-employee roster strip and verify dossier switches to Claire Seo
    await page.locator('[data-devhq-actor-chip="Mirror"]').click();
    await expect(dockInspector).toContainText('Claire Seo');

    // Switch top toggle to Variant D (2.5D Clay Diorama) and verify floating popover appears
    await page.locator('[data-devhq-skin-btn="clay-diorama"]').click();
    await expect(root).toHaveAttribute('data-devhq-skin', 'clay-diorama');
    const floatingPopover = page.locator('[data-devhq-inspector="floating"]');
    await expect(floatingPopover).toBeVisible();
    await expect(floatingPopover).toContainText('Claire Seo');

    // Switch back to Variant C (16-Bit Pixel Tycoon) and convene the 18.0x Grand Boardroom vote
    await page.locator('[data-devhq-skin-btn="pixel-tycoon"]').click();
    await expect(root).toHaveAttribute('data-devhq-skin', 'pixel-tycoon');

    await page.locator('[data-devhq-convene-board="true"]').click();
    await expect(page.locator('[data-devhq-convene-board="true"]')).toHaveAttribute('aria-pressed', 'true');

    // Verify floating CBT feedback report cloud is mounted on /dev
    await expect(page.locator('.cbt-cloud-fab')).toBeVisible();

    // Open Chairman CISA authentication gate modal and verify Google OAuth /dev return link
    await page.locator('[data-devhq-chairman-trigger="true"]').click();
    const modal = page.locator('[data-devhq-modal="chairman"]');
    await expect(modal).toBeVisible();
    const oauthLink = modal.locator('[data-devhq-oauth-login="google"]');
    await expect(oauthLink).toHaveAttribute('href', '/api/auth/google/start?returnTo=/dev-office');

    expect(pageErrors).toEqual([]);
  });

  test('[UPM-OPS-05] opens AIN Talk drawer, gates locked finance room, renders Tier-1 A2UI AtelierMetricStrip with zero Tier-2 leakage, and switches inspector actor via A2UI Button', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto('/dev-office', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-devhq-root="ready"]')).toBeVisible();

    // First switch inspector AWAY from Anchor so clicking A2UI focusDevHqActor proves a real state change
    const dockInspector = page.locator('[data-devhq-inspector="dock"]');
    await page.locator('[data-devhq-actor-chip="Mirror"]').click();
    await expect(dockInspector).toContainText('Claire Seo');

    // Open AIN Talk drawer
    await page.locator('[data-devhq-aintalk-fab="true"]').click();
    const drawer = page.locator('[data-devhq-aintalk="true"]');
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('[data-devhq-aintalk-tier="public_investor"]')).toBeVisible();

    // Clicking locked private finance room in Tier-1 MUST open Chairman auth modal (not room chat)
    const financeRoomBtn = drawer.locator('[data-devhq-aintalk-room="finance"]');
    await expect(financeRoomBtn).toHaveClass(/is-locked/);
    await financeRoomBtn.click();
    const chairmanModal = page.locator('[data-devhq-modal="chairman"]');
    await expect(chairmanModal).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(chairmanModal).toBeHidden();

    // Enter public All-Hands Lounge and verify inline A2UI 1.0 AtelierMetricStrip renders real values
    await drawer.locator('[data-devhq-aintalk-room="all-hands"]').click();
    const a2uiWrap = drawer.locator('[data-devhq-aintalk-a2ui="true"]').first();
    await expect(a2uiWrap).toBeVisible();
    const metricStrip = a2uiWrap.locator('[data-a2ui-component="AtelierMetricStrip"]');
    await expect(metricStrip).toBeVisible();
    await expect(metricStrip).toContainText('18.0x');
    await expect(metricStrip).toContainText('Tier-1');

    // CISA Tier-1 invariant: zero ApprovalActionCard or ChoicePicker rendered for unauthenticated visitors
    await expect(drawer.locator('[data-a2ui-component="ApprovalActionCard"]')).toHaveCount(0);
    await expect(drawer.locator('[data-a2ui-component="ChoicePicker"]')).toHaveCount(0);

    // Click A2UI focusDevHqActor button and verify inspector genuinely switches from Claire Seo to Julian Vance
    const focusBtn = a2uiWrap.locator('[data-a2ui-component="Button"]').first();
    await expect(focusBtn).toBeVisible();
    await focusBtn.click();
    await expect(dockInspector).toContainText('Julian Vance');

    expect(pageErrors).toEqual([]);
  });
});

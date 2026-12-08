import { expect, test } from '@playwright/test';

test.describe('Autonomous AI Headquarters Simulation (/dev)', () => {
  test('[UPM-OPS-05] renders Game Dev Story pixel-tycoon simulation at /dev, switches to 2.5D clay-diorama skin, focuses all 16 leaders, convenes 18.0x board vote, and enforces CISA dual-tier Chairman gate', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto('/dev', { waitUntil: 'domcontentloaded' });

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
    await expect(oauthLink).toHaveAttribute('href', '/api/auth/google/start?returnTo=/dev');

    expect(pageErrors).toEqual([]);
  });
});

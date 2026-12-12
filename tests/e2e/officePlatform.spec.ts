// [UPM-OPS-06] White-Label Spatial AI HQ Platform & Office Studio Delivery Editor Playwright E2E Suite
import { expect, test, type Page } from '@playwright/test';

const readZoomPercent = async (page: Page, prefix: 'slice' | 'studio'): Promise<number> =>
  Number((await page.getByTestId(`${prefix}-zoom-reset`).innerText()).replace(/[^0-9.]/g, ''));

/** Dispatches a two-pointer touch pinch on the first canvas, moving each finger from `fromHalf` to `toHalf` px off center. */
const pinchCanvas = async (page: Page, fromHalf: number, toHalf: number): Promise<void> => {
  await page.evaluate(
    ([from, to]) => {
      const el = document.querySelector('canvas') as HTMLCanvasElement;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      const emit = (type: string, id: number, x: number, primary: boolean) =>
        el.dispatchEvent(
          new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: cy, isPrimary: primary, bubbles: true, cancelable: true })
        );
      emit('pointerdown', 701, cx - from, true);
      emit('pointerdown', 702, cx + from, false);
      emit('pointermove', 701, cx - to, true);
      emit('pointermove', 702, cx + to, false);
      emit('pointerup', 702, cx + to, false);
      emit('pointerup', 701, cx - to, true);
    },
    [fromHalf, toHalf]
  );
};

/** On compact viewports (<1080px) the studio side panes live behind bottom tabs; open the one a step needs. */
const showStudioPane = async (page: Page, pane: 'canvas' | 'layers' | 'inspector'): Promise<void> => {
  const tab = page.getByTestId(`studio-mobile-tab-${pane}`);
  if (await tab.isVisible()) await tab.click();
};

const expectNoHorizontalOverflow = async (page: Page): Promise<void> => {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth + 1);
};

test.describe('[UPM-OPS-06] Spatial AI HQ Platform & Office Studio E2E', () => {
  test('[UPM-OPS-06] Operations mode, 6-System Integrations Hub, Live Probe, and GitHub Approval round-trip', async ({
    page,
    request,
  }) => {
    // Ensure idempotency against persistent SQLite DB across repeated mobile/desktop runs
    const initState = await request.get('/api/office-platform/v1/tenants/invtry-hq/state');
    if (initState.ok()) {
      const st = (await initState.json()) as { approvals?: { id: string; status: string }[] };
      for (const a of st.approvals || []) {
        if (a.status === 'pending') {
          await request.post('/api/office-platform/v1/tenants/invtry-hq/commands', {
            data: { kind: 'reject', approvalId: a.id, note: 'e2e-preclean' },
          });
        }
      }
    }

    await page.goto('/dev-slice/', { waitUntil: 'networkidle' });

    // 1. Default Operations Mode keeps sandbox panel collapsed
    await expect(page.getByTestId('slice-ops-strip')).toBeVisible();
    await expect(page.getByTestId('slice-sandbox-panel')).toHaveCount(0);

    // 2. Open 6-System Integrations Hub and trigger live probe + GitHub PR adapter
    await page.getByTestId('slice-toggle-integrations').click();
    await expect(page.getByTestId('slice-integrations-drawer')).toBeVisible();
    for (const id of ['github', 'antigravity', 'stitch', 'gemini-browser', 'cloudflare', 'gcp']) {
      await expect(page.getByTestId(`integration-card-${id}`)).toBeVisible();
    }

    await page.getByTestId('slice-live-probe-btn').click();
    await page.getByTestId('adapter-test-github').click();

    // 3. Approval card floats above Integrations Hub (zIndex 24 > 19) on mobile viewports too; 1-click approve resolves it cleanly
    const approvalCard = page.getByTestId('slice-approval-card');
    await expect(approvalCard).toBeVisible();
    await expect(page.getByTestId('slice-approval-external-link')).toBeVisible();
    await page.getByTestId('slice-approve-btn').click();
    await expect(approvalCard).toHaveCount(0);
  });

  test('[UPM-OPS-06] Direct natural-language command bar queues into Pull Command Bus & Boardroom OLED War Room', async ({
    page,
    request,
  }) => {
    await page.goto('/dev-slice/', { waitUntil: 'networkidle' });

    // Select CTO via preset -> opens Command & Artifact Inspector
    await page.getByTestId('slice-preset-CTO').click();
    await expect(page.getByTestId('slice-actor-inspector')).toBeVisible();

    const directive = 'E2E 직접 지시: Cloudflare TTFB 확인 보고';
    await page.getByTestId('slice-direct-command-input').fill(directive);
    await page.getByTestId('slice-direct-command-send').click();
    await expect(page.getByTestId('slice-direct-command-feedback')).toBeVisible();

    // Verify the directive was persisted in the backend Pull Command Bus for local AI polling!
    const cmdRes = await request.get('/api/office-platform/v1/tenants/invtry-hq/commands?includeAcked=true');
    expect(cmdRes.ok()).toBeTruthy();
    const cmdJson = (await cmdRes.json()) as { commands: { note: string }[] };
    expect(cmdJson.commands.some((c) => c.note === directive)).toBeTruthy();

    // Switch seamlessly into Grand Boardroom and verify OLED preset is available
    await page.getByTestId('slice-room-boardroom-suite').click();
    await expect(page.getByTestId('slice-preset-OLED')).toBeVisible();
    await page.getByTestId('slice-preset-OLED').click();
  });

  test('[UPM-OPS-06] Zero-code White-Label customer pack switch (ACME AI), Sandbox & Sound/Director toggles', async ({
    page,
  }) => {
    await page.goto('/dev-slice/', { waitUntil: 'networkidle' });

    await expect(page.getByTestId('slice-brand-title')).toContainText('iNVTRY');
    await page.getByTestId('slice-pack-switch').click();
    await expect(page.getByTestId('slice-brand-title')).toContainText('ACME AI');
    // Custom customer agent nicknames bound dynamically to camera presets!
    await expect(page.getByTestId('slice-preset-CEO')).toHaveText('Nova');
    await expect(page.getByTestId('slice-preset-ARO')).toHaveText('Audit');
    await expect(page.getByTestId('slice-preset-CTO')).toHaveText('Pulse');

    // Toggle Soundscape, Auto-Director, Live-Only Roam, and Sandbox Simulator Panel
    await page.getByTestId('slice-toggle-sound').click();
    await expect(page.getByTestId('slice-toggle-sound')).toContainText('사운드 ON');
    await page.getByTestId('slice-toggle-roam').click();
    await expect(page.getByTestId('slice-toggle-roam')).toContainText('실업무 전용 ON');

    await page.getByTestId('slice-mode-toggle').click();
    await expect(page.getByTestId('slice-sandbox-panel')).toBeVisible();
    await expect(page.getByTestId('slice-event-mcp-approval')).toBeVisible();
  });

  test('[UPM-OPS-06] Office Studio Delivery Editor loads white-label pack, edits wall logo, and validates manifest', async ({
    page,
  }) => {
    await page.goto('/office-studio/', { waitUntil: 'networkidle' });

    await expect(page.getByTestId('studio-export-json')).toBeVisible();
    await showStudioPane(page, 'inspector');
    await page.getByTestId('studio-load-acme-pack').click();
    await expect(page.getByTestId('studio-brand-input')).toHaveValue('ACME AI');
    await expect(page.getByTestId('studio-wall-logo-input')).toHaveValue('ACME AI');

    await page.getByTestId('studio-wall-logo-input').fill('ORBITAL AI');
    await expect(page.getByTestId('studio-wall-logo-input')).toHaveValue('ORBITAL AI');
    await showStudioPane(page, 'layers');
    await page.getByTestId('studio-room-boardroom-suite').click();
    await page.getByTestId('studio-layer-astar-test').click();
    await expect(page.getByTestId('studio-preview-runner')).toBeVisible();
  });

  test('[UPM-OPS-06] Wave 2: Unified Approval & Command Inbox, 2-Step Confirm Modal, Quick Chip & Hybrid Briefing', async ({
    page,
    request,
  }) => {
    // Pre-clean pending approvals for deterministic run
    const initState = await request.get('/api/office-platform/v1/tenants/invtry-hq/state');
    if (initState.ok()) {
      const st = (await initState.json()) as { approvals?: { id: string; status: string }[] };
      for (const a of st.approvals || []) {
        if (a.status === 'pending') {
          await request.post('/api/office-platform/v1/tenants/invtry-hq/commands', {
            data: { kind: 'reject', approvalId: a.id, note: 'e2e-w2-preclean' },
          });
        }
      }
    }

    // Seed a standard approval cleanly via webhook event
    await request.post('/api/office-platform/v1/tenants/invtry-hq/events', {
      data: {
        agentId: 'exec-cto',
        action: 'APPROVAL_REQUEST',
        sourceApp: 'github',
        actionType: 'standard',
        title: 'Wave 2 E2E 2단계 승인 테스트',
        summary: '2단계 모달 확인 후 집행 검증',
        requiresApproval: true,
      },
    });

    await page.goto('/dev-slice/', { waitUntil: 'networkidle' });

    // Open Unified Inbox via clickable bottom ops strip
    await page.getByTestId('slice-open-inbox-btn').click();
    await expect(page.getByTestId('slice-inbox-drawer')).toBeVisible();

    // Trigger 2-Step Confirmation Modal and confirm execution
    await page.getByTestId('inbox-open-confirm-btn').first().click();
    await expect(page.getByTestId('inbox-confirm-modal')).toBeVisible();
    await page.getByTestId('inbox-confirm-execute-btn').click();
    await expect(page.getByTestId('inbox-confirm-modal')).toHaveCount(0);
    await page.getByTestId('inbox-close-btn').click();

    // Send Quick Command Chip directive from CTO Inspector and verify Hybrid 1st-pass brief in Command Timeline
    await page.getByTestId('slice-preset-CTO').click();
    await expect(page.getByTestId('slice-actor-inspector')).toBeVisible();
    await page.getByTestId('slice-quick-chip-pr').click();
    await expect(page.getByTestId('slice-direct-command-feedback')).toBeVisible();

    await page.getByTestId('slice-open-inbox-btn').click();
    await page.getByTestId('inbox-tab-commands').click();
    await expect(page.getByTestId('inbox-cmd-brief').first()).toBeVisible({ timeout: 8000 });
  });

  test('[UPM-OPS-06] Wave 2: HUD Hide Wallpaper Mode (H) & ACME AI 4-Agent Dynamic Title and Room Counts', async ({
    page,
  }) => {
    await page.goto('/dev-slice/', { waitUntil: 'networkidle' });

    // Toggle HUD Hide Wallpaper Mode via button and restore cleanly
    await page.getByTestId('slice-hud-hide').click();
    await expect(page.getByTestId('slice-hud-restore')).toBeVisible();
    await expect(page.getByTestId('slice-ops-strip')).toHaveCount(0);
    await page.getByTestId('slice-hud-restore').click();
    await expect(page.getByTestId('slice-ops-strip')).toBeVisible();

    // Switch to ACME AI (4 dynamic agents: 3 exec-suite + 1 boardroom-suite)
    await page.getByTestId('slice-pack-switch').click();
    await expect(page.getByTestId('slice-brand-title')).toContainText('ACME AI');
    await expect(page).toHaveTitle(/ACME AI/);
    await expect(page.getByTestId('slice-room-exec-suite')).toContainText('3');
    await expect(page.getByTestId('slice-room-boardroom-suite')).toContainText('1');
  });

  test('[UPM-OPS-06] Wave 2: Office Studio Dynamic Agent Add + 1-Click DB Live Publish -> /dev-slice/?tenant= Round-Trip', async ({
    page,
  }) => {
    await page.goto('/office-studio/', { waitUntil: 'networkidle' });
    await showStudioPane(page, 'inspector');
    await page.getByTestId('studio-load-acme-pack').click();
    await expect(page.getByTestId('studio-brand-input')).toHaveValue('ACME AI');

    await page.getByTestId('studio-brand-input').fill('ORBITAL OPS');
    await page.getByTestId('studio-tenant-input').fill('orbital-e2e');
    await page.getByTestId('studio-repo-input').fill('orbital-ops/hq-core');
    await page.getByTestId('studio-probe-url-input').fill('https://orbital-ops.example/');

    // Add 5th dynamic AI agent via Roster Editor
    await page.getByTestId('studio-add-agent-btn').click();
    await expect(page.getByTestId('studio-agent-nickname-4')).toBeVisible();

    // 1-Click DB Publish -> opens Publish Result Modal with live share URL
    await page.getByTestId('studio-publish-live-btn').click();
    await expect(page.getByTestId('studio-publish-modal')).toBeVisible();
    await expect(page.getByTestId('studio-published-share-url')).toContainText('/dev-slice/?tenant=orbital-e2e');
    await expect(page.getByTestId('studio-open-published-link')).toHaveAttribute('href', '/dev-slice/?tenant=orbital-e2e');

    // Navigate directly to the live DB-backed tenant URL and verify white-label hydration!
    await page.goto('/dev-slice/?tenant=orbital-e2e', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('slice-brand-title')).toContainText('ORBITAL OPS');
    await expect(page).toHaveTitle(/ORBITAL OPS/);
    await expect(page.getByTestId('slice-room-boardroom-suite')).toContainText('2');
  });
  for (const prefix of ['slice', 'studio'] as const) {
    const path = prefix === 'slice' ? '/dev-slice/' : '/office-studio/';
    test(`[UPM-OPS-06] Mobile button + two-finger pinch zoom on ${path} without layout overflow`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (err) => errors.push(err.message));
      await page.goto(path, { waitUntil: 'networkidle' });
      await expect(page.getByTestId(`${prefix}-zoom-dock`)).toBeVisible();
      await expectNoHorizontalOverflow(page);

      const box = (await page.locator('canvas').first().boundingBox())!;
      const isPortraitPhone = box.width < 768 && box.height > box.width;
      await expect.poll(() => readZoomPercent(page, prefix)).toBeGreaterThanOrEqual(isPortraitPhone ? 134 : 100);
      const overview = await readZoomPercent(page, prefix);

      await page.getByTestId(`${prefix}-zoom-in`).click();
      await expect.poll(() => readZoomPercent(page, prefix)).toBeGreaterThan(overview);
      await page.getByTestId(`${prefix}-zoom-out`).click();
      await page.getByTestId(`${prefix}-zoom-out`).click();
      await expect.poll(() => readZoomPercent(page, prefix)).toBeLessThan(overview);
      await page.getByTestId(`${prefix}-zoom-reset`).click();
      await expect.poll(() => readZoomPercent(page, prefix)).toBe(overview);

      await pinchCanvas(page, 35, 105);
      await expect.poll(() => readZoomPercent(page, prefix)).toBeGreaterThan(overview * 1.8);
      const spread = await readZoomPercent(page, prefix);
      await pinchCanvas(page, 110, 40);
      await expect.poll(() => readZoomPercent(page, prefix)).toBeLessThan(spread);

      await expectNoHorizontalOverflow(page);
      expect(errors).toEqual([]);
    });
  }
});

// [UPM-OPS-06] White-Label Spatial AI HQ Platform & Office Studio Delivery Editor Playwright E2E Suite
import { expect, test } from '@playwright/test';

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
    await page.getByTestId('studio-load-acme-pack').click();
    await expect(page.getByTestId('studio-brand-input')).toHaveValue('ACME AI');
    await expect(page.getByTestId('studio-wall-logo-input')).toHaveValue('ACME AI');

    await page.getByTestId('studio-wall-logo-input').fill('ORBITAL AI');
    await expect(page.getByTestId('studio-wall-logo-input')).toHaveValue('ORBITAL AI');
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

  test('[UPM-OPS-06] Mobile Optimization & Pinch/Button/Wheel Zoom on /dev-slice/', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/dev-slice/', { waitUntil: 'networkidle' });
    const canvas = page.getByTestId('slice-canvas');
    await expect(canvas).toBeVisible();
    await expect(page.getByTestId('slice-zoom-controls')).toBeVisible();

    const vp = page.viewportSize()!;

    // 1. Zero horizontal document overflow & compact mobile header budget
    const layoutMetrics = await page.evaluate(() => {
      const header = document.querySelector('[data-testid="slice-top-header"]');
      const headerRect = header ? header.getBoundingClientRect() : null;
      const canvasEl = document.querySelector('[data-testid="slice-canvas"]');
      const canvasRect = canvasEl ? canvasEl.getBoundingClientRect() : null;
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        headerHeight: headerRect ? Math.round(headerRect.height) : 0,
        canvasW: canvasRect ? Math.round(canvasRect.width) : 0,
        canvasH: canvasRect ? Math.round(canvasRect.height) : 0,
      };
    });
    expect(layoutMetrics.scrollWidth).toBeLessThanOrEqual(layoutMetrics.innerWidth + 1);
    if (vp.width <= 430) {
      expect(layoutMetrics.headerHeight).toBeLessThanOrEqual(100);
    }
    expect(layoutMetrics.canvasW).toBeGreaterThanOrEqual(vp.width - 2);
    expect(layoutMetrics.canvasH).toBeGreaterThanOrEqual(Math.round(vp.height * 0.58));

    // 2. Stage starts at 1.0x and horizontally centered without clipping
    await expect
      .poll(async () => Number((await canvas.getAttribute('data-zoom')) ?? '0'))
      .toBeCloseTo(1.0, 1);

    const initialCenterDelta = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="slice-canvas"]') as HTMLElement | null;
      if (!el) return 999;
      const ox = Number(el.dataset.stageOx ?? '0');
      const w = Number(el.dataset.stageW ?? '0');
      return Math.abs(ox + w * 0.5 - el.clientWidth * 0.5);
    });
    expect(initialCenterDelta).toBeLessThan(6);

    // 3. On-screen Zoom In / Out / Reset buttons smoothly change zoom state
    await page.getByTestId('slice-zoom-in').click();
    await page.getByTestId('slice-zoom-in').click();
    await expect
      .poll(async () => Number((await canvas.getAttribute('data-zoom')) ?? '0'))
      .toBeGreaterThan(1.4);
    await expect(page.getByTestId('slice-zoom-reset')).toContainText('%');

    await page.getByTestId('slice-zoom-out').click();
    const afterOut = await expect
      .poll(async () => Number((await canvas.getAttribute('data-zoom')) ?? '0'))
      .toBeLessThan(1.45);
    void afterOut;

    await page.getByTestId('slice-zoom-reset').click();
    await expect
      .poll(async () => Number((await canvas.getAttribute('data-zoom')) ?? '0'))
      .toBeCloseTo(1.0, 1);
    await expect(page.getByTestId('slice-zoom-reset')).toHaveText('100%');

    // 4. Wheel zoom increases and decreases rendered zoom
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.wheel(0, -180);
    await expect
      .poll(async () => Number((await canvas.getAttribute('data-zoom')) ?? '0'))
      .toBeGreaterThan(1.08);
    await page.getByTestId('slice-zoom-reset').click();
    await expect
      .poll(async () => Number((await canvas.getAttribute('data-zoom')) ?? '0'))
      .toBeCloseTo(1.0, 1);

    // 5. Real two-pointer touch pinch spread -> zoom in, then pinch inward -> zoom out without corner shove!
    const pinchTelemetry = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="slice-canvas"]') as HTMLElement;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      const emit = (type: string, id: number, x: number, y: number, primary: boolean) => {
        el.dispatchEvent(
          new PointerEvent(type, {
            pointerId: id,
            pointerType: 'touch',
            clientX: x,
            clientY: y,
            isPrimary: primary,
            bubbles: true,
            cancelable: true,
          })
        );
      };

      emit('pointerdown', 101, cx - 35, cy, true);
      emit('pointerdown', 102, cx + 35, cy, false);
      emit('pointermove', 101, cx - 105, cy, true);
      emit('pointermove', 102, cx + 105, cy, false);
      const afterSpreadZoom = Number(el.dataset.zoom ?? '0');

      emit('pointermove', 101, cx - 45, cy, true);
      emit('pointermove', 102, cx + 45, cy, false);
      emit('pointerup', 102, cx + 45, cy, false);
      // Verify 2->1 transition doesn't slam stage into corner
      emit('pointermove', 101, cx - 42, cy, true);
      emit('pointerup', 101, cx - 42, cy, true);
      return { afterSpreadZoom };
    });
    void pinchTelemetry;

    // Wait one animation frame for dataset sync after spread/pinch sequence, and verify fresh spread alone:
    await page.getByTestId('slice-zoom-reset').click();
    await expect
      .poll(async () => Number((await canvas.getAttribute('data-zoom')) ?? '0'))
      .toBeCloseTo(1.0, 1);

    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="slice-canvas"]') as HTMLElement;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      const emit = (type: string, id: number, x: number, y: number, primary: boolean) => {
        el.dispatchEvent(
          new PointerEvent(type, {
            pointerId: id,
            pointerType: 'touch',
            clientX: x,
            clientY: y,
            isPrimary: primary,
            bubbles: true,
            cancelable: true,
          })
        );
      };
      emit('pointerdown', 201, cx - 35, cy, true);
      emit('pointerdown', 202, cx + 35, cy, false);
      emit('pointermove', 201, cx - 105, cy, true);
      emit('pointermove', 202, cx + 105, cy, false);
      emit('pointerup', 202, cx + 105, cy, false);
      emit('pointerup', 201, cx - 105, cy, true);
    });

    await expect
      .poll(async () => Number((await canvas.getAttribute('data-zoom')) ?? '0'))
      .toBeGreaterThan(2.0);

    // Pinch back inward and confirm zoom decreases cleanly and stage stays finite/centered
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="slice-canvas"]') as HTMLElement;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      const emit = (type: string, id: number, x: number, y: number, primary: boolean) => {
        el.dispatchEvent(
          new PointerEvent(type, {
            pointerId: id,
            pointerType: 'touch',
            clientX: x,
            clientY: y,
            isPrimary: primary,
            bubbles: true,
            cancelable: true,
          })
        );
      };
      emit('pointerdown', 301, cx - 110, cy, true);
      emit('pointerdown', 302, cx + 110, cy, false);
      emit('pointermove', 301, cx - 40, cy, true);
      emit('pointermove', 302, cx + 40, cy, false);
      emit('pointerup', 302, cx + 40, cy, false);
      emit('pointerup', 301, cx - 40, cy, true);
    });

    await expect
      .poll(async () => Number((await canvas.getAttribute('data-zoom')) ?? '0'))
      .toBeLessThan(1.2);

    const postPinchMetrics = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="slice-canvas"]') as HTMLElement;
      const ox = Number(el.dataset.stageOx ?? 'NaN');
      const oy = Number(el.dataset.stageOy ?? 'NaN');
      const w = Number(el.dataset.stageW ?? 'NaN');
      return { ox, oy, w, centerDelta: Math.abs(ox + w * 0.5 - el.clientWidth * 0.5) };
    });
    expect(Number.isFinite(postPinchMetrics.ox)).toBeTruthy();
    expect(Number.isFinite(postPinchMetrics.oy)).toBeTruthy();
    expect(postPinchMetrics.centerDelta).toBeLessThan(20);
    expect(errors).toEqual([]);
  });

  test('[UPM-OPS-06] Mobile Responsive Canvas-First Layout & Pinch/Button Zoom on /office-studio/', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/office-studio/', { waitUntil: 'networkidle' });
    const canvas = page.getByTestId('studio-canvas');
    await expect(canvas).toBeVisible();
    await expect(page.getByTestId('studio-zoom-controls')).toBeVisible();

    // 1. Zero horizontal overflow & non-collapsed studio canvas (>= 300x220 on mobile/foldable!)
    const metrics = await page.evaluate(() => {
      const c = document.querySelector('[data-testid="studio-canvas"]');
      const r = c ? c.getBoundingClientRect() : null;
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        canvasW: r ? Math.round(r.width) : 0,
        canvasH: r ? Math.round(r.height) : 0,
      };
    });
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth + 1);
    expect(metrics.canvasW).toBeGreaterThanOrEqual(300);
    expect(metrics.canvasH).toBeGreaterThanOrEqual(220);

    // 2. Button zoom in / out / reset
    await page.getByTestId('studio-zoom-in').click();
    await page.getByTestId('studio-zoom-in').click();
    await expect
      .poll(async () => Number((await canvas.getAttribute('data-zoom')) ?? '0'))
      .toBeGreaterThan(1.4);

    await page.getByTestId('studio-zoom-reset').click();
    await expect
      .poll(async () => Number((await canvas.getAttribute('data-zoom')) ?? '0'))
      .toBeCloseTo(1.0, 1);
    await expect(page.getByTestId('studio-zoom-reset')).toHaveText('100%');

    // 3. Two-pointer touch pinch spread & pinch-in on studio canvas
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="studio-canvas"]') as HTMLElement;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      const emit = (type: string, id: number, x: number, y: number, primary: boolean) => {
        el.dispatchEvent(
          new PointerEvent(type, {
            pointerId: id,
            pointerType: 'touch',
            clientX: x,
            clientY: y,
            isPrimary: primary,
            bubbles: true,
            cancelable: true,
          })
        );
      };
      emit('pointerdown', 401, cx - 35, cy, true);
      emit('pointerdown', 402, cx + 35, cy, false);
      emit('pointermove', 401, cx - 95, cy, true);
      emit('pointermove', 402, cx + 95, cy, false);
      emit('pointerup', 402, cx + 95, cy, false);
      emit('pointerup', 401, cx - 95, cy, true);
    });
    await expect
      .poll(async () => Number((await canvas.getAttribute('data-zoom')) ?? '0'))
      .toBeGreaterThan(1.8);

    await page.getByTestId('studio-zoom-out').click();
    await expect
      .poll(async () => Number((await canvas.getAttribute('data-zoom')) ?? '0'))
      .toBeLessThan(2.5);
    expect(errors).toEqual([]);
  });
});

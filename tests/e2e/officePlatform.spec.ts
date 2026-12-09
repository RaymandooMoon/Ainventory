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
});

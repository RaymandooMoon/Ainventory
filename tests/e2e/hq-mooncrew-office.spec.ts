// [UPM-HQ-06] /dev-slice?source=mooncrew shows a Mooncrew office and never the iNVTRY operator data
import { expect, test } from '@playwright/test';

test.describe('[UPM-HQ-06] Mooncrew office in the executive suite', () => {
  test('[UPM-HQ-06] customer mode stays public, branded and off the office-platform API', async ({ page }) => {
    const officePlatformCalls: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/office-platform/')) officePlatformCalls.push(req.url());
    });
    await page.goto('/dev-slice/?source=mooncrew');
    await expect(page).toHaveTitle(/^Mooncrew/);
    await expect(page.getByText('LIVE · 내 AI 동료들')).toBeVisible();
    await expect(page.getByTestId('slice-exit-public-view')).toHaveCount(0);
    await page.waitForTimeout(1500);
    expect(officePlatformCalls).toEqual([]);
  });

  test('[UPM-HQ-06] without an open Mooncrew the panel points back to /hq', async ({ page }) => {
    await page.goto('/dev-slice/?source=mooncrew');
    const panel = page.getByTestId('mooncrew-office-panel');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('mooncrew-office-cta')).toHaveAttribute('href', '/hq/');
    await expect(page.getByTestId('mooncrew-approval')).toHaveCount(0);
  });

  test('[UPM-HQ-06] an owner picks a character for an AI and resets it', async ({ page }) => {
    let character: string | null = null;
    const puts: unknown[] = [];
    await page.route('**/api/hq/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (url.pathname.endsWith('/me')) return json({ workspaces: [{ id: 'ws1' }] });
      if (url.pathname.endsWith('/agents')) {
        return json({ agents: [{ id: 'ag1', displayName: 'Scout', toolKind: 'claude_code', reportedStatus: null, character }] });
      }
      if (url.pathname.endsWith('/approvals')) return json({ approvals: [] });
      if (url.pathname.endsWith('/agents/ag1/character') && route.request().method() === 'PUT') {
        expect(route.request().headers()['x-hq-request']).toBe('1');
        const body = route.request().postDataJSON() as { character: string | null };
        puts.push(body.character);
        character = body.character;
        return json({ ok: true, agentId: 'ag1', character });
      }
      return json({ error: 'off' }, 503);
    });
    await page.goto('/dev-slice/?source=mooncrew');
    const picker = page.getByTestId('mooncrew-character-picker');
    await expect(picker).toBeVisible();
    await picker.getByTestId('mooncrew-character-agent').click();
    await picker.getByTestId('mooncrew-character-pulse').click();
    await expect(picker.getByRole('status')).toContainText('Scout의 캐릭터를 바꿨어요');
    await expect(picker.getByTestId('mooncrew-character-pulse')).toHaveAttribute('aria-pressed', 'true');
    await expect(picker.getByTestId('mooncrew-character-agent').locator('img')).toHaveAttribute('src', /clay\/pulse\.webp/);
    await picker.getByRole('button', { name: '자동' }).click();
    await expect(picker.getByRole('button', { name: '자동' })).toHaveAttribute('aria-pressed', 'true');
    expect(puts).toEqual(['pulse', null]);

    // Panel collapses cleanly to a single header row and re-expands
    const toggle = page.getByTestId('mooncrew-panel-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(picker).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(picker).toBeVisible();
  });

  test('[UPM-HQ-06] the default executive suite is unchanged without the flag', async ({ page }) => {
    await page.goto('/dev-slice/');
    await expect(page).not.toHaveTitle(/^Mooncrew/);
  });
});

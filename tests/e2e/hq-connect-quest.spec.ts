// [UPM-HQ-02] /hq connect quest: pick a tool, paste once, the AI says hi
import { expect, test } from '@playwright/test';

test('[UPM-HQ-02] the quest advances from key to copy to the AI clocking in', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
  let checkedIn = false;
  await page.route('**/api/hq/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path.endsWith('/me')) return json({ workspaces: [{ id: 'ws1' }] });
    if (path.endsWith('/agents')) {
      const reportedStatus = checkedIn ? { status: 'working', note: null, updatedAt: new Date().toISOString() } : null;
      return json({ agents: [{ id: 'a1', displayName: 'Scout', toolKind: 'claude', appearance: null, reportedStatus }] });
    }
    if (path.endsWith('/token')) return json({ token: 'mc_e2e_token_abcdefgh', mcpPath: '/api/hq/v1/mcp', serverName: 'mooncrew' }, 201);
    return json({}, 404);
  });
  await page.clock.install();
  await page.goto('/hq/?lang=en');
  const count = page.getByTestId('hq-connect-quest-count');
  await expect(count).toHaveText('1/3');
  await page.getByTestId('hq-connect-tool').selectOption('antigravity');
  await page.getByTestId('hq-connect-get-key').click();
  await expect(page.locator('[data-hq-connect-tool="antigravity"]')).toBeVisible();
  await expect(page.getByTestId('hq-connect-tool').locator('option[value="chatgpt"]')).toBeDisabled();
  await page.getByTestId('hq-connect-use').click();
  await expect(count).toHaveText('2/3');
  await expect(page.getByTestId('hq-connect-hello')).toHaveAttribute('data-state', 'current');

  checkedIn = true;
  await page.clock.runFor(10_500);
  await expect(count).toHaveText('3/3');
  await expect(page.getByTestId('hq-connect-hello')).toContainText('Scout clocked in.');
});

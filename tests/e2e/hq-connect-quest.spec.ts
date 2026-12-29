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

test('[UPM-HQ-02] failed poll or key request keeps page, key and studio open with retry', async ({ page }) => {
  let failAgents = false;
  let failToken = false;
  let tokenSeq = 1;
  await page.route('**/api/hq/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path.endsWith('/me')) return json({ workspaces: [{ id: 'ws1' }] });
    if (path.endsWith('/agents')) {
      if (failAgents) return json({ error: 'boom' }, 500);
      return json({ agents: [{ id: 'a1', displayName: 'Scout', toolKind: 'claude', appearance: null, reportedStatus: null }] });
    }
    if (path.endsWith('/token')) {
      if (failToken) return json({ error: 'boom' }, 500);
      return json({ token: `hqa_token_${tokenSeq++}_abcdefgh`, mcpPath: '/api/hq/v1/mcp', serverName: 'mooncrew' }, 201);
    }
    return json({}, 404);
  });
  await page.clock.install();
  await page.goto('/hq/?lang=en');
  await page.getByTestId('hq-connect-get-key').click();
  await expect(page.getByTestId('hq-connect-make-key')).toBeVisible();

  await page.getByTestId('hq-open-casting-studio').click();
  const studio = page.getByTestId('avatar-casting-studio');
  await expect(studio).toBeVisible();

  failAgents = true;
  await page.clock.runFor(10_500);
  await expect(studio).toBeVisible();
  await expect(page.getByTestId('hq-connect-refresh-error')).toBeVisible();

  failAgents = false;
  await studio.getByTestId('casting-close-btn').click();
  await page.getByTestId('hq-connect-refresh-retry').click();
  await expect(page.getByTestId('hq-connect-refresh-error')).toHaveCount(0);

  failToken = true;
  await page.getByTestId('hq-connect-make-key').click();
  await expect(page.getByTestId('hq-connect-key-error')).toBeVisible();
  await expect(page.getByTestId('hq-connect-make-key')).toBeEnabled();

  failToken = false;
  await page.getByTestId('hq-connect-make-key').click();
  await expect(page.getByTestId('hq-connect-key-error')).toHaveCount(0);
  await expect(page.locator('[data-hq-connect-tool="claude-code"]')).toContainText('hqa_');
});

test('[UPM-HQ-02] switching agents ignores an in-flight key and disables key buttons while pending', async ({ page }) => {
  let releaseToken!: () => void;
  const tokenPending = new Promise<void>((resolve) => {
    releaseToken = resolve;
  });
  await page.route('**/api/hq/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path.endsWith('/me')) return json({ workspaces: [{ id: 'ws1' }] });
    if (path.endsWith('/agents')) {
      return json({
        agents: [
          { id: 'ag_1', displayName: 'Claude', toolKind: 'claude', appearance: null, reportedStatus: null },
          { id: 'ag_2', displayName: 'Cursor', toolKind: 'cursor', appearance: null, reportedStatus: null },
        ],
      });
    }
    if (path.endsWith('/agents/ag_1/token')) {
      await tokenPending;
      return json({ token: 'hqa_claude_secret_12345', mcpPath: '/api/hq/v1/mcp', serverName: 'mooncrew' }, 201);
    }
    return json({}, 404);
  });

  await page.goto('/hq/?lang=en');
  await page.getByTestId('hq-connect-get-key').click();
  await expect(page.getByTestId('hq-connect-get-key')).toBeDisabled();
  await page.getByTestId('hq-connect-agent-tab-ag_2').click();
  await expect(page.getByTestId('hq-connect-get-key')).toBeDisabled();
  releaseToken();
  await expect(page.getByTestId('hq-connect-get-key')).toBeEnabled();
  await expect(page.getByTestId('hq-connect-use')).toHaveCount(0);
  await expect(page.getByTestId('hq-connect-make-key')).toHaveCount(0);
});

test('[UPM-HQ-02] Cursor shows Opened, refused clipboard shows manual text, and new key clears Copied', async ({ page }) => {
  let tokenSeq = 1;
  let allowCopy = false;
  await page.route('**/api/hq/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path.endsWith('/me')) return json({ workspaces: [{ id: 'ws1' }] });
    if (path.endsWith('/agents')) {
      return json({ agents: [{ id: 'a1', displayName: 'Scout', toolKind: 'claude', appearance: null, reportedStatus: null }] });
    }
    if (path.endsWith('/token')) {
      return json({ token: `hqa_tok_${tokenSeq++}_123456789`, mcpPath: '/api/hq/v1/mcp', serverName: 'mooncrew' }, 201);
    }
    return json({}, 404);
  });
  await page.addInitScript(() => {
    Object.defineProperty(window, '__allowCopy', { value: false, writable: true });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          if (!(window as unknown as { __allowCopy: boolean }).__allowCopy) throw new Error('denied');
        },
      },
    });
    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target.closest('a[href^="cursor:"]') : null;
      if (target) event.preventDefault();
    }, true);
  });

  await page.goto('/hq/?lang=en');
  await page.getByTestId('hq-connect-tool').selectOption('antigravity');
  await page.getByTestId('hq-connect-get-key').click();
  await page.getByTestId('hq-connect-use').click();
  await expect(page.getByTestId('hq-connect-copy-error')).toBeVisible();
  await expect(page.getByTestId('hq-connect-manual-snippet')).toHaveValue(/hqa_tok_1_123456789/);
  await expect(page.getByTestId('hq-connect-use')).toHaveText('Copy JSON');
  await expect(page.getByTestId('hq-connect-quest-count')).toHaveText('1/3');

  await page.getByTestId('hq-connect-tool').selectOption('cursor');
  await page.getByTestId('hq-connect-use').click();
  await expect(page.getByTestId('hq-connect-use')).toHaveText('Opened');
  await expect(page.getByTestId('hq-connect-quest-count')).toHaveText('2/3');

  allowCopy = true;
  await page.evaluate((v) => { (window as unknown as { __allowCopy: boolean }).__allowCopy = v; }, allowCopy);
  await page.getByTestId('hq-connect-tool').selectOption('antigravity');
  await page.getByTestId('hq-connect-use').click();
  await expect(page.getByTestId('hq-connect-use')).toHaveText('Copied');
  await expect(page.getByTestId('hq-connect-copy-error')).toHaveCount(0);

  await page.getByTestId('hq-connect-make-key').click();
  await expect(page.getByTestId('hq-connect-use')).toHaveText('Copy JSON');
  await expect(page.getByTestId('hq-connect-quest-count')).toHaveText('1/3');
});

test('[UPM-HQ-02] agent card shows reported status, offline when stale, and hides new-hire subtitle once checked in', async ({ page }) => {
  const nowIso = new Date().toISOString();
  const staleIso = new Date(Date.now() - 31 * 60_000).toISOString();
  await page.route('**/api/hq/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path.endsWith('/me')) return json({ workspaces: [{ id: 'ws1' }] });
    if (path.endsWith('/agents')) {
      return json({
        agents: [
          { id: 'a1', displayName: 'One', toolKind: 'claude', appearance: null, reportedStatus: { status: 'break', note: 'Coffee', updatedAt: nowIso } },
          { id: 'a2', displayName: 'Two', toolKind: 'claude', appearance: null, reportedStatus: { status: 'blocked', note: 'CI failing', updatedAt: nowIso } },
          { id: 'a3', displayName: 'Three', toolKind: 'claude', appearance: null, reportedStatus: { status: 'working', note: 'Old', updatedAt: staleIso } },
        ],
      });
    }
    return json({}, 404);
  });

  await page.goto('/hq/?lang=en');
  await expect(page.getByTestId('hq-connect-agent-status')).toHaveText('Break');
  await expect(page.getByTestId('hq-connect-agent')).not.toContainText('no desk yet');
  await expect(page.getByTestId('hq-connect-agent')).toContainText('Coffee');

  await page.getByTestId('hq-connect-agent-tab-a2').click();
  await expect(page.getByTestId('hq-connect-agent-status')).toHaveText('Blocked');
  await expect(page.getByTestId('hq-connect-agent')).toContainText('CI failing');

  await page.getByTestId('hq-connect-agent-tab-a3').click();
  await expect(page.getByTestId('hq-connect-agent-status')).toHaveText('No recent report');
  await expect(page.getByTestId('hq-connect-agent')).not.toContainText('no desk yet');
  await expect(page.getByTestId('hq-connect-agent')).not.toContainText('Old');
});

// [UPM-HQ-01] Mooncrew accounts: beta closed gate, Google sign-in entry, signup risk/pause notices, and workspace agent tabs
import { expect, test } from '@playwright/test';

test.describe('[UPM-HQ-01] Mooncrew accounts and signup gates', () => {
  test('[UPM-HQ-01] shows closed beta state when HQ_ENABLED is off (404)', async ({ page }) => {
    await page.route('**/api/hq/v1/me', (route) =>
      route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'HQ_DISABLED' }) })
    );
    await page.goto('/hq/?lang=en');
    await expect(page.getByTestId('hq-connect-page')).toBeVisible();
    await expect(page.getByRole('status')).toContainText('isn’t open yet');
    await expect(page.getByTestId('hq-connect-signin-google')).toHaveCount(0);
  });

  test('[UPM-HQ-01] shows Google sign-in and signup pause/review notices when signed out', async ({ page }) => {
    await page.route('**/api/hq/v1/me', (route) =>
      route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'HQ_UNAUTHENTICATED' }) })
    );
    await page.goto('/hq/?lang=en&signup=paused');
    await expect(page.getByRole('status')).toContainText('paused');
    await expect(page.getByTestId('hq-connect-signin-google')).toHaveAttribute('href', '/api/hq/v1/auth/google/start');
    await expect(page.getByTestId('hq-opening-stage')).toBeVisible();
    await page.getByTestId('hq-opening-crew-0').click();
    await expect(page).toHaveTitle('Mooncrew — Connect your AI');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    await page.goto('/hq/?lang=ko&signup=review');
    await expect(page.getByRole('status')).toContainText('인증된 이메일');
    await expect(page).toHaveTitle('Mooncrew — AI 연결하기');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  });

  test('[UPM-HQ-01] switches tenant workspace agent tabs without calling office-platform API', async ({ page }) => {
    const officePlatformCalls: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/office-platform/')) officePlatformCalls.push(req.url());
    });
    await page.route('**/api/hq/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      const json = (body: unknown, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (path.endsWith('/me')) return json({ workspaces: [{ id: 'ws_tenant_a' }] });
      if (path.endsWith('/workspaces/ws_tenant_a/agents')) {
        return json({
          agents: [
            { id: 'ag_1', displayName: 'Atlas', toolKind: 'claude-code', appearance: null, reportedStatus: null },
            { id: 'ag_2', displayName: 'Mirror', toolKind: 'codex', appearance: null, reportedStatus: null },
          ],
        });
      }
      return json({}, 404);
    });
    await page.goto('/hq/?lang=en');
    await expect(page.getByTestId('hq-connect-agent-tabs')).toBeVisible();
    await expect(page.getByTestId('hq-connect-agent')).toContainText('Atlas');
    await page.getByTestId('hq-connect-agent-tab-ag_2').click();
    await expect(page.getByTestId('hq-connect-agent')).toContainText('Mirror');
    expect(officePlatformCalls).toEqual([]);
  });

  test('[UPM-HQ-01] the delete screen fits a phone and never carries a typed word to another account', async ({ page }) => {
    const summary = (id: string) => ({
      user: { id, email: `${id}@example.com`, displayName: null, provider: 'google' },
      counts: { workspaces: 1, agents: 3, workLog: 1234, keys: 1, connectors: 0, otherWorkspaces: 1 },
      freshSignIn: true,
    });
    let shown = 'member-a';
    const deletes: unknown[] = [];
    await page.route('**/api/hq/v1/**', async (route) => {
      const req = route.request();
      const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (req.url().endsWith('/account/summary')) {
        if (shown === 'member-b') await new Promise((done) => setTimeout(done, 500));
        return json(summary(shown));
      }
      if (req.url().endsWith('/account') && req.method() === 'DELETE') {
        deletes.push(req.postDataJSON());
        if (shown === 'member-b') return json({ ok: true, deletedWorkspaces: 1 });
        shown = 'member-b';
        return json({ ok: false, error: 'HQ_ACCOUNT_CHANGED' }, 409);
      }
      return json({}, 404);
    });
    await page.goto('/hq/?view=account&do=delete&lang=ko');
    const word = page.getByTestId('hq-account-word');
    const button = page.getByTestId('hq-account-delete');
    await expect(page.getByTestId('hq-account-who')).toContainText('member-a@example.com');
    await expect(page.getByTestId('hq-account-counts')).toContainText('1,234');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await expect(page.getByTestId('hq-account-page')).toContainText('27일(한국 시간) 전에 다른 사람 사무실에 등록하거나 교체한 관리자 키');
    await expect(page.getByTestId('hq-account-page')).toContainText('계정과 키를 잇는 기록이 없어');
    await expect(button).toBeDisabled();
    await word.fill('삭제하기');
    await expect(button).toBeDisabled();
    await word.fill('삭제');
    await button.click();
    // Until the account is read again there is nothing to type into.
    await expect(word).toHaveCount(0);
    await expect(page.getByTestId('hq-account-who')).toContainText('member-b@example.com');
    await expect(page.getByRole('alert')).toContainText('다른 계정');
    await expect(word).toHaveValue('');
    await expect(button).toBeDisabled();
    await word.fill('삭제');
    await button.click();
    await expect(page.getByTestId('hq-account-deleted')).toBeVisible();
    expect(deletes).toEqual([
      { confirm: 'DELETE', accountId: 'member-a' },
      { confirm: 'DELETE', accountId: 'member-b' },
    ]);
  });
});

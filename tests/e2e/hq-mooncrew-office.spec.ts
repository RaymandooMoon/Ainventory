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
    // 로그인하지 않은 화면의 움직임은 연출입니다. LIVE라고 적으면 안 됩니다.
    await expect(page.getByText('연출 · 내 AI 동료들')).toBeVisible();
    await expect(page.getByText('LIVE · 내 AI 동료들')).toHaveCount(0);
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

  test('[UPM-HQ-06] a request is approved only with its whole text on the screen, and every request can be reached', async ({ page }) => {
    const long = '운영 서버의 옛 자료를 지웁니다. '.repeat(12) + '되돌릴 수 없습니다.';
    let approvals = Array.from({ length: 8 }, (_, i) => ({
      id: `ap${i}`, agentId: 'ag1', title: `요청 ${i}`, detail: i === 0 ? long : `내용 ${i}`, status: 'pending', createdAt: '2026-12-28T07:02:00.000Z',
    }));
    const decided: string[] = [];
    await page.route('**/api/hq/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (url.pathname.endsWith('/me')) return json({ workspaces: [{ id: 'ws1' }] });
      if (url.pathname.endsWith('/agents')) return json({ agents: [{ id: 'ag1', displayName: 'Scout', toolKind: 'claude', reportedStatus: null, character: null }] });
      if (url.pathname.endsWith('/approvals')) return json({ approvals });
      const decision = /\/approvals\/([^/]+)\/decision$/.exec(url.pathname);
      if (decision) {
        if (decision[1] === 'ap2') return json({ ok: false, error: 'HQ_APPROVAL_ALREADY_DECIDED' }, 409);
        decided.push(`${decision[1]}:${(route.request().postDataJSON() as { decision: string }).decision}`);
        approvals = approvals.filter((a) => a.id !== decision[1]);
        return json({ ok: true });
      }
      return json({ error: 'off' }, 503);
    });
    await page.goto('/dev-slice/?source=mooncrew');
    const items = page.getByTestId('mooncrew-approval');
    await expect(items).toHaveCount(5);
    const first = items.filter({ hasText: '요청 0' });
    await expect(items.nth(1)).toContainText('내용 1');
    await expect(items.nth(1)).toContainText('12월 28일');
    // A long text starts folded: no approve button until it has been opened.
    await expect(first.getByRole('button', { name: '승인' })).toHaveCount(0);
    await first.getByTestId('mooncrew-approval-open').click();
    await expect(first).toContainText('되돌릴 수 없습니다.');
    await page.getByTestId('mooncrew-approvals-more').click();
    await expect(items).toHaveCount(8);
    await first.getByRole('button', { name: '승인' }).click();
    await expect(items).toHaveCount(7);
    // Someone else was faster: the buttons go and the item says so.
    const late = items.filter({ hasText: '요청 2' });
    await late.getByRole('button', { name: '거절' }).click();
    await expect(late).toContainText('이미 처리된 요청이에요.');
    await expect(late.getByRole('button')).toHaveCount(0);
    expect(decided).toEqual(['ap0:approved']);
  });

  test('[UPM-HQ-06] owner casts up to 3 avatars in Avatar Casting Studio and seats all 3 at once', async ({ page }) => {
    const agents: Array<{ id: string; displayName: string; toolKind: string; reportedStatus: null; character: string | null }> = [
      { id: 'ag1', displayName: 'Claude', toolKind: 'claude', reportedStatus: null, character: 'pulse' },
    ];
    let seq = 2;
    await page.route('**/api/hq/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const method = route.request().method();
      const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (url.pathname.endsWith('/me')) return json({ workspaces: [{ id: 'ws1' }] });
      if (url.pathname.endsWith('/agents') && method === 'GET') return json({ agents });
      if (url.pathname.endsWith('/agents') && method === 'POST') {
        expect(route.request().headers()['x-hq-request']).toBe('1');
        const body = route.request().postDataJSON() as { displayName: string; toolKind: string };
        const created = { id: `ag${seq++}`, displayName: body.displayName, toolKind: body.toolKind, reportedStatus: null, character: null };
        agents.push(created);
        return json({ ok: true, agent: created }, 201);
      }
      const charMatch = /\/agents\/([^/]+)\/character$/.exec(url.pathname);
      if (charMatch && method === 'PUT') {
        expect(route.request().headers()['x-hq-request']).toBe('1');
        const body = route.request().postDataJSON() as { character: string | null };
        const found = agents.find((a) => a.id === charMatch[1]);
        if (found) found.character = body.character;
        return json({ ok: true, agentId: charMatch[1], character: body.character });
      }
      if (url.pathname.endsWith('/approvals')) return json({ approvals: [] });
      return json({ error: 'off' }, 503);
    });

    await page.goto('/dev-slice/?source=mooncrew');
    await page.getByTestId('mooncrew-open-casting-studio').click();
    const studio = page.getByTestId('avatar-casting-studio');
    await expect(studio).toBeVisible();
    await expect(studio.getByTestId('casting-slot-0')).toContainText('Claude');
    await studio.getByTestId('casting-add-slot-1').click();
    await studio.getByTestId('casting-avatar-prism').click();
    await studio.getByTestId('casting-add-slot-2').click();
    await studio.getByTestId('casting-avatar-voxel').click();
    await expect(studio.getByTestId('casting-submit-btn')).toContainText('3명 사무실에 앉히기');
    await studio.getByTestId('casting-submit-btn').click();
    await expect(studio).toHaveCount(0);
    expect(agents.map((a) => a.character)).toEqual(['pulse', 'prism', 'voxel']);

    // Re-opening studio shows all 3 already pre-selected
    await page.getByTestId('mooncrew-open-casting-studio').click();
    await expect(page.getByTestId('casting-slot-0')).toBeVisible();
    await expect(page.getByTestId('casting-slot-1')).toBeVisible();
    await expect(page.getByTestId('casting-slot-2')).toBeVisible();
  });

  test('[UPM-HQ-06] /hq/ step 3 tab commits draft AIs before showing confirmation and prevents duplicates', async ({ page }) => {
    const agents: Array<{ id: string; displayName: string; toolKind: string; appearance: null; character: string | null }> = [];
    let seq = 1;
    let failNextCreate = true;
    await page.route('**/api/hq/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const method = route.request().method();
      const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (url.pathname.endsWith('/me')) return json({ workspaces: [{ id: 'ws1' }] });
      if (url.pathname.endsWith('/agents') && method === 'GET') return json({ agents });
      if (url.pathname.endsWith('/agents') && method === 'POST') {
        expect(route.request().headers()['x-hq-request']).toBe('1');
        if (failNextCreate) {
          failNextCreate = false;
          return json({ ok: false, error: 'HQ_AUTH_REQUIRED' }, 401);
        }
        const body = route.request().postDataJSON() as { displayName: string; toolKind: string };
        const created = { id: `ag${seq++}`, displayName: body.displayName, toolKind: body.toolKind, appearance: null, character: null };
        agents.push(created);
        return json({ ok: true, agent: created }, 201);
      }
      const charMatch = /\/agents\/([^/]+)\/character$/.exec(url.pathname);
      if (charMatch && method === 'PUT') {
        const body = route.request().postDataJSON() as { character: string | null };
        const found = agents.find((a) => a.id === charMatch[1]);
        if (found) found.character = body.character;
        return json({ ok: true, agentId: charMatch[1], character: body.character });
      }
      return json({ error: 'off' }, 503);
    });

    await page.goto('/hq/');
    await page.getByTestId('hq-open-casting-studio').click();
    const studio = page.getByTestId('avatar-casting-studio');
    await expect(studio).toBeVisible();

    // Add 2nd AI right from Step 1
    await studio.getByTestId('casting-step1-add-slot').click();
    await expect(studio.getByTestId('casting-slot-1')).toBeVisible();

    // Clicking Step 3 tab directly must attempt commit; on 401 failure it must NOT advance to Step 3
    await studio.getByTestId('casting-step-3').click();
    await expect(studio.getByTestId('casting-enter-office')).toHaveCount(0);
    await expect(studio.locator('.acs-notice.is-error')).toBeVisible();
    expect(agents).toHaveLength(0);

    // Retry clicking Step 3 tab -> commits both AIs and enters Step 3
    await studio.getByTestId('casting-step-3').click();
    await expect(studio.getByTestId('casting-enter-office')).toBeVisible();
    expect(agents.map((a) => a.displayName)).toEqual(['Claude', 'Cursor']);

    // Returning to Step 1 and adding a 3rd AI creates ONLY the 3rd AI (no duplicate POST)
    await studio.getByTestId('casting-step-1').click();
    await studio.getByTestId('casting-step1-add-slot').click();
    await studio.getByTestId('casting-step-3').click();
    await expect(studio.getByTestId('casting-enter-office')).toBeVisible();
    expect(agents).toHaveLength(3);

    // Closing Step 3 returns to /hq/ with all 3 AIs selectable
    await studio.getByTestId('casting-done-connect-btn').click();
    await expect(studio).toHaveCount(0);
    await expect(page.getByTestId('hq-connect-agent-tabs')).toBeVisible();
    await page.getByTestId('hq-connect-agent-tab-ag2').click();
    await expect(page.getByTestId('hq-connect-agent')).toContainText('Cursor');
  });

  test('[UPM-HQ-06] the default executive suite is unchanged without the flag', async ({ page }) => {
    await page.goto('/dev-slice/');
    await expect(page).not.toHaveTitle(/^Mooncrew/);
  });

  test('[UPM-HQ-06] partial avatar save keeps created IDs, step 3 hides add-desk, and dialog traps/restores focus', async ({ page }) => {
    const agents: Array<{ id: string; displayName: string; toolKind: string; appearance: null; character: string | null }> = [];
    let postCount = 0;
    let failFirstPut = true;
    await page.route('**/api/hq/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const method = route.request().method();
      const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (url.pathname.endsWith('/me')) return json({ workspaces: [{ id: 'ws1' }] });
      if (url.pathname.endsWith('/agents') && method === 'GET') return json({ agents });
      if (url.pathname.endsWith('/agents') && method === 'POST') {
        postCount += 1;
        const body = route.request().postDataJSON() as { displayName: string; toolKind: string };
        const created = { id: `ag${postCount}`, displayName: body.displayName, toolKind: body.toolKind, appearance: null, character: null };
        agents.push(created);
        return json({ ok: true, agent: created }, 201);
      }
      const charMatch = /\/agents\/([^/]+)\/character$/.exec(url.pathname);
      if (charMatch && method === 'PUT') {
        if (failFirstPut) {
          failFirstPut = false;
          return json({ ok: false, error: 'HQ_FAIL' }, 500);
        }
        const body = route.request().postDataJSON() as { character: string | null };
        const found = agents.find((a) => a.id === charMatch[1]);
        if (found) found.character = body.character;
        return json({ ok: true, agentId: charMatch[1], character: body.character });
      }
      return json({ error: 'off' }, 503);
    });

    await page.goto('/hq/?lang=en');
    const opener = page.getByTestId('hq-open-casting-studio');
    await opener.focus();
    await opener.click();
    const studio = page.getByTestId('avatar-casting-studio');
    await expect(studio).toBeVisible();

    // Focus moves inside the dialog on mount and stays trapped on Shift+Tab / Tab.
    expect(await studio.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Shift+Tab');
    expect(await studio.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Tab');
    expect(await studio.evaluate((el) => el.contains(document.activeElement))).toBe(true);

    // Escape closes the dialog and returns focus to the opener.
    await page.keyboard.press('Escape');
    await expect(studio).toHaveCount(0);
    await expect(opener).toBeFocused();

    // Re-open, advance to step 2, fail character PUT after POST succeeds, then retry without duplicate POST.
    await opener.click();
    await expect(studio).toBeVisible();
    await studio.getByTestId('casting-submit-btn').click();
    await studio.getByTestId('casting-submit-btn').click();
    await expect(studio.locator('.acs-notice.is-error')).toBeVisible();
    expect(postCount).toBe(1);

    await studio.getByTestId('casting-submit-btn').click();
    await expect(studio.getByTestId('casting-enter-office')).toBeVisible();
    expect(postCount).toBe(1);
    expect(agents).toHaveLength(1);
    expect(agents[0].character).toBe('pulse');

    // Step 3 must not allow adding an unsaved desk.
    await expect(studio.getByTestId('casting-add-slot-1')).toHaveCount(0);
  });
});

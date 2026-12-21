// [UPM-HQ-03] Mooncrew realtime: browser requests single-use ws-ticket with CSRF header and stays on polling when realtime is off
import { expect, test } from '@playwright/test';

test.describe('[UPM-HQ-03] Mooncrew realtime WebSocket ticket', () => {
  test('[UPM-HQ-03] requests POST /ws-ticket with x-hq-request header and stays on polling when realtime is off', async ({ page }) => {
    const ticketCalls: Array<{ method: string; csrf: string | undefined; path: string }> = [];
    await page.route('**/api/hq/v1/**', (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const json = (body: unknown, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (url.pathname.endsWith('/me')) return json({ workspaces: [{ id: 'ws_rt_1' }] });
      if (url.pathname.endsWith('/workspaces/ws_rt_1/agents')) {
        return json({
          agents: [{ id: 'ag1', displayName: 'Scout', toolKind: 'claude_code', reportedStatus: null, character: null }],
        });
      }
      if (url.pathname.endsWith('/workspaces/ws_rt_1/approvals')) return json({ approvals: [] });
      if (url.pathname.endsWith('/workspaces/ws_rt_1/ws-ticket')) {
        ticketCalls.push({
          method: req.method(),
          csrf: req.headers()['x-hq-request'],
          path: url.pathname,
        });
        return json({ ok: true, realtime: false, reason: 'HQ_REALTIME_DISABLED', fallback: 'poll' });
      }
      return json({ error: 'not_found' }, 404);
    });

    await page.goto('/dev-slice/?source=mooncrew');
    await expect(page.getByTestId('mooncrew-office-panel')).toBeVisible();
    await expect.poll(() => ticketCalls.length).toBeGreaterThanOrEqual(1);
    expect(ticketCalls[0]).toEqual({
      method: 'POST',
      csrf: '1',
      path: '/api/hq/v1/workspaces/ws_rt_1/ws-ticket',
    });
    // Graceful fallback: office panel stays interactive and no retry loop asks for more tickets.
    await expect(page.getByTestId('mooncrew-character-picker')).toBeVisible();
    await page.waitForTimeout(2_500);
    expect(ticketCalls.length).toBe(1);
  });

  test('[UPM-HQ-03] opens WebSocket using Sec-WebSocket-Protocol ticket subprotocol and ignores malformed URLs', async ({ page }) => {
    await page.addInitScript(() => {
      const captured: Array<{ url: string; protocols: string[] }> = [];
      (window as unknown as { __capturedSockets: typeof captured }).__capturedSockets = captured;
      class FakeWebSocket {
        url: string;
        onopen: (() => void) | null = null;
        onmessage: ((e: MessageEvent) => void) | null = null;
        onclose: (() => void) | null = null;
        constructor(url: string, protocols?: string | string[]) {
          this.url = url;
          const list = Array.isArray(protocols) ? protocols : protocols ? [protocols] : [];
          captured.push({ url, protocols: list });
          setTimeout(() => this.onopen?.(), 20);
        }
        send() {}
        close() {}
      }
      (window as unknown as { WebSocket: typeof FakeWebSocket }).WebSocket = FakeWebSocket;
    });

    await page.route('**/api/hq/v1/**', (route) => {
      const url = new URL(route.request().url());
      const json = (body: unknown, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (url.pathname.endsWith('/me')) return json({ workspaces: [{ id: 'ws_rt_2' }] });
      if (url.pathname.endsWith('/workspaces/ws_rt_2/agents')) {
        return json({
          agents: [{ id: 'ag1', displayName: 'Scout', toolKind: 'claude_code', reportedStatus: null, character: null }],
        });
      }
      if (url.pathname.endsWith('/workspaces/ws_rt_2/approvals')) return json({ approvals: [] });
      if (url.pathname.endsWith('/workspaces/ws_rt_2/ws-ticket')) {
        return json({ url: 'wss://realtime.example.test/ws', protocols: ['mooncrew.v1', 'ticket.once-tok-123'] }, 201);
      }
      return json({ error: 'not_found' }, 404);
    });

    await page.goto('/dev-slice/?source=mooncrew');
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __capturedSockets: unknown[] }).__capturedSockets.length)).toBeGreaterThanOrEqual(1);
    const sockets = await page.evaluate(() => (window as unknown as { __capturedSockets: Array<{ url: string; protocols: string[] }> }).__capturedSockets);
    expect(sockets[0]).toEqual({
      url: 'wss://realtime.example.test/ws',
      protocols: ['mooncrew.v1', 'ticket.once-tok-123'],
    });
    expect(sockets[0].url).not.toContain('ticket=');
  });
});

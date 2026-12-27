import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createWorkerHandler } from '../../worker/index.js';

function createCapturingWorker() {
  const captured: Array<{ url: string; method: string; headers: Headers }> = [];
  const worker = createWorkerHandler(async (input: string | URL | Request, init?: RequestInit) => {
    captured.push({
      url: String(input),
      method: String(init?.method || 'GET'),
      headers: new Headers(init?.headers),
    });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  return { worker, captured };
}

describe('worker API proxy push safety header forwarding', () => {
  const env = { API_UPSTREAM_ORIGIN: 'https://upstream.example' };

  it('forwards X-Push-Test-Recipient and X-Push-Broadcast for GET /api/admin/notifications/audience-candidates', async () => {
    const { worker, captured } = createCapturingWorker();
    const res = await worker.fetch(
      new Request('https://ainvtry.com/api/admin/notifications/audience-candidates?kind=daily_weather&audience=owner', {
        method: 'GET',
        headers: {
          Authorization: 'Bearer test-token',
          'X-Push-Test-Recipient': 'owner@example.com',
          'X-Push-Broadcast': 'enabled',
        },
      }),
      env
    );
    assert.equal(res.status, 200);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].headers.get('x-push-test-recipient'), 'owner@example.com');
    assert.equal(captured[0].headers.get('x-push-broadcast'), 'enabled');
  });

  it('drops X-Push-Test-Recipient and X-Push-Broadcast on all other paths and methods', async () => {
    const cases = [
      { method: 'POST', url: 'https://ainvtry.com/api/admin/notifications/audience-candidates' },
      { method: 'GET', url: 'https://ainvtry.com/api/admin/notifications/audience-candidates/' },
      { method: 'GET', url: 'https://ainvtry.com/api/admin/notifications/audience-candidates/extra' },
      { method: 'GET', url: 'https://ainvtry.com/api/admin/notifications/candidates?kind=daily_weather' },
      { method: 'GET', url: 'https://ainvtry.com/api/admin/overview' },
      { method: 'GET', url: 'https://ainvtry.com/api/notifications/prefs' },
      { method: 'GET', url: 'https://ainvtry.com/api/admin/notifications/audience-candidates/../overview' },
      { method: 'GET', url: 'https://ainvtry.com/api/admin/notifications/AUDIENCE-CANDIDATES' },
    ];

    for (const testCase of cases) {
      const { worker, captured } = createCapturingWorker();
      const res = await worker.fetch(
        new Request(testCase.url, {
          method: testCase.method,
          headers: {
            Authorization: 'Bearer test-token',
            'X-Push-Test-Recipient': 'owner@example.com',
            'X-Push-Broadcast': 'enabled',
          },
        }),
        env
      );
      assert.equal(res.status, 200, `${testCase.method} ${testCase.url}`);
      assert.equal(captured.length, 1, `${testCase.method} ${testCase.url}`);
      assert.equal(captured[0].headers.has('x-push-test-recipient'), false, `${testCase.method} ${testCase.url}`);
      assert.equal(captured[0].headers.has('x-push-broadcast'), false, `${testCase.method} ${testCase.url}`);
    }
  });
});

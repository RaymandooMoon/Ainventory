import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test, { afterEach, beforeEach } from 'node:test';
import * as agentPulse from '../../scripts/agent-pulse.mjs';

interface PulseResult {
  ok: boolean;
  officePlatformOk?: boolean;
  officePlatform?: { ok: boolean; status: number; reason: string };
}
const emitAgentPulse = agentPulse.emitAgentPulse as unknown as (opts: Record<string, unknown>) => Promise<PulseResult>;

const ENV_KEYS = [
  'DEV_HQ_AGENT_TELEMETRY_TOKEN',
  'DEV_HQ_CHAIRMAN_TOKEN',
  'OFFICE_PLATFORM_API_KEY',
  'OFFICE_PLATFORM_HMAC_SECRET',
  'OFFICE_PLATFORM_BASE_URL',
  'OFFICE_PLATFORM_TENANT_ID',
  'DEV_HQ_TELEMETRY_URL',
] as const;
const FAKE_OFFICE_CREDENTIAL = ['fake', 'office', 'credential'].join('-');
let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  // Empty strings block .env.local from re-populating these keys during the test.
  for (const k of ENV_KEYS) process.env[k] = '';
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

interface Call { url: string; headers: Record<string, string>; body: string }
const recorder = (statusFor: (url: string) => number) => {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init: { headers: Record<string, string>; body: string }) => {
    calls.push({ url, headers: init.headers, body: init.body });
    const status = statusFor(url);
    return { ok: status >= 200 && status < 300, status };
  };
  return { calls, fetchImpl };
};

test('[UPM-OPS-06] agent-pulse reports why the office-platform sync was skipped when only the legacy token exists', async () => {
  process.env.DEV_HQ_AGENT_TELEMETRY_TOKEN = 'legacy-telemetry-token-for-tests';
  const { calls, fetchImpl } = recorder(() => 200);
  const res = await emitAgentPulse({ sessionId: 's1', actorIds: ['cto'], fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.officePlatformOk, false);
  assert.deepEqual(res.officePlatform, { ok: false, status: 0, reason: 'NO_OFFICE_PLATFORM_CREDENTIAL' });
  assert.equal(calls.length, 1, 'only the legacy endpoint is called');
});

test('[UPM-OPS-06] agent-pulse signs the office-platform body with HMAC-SHA256 when the secret is configured', async () => {
  process.env.OFFICE_PLATFORM_API_KEY = FAKE_OFFICE_CREDENTIAL;
  process.env.OFFICE_PLATFORM_HMAC_SECRET = 'office-hmac-secret-for-tests';
  const { calls, fetchImpl } = recorder(() => 202);
  const res = await emitAgentPulse({ sessionId: 's2', actorIds: ['cto'], fetchImpl });
  const office = calls.find((c) => c.url.includes('/adapters/agent-tool'));
  assert.ok(office, 'office-platform endpoint must be called');
  const expected = crypto.createHmac('sha256', 'office-hmac-secret-for-tests').update(office.body).digest('hex');
  assert.equal(office.headers['x-office-signature'], `sha256=${expected}`);
  assert.deepEqual(res.officePlatform, { ok: true, status: 202, reason: '' });
  assert.equal(res.officePlatformOk, true);
});

test('[UPM-OPS-06] agent-pulse surfaces the HTTP status of a rejected office-platform sync without leaking secrets', async () => {
  process.env.OFFICE_PLATFORM_API_KEY = FAKE_OFFICE_CREDENTIAL;
  const { fetchImpl } = recorder((url) => (url.includes('/adapters/agent-tool') ? 401 : 200));
  const res = await emitAgentPulse({ sessionId: 's3', actorIds: ['cto'], fetchImpl });
  assert.deepEqual(res.officePlatform, { ok: false, status: 401, reason: 'HTTP_401' });
  assert.ok(!JSON.stringify(res).includes(FAKE_OFFICE_CREDENTIAL));
});

test('[UPM-OPS-06] agent-pulse tells a network error apart from an office-platform timeout', async () => {
  process.env.OFFICE_PLATFORM_API_KEY = FAKE_OFFICE_CREDENTIAL;
  const refused = async () => {
    throw new Error('ECONNREFUSED');
  };
  const res = await emitAgentPulse({ sessionId: 's4', actorIds: ['cto'], fetchImpl: refused });
  assert.equal(res.ok, false);
  assert.deepEqual(res.officePlatform, { ok: false, status: 0, reason: 'NETWORK_ERROR' });

  const hang = (_url: string, init: { signal: AbortSignal }) =>
    new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const timedOut = await emitAgentPulse({ sessionId: 's5', actorIds: ['cto'], fetchImpl: hang, officeTimeoutMs: 20 });
  assert.deepEqual(timedOut.officePlatform, { ok: false, status: 0, reason: 'NETWORK_TIMEOUT' });
});

test('CLI accepts the legacy task title and preserves the explicit session', () => {
  const args = ['--task-ko', '검증', '--session', 'wjob_123', '--status', 'heartbeat'];
  const parsed = agentPulse.parsePulseArgs(args);
  assert.equal(parsed.titlePublicKo, '검증');
  assert.equal(parsed.sessionId, 'wjob_123');
  assert.equal(parsed.action, 'HEARTBEAT');
  assert.equal(agentPulse.parsePulseArgs([...args, '--title-ko', '구현']).titlePublicKo, '구현');
});

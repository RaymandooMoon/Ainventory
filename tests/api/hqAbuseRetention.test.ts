// [UPM-HQ-01] HQ cost and abuse guards: signup pause, risk scoring, per-IP limit, retention purge (masterplan H·I)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { refreshHqUser, upsertHqUser } from '../../server/hq/hqUserStore.js';
import { HQ_TEST_ENV, hqClient, startHqServer } from './hqTestHarness.ts';
import type { Json } from './hqTestHarness.ts';

const OPS_TOKEN = ['hq', 'maintenance', 'test', 'token'].join('-');
const DAY_MS = 86_400_000;

const mockLogin = (call: ReturnType<typeof hqClient>, body: Json) => call('POST', '/auth/mock', { provider: 'github', ...body });

async function auditRows(db: any, action: string) {
  return (await db.prepare('SELECT actor, action, meta_json, workspace_id FROM hq_audit_log WHERE action = ?').all(action)) as Array<Record<string, any>>;
}

test('[UPM-HQ-01] paused signups turn new users away but let existing users back in', async () => {
  const hq = await startHqServer({ ...HQ_TEST_ENV, HQ_SIGNUPS_PAUSED: '1' });
  try {
    await upsertHqUser(hq.db, { provider: 'github', subject: 'mock:existing', email: 'old@example.com' });
    const fresh = await mockLogin(hqClient(hq.base), { subject: 'newcomer', email: 'new@example.com' });
    assert.equal(fresh.status, 403);
    assert.equal(fresh.json.error, 'HQ_SIGNUPS_PAUSED');
    const users = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_users').get();
    assert.equal(Number(users.n), 1);
    const refused = await auditRows(hq.db, 'user.signup_refused');
    assert.equal(refused.length, 1);
    assert.equal(refused[0].workspace_id, null);
    assert.doesNotMatch(String(refused[0].meta_json), /new@example\.com|newcomer/);

    const back = await mockLogin(hqClient(hq.base), { subject: 'existing', email: 'old@example.com' });
    assert.equal(back.status, 200);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] risky signups are recorded by default and refused only with HQ_SIGNUP_RISK_BLOCK=1', async () => {
  const recordOnly = await startHqServer(HQ_TEST_ENV);
  try {
    const res = await mockLogin(hqClient(recordOnly.base), { subject: 'throwaway', email: 'x@mailinator.com', accountCreatedAt: new Date().toISOString() });
    assert.equal(res.status, 200);
    const [signup] = await auditRows(recordOnly.db, 'user.signup');
    assert.deepEqual(JSON.parse(signup.meta_json), { provider: 'github', riskScore: 0, riskReasons: 'DISPOSABLE_EMAIL,NEW_ACCOUNT' });
  } finally {
    await recordOnly.close();
  }

  const blocking = await startHqServer({ ...HQ_TEST_ENV, HQ_SIGNUP_RISK_BLOCK: '1' });
  try {
    const risky = await mockLogin(hqClient(blocking.base), { subject: 'throwaway', email: 'x@mailinator.com' });
    assert.equal(risky.status, 403);
    assert.equal(risky.json.error, 'HQ_SIGNUP_REVIEW');
    const fine = await mockLogin(hqClient(blocking.base), { subject: 'regular', email: 'dev@example.com', accountCreatedAt: '2019-01-01T00:00:00Z' });
    assert.equal(fine.status, 200);
    const [signup] = await auditRows(blocking.db, 'user.signup');
    assert.equal(JSON.parse(signup.meta_json).riskScore, 100);
  } finally {
    await blocking.close();
  }
});

test('[UPM-HQ-01] one IP gets 300 HQ requests a minute, then 429 with Retry-After', async () => {
  const hq = await startHqServer(HQ_TEST_ENV);
  try {
    const call = hqClient(hq.base);
    for (let i = 0; i < 300; i += 1) {
      const res = await call('GET', '/me');
      assert.equal(res.status, 401, `request ${i + 1}`);
    }
    const limited = await call('GET', '/me');
    assert.equal(limited.status, 429);
    assert.equal(limited.json.error, 'HQ_RATE_LIMITED');
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
    const health = await call('GET', '/health');
    assert.equal(health.status, 200, 'health checks stay outside the limit');
  } finally {
    await hq.close();
  }
});

async function seedWorkspace(hq: Awaited<ReturnType<typeof startHqServer>>) {
  const call = hqClient(hq.base);
  const login = await mockLogin(call, { subject: 'owner', email: 'owner@example.com' });
  return { call, workspaceId: String(login.json.workspace.id), userId: String(login.json.user.id) };
}

async function seedOldAndNewRows(db: any, workspaceId: string, now: number) {
  const iso = (days: number) => new Date(now - days * DAY_MS).toISOString();
  const day = (days: number) => iso(days).slice(0, 10);
  const audit = db.prepare('INSERT INTO hq_audit_log (id, workspace_id, actor, action, meta_json, at) VALUES (?, ?, ?, ?, ?, ?)');
  await audit.run('aud_old', workspaceId, 'a1', 'approval.request', '{}', iso(10));
  await audit.run('aud_new', workspaceId, 'a1', 'approval.request', '{}', iso(1));
  await audit.run('aud_sys_recent', null, 'system', 'account.deleted', '{}', iso(30));
  await audit.run('aud_sys_old', null, 'system', 'account.deleted', '{}', iso(120));
  const usage = db.prepare('INSERT INTO hq_usage_daily (workspace_id, agent_id, day, source, updated_at) VALUES (?, ?, ?, ?, ?)');
  await usage.run(workspaceId, 'a1', day(10), 'self_report', iso(10));
  await usage.run(workspaceId, 'a1', day(1), 'self_report', iso(1));
  const approval = db.prepare('INSERT INTO hq_approvals (id, workspace_id, agent_id, title, status, created_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  await approval.run('apr_old_done', workspaceId, 'a1', 't', 'approved', iso(12), iso(11));
  await approval.run('apr_old_pending', workspaceId, 'a1', 't', 'pending', iso(9), null);
  await approval.run('apr_recent_pending', workspaceId, 'a1', 't', 'pending', iso(2), null);
  await approval.run('apr_recent_done', workspaceId, 'a1', 't', 'rejected', iso(9), iso(1));
  await db.prepare('INSERT INTO hq_sessions (token_hash, user_id, created_at, expires_at_ms) VALUES (?, ?, ?, ?)').run('expired', 'u', iso(40), now - 1000);
}

const ids = async (db: any, sql: string) => ((await db.prepare(sql).all()) as Array<{ id: string }>).map((r) => r.id).toSorted();

test('[UPM-HQ-01] maintenance needs the scheduler token and is not a cookie route', async () => {
  const hq = await startHqServer({ ...HQ_TEST_ENV, OPS_CRON_TOKEN: OPS_TOKEN });
  try {
    const { call } = await seedWorkspace(hq);
    const asUser = await call('POST', '/internal/maintenance', {});
    assert.equal(asUser.status, 401, 'a signed-in user cannot run it');
    const wrong = await fetch(`${hq.base}/internal/maintenance`, { method: 'POST', headers: { 'x-ops-token': 'wrong' } });
    assert.equal(wrong.status, 401);
    const ok = await fetch(`${hq.base}/internal/maintenance`, {
      method: 'POST',
      headers: { 'x-ops-token': OPS_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ tasks: ['retention'] }),
    });
    assert.equal(ok.status, 200, 'no CSRF header needed with the scheduler token');
    const json = (await ok.json()) as Json;
    assert.deepEqual(json.tasks, ['retention']);
    assert.equal(json.retention.ok, true);
    assert.equal(json.usage, undefined);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] the retention pass keeps 7 days per workspace and 90 days of system rows', async () => {
  const hq = await startHqServer({ ...HQ_TEST_ENV, OPS_CRON_TOKEN: OPS_TOKEN });
  try {
    const { workspaceId } = await seedWorkspace(hq);
    await seedOldAndNewRows(hq.db, workspaceId, Date.now());
    const res = await fetch(`${hq.base}/internal/maintenance`, { method: 'POST', headers: { authorization: `Bearer ${OPS_TOKEN}` } });
    assert.equal(res.status, 200);
    const json = (await res.json()) as Json;
    assert.equal(json.retention.ok, true);
    assert.equal(json.retention.auditRows, 1);
    assert.equal(json.retention.usageRows, 1);
    assert.equal(json.retention.approvalRows, 2);
    assert.equal(json.retention.systemAuditRows, 1);
    assert.equal(json.retention.sessionRows, 1);
    assert.ok(json.usage, 'the usage pass runs too and reports its own result');

    const auditIds = await ids(hq.db, "SELECT id FROM hq_audit_log WHERE id IN ('aud_old', 'aud_new', 'aud_sys_recent', 'aud_sys_old')");
    assert.deepEqual(auditIds, ['aud_new', 'aud_sys_recent']);
    assert.deepEqual(await ids(hq.db, 'SELECT id FROM hq_approvals'), ['apr_recent_done', 'apr_recent_pending']);
    const usage = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_usage_daily').get();
    assert.equal(Number(usage.n), 1);
    const live = await hq.db.prepare("SELECT COUNT(*) AS n FROM hq_sessions WHERE token_hash <> 'expired'").get();
    assert.equal(Number(live.n), 1, 'the signed-in session survives');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] a brand-new GitHub account with no verified email is sent back with ?signup=review when risky signups are blocked', async () => {
  const fakeFetch = async (url: string) => {
    const body = url.includes('access_token')
      ? { access_token: 'gh-test-access' }
      : url.endsWith('/user')
        ? { id: 7, login: 'fresh', created_at: new Date().toISOString() }
        : [{ email: 'fresh@example.com', primary: true, verified: false }];
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const env = {
    ...HQ_TEST_ENV,
    HQ_SIGNUP_RISK_BLOCK: '1',
    HQ_GITHUB_OAUTH_CLIENT_ID: 'cid',
    HQ_GITHUB_OAUTH_CLIENT_SECRET: 'test-only',
    HQ_OAUTH_STATE_SECRET: 'state-secret-for-tests',
    HQ_PUBLIC_ORIGIN: 'http://localhost:3000',
  };
  const hq = await startHqServer(env, { fetchImpl: fakeFetch as typeof fetch });
  try {
    const start = await fetch(`${hq.base}/auth/github/start`, { redirect: 'manual' });
    const stateCookie = /hq_oauth=([^;]*)/.exec(String(start.headers.get('set-cookie')))?.[1] || '';
    const state = new URL(String(start.headers.get('location'))).searchParams.get('state');
    const res = await fetch(`${hq.base}/auth/github/callback?code=c&state=${state}`, { redirect: 'manual', headers: { cookie: `hq_oauth=${stateCookie}` } });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/hq/?signup=review');
    assert.doesNotMatch(String(res.headers.get('set-cookie') || ''), /hq_session=[^;]/);
    const users = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_users').get();
    assert.equal(Number(users.n), 0);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] the OAuth callback sends new users to ?signup=paused while signups are paused', async () => {
  const fakeFetch = async (url: string) => {
    const body = url.includes('access_token')
      ? { access_token: 'gh-test-access' }
      : url.endsWith('/user')
        ? { id: 8, login: 'late', created_at: '2018-05-01T00:00:00Z' }
        : [{ email: 'late@example.com', primary: true, verified: true }];
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const env = {
    ...HQ_TEST_ENV,
    HQ_SIGNUPS_PAUSED: '1',
    HQ_GITHUB_OAUTH_CLIENT_ID: 'cid',
    HQ_GITHUB_OAUTH_CLIENT_SECRET: 'test-only',
    HQ_OAUTH_STATE_SECRET: 'state-secret-for-tests',
    HQ_PUBLIC_ORIGIN: 'http://localhost:3000',
  };
  const hq = await startHqServer(env, { fetchImpl: fakeFetch as typeof fetch });
  try {
    const start = await fetch(`${hq.base}/auth/github/start`, { redirect: 'manual' });
    const stateCookie = /hq_oauth=([^;]*)/.exec(String(start.headers.get('set-cookie')))?.[1] || '';
    const state = new URL(String(start.headers.get('location'))).searchParams.get('state');
    const res = await fetch(`${hq.base}/auth/github/callback?code=c&state=${state}`, { redirect: 'manual', headers: { cookie: `hq_oauth=${stateCookie}` } });
    assert.equal(res.headers.get('location'), '/hq/?signup=paused');
    const users = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_users').get();
    assert.equal(Number(users.n), 0);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] until the new policy is in force a first sign-up is not asked and nothing new is stored', async () => {
  const fakeFetch = async (url: string) => {
    const body = url.includes('access_token') ? { access_token: 'gh-test-access' } : url.endsWith('/user') ? { id: 11, login: 'early', created_at: '2018-05-01T00:00:00Z' } : [];
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const env = {
    ...HQ_TEST_ENV,
    HQ_GITHUB_OAUTH_CLIENT_ID: 'cid',
    HQ_GITHUB_OAUTH_CLIENT_SECRET: 'test-only',
    HQ_OAUTH_STATE_SECRET: 'state-secret-for-tests',
    HQ_PUBLIC_ORIGIN: 'http://localhost:3000',
    HQ_AGE_GATE_FROM: '2999-01-01T00:00:00Z',
  };
  const hq = await startHqServer(env, { fetchImpl: fakeFetch as typeof fetch });
  try {
    const start = await fetch(`${hq.base}/auth/github/start`, { redirect: 'manual' });
    const stateCookie = /hq_oauth=([^;]*)/.exec(String(start.headers.get('set-cookie')))?.[1] || '';
    const state = new URL(String(start.headers.get('location'))).searchParams.get('state');
    const res = await fetch(`${hq.base}/auth/github/callback?code=c&state=${state}`, { redirect: 'manual', headers: { cookie: `hq_oauth=${stateCookie}` } });
    assert.equal(res.headers.get('location'), '/hq/');
    assert.doesNotMatch(String(res.headers.get('set-cookie')), /hq_age=[^;]/);
    const [row] = (await hq.db.prepare('SELECT age_confirmed_at FROM hq_users').all()) as Array<{ age_confirmed_at: string | null }>;
    assert.equal(row.age_confirmed_at, null);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] production ignores the test date for the age question', async () => {
  const source = await readFile(new URL('../../server/hq/hqAuthRoutes.js', import.meta.url), 'utf8');
  assert.match(source, /!isProductionRuntime\(env\) && env\.HQ_AGE_GATE_FROM/);
});

test('[UPM-HQ-01] a first sign-up is asked once whether they are 14 or older; no account is made before the answer', async () => {
  const fakeFetch = async (url: string) => {
    const body = url.includes('access_token')
      ? { access_token: 'gh-test-access' }
      : url.endsWith('/user')
        ? { id: 9, login: 'first', created_at: '2018-05-01T00:00:00Z' }
        : [{ email: 'first@example.com', primary: true, verified: true }];
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const env = {
    ...HQ_TEST_ENV,
    HQ_GITHUB_OAUTH_CLIENT_ID: 'cid',
    HQ_GITHUB_OAUTH_CLIENT_SECRET: 'test-only',
    HQ_OAUTH_STATE_SECRET: 'state-secret-for-tests',
    HQ_PUBLIC_ORIGIN: 'http://localhost:3000',
    HQ_AGE_GATE_FROM: '2020-01-01T00:00:00Z',
  };
  const hq = await startHqServer(env, { fetchImpl: fakeFetch as typeof fetch });
  const jar = new Map<string, string>();
  const call = async (path: string, init: RequestInit = {}) => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(`${hq.base}${path}`, { redirect: 'manual', ...init, headers: { cookie, ...(init.headers as Record<string, string>) } });
    for (const line of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
    return res;
  };
  const signIn = async (query = '', callbackQuery = '', whileAway: () => Promise<unknown> = async () => undefined) => {
    jar.delete('hq_session');
    const start = await call(`/auth/github/start${query}`);
    const state = new URL(String(start.headers.get('location'))).searchParams.get('state');
    await whileAway();
    const res = await call(`/auth/github/callback?code=c&state=${state}${callbackQuery}`);
    return { to: res.headers.get('location'), session: jar.has('hq_session') };
  };
  const ASKED = { to: '/hq/?signup=age', session: false };
  const answer = (headers: Record<string, string> = { 'x-hq-request': '1' }) => call('/auth/age', { method: 'POST', headers });
  const users = () => hq.db.prepare('SELECT age_confirmed_at FROM hq_users').all() as Promise<Array<{ age_confirmed_at: string | null }>>;
  try {
    // Nobody can answer before the question was asked in this browser.
    assert.equal((await answer()).status, 409);
    // No address counts as the answer, whoever wrote the link.
    for (const [query, extra] of [['', ''], ['?age14=1', ''], ['', '&age14=1']]) {
      assert.deepEqual(await signIn(query, extra), ASKED);
      assert.equal((await users()).length, 0);
    }
    // Another site's form cannot send the header, so it cannot press the button.
    assert.equal((await answer({})).status, 403);
    assert.deepEqual(await signIn(), ASKED);
    // The answer belongs to the provider the person started with.
    assert.deepEqual(await (await answer()).json(), { ok: true, provider: 'github' });
    const pressedBy = Date.now();
    assert.deepEqual(await signIn('', '', () => new Promise((done) => setTimeout(done, 30))), { to: '/hq/', session: true });
    assert.equal(jar.has('hq_age'), false);
    // Kept: the moment of the press, not of the sign-in after it.
    const [created] = await users();
    assert.ok(Date.parse(String(created.age_confirmed_at)) <= pressedBy);
    // A member is not asked again.
    assert.deepEqual(await signIn(), { to: '/hq/', session: true });
    assert.deepEqual(await users(), [created]);
    // Someone who joined before the question existed keeps signing in.
    await hq.db.prepare('UPDATE hq_users SET age_confirmed_at = NULL').run();
    assert.deepEqual(await signIn(), { to: '/hq/', session: true });
    // An account deleted meanwhile comes back as a new sign-up, with the question.
    assert.deepEqual(await signIn('', '', () => hq.db.prepare('DELETE FROM hq_users').run()), ASKED);
    // Deleted in the last instant, after the member check: the sign-in itself never makes an account,
    // also when the person has just answered the age question, and also before that question exists.
    assert.equal(await refreshHqUser(hq.db, { provider: 'github', subject: '9' }), null);
    assert.equal((await users()).length, 0);
    for (const [from, to] of [['2020-01-01T00:00:00Z', '/hq/?signup=age'], ['2999-01-01T00:00:00Z', '/hq/']]) {
      await hq.db.prepare('DELETE FROM rate_limit_buckets').run();
      env.HQ_AGE_GATE_FROM = '2020-01-01T00:00:00Z';
      assert.deepEqual(await signIn(), ASKED);
      await answer();
      env.HQ_AGE_GATE_FROM = from;
      await upsertHqUser(hq.db, { provider: 'github', subject: '9' });
      const { prepare } = hq.db;
      hq.db.prepare = (sql: string) => {
        const statement = prepare.call(hq.db, sql);
        if (!sql.startsWith('SELECT id FROM hq_users WHERE provider = ?')) return statement;
        return {
          ...statement,
          get: async (...args: unknown[]) => {
            const row = await statement.get(...args);
            hq.db.prepare = prepare;
            await prepare.call(hq.db, 'DELETE FROM hq_users').run();
            return row;
          },
        };
      };
      assert.deepEqual(await signIn(), { to, session: false });
      assert.equal((await users()).length, 0);
    }
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] the CBT batch token cannot run maintenance even though ops briefings accept it', async () => {
  const batch = ['cbt', 'batch', 'test', 'token'].join('-');
  const hq = await startHqServer({ ...HQ_TEST_ENV, OPS_CRON_TOKEN: OPS_TOKEN, CBT_BATCH_API_TOKEN: batch });
  try {
    const res = await fetch(`${hq.base}/internal/maintenance`, { method: 'POST', headers: { 'x-ops-token': batch } });
    assert.equal(res.status, 401);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] each workspace keeps its own retention, orphaned rows and refused-signup logs expire after 7 days', async () => {
  const hq = await startHqServer({ ...HQ_TEST_ENV, OPS_CRON_TOKEN: OPS_TOKEN });
  try {
    const now = Date.now();
    const iso = (days: number) => new Date(now - days * DAY_MS).toISOString();
    const a = await seedWorkspace(hq);
    const b = await mockLogin(hqClient(hq.base), { subject: 'second', email: 'second@example.com' });
    const workspaceB = String(b.json.workspace.id);
    await hq.db.prepare('UPDATE hq_entitlements SET retention_days = 30 WHERE workspace_id = ?').run(workspaceB);
    const audit = hq.db.prepare('INSERT INTO hq_audit_log (id, workspace_id, actor, action, meta_json, at) VALUES (?, ?, ?, ?, ?, ?)');
    await audit.run('a_10d', a.workspaceId, 'x', 'approval.request', '{}', iso(10));
    await audit.run('b_10d', workspaceB, 'x', 'approval.request', '{}', iso(10));
    await audit.run('b_40d', workspaceB, 'x', 'approval.request', '{}', iso(40));
    await audit.run('orphan_10d', 'ws_gone', 'x', 'approval.request', '{}', iso(10));
    await audit.run('orphan_1d', 'ws_gone', 'x', 'approval.request', '{}', iso(1));
    await audit.run('refused_10d', null, 'system', 'user.signup_refused', '{}', iso(10));
    await audit.run('refused_1d', null, 'system', 'user.signup_refused', '{}', iso(1));
    const res = await fetch(`${hq.base}/internal/maintenance`, { method: 'POST', headers: { 'x-ops-token': OPS_TOKEN } });
    assert.equal(res.status, 200);
    const kept = await ids(hq.db, "SELECT id FROM hq_audit_log WHERE id IN ('a_10d', 'b_10d', 'b_40d', 'orphan_10d', 'orphan_1d', 'refused_10d', 'refused_1d')");
    assert.deepEqual(kept, ['b_10d', 'orphan_1d', 'refused_1d']);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] behind the edge worker, login limits key on each visitor, not the shared worker IP (D11)', async () => {
  const hq = await startHqServer({ ...HQ_TEST_ENV, HQ_CLIENT_IP_HOPS: '2' });
  try {
    const login = (visitor: string) =>
      fetch(`${hq.base}/auth/mock`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hq-request': '1', 'x-forwarded-for': `${visitor}, 104.16.0.1` },
        body: JSON.stringify({ subject: `v${visitor.replace(/\D/g, '')}` }),
      });
    for (let i = 1; i <= 21; i += 1) assert.equal((await login(`203.0.113.${i}`)).status, 200, `visitor ${i}`);
    let last = 0;
    for (let i = 0; i < 21; i += 1) last = (await login('198.51.100.7')).status;
    assert.equal(last, 429, 'one visitor still hits the 20/min auth limit');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] maintenance returns 500 and records alert state when a connector fails to decrypt', async () => {
  const keyEnv = { ...HQ_TEST_ENV, OPS_CRON_TOKEN: OPS_TOKEN, HQ_CREDENTIAL_ENC_KEY: 'a'.repeat(64) };
  const hq = await startHqServer(keyEnv);
  try {
    const { workspaceId } = await seedWorkspace(hq);
    const { saveHqConnector } = await import('../../server/hq/hqConnectors.js');
    await saveHqConnector(hq.db, workspaceId, { age16Confirmed: true, provider: 'openai', adminKey: ['sk', 'admin', 'Q'.repeat(30)].join('-') }, keyEnv);
    await hq.db.prepare('UPDATE hq_connector_credentials SET ciphertext = ? WHERE workspace_id = ?').run('not-valid-ciphertext', workspaceId);
    const res = await fetch(`${hq.base}/internal/maintenance`, {
      method: 'POST',
      headers: { 'x-ops-token': OPS_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ tasks: ['usage'] }),
    });
    assert.equal(res.status, 500);
    const json = (await res.json()) as Json;
    assert.equal(json.ok, false);
    assert.equal(json.usage.ok, false);
    assert.equal(json.usage.error, 'CONNECTOR_DECRYPT_FAILED');
    assert.equal(json.usage.decryptFailures, 1);
    assert.equal(json.usage.failures.length, 1);
    assert.equal(json.usage.failures[0].code, 'CONNECTOR_DECRYPT_FAILED');
    const state = await hq.db.prepare('SELECT failing_since, last_error FROM hq_maintenance_state WHERE task = ?').get('usage');
    assert.ok(state?.failing_since);
    assert.equal(state?.last_error, 'CONNECTOR_DECRYPT_FAILED');
  } finally {
    await hq.close();
  }
});

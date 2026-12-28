// [UPM-HQ-01] HQ accounts, workspaces, entitlements, audit, export & delete (/api/hq/v1, flag-gated)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { createHqRouter } from '../../server/hq/hqRouter.js';
import { deleteHqAccount } from '../../server/hq/hqAccountService.js';
import { issueHqAgentToken } from '../../server/hq/hqAgentTokens.js';
import { createHqApproval, decideHqApproval } from '../../server/hq/hqApprovals.js';
import { deleteHqConnector } from '../../server/hq/hqConnectors.js';
import { setHqAgentCharacter } from '../../server/hq/hqAgentCharacter.js';
import { setHqAgentStatus } from '../../server/hq/hqAgentStatus.js';
import { createHqSession, upsertHqUser } from '../../server/hq/hqUserStore.js';
import { createAgent, createWorkspace, ensureDefaultWorkspace, setAgentAppearance } from '../../server/hq/hqWorkspaceService.js';

type Env = Record<string, string | undefined>;
type Json = Record<string, any>;

const BASE_ENV: Env = { HQ_ENABLED: '1', HQ_AUTH_MOCK: '1', NODE_ENV: 'test' };

async function startHq(env: Env, fetchImpl?: unknown, verifyIdToken?: unknown) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-api-'));
  const handle = await createDatabaseAdapter({ databaseUrl: '', dbPath: path.join(dir, 'hq.db') });
  const db = handle.db;
  const app = express();
  app.set('trust proxy', false);
  app.use('/api/hq/v1', createHqRouter({ db, env, fetchImpl: fetchImpl as typeof fetch, verifyIdToken: verifyIdToken as never }));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const close = async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    handle.closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { base: `http://127.0.0.1:${port}/api/hq/v1`, db, close };
}

function client(base: string) {
  let cookie = '';
  const call = async (method: string, route: string, body?: unknown, extraHeaders: Record<string, string> = {}) => {
    const headers: Record<string, string> = { 'x-hq-request': '1', ...extraHeaders };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${base}${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    const setCookie = res.headers.get('set-cookie') || '';
    const session = /hq_session=([^;]*)/.exec(setCookie);
    if (session) cookie = session[1] ? `hq_session=${session[1]}` : '';
    const text = await res.text();
    let json: Json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json, headers: res.headers };
  };
  return { call, getCookie: () => cookie };
}

test('[UPM-HQ-01] HQ router is fully disabled (404 HQ_DISABLED) unless HQ_ENABLED=1', async () => {
  const hq = await startHq({ HQ_AUTH_MOCK: '1' });
  try {
    const c = client(hq.base);
    for (const route of ['/health', '/me', '/auth/github/start']) {
      const res = await c.call('GET', route);
      assert.equal(res.status, 404);
      assert.equal(res.json.error, 'HQ_DISABLED');
    }
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] mock login creates a user + personal workspace; CSRF header required for writes', async () => {
  const hq = await startHq(BASE_ENV);
  try {
    const c = client(hq.base);
    const noCsrf = await fetch(`${hq.base}/auth/mock`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(noCsrf.status, 403);

    assert.equal((await c.call('GET', '/me')).status, 401);
    const login = await c.call('POST', '/auth/mock', { provider: 'github', subject: 'gh-1', email: 'Dev@Example.com' });
    assert.equal(login.status, 200);
    assert.ok(c.getCookie().startsWith('hq_session='));
    const me = await c.call('GET', '/me');
    assert.equal(me.status, 200);
    assert.equal(me.json.user.email, 'dev@example.com');
    assert.equal(me.json.workspaces.length, 1);
    assert.equal(me.json.workspaces[0].role, 'owner');

    const again = await client(hq.base).call('POST', '/auth/mock', { provider: 'github', subject: 'gh-1' });
    assert.equal(again.json.user.id, me.json.user.id, 'same provider subject maps to the same account');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] mock login is unavailable in production runtimes', async () => {
  const hq = await startHq({ HQ_ENABLED: '1', HQ_AUTH_MOCK: '1', K_SERVICE: 'svc' });
  try {
    const res = await client(hq.base).call('POST', '/auth/mock', { subject: 'x' });
    assert.equal(res.status, 404);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] beta workspace caps agents at 6 and isolates tenants', async () => {
  const hq = await startHq(BASE_ENV);
  try {
    const owner = client(hq.base);
    const login = await owner.call('POST', '/auth/mock', { subject: 'owner' });
    const wsId = login.json.workspace.id;
    for (let i = 0; i < 6; i += 1) {
      const res = await owner.call('POST', `/workspaces/${wsId}/agents`, { displayName: `AI ${i}`, toolKind: 'claude' });
      assert.equal(res.status, 201);
    }
    const seventh = await owner.call('POST', `/workspaces/${wsId}/agents`, { displayName: 'AI 7' });
    assert.equal(seventh.status, 403);
    assert.equal(seventh.json.error, 'HQ_ENTITLEMENT_MAX_AGENTS');

    const detail = await owner.call('GET', `/workspaces/${wsId}`);
    assert.equal(detail.json.agents.length, 6);
    assert.equal(detail.json.entitlements.maxAgents, 6);
    assert.equal(detail.json.entitlements.appearanceRechooseRemaining, 1);

    const intruder = client(hq.base);
    await intruder.call('POST', '/auth/mock', { subject: 'intruder' });
    for (const route of [`/workspaces/${wsId}`, `/workspaces/${wsId}/agents`, `/workspaces/${wsId}/audit`]) {
      const res = await intruder.call('GET', route);
      assert.equal(res.status, 404, `${route} must not leak another tenant`);
    }
    assert.equal((await intruder.call('POST', `/workspaces/${wsId}/agents`, {})).status, 404);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] audit log records actions and never stores secret-looking meta', async () => {
  const hq = await startHq(BASE_ENV);
  try {
    const c = client(hq.base);
    const login = await c.call('POST', '/auth/mock', { subject: 'auditor' });
    const wsId = login.json.workspace.id;
    await c.call('POST', `/workspaces/${wsId}/agents`, { displayName: 'Claude' });
    const audit = await c.call('GET', `/workspaces/${wsId}/audit`);
    const actions = audit.json.entries.map((e: Json) => e.action);
    assert.ok(actions.includes('user.signup'));
    assert.ok(actions.includes('agent.create'));

    const { appendHqAudit, listHqAudit } = await import('../../server/hq/hqAuditLog.js');
    await appendHqAudit(hq.db, { workspaceId: wsId, actor: 't', action: 'probe', meta: { ['api' + 'Key']: 'x', ['access' + '_token']: 'y', ok: 1 } });
    const entries = await listHqAudit(hq.db, wsId, 5);
    const probe = entries.find((e: Json) => e.action === 'probe');
    assert.deepEqual(probe?.meta, { ok: 1 });
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] account export contains own data; delete hard-removes it and ends the session', async () => {
  const hq = await startHq(BASE_ENV);
  try {
    const c = client(hq.base);
    const login = await c.call('POST', '/auth/mock', { subject: 'leaver', email: 'leaver@example.com' });
    const wsId = login.json.workspace.id;
    const agent = (await c.call('POST', `/workspaces/${wsId}/agents`, { displayName: 'Cursor', toolKind: 'cursor' })).json.agent;
    await setHqAgentStatus(hq.db, { agentId: agent.id, workspaceId: wsId }, { status: 'working', note: 'Refactoring' });
    const exported = await c.call('GET', '/account/export');
    assert.equal(exported.status, 200);
    assert.equal(exported.json.format, 'hq-account-export/v1');
    assert.equal(exported.json.workspaces[0].agents.length, 1);
    assert.equal(exported.json.workspaces[0].agentStatus[0].note, 'Refactoring');
    assert.equal(exported.json.workspaces[0].members[0].role, 'owner');
    assert.deepEqual(exported.json.workspaces[0].approvals, []);
    assert.match(String(exported.headers.get('content-disposition')), /attachment/);

    const del = await c.call('DELETE', '/account', { confirm: 'DELETE', accountId: login.json.user.id });
    assert.equal(del.status, 200);
    assert.equal(del.json.deletedWorkspaces, 1);
    assert.equal((await c.call('GET', '/me')).status, 401);
    const left = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_agents WHERE workspace_id = ?').get(wsId);
    assert.equal(Number(left.n), 0);
    const statusLeft = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_agent_status WHERE workspace_id = ?').get(wsId);
    assert.equal(Number(statusLeft.n), 0);
    const users = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_users').get();
    assert.equal(Number(users.n), 0);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] OAuth start returns 503 without config, and a PKCE redirect with config', async () => {
  const off = await startHq(BASE_ENV);
  try {
    assert.equal((await client(off.base).call('GET', '/auth/github/start')).status, 503);
    assert.equal((await client(off.base).call('GET', '/auth/twitter/start')).status, 404);
  } finally {
    await off.close();
  }
  const on = await startHq({ ...BASE_ENV, HQ_GITHUB_OAUTH_CLIENT_ID: 'cid', HQ_GITHUB_OAUTH_CLIENT_SECRET: 'test-only', HQ_OAUTH_STATE_SECRET: 'state-secret-for-tests', HQ_PUBLIC_ORIGIN: 'http://localhost:3000' });
  try {
    const res = await client(on.base).call('GET', '/auth/github/start');
    assert.equal(res.status, 302);
    const loc = new URL(String(res.headers.get('location')));
    assert.equal(loc.host, 'github.com');
    assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(loc.searchParams.get('redirect_uri'), 'http://localhost:3000/api/hq/v1/auth/github/callback');
    assert.ok(String(res.headers.get('set-cookie')).includes('hq_oauth='));
    assert.ok(String(res.headers.get('set-cookie')).includes('HttpOnly'));
  } finally {
    await on.close();
  }
});

test('[UPM-HQ-01] GitHub callback verifies state, exchanges the code, and signs the user in', async () => {
  const calls: string[] = [];
  const fakeFetch = async (url: string) => {
    calls.push(url);
    const body = url.includes('access_token')
      ? { access_token: 'gh-test-access' }
      : url.endsWith('/user')
        ? { id: 42, login: 'octo', name: 'Octo Cat' }
        : [{ email: 'octo@example.com', primary: true, verified: true }];
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const env = { ...BASE_ENV, HQ_GITHUB_OAUTH_CLIENT_ID: 'cid', HQ_GITHUB_OAUTH_CLIENT_SECRET: 'test-only', HQ_OAUTH_STATE_SECRET: 'state-secret-for-tests', HQ_PUBLIC_ORIGIN: 'http://localhost:3000', HQ_AGE_GATE_FROM: '2020-01-01T00:00:00Z' };
  const hq = await startHq(env, fakeFetch);
  try {
    const cookieOf = (res: Response, name: string) => new RegExp(`${name}=([^;]*)`).exec(String(res.headers.get('set-cookie')))?.[1] || '';
    const first = await fetch(`${hq.base}/auth/github/start`, { redirect: 'manual' });
    const firstState = new URL(String(first.headers.get('location'))).searchParams.get('state');
    const asked = await fetch(`${hq.base}/auth/github/callback?code=c&state=${firstState}`, { redirect: 'manual', headers: { cookie: `hq_oauth=${cookieOf(first, 'hq_oauth')}` } });
    const answer = await fetch(`${hq.base}/auth/age`, { method: 'POST', headers: { 'x-hq-request': '1', cookie: `hq_age=${cookieOf(asked, 'hq_age')}` } });
    const start = await fetch(`${hq.base}/auth/github/start`, { redirect: 'manual', headers: { cookie: `hq_age=${cookieOf(answer, 'hq_age')}` } });
    const stateCookie = /hq_oauth=([^;]*)/.exec(String(start.headers.get('set-cookie')))?.[1] || '';
    const state = new URL(String(start.headers.get('location'))).searchParams.get('state');

    const bad = await fetch(`${hq.base}/auth/github/callback?code=c&state=wrong`, { redirect: 'manual', headers: { cookie: `hq_oauth=${stateCookie}` } });
    assert.equal(bad.status, 302);
    assert.equal(bad.headers.get('location'), '/hq/?auth_error=failed');
    const noCookie = await fetch(`${hq.base}/auth/github/callback?code=c&state=${state}`, { redirect: 'manual' });
    assert.equal(noCookie.status, 302);
    assert.equal(noCookie.headers.get('location'), '/hq/?auth_error=failed');

    const ok = await fetch(`${hq.base}/auth/github/callback?code=c&state=${state}`, { redirect: 'manual', headers: { cookie: `hq_oauth=${stateCookie}` } });
    assert.equal(ok.status, 302);
    assert.equal(ok.headers.get('location'), '/hq/');
    const session = /hq_session=([^;]+)/.exec(String(ok.headers.get('set-cookie')))?.[1];
    assert.ok(session);
    const me = await fetch(`${hq.base}/me`, { headers: { cookie: `hq_session=${session}` } });
    const meJson = (await me.json()) as Json;
    assert.equal(meJson.user.email, 'octo@example.com');
    assert.equal(meJson.user.provider, 'github');
    assert.ok(calls.some((u) => u.startsWith('https://github.com/login/oauth/access_token')));
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] owners are capped at 3 workspaces and mock subjects cannot collide with real accounts', async () => {
  const hq = await startHq(BASE_ENV);
  try {
    const c = client(hq.base);
    await c.call('POST', '/auth/mock', { provider: 'github', subject: '42' });
    assert.equal((await c.call('POST', '/workspaces', { name: 'Two' })).status, 201);
    assert.equal((await c.call('POST', '/workspaces', { name: 'Three' })).status, 201);
    const fourth = await c.call('POST', '/workspaces', { name: 'Four' });
    assert.equal(fourth.status, 403);
    assert.equal(fourth.json.error, 'HQ_WORKSPACE_LIMIT');

    const real = await upsertHqUser(hq.db, { provider: 'github', subject: '42' });
    assert.equal(real.created, true, 'a real GitHub id 42 is a different account from mock "42"');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] production OAuth start refuses a missing or short dedicated state secret', async () => {
  const env = { HQ_ENABLED: '1', K_SERVICE: 'svc', HQ_GITHUB_OAUTH_CLIENT_ID: 'cid', HQ_GITHUB_OAUTH_CLIENT_SECRET: 'test-only', HQ_OAUTH_STATE_SECRET: 'too-short-for-prod', HQ_PUBLIC_ORIGIN: 'https://hq.example' };
  const hq = await startHq(env);
  try {
    const res = await fetch(`${hq.base}/auth/github/start`, { redirect: 'manual' });
    assert.equal(res.status, 503);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] parallel agent creation never exceeds the entitlement cap', async () => {
  const hq = await startHq(BASE_ENV);
  try {
    const c = client(hq.base);
    const wsId = (await c.call('POST', '/auth/mock', { subject: 'racer' })).json.workspace.id;
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => c.call('POST', `/workspaces/${wsId}/agents`, { displayName: `R${i}` })));
    assert.equal(results.filter((r) => r.status === 201).length, 6);
    const n = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_agents WHERE workspace_id = ?').get(wsId);
    assert.equal(Number(n.n), 6);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] health answers when enabled; logout revokes the session and the old cookie stops working', async () => {
  const hq = await startHq(BASE_ENV);
  try {
    const c = client(hq.base);
    assert.deepEqual((await c.call('GET', '/health')).json, { ok: true, enabled: true });
    await c.call('POST', '/auth/mock', { subject: 'bye' });
    const oldCookie = c.getCookie();
    assert.equal((await c.call('GET', '/me')).status, 200);
    assert.equal((await c.call('POST', '/auth/logout', {})).status, 200);
    assert.equal((await c.call('GET', '/me')).status, 401);
    const replay = await fetch(`${hq.base}/me`, { headers: { cookie: oldCookie } });
    assert.equal(replay.status, 401);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] a viewer member can read but cannot create agents or read the audit log', async () => {
  const hq = await startHq(BASE_ENV);
  try {
    const owner = client(hq.base);
    const wsId = (await owner.call('POST', '/auth/mock', { subject: 'boss' })).json.workspace.id;
    const viewer = client(hq.base);
    const viewerId = (await viewer.call('POST', '/auth/mock', { subject: 'viewer' })).json.user.id;
    await hq.db.prepare('INSERT INTO hq_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(wsId, viewerId, 'viewer', new Date().toISOString());
    assert.equal((await viewer.call('GET', `/workspaces/${wsId}/agents`)).status, 200);
    const create = await viewer.call('POST', `/workspaces/${wsId}/agents`, { displayName: 'x' });
    assert.equal(create.status, 403);
    assert.equal(create.json.error, 'HQ_ROLE_REQUIRED');
    assert.equal((await viewer.call('GET', `/workspaces/${wsId}/audit`)).status, 403);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] auth endpoints are rate limited per IP (429 after 20/min)', async () => {
  const hq = await startHq(BASE_ENV);
  try {
    const c = client(hq.base);
    const statuses: number[] = [];
    for (let i = 0; i < 21; i += 1) statuses.push((await c.call('POST', '/auth/logout', {})).status);
    assert.equal(statuses.slice(0, 20).every((s) => s === 200), true);
    assert.equal(statuses[20], 429);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] Google callback checks the nonce and maps exchange failures to 502', async () => {
  const env = { ...BASE_ENV, HQ_GOOGLE_OAUTH_CLIENT_ID: 'gcid', HQ_GOOGLE_OAUTH_CLIENT_SECRET: 'test-only', HQ_OAUTH_STATE_SECRET: 'state-secret-for-tests', HQ_PUBLIC_ORIGIN: 'http://localhost:3000' };
  let tokenStatus = 200;
  const fakeFetch = async () => new Response(JSON.stringify({ id_token: 'fake.id.token', access_token: 'a' }), { status: tokenStatus, headers: { 'content-type': 'application/json' } });
  const seenNonces: string[] = [];
  let forceNonceMismatch = false;
  const verify = async (_token: string, clientId: string, opts: { expectedNonce: string }) => {
    assert.equal(clientId, 'gcid');
    seenNonces.push(opts.expectedNonce);
    if (forceNonceMismatch) throw new Error('Google identity token nonce mismatch');
    return { sub: 'g-sub-1', email: 'g@example.com', email_verified: true, name: 'G' };
  };
  const hq = await startHq(env, fakeFetch, verify);
  const runFlow = async () => {
    const start = await fetch(`${hq.base}/auth/google/start`, { redirect: 'manual' });
    const loc = new URL(String(start.headers.get('location')));
    const cookie = /hq_oauth=([^;]*)/.exec(String(start.headers.get('set-cookie')))?.[1] || '';
    const cb = await fetch(`${hq.base}/auth/google/callback?code=c&state=${loc.searchParams.get('state')}`, { redirect: 'manual', headers: { cookie: `hq_oauth=${cookie}` } });
    return { loc, cb };
  };
  try {
    const ok = await runFlow();
    assert.equal(ok.loc.host, 'accounts.google.com');
    assert.equal(ok.cb.status, 302);
    assert.equal(seenNonces[0], ok.loc.searchParams.get('nonce'), 'nonce from the authorize URL is verified');

    forceNonceMismatch = true;
    const nonceFail = await runFlow();
    assert.equal(nonceFail.cb.status, 302);
    assert.equal(nonceFail.cb.headers.get('location'), '/hq/?auth_error=failed');
    forceNonceMismatch = false;
    tokenStatus = 400;
    const exchangeFail = await runFlow();
    assert.equal(exchangeFail.cb.status, 302);
    assert.equal(exchangeFail.cb.headers.get('location'), '/hq/?auth_error=failed');
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] concurrent workspace creation and account deletion leave no workspace behind', async () => {
  const hq = await startHq(BASE_ENV);
  try {
    const c = client(hq.base);
    const accountId = (await c.call('POST', '/auth/mock', { subject: 'race-leaver' })).json.user.id;
    const [created, del] = await Promise.all([
      c.call('POST', '/workspaces', { name: 'Race' }),
      c.call('DELETE', '/account', { confirm: 'DELETE', accountId }),
    ]);
    assert.equal(del.status, 200);
    assert.equal('revokedWorkspaceIds' in del.json, false);
    if (created.status === 201 || created.status === 404) {
      assert.equal(del.json.deletedWorkspaces, 2);
    } else {
      assert.equal(created.status, 401);
      assert.equal(del.json.deletedWorkspaces, 1);
    }
    for (const table of ['hq_workspaces', 'hq_entitlements', 'hq_members', 'hq_sessions', 'hq_users']) {
      const row = await hq.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get();
      assert.equal(Number(row.n), 0, table);
    }
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] PostgreSQL user row lock keeps account deletion and workspace creation atomic', async () => {
  const yieldTick = () => new Promise<void>((resolve) => setTimeout(resolve, 15));
  const runCase = async (first: 'create' | 'delete') => {
    const users = new Map<string, Json>([['usr_1', { id: 'usr_1', deleted_at: null }]]);
    const workspaces = new Map<string, Json>([
      ['ws_1', { id: 'ws_1', name: 'One', template_id: 'home-office', plan: 'beta_free', region: 'asia-northeast3', owner_user_id: 'usr_1', created_at: '2026-01-01T00:00:00.000Z' }],
    ]);
    let members: Json[] = [{ workspace_id: 'ws_1', user_id: 'usr_1', role: 'owner', created_at: '2026-01-01T00:00:00.000Z' }];
    const entitlements = new Map<string, Json>([['ws_1', { workspace_id: 'ws_1' }]]);
    const locks = new Map<string, Promise<void>>();
    const sqls: string[] = [];
    let signalLocked!: () => void;
    const firstLocked = new Promise<void>((resolve) => {
      signalLocked = resolve;
    });
    const beforeLockRead = async (sql: string) => {
      const isCreateLock = sql.includes('FROM hq_users') && sql.includes('deleted_at IS NULL');
      const isDeleteLock = sql.includes('FROM hq_users') && !sql.includes('deleted_at IS NULL');
      if ((first === 'create' && isCreateLock) || (first === 'delete' && isDeleteLock)) {
        signalLocked();
        await yieldTick();
      }
    };
    const makeClient = (unlockers: Map<string, () => void>) => ({
      dialect: 'postgres',
      async exec() {},
      prepare(sql: string) {
        return {
          async get(...args: unknown[]) {
            sqls.push(sql);
            if (/\bFOR UPDATE\b/i.test(sql)) {
              const table = /FROM\s+(\w+)/i.exec(sql)?.[1] ?? '';
              const key = `${table}:${String(args[0] ?? '')}`;
              if (!unlockers.has(key)) {
                while (locks.has(key)) await locks.get(key);
                let unlock!: () => void;
                const gate = new Promise<void>((resolve) => {
                  unlock = resolve;
                });
                locks.set(key, gate);
                unlockers.set(key, () => {
                  locks.delete(key);
                  unlock();
                });
              }
              await beforeLockRead(sql);
            }
            if (sql.includes('FROM hq_users')) return users.get(String(args[0]));
            if (sql.includes('FROM hq_entitlements')) return entitlements.get(String(args[0]));
            if (sql.includes('SELECT COUNT(*)')) {
              return { n: [...workspaces.values()].filter((w) => w.owner_user_id === args[0]).length };
            }
            if (sql.includes('JOIN hq_members')) {
              const m = members.find((row) => row.user_id === args[0] && row.workspace_id === args[1]);
              const ws = m ? workspaces.get(String(m.workspace_id)) : undefined;
              return ws && m ? { ...ws, role: m.role } : undefined;
            }
            return undefined;
          },
          async all(...args: unknown[]) {
            sqls.push(sql);
            if (sql.includes('FROM hq_workspaces WHERE owner_user_id = ?')) {
              return [...workspaces.values()].filter((w) => w.owner_user_id === args[0]).map((w) => ({ id: w.id }));
            }
            if (sql.includes('FROM hq_members WHERE user_id = ?')) {
              return members.filter((m) => m.user_id === args[0]).map((m) => ({ workspace_id: m.workspace_id }));
            }
            return [];
          },
          async run(...args: unknown[]) {
            sqls.push(sql);
            if (sql.startsWith('INSERT INTO hq_workspaces')) {
              workspaces.set(String(args[0]), { id: args[0], name: args[1], template_id: args[2], plan: args[3], region: args[4], owner_user_id: args[5], created_at: args[6] });
            } else if (sql.startsWith('INSERT INTO hq_members')) {
              members.push({ workspace_id: args[0], user_id: args[1], role: args[2], created_at: args[3] });
            } else if (sql.startsWith('INSERT INTO hq_entitlements')) {
              entitlements.set(String(args[0]), { workspace_id: args[0] });
            } else if (sql === 'DELETE FROM hq_workspaces WHERE id = ?') {
              workspaces.delete(String(args[0]));
            } else if (sql === 'DELETE FROM hq_entitlements WHERE workspace_id = ?') {
              entitlements.delete(String(args[0]));
            } else if (sql === 'DELETE FROM hq_members WHERE workspace_id = ?') {
              members = members.filter((m) => m.workspace_id !== args[0]);
            } else if (sql === 'DELETE FROM hq_members WHERE user_id = ?') {
              members = members.filter((m) => m.user_id !== args[0]);
            } else if (sql === 'DELETE FROM hq_users WHERE id = ?') {
              users.delete(String(args[0]));
            }
            return { changes: 1 };
          },
        };
      },
    });
    const db = {
      dialect: 'postgres',
      async exec() {},
      prepare(sql: string) {
        return makeClient(new Map()).prepare(sql);
      },
      async transaction<T>(fn: (tx: ReturnType<typeof makeClient>) => Promise<T>): Promise<T> {
        const unlockers = new Map<string, () => void>();
        try {
          return await fn(makeClient(unlockers));
        } finally {
          for (const unlock of unlockers.values()) unlock();
        }
      },
    };
    const createP = first === 'create' ? createWorkspace(db, 'usr_1', { name: 'Two' }) : undefined;
    const deleteP = first === 'delete' ? deleteHqAccount(db, 'usr_1') : undefined;
    await firstLocked;
    const [createRes, deleteRes] = await Promise.allSettled([
      createP ?? createWorkspace(db, 'usr_1', { name: 'Two' }),
      deleteP ?? deleteHqAccount(db, 'usr_1'),
    ]);
    assert.equal(deleteRes.status, 'fulfilled');
    if (deleteRes.status !== 'fulfilled') throw new Error('expected delete to succeed');
    assert.equal(workspaces.size, 0);
    assert.equal(entitlements.size, 0);
    assert.equal(members.length, 0);
    assert.equal(users.size, 0);
    assert.equal(sqls.some((s) => s.includes('FROM hq_users') && /FOR UPDATE/i.test(s)), true);
    assert.equal(sqls.some((s) => s.includes('FROM hq_entitlements') && /FOR UPDATE/i.test(s)), true);
    if (first === 'create') {
      assert.equal(deleteRes.value.deletedWorkspaces, 2);
      assert.equal(deleteRes.value.revokedWorkspaceIds.length, 2);
      assert.ok(deleteRes.value.revokedWorkspaceIds.includes('ws_1'));
      if (createRes.status === 'rejected') {
        assert.equal((createRes.reason as { code?: string }).code, 'HQ_WORKSPACE_NOT_FOUND');
      }
    } else {
      assert.equal(deleteRes.value.deletedWorkspaces, 1);
      assert.deepEqual(deleteRes.value.revokedWorkspaceIds, ['ws_1']);
      assert.equal(createRes.status, 'rejected');
      if (createRes.status !== 'rejected') throw new Error('expected create to fail');
      const err = createRes.reason as { code?: string; status?: number };
      assert.equal(err.code, 'HQ_AUTH_REQUIRED');
      assert.equal(err.status, 401);
    }
  };
  await runCase('create');
  await runCase('delete');
});

test('[UPM-HQ-01] PostgreSQL lock order: deletion locks entitlements ascending; createAgent and setHqAgentStatus lock entitlements first and refuse deleted workspaces; audits share the tx', async () => {
  const yieldTick = () => new Promise<void>((resolve) => setTimeout(resolve, 10));
  const now = new Date('2026-12-26T00:00:00.000Z');
  const users = new Map<string, Json>([['usr_1', { id: 'usr_1', deleted_at: null }]]);
  // Insert ws_b before ws_a so a missing sort would lock in reverse order.
  const workspaces = new Map<string, Json>([
    ['ws_b', { id: 'ws_b', name: 'B', template_id: 'home-office', plan: 'beta_free', region: 'asia-northeast3', owner_user_id: 'usr_1', created_at: now.toISOString() }],
    ['ws_a', { id: 'ws_a', name: 'A', template_id: 'home-office', plan: 'beta_free', region: 'asia-northeast3', owner_user_id: 'usr_1', created_at: now.toISOString() }],
  ]);
  let members: Json[] = [
    { workspace_id: 'ws_b', user_id: 'usr_1', role: 'owner', created_at: now.toISOString() },
    { workspace_id: 'ws_a', user_id: 'usr_1', role: 'owner', created_at: now.toISOString() },
  ];
  const entitlements = new Map<string, Json>([
    ['ws_b', { workspace_id: 'ws_b', plan: 'beta_free', max_agents: 6, appearance_change: 0, appearance_rechoose_remaining: 1, gemini_brief_daily: 5, retention_days: 7 }],
    ['ws_a', { workspace_id: 'ws_a', plan: 'beta_free', max_agents: 6, appearance_change: 0, appearance_rechoose_remaining: 1, gemini_brief_daily: 5, retention_days: 7 }],
  ]);
  const agents = new Map<string, Json>();
  const statuses = new Map<string, Json>();
  const workLogs: Json[] = [];
  const locks = new Map<string, Promise<void>>();
  const ops: Array<{ sql: string; args: unknown[]; txId: number | null }> = [];
  let nextTxId = 0;
  let agentsDeletedForA!: () => void;
  const pauseAfterDeleteAgents = new Promise<void>((resolve) => {
    agentsDeletedForA = resolve;
  });
  let pauseDelete = false;
  const makeClient = (unlockers: Map<string, () => void>, txId: number | null) => ({
    dialect: 'postgres',
    async exec() {},
    prepare(sql: string) {
      const lockIfNeeded = async (args: unknown[]) => {
        if (!/\bFOR UPDATE\b/i.test(sql)) return;
        const table = /FROM\s+(\w+)/i.exec(sql)?.[1] ?? '';
        const key = `${table}:${String(args[0] ?? '')}`;
        if (unlockers.has(key)) return;
        while (locks.has(key)) await locks.get(key);
        let unlock!: () => void;
        const gate = new Promise<void>((resolve) => {
          unlock = resolve;
        });
        locks.set(key, gate);
        unlockers.set(key, () => {
          locks.delete(key);
          unlock();
        });
      };
      return {
        async get(...args: unknown[]) {
          ops.push({ sql, args, txId });
          await lockIfNeeded(args);
          if (sql.includes('FROM hq_users')) return users.get(String(args[0]));
          if (sql.includes('FROM hq_entitlements')) return entitlements.get(String(args[0]));
          if (sql.includes('FROM hq_agents WHERE id = ? AND workspace_id = ?')) {
            const row = agents.get(String(args[0]));
            return row && row.workspace_id === args[1] ? { ...row } : undefined;
          }
          if (sql.includes('FROM hq_agents WHERE id = ?')) {
            const row = agents.get(String(args[0]));
            return row ? { ...row } : undefined;
          }
          if (sql.includes('SELECT COUNT(*) AS n FROM hq_agents')) {
            return { n: [...agents.values()].filter((a) => a.workspace_id === args[0]).length };
          }
          if (sql.includes('SELECT COUNT(*) AS n FROM hq_workspaces')) {
            return { n: [...workspaces.values()].filter((w) => w.owner_user_id === args[0]).length };
          }
          if (sql.includes('JOIN hq_members')) {
            const m = members.find((row) => row.user_id === args[0] && row.workspace_id === args[1]);
            const ws = m ? workspaces.get(String(m.workspace_id)) : undefined;
            return ws && m ? { ...ws, role: m.role } : undefined;
          }
          if (sql.startsWith('SELECT role FROM hq_members')) return members.find((row) => row.workspace_id === args[0] && row.user_id === args[1]);
          if (sql.includes('FROM hq_agent_status')) return statuses.get(String(args[0]));
          if (sql.includes('FROM hq_agent_work_log')) {
            return workLogs.find((l) => l.agent_id === args[0] && l.workspace_id === args[1] && l.ended_at === null);
          }
          return undefined;
        },
        async all(...args: unknown[]) {
          ops.push({ sql, args, txId });
          if (sql.includes('FROM hq_workspaces WHERE owner_user_id = ?')) {
            // Deliberately return unsorted rows to verify ascending lock sort in JS.
            return [...workspaces.values()].filter((w) => w.owner_user_id === args[0]).map((w) => ({ id: w.id }));
          }
          if (sql.includes('FROM hq_members WHERE user_id = ?')) {
            return members.filter((m) => m.user_id === args[0]).map((m) => ({ workspace_id: m.workspace_id }));
          }
          return [];
        },
        async run(...args: unknown[]) {
          ops.push({ sql, args, txId });
          if (sql.startsWith('INSERT INTO hq_workspaces')) {
            workspaces.set(String(args[0]), { id: args[0], name: args[1], template_id: args[2], plan: args[3], region: args[4], owner_user_id: args[5], created_at: args[6] });
          } else if (sql.startsWith('INSERT INTO hq_members')) {
            members.push({ workspace_id: args[0], user_id: args[1], role: args[2], created_at: args[3] });
          } else if (sql.startsWith('INSERT INTO hq_entitlements')) {
            entitlements.set(String(args[0]), { workspace_id: args[0], plan: args[1], max_agents: args[2], appearance_change: args[3], appearance_rechoose_remaining: args[4], gemini_brief_daily: args[5], retention_days: args[6] });
          } else if (sql.startsWith('INSERT INTO hq_agents')) {
            agents.set(String(args[0]), { id: args[0], workspace_id: args[1], display_name: args[2], tool_kind: args[3], created_at: args[4] });
          } else if (sql.startsWith('INSERT INTO hq_agent_status')) {
            statuses.set(String(args[0]), { agent_id: args[0], workspace_id: args[1], status: args[2], note: args[3], updated_at: args[4] });
          } else if (sql.startsWith('INSERT INTO hq_agent_work_log')) {
            workLogs.push({ id: args[0], workspace_id: args[1], agent_id: args[2], note: args[3], started_at: args[4], ended_at: null });
          } else if (sql === 'DELETE FROM hq_agents WHERE workspace_id = ?') {
            for (const [id, row] of agents) if (row.workspace_id === args[0]) agents.delete(id);
            if (pauseDelete && args[0] === 'ws_a') {
              agentsDeletedForA();
              await yieldTick();
            }
          } else if (sql === 'DELETE FROM hq_entitlements WHERE workspace_id = ?') {
            entitlements.delete(String(args[0]));
          } else if (sql === 'DELETE FROM hq_workspaces WHERE id = ?') {
            workspaces.delete(String(args[0]));
          } else if (sql === 'DELETE FROM hq_members WHERE workspace_id = ?') {
            members = members.filter((m) => m.workspace_id !== args[0]);
          } else if (sql === 'DELETE FROM hq_members WHERE user_id = ?') {
            members = members.filter((m) => m.user_id !== args[0]);
          } else if (sql === 'DELETE FROM hq_users WHERE id = ?') {
            users.delete(String(args[0]));
          }
          return { changes: 1 };
        },
      };
    },
  });
  const db = {
    dialect: 'postgres',
    async exec() {},
    prepare(sql: string) {
      return makeClient(new Map(), null).prepare(sql);
    },
    async transaction<T>(fn: (tx: ReturnType<typeof makeClient>) => Promise<T>): Promise<T> {
      const txId = ++nextTxId;
      const unlockers = new Map<string, () => void>();
      try {
        return await fn(makeClient(unlockers, txId));
      } finally {
        for (const unlock of unlockers.values()) unlock();
      }
    },
  };

  let start = ops.length;
  const wsC = await createWorkspace(db, 'usr_1', { name: 'C' }, now, { auditActor: 'usr_1' });
  const wsOps = ops.slice(start);
  const wsInsert = wsOps.find((op) => op.sql.startsWith('INSERT INTO hq_workspaces'));
  const wsAudit = wsOps.find((op) => op.sql.startsWith('INSERT INTO hq_audit_log') && op.args[3] === 'workspace.create');
  assert.ok(wsInsert && wsAudit && wsInsert.txId !== null);
  assert.equal(wsAudit.txId, wsInsert.txId);

  start = ops.length;
  const agent = await createAgent(db, 'ws_a', { displayName: 'Claude', toolKind: 'claude' }, now, { auditActor: 'usr_1' });
  const agentOps = ops.slice(start);
  const agentLock = agentOps.find((op) => /\bFOR UPDATE\b/i.test(op.sql));
  const agentInsert = agentOps.find((op) => op.sql.startsWith('INSERT INTO hq_agents'));
  const agentAudit = agentOps.find((op) => op.sql.startsWith('INSERT INTO hq_audit_log') && op.args[3] === 'agent.create');
  assert.ok(agentLock && agentInsert && agentAudit && agentLock.txId !== null);
  assert.match(agentLock.sql, /FROM hq_entitlements\b/);
  assert.equal(agentInsert.txId, agentLock.txId);
  assert.equal(agentAudit.txId, agentInsert.txId);

  start = ops.length;
  await setHqAgentStatus(db, { agentId: agent.id, workspaceId: 'ws_a' }, { status: 'working', note: 'Running' }, now);
  const statusOps = ops.slice(start);
  const statusLocks = statusOps.filter((op) => /\bFOR UPDATE\b/i.test(op.sql));
  assert.equal(statusLocks.length, 2);
  assert.match(statusLocks[0].sql, /FROM hq_entitlements\b/);
  assert.match(statusLocks[1].sql, /FROM hq_agents\b/);
  assert.equal(statusLocks[0].txId, statusLocks[1].txId);

  // Race: deletion removes agents in ws_a before entitlements; createAgent blocks until deletion commits and gets 404.
  pauseDelete = true;
  start = ops.length;
  const delPromise = deleteHqAccount(db, 'usr_1');
  await pauseAfterDeleteAgents;
  const orphanPromise = createAgent(db, 'ws_a', { displayName: 'Orphan', toolKind: 'claude' }, now, { auditActor: 'usr_1' });
  const [delRes, orphanRes] = await Promise.allSettled([delPromise, orphanPromise]);
  assert.equal(delRes.status, 'fulfilled');
  assert.equal(orphanRes.status, 'rejected');
  if (orphanRes.status !== 'rejected') throw new Error('expected orphan createAgent to fail');
  const err = orphanRes.reason as { code?: string; status?: number };
  // In PostgreSQL this write waits on the person's own row; here it waits on the workspace. Either way nothing is written.
  assert.equal(err.code, 'HQ_WORKSPACE_NOT_FOUND');
  assert.equal(err.status, 404);
  assert.equal(agents.size, 0);
  assert.equal(entitlements.size, 0);

  // Verify deleteHqAccount locked hq_users first, then owned hq_entitlements in ascending workspace_id order before deleting.
  const delTxOps = ops.slice(start).filter((op) => op.sql.startsWith('SELECT id FROM hq_users') && /\bFOR UPDATE\b/i.test(op.sql));
  assert.equal(delTxOps.length, 1);
  const delTxId = delTxOps[0].txId;
  const delOps = ops.slice(start).filter((op) => op.txId === delTxId);
  const delLocks = delOps.filter((op) => /\bFOR UPDATE\b/i.test(op.sql));
  assert.deepEqual(
    delLocks.map((op) => [(/FROM\s+(\w+)/i.exec(op.sql)?.[1] ?? ''), String(op.args[0])]),
    [['hq_users', 'usr_1'], ...['ws_a', 'ws_b', wsC.id].sort().map((id) => ['hq_entitlements', id])]
  );
  const lastLockIdx = delOps.reduce((acc, op, idx) => (/\bFOR UPDATE\b/i.test(op.sql) ? idx : acc), -1);
  const firstDeleteIdx = delOps.findIndex((op) => op.sql.startsWith('DELETE FROM'));
  assert.ok(lastLockIdx >= 0 && firstDeleteIdx > lastLockIdx);

  // Direct call after the deletion: createAgent refuses the person, setHqAgentStatus the workspace, and nothing is written.
  const afterGone = ops.length;
  await assert.rejects(
    createAgent(db, 'ws_a', { displayName: 'Ghost', toolKind: 'claude' }, now, { auditActor: 'usr_1' }),
    (e: { code?: string; status?: number }) => e.code === 'HQ_AUTH_REQUIRED' && e.status === 401
  );
  await assert.rejects(
    setHqAgentStatus(db, { agentId: agent.id, workspaceId: 'ws_a' }, { status: 'break' }, now),
    (e: { code?: string; status?: number }) => e.code === 'HQ_WORKSPACE_NOT_FOUND' && e.status === 404
  );
  assert.equal(ops.slice(afterGone).some((op) => /^(INSERT|UPDATE|DELETE)\b/.test(op.sql)), false);
});

test('[UPM-HQ-01] PostgreSQL createHqSession locks hq_users and hq_entitlements, audits in the same tx, and refuses deleted accounts', async () => {
  const yieldTick = () => new Promise<void>((resolve) => setTimeout(resolve, 15));
  const nowMs = Date.parse('2026-12-26T00:00:00.000Z');
  const loginAudit = { workspaceId: 'ws_1', actor: 'usr_1', action: 'user.login', meta: { provider: 'github' } };

  const runCase = async (first: 'session' | 'delete') => {
    const users = new Map<string, Json>([['usr_1', { id: 'usr_1', deleted_at: null }]]);
    const workspaces = new Map<string, Json>([
      ['ws_1', { id: 'ws_1', name: 'One', template_id: 'home-office', plan: 'beta_free', region: 'asia-northeast3', owner_user_id: 'usr_1', created_at: '2026-01-01T00:00:00.000Z' }],
    ]);
    let members: Json[] = [{ workspace_id: 'ws_1', user_id: 'usr_1', role: 'owner', created_at: '2026-01-01T00:00:00.000Z' }];
    const entitlements = new Map<string, Json>([['ws_1', { workspace_id: 'ws_1' }]]);
    const sessions = new Map<string, Json>();
    let audits: Array<{ workspaceId: string | null; action: string }> = [];
    const locks = new Map<string, Promise<void>>();
    const ops: Array<{ sql: string; args: unknown[]; txId: number | null }> = [];
    let nextTxId = 0;
    let signalLocked!: () => void;
    const firstLocked = new Promise<void>((resolve) => {
      signalLocked = resolve;
    });
    const beforeLockRead = async (sql: string) => {
      const isSessionLock = sql.includes('FROM hq_users') && sql.includes('deleted_at IS NULL');
      const isDeleteLock = sql.includes('FROM hq_users') && !sql.includes('deleted_at IS NULL');
      if ((first === 'session' && isSessionLock) || (first === 'delete' && isDeleteLock)) {
        signalLocked();
        await yieldTick();
      }
    };
    const makeClient = (unlockers: Map<string, () => void>, txId: number | null) => ({
      dialect: 'postgres',
      async exec() {},
      prepare(sql: string) {
        return {
          async get(...args: unknown[]) {
            ops.push({ sql, args, txId });
            if (/\bFOR UPDATE\b/i.test(sql)) {
              const table = /FROM\s+(\w+)/i.exec(sql)?.[1] ?? '';
              const key = `${table}:${String(args[0] ?? '')}`;
              if (!unlockers.has(key)) {
                while (locks.has(key)) await locks.get(key);
                let unlock!: () => void;
                const gate = new Promise<void>((resolve) => {
                  unlock = resolve;
                });
                locks.set(key, gate);
                unlockers.set(key, () => {
                  locks.delete(key);
                  unlock();
                });
              }
              await beforeLockRead(sql);
            }
            if (sql.includes('FROM hq_users')) return users.get(String(args[0]));
            if (sql.includes('FROM hq_entitlements')) return entitlements.get(String(args[0]));
            return undefined;
          },
          async all(...args: unknown[]) {
            ops.push({ sql, args, txId });
            if (sql.includes('FROM hq_workspaces WHERE owner_user_id = ?')) {
              return [...workspaces.values()].filter((w) => w.owner_user_id === args[0]).map((w) => ({ id: w.id }));
            }
            if (sql.includes('FROM hq_members WHERE user_id = ?')) {
              return members.filter((m) => m.user_id === args[0]).map((m) => ({ workspace_id: m.workspace_id }));
            }
            return [];
          },
          async run(...args: unknown[]) {
            ops.push({ sql, args, txId });
            if (sql.startsWith('INSERT INTO hq_sessions')) {
              sessions.set(String(args[0]), { token_hash: args[0], user_id: args[1] });
            } else if (sql === 'DELETE FROM hq_sessions WHERE user_id = ?') {
              for (const [hash, row] of sessions) if (row.user_id === args[0]) sessions.delete(hash);
            } else if (sql.startsWith('INSERT INTO hq_audit_log')) {
              audits.push({ workspaceId: args[1] ? String(args[1]) : null, action: String(args[3]) });
            } else if (sql === 'DELETE FROM hq_audit_log WHERE workspace_id = ?') {
              audits = audits.filter((a) => a.workspaceId !== args[0]);
            } else if (sql === 'DELETE FROM hq_workspaces WHERE id = ?') {
              workspaces.delete(String(args[0]));
            } else if (sql === 'DELETE FROM hq_entitlements WHERE workspace_id = ?') {
              entitlements.delete(String(args[0]));
            } else if (sql === 'DELETE FROM hq_members WHERE workspace_id = ?') {
              members = members.filter((m) => m.workspace_id !== args[0]);
            } else if (sql === 'DELETE FROM hq_members WHERE user_id = ?') {
              members = members.filter((m) => m.user_id !== args[0]);
            } else if (sql === 'DELETE FROM hq_users WHERE id = ?') {
              users.delete(String(args[0]));
            }
            return { changes: 1 };
          },
        };
      },
    });
    const db = {
      dialect: 'postgres',
      async exec() {},
      prepare(sql: string) {
        return makeClient(new Map(), null).prepare(sql);
      },
      async transaction<T>(fn: (tx: ReturnType<typeof makeClient>) => Promise<T>): Promise<T> {
        const txId = ++nextTxId;
        const unlockers = new Map<string, () => void>();
        try {
          return await fn(makeClient(unlockers, txId));
        } finally {
          for (const unlock of unlockers.values()) unlock();
        }
      },
    };

    const sessionP = first === 'session' ? createHqSession(db, 'usr_1', nowMs, { audit: loginAudit }) : undefined;
    const deleteP = first === 'delete' ? deleteHqAccount(db, 'usr_1') : undefined;
    await firstLocked;
    const [sessionRes, deleteRes] = await Promise.allSettled([
      sessionP ?? createHqSession(db, 'usr_1', nowMs, { audit: loginAudit }),
      deleteP ?? deleteHqAccount(db, 'usr_1'),
    ]);
    assert.equal(deleteRes.status, 'fulfilled');
    assert.equal(users.size, 0);
    assert.equal(workspaces.size, 0);
    assert.equal(entitlements.size, 0);
    assert.equal(sessions.size, 0);
    assert.equal(audits.filter((a) => a.workspaceId === 'ws_1').length, 0);

    const sessionLockOp = ops.find((op) => op.sql.includes('FROM hq_users') && op.sql.includes('deleted_at IS NULL') && /\bFOR UPDATE\b/i.test(op.sql));
    assert.ok(sessionLockOp && sessionLockOp.txId !== null);
    const sessionTxOps = ops.filter((op) => op.txId === sessionLockOp.txId);
    if (first === 'session') {
      assert.equal(sessionRes.status, 'fulfilled');
      const locks = sessionTxOps.filter((op) => /\bFOR UPDATE\b/i.test(op.sql));
      assert.equal(locks.length, 2);
      assert.match(locks[0].sql, /FROM hq_users\b/);
      assert.match(locks[1].sql, /FROM hq_entitlements\b/);
      assert.ok(sessionTxOps.some((op) => op.sql.startsWith('INSERT INTO hq_sessions')));
      assert.ok(sessionTxOps.some((op) => op.sql.startsWith('INSERT INTO hq_audit_log') && op.args[3] === 'user.login'));
    } else {
      assert.equal(sessionRes.status, 'rejected');
      if (sessionRes.status !== 'rejected') throw new Error('expected createHqSession to fail');
      const err = sessionRes.reason as { code?: string; status?: number };
      assert.equal(err.code, 'HQ_AUTH_REQUIRED');
      assert.equal(err.status, 401);
      assert.equal(sessionTxOps.some((op) => /^(INSERT|UPDATE|DELETE)\b/.test(op.sql)), false);
    }

    // User exists, workspace deleted: refuse with 404 and write nothing.
    users.set('usr_1', { id: 'usr_1', deleted_at: null });
    const beforeMissingWs = ops.length;
    await assert.rejects(
      createHqSession(db, 'usr_1', nowMs, { audit: loginAudit }),
      (err: { code?: string; status?: number }) => err.code === 'HQ_WORKSPACE_NOT_FOUND' && err.status === 404
    );
    assert.equal(ops.slice(beforeMissingWs).some((op) => /^(INSERT|UPDATE|DELETE)\b/.test(op.sql)), false);
  };

  await runCase('session');
  await runCase('delete');
});

test('[UPM-HQ-01] OAuth cancel redirects to /hq/?auth_error=cancelled and clears the state cookie', async () => {
  const env = { ...BASE_ENV, HQ_GOOGLE_OAUTH_CLIENT_ID: 'gcid', HQ_GOOGLE_OAUTH_CLIENT_SECRET: 'test-only', HQ_OAUTH_STATE_SECRET: 'state-secret-for-tests', HQ_PUBLIC_ORIGIN: 'http://localhost:3000' };
  const hq = await startHq(env);
  try {
    const start = await fetch(`${hq.base}/auth/google/start`, { redirect: 'manual' });
    const cookie = /hq_oauth=([^;]*)/.exec(String(start.headers.get('set-cookie')))?.[1] || '';
    const cb = await fetch(`${hq.base}/auth/google/callback?error=access_denied`, { redirect: 'manual', headers: { cookie: `hq_oauth=${cookie}` } });
    assert.equal(cb.status, 302);
    assert.equal(cb.headers.get('location'), '/hq/?auth_error=cancelled');
    assert.match(String(cb.headers.get('set-cookie') || ''), /hq_oauth=;/);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] concurrent first logins create one user and one My HQ workspace, and refuse deleted rows', async () => {
  const hq = await startHq(BASE_ENV);
  try {
    const results = await Promise.all([
      upsertHqUser(hq.db, { provider: 'github', subject: 'race-1', email: 'r@example.com' }),
      upsertHqUser(hq.db, { provider: 'github', subject: 'race-1', email: 'r@example.com' }),
    ]);
    assert.equal(results[0].user!.id, results[1].user!.id);
    assert.equal(results.filter((r) => r.created).length, 1);

    const userId = results[0].user!.id;
    const workspaces = await Promise.all([
      ensureDefaultWorkspace(hq.db, userId, { name: 'My HQ' }),
      ensureDefaultWorkspace(hq.db, userId, { name: 'My HQ' }),
    ]);
    assert.equal(workspaces[0].id, workspaces[1].id);
    const wsCount = await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_workspaces WHERE owner_user_id = ?').get(userId);
    assert.equal(Number(wsCount.n), 1);

    await hq.db.prepare('UPDATE hq_users SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), userId);
    await assert.rejects(
      upsertHqUser(hq.db, { provider: 'github', subject: 'race-1', email: 'r@example.com' }),
      (err: { code?: string; status?: number }) => err.code === 'HQ_ACCOUNT_DELETED' && err.status === 403
    );
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] a request that passed the role check cannot write in another office once the person left or lost the role', async () => {
  const hq = await startHq(BASE_ENV);
  try {
    const owner = client(hq.base);
    const wsId = String((await owner.call('POST', '/auth/mock', { subject: 'owner' })).json.workspace.id);
    const admin = client(hq.base);
    const adminId = String((await admin.call('POST', '/auth/mock', { subject: 'admin' })).json.user.id);
    await hq.db.prepare('INSERT INTO hq_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(wsId, adminId, 'admin', new Date().toISOString());
    const agent = await createAgent(hq.db, wsId, { displayName: 'Scout' }, undefined, { auditActor: adminId });
    const approval = await createHqApproval(hq.db, { workspaceId: wsId, agentId: agent.id, title: 'Delete the old branch' });
    await hq.db
      .prepare("INSERT INTO hq_connector_credentials (id, workspace_id, provider, ciphertext, masked_prefix, created_at) VALUES ('con_old', ?, 'openai', 'x', 'sk-…', ?)")
      .run(wsId, new Date().toISOString());
    // What each route calls after its own check; the check itself has already passed.
    const writes = () => [
      createAgent(hq.db, wsId, { displayName: 'Late' }, undefined, { auditActor: adminId }),
      issueHqAgentToken(hq.db, wsId, agent.id, undefined, { auditActor: adminId }),
      setHqAgentCharacter(hq.db, wsId, agent.id, 'pulse', undefined, { auditActor: adminId }),
      setAgentAppearance(hq.db, wsId, agent.id, undefined, { auditActor: adminId }),
      decideHqApproval(hq.db, wsId, approval.id, { decision: 'approved', actor: adminId, auditActor: adminId }),
      deleteHqConnector(hq.db, wsId, 'con_old', { auditActor: adminId }),
    ];
    const refusedWith = async (code: string) => {
      for (const result of await Promise.allSettled(writes())) {
        assert.equal(result.status === 'rejected' ? result.reason.code : 'written', code);
      }
    };
    const trail = () => hq.db.prepare('SELECT COUNT(*) AS n FROM hq_audit_log WHERE workspace_id = ?').get(wsId);
    const before = await trail();
    await hq.db.prepare("UPDATE hq_members SET role = 'viewer' WHERE user_id = ? AND workspace_id = ?").run(adminId, wsId);
    await refusedWith('HQ_ROLE_REQUIRED');
    await deleteHqAccount(hq.db, adminId, BASE_ENV);
    await refusedWith('HQ_AUTH_REQUIRED');
    assert.deepEqual(await trail(), before);
    assert.equal((await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_connector_credentials').get()).n, 1);
    assert.equal((await hq.db.prepare('SELECT status FROM hq_approvals WHERE id = ?').get(approval.id)).status, 'pending');
    assert.equal((await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_agents WHERE workspace_id = ?').get(wsId)).n, 1);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] a page that shows one account cannot act for another one that signed in meanwhile', async () => {
  const hq = await startHq(BASE_ENV);
  try {
    const c = client(hq.base);
    const first = (await c.call('POST', '/auth/mock', { subject: 'first' })).json;
    const second = (await c.call('POST', '/auth/mock', { subject: 'second' })).json;
    const wsId = String(second.workspace.id);
    await hq.db
      .prepare("INSERT INTO hq_connector_credentials (id, workspace_id, provider, ciphertext, masked_prefix, created_at) VALUES ('con_1', ?, 'openai', 'x', 'sk-…', ?)")
      .run(wsId, new Date().toISOString());
    const remove = (account: string) => c.call('DELETE', `/workspaces/${wsId}/connectors/con_1`, undefined, { 'x-hq-account': account });
    // Another account's name and no name at all are refused alike.
    for (const refused of [await remove(first.user.id), await c.call('DELETE', `/workspaces/${wsId}/connectors/con_1`)]) {
      assert.deepEqual([refused.status, refused.json.error], [409, 'HQ_ACCOUNT_CHANGED']);
    }
    assert.equal((await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_connector_credentials').get()).n, 1);
    assert.equal((await remove(second.user.id)).status, 200);
  } finally {
    await hq.close();
  }
});

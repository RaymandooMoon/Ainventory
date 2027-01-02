// [UPM-HQ-01] Account screen: counts, export and deletion touch the signed-in member's own data only (test accounts, temp DB)
import { rateLimitHqWrites } from '../../server/hq/hqHttp.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { HQ_TABLES } from '../../server/hq/hqSchema.js';
import { createHqApproval, decideHqApproval } from '../../server/hq/hqApprovals.js';
import { setHqAgentStatus } from '../../server/hq/hqAgentStatus.js';
import { HQ_TEST_ENV, hqClient, startHqServer } from './hqTestHarness.ts';
import type { Json } from './hqTestHarness.ts';

type Hq = Awaited<ReturnType<typeof startHqServer>>;

/** One member with two AIs, one key, one piece of work and one provider key. */
async function member(hq: Hq, subject: string) {
  const call = hqClient(hq.base);
  const login = (await call('POST', '/auth/mock', { subject, email: `${subject}@example.com` })).json;
  const ws = login.workspace.id as string;
  const agents: Json[] = [];
  for (const displayName of [`${subject}-one`, `${subject}-two`]) {
    agents.push((await call('POST', `/workspaces/${ws}/agents`, { displayName, toolKind: 'cursor' })).json.agent);
  }
  const token = (await call('POST', `/workspaces/${ws}/agents/${agents[0].id}/token`, {})).json.token as string;
  await setHqAgentStatus(hq.db, { agentId: agents[0].id, workspaceId: ws }, { status: 'working', note: `${subject} work` });
  return { call, ws, userId: login.user.id as string, token };
}

/** Every hq_ row of the database as text, by table. */
async function dump(hq: Hq) {
  const out: Record<string, string[]> = {};
  for (const table of HQ_TABLES) out[table] = (await hq.db.prepare(`SELECT * FROM ${table}`).all()).map((row: Json) => JSON.stringify(row));
  return out;
}

const DELETE = { confirm: 'DELETE' };

test('[UPM-HQ-01] deletion removes exactly the counted account and leaves every other row as it was', async () => {
  const hq = await startHqServer();
  try {
    const leaver = await member(hq, 'leaver');
    const stayer = await member(hq, 'stayer');
    const summary = await leaver.call('GET', '/account/summary');
    assert.equal(summary.headers.get('cache-control'), 'no-store');
    assert.equal(summary.json.user.email, 'leaver@example.com');
    assert.deepEqual(summary.json.counts, { workspaces: 1, agents: 2, workLog: 1, keys: 1, connectors: 0, otherWorkspaces: 0 });
    assert.equal(summary.json.freshSignIn, true);

    // A body that names somebody else changes nothing about whose account goes.
    const before = await dump(hq);
    const gone = await leaver.call('DELETE', '/account', { ...DELETE, accountId: leaver.userId, userId: stayer.userId, workspaceId: stayer.ws });
    assert.deepEqual(gone.json, { ok: true, deletedWorkspaces: 1 });
    const after = await dump(hq);
    const isLeavers = (row: string) => row.includes(leaver.ws) || row.includes(leaver.userId);
    for (const table of HQ_TABLES) {
      assert.deepEqual(after[table].filter(isLeavers), [], `${table} keeps nothing of the deleted member`);
      const added = after[table].filter((row) => !before[table].includes(row));
      if (table === 'hq_audit_log') {
        assert.equal(added.length, 1);
        assert.match(added[0], /account\.deleted/);
        assert.doesNotMatch(added[0], /leaver|example\.com/);
      } else assert.deepEqual(added, [], table);
      assert.deepEqual(before[table].filter((row) => !isLeavers(row)).filter((row) => !after[table].includes(row)), [], `${table} loses nothing else`);
    }
    const counters = await hq.db.prepare('SELECT bucket_key FROM rate_limit_buckets').all();
    assert.equal(counters.some((c: Json) => String(c.bucket_key).includes(leaver.userId)), false);
    assert.equal((await leaver.call('GET', '/account/summary')).status, 401);
    assert.equal((await stayer.call('GET', '/account/summary')).json.counts.agents, 2);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] deletion needs the confirmation, a session and a sign-in of the last ten minutes', async () => {
  const hq = await startHqServer();
  try {
    const m = await member(hq, 'careful');
    const usersLeft = async () => Number((await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_users').get()).n);
    assert.equal((await hqClient(hq.base)('DELETE', '/account', DELETE)).status, 401);
    for (const confirm of [undefined, 'delete', true]) {
      assert.equal((await m.call('DELETE', '/account', { accountId: m.userId, confirm })).json.error, 'HQ_CONFIRM_REQUIRED');
    }
    const signedIn = async (minutesAgo: number) =>
      hq.db.prepare('UPDATE hq_sessions SET created_at = ?').run(new Date(Date.now() - minutesAgo * 60_000).toISOString());
    for (const minutes of [11, 60 * 24, -5]) {
      await signedIn(minutes);
      assert.equal((await m.call('GET', '/account/summary')).json.freshSignIn, false);
      const refused = await m.call('DELETE', '/account', { ...DELETE, accountId: m.userId });
      assert.equal(refused.status, 403);
      assert.equal(refused.json.error, 'HQ_FRESH_SIGNIN_REQUIRED');
    }
    assert.equal(await usersLeft(), 1);
    await signedIn(9);
    assert.equal((await m.call('DELETE', '/account', { ...DELETE, accountId: m.userId })).status, 200);
    assert.equal(await usersLeft(), 0);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] a screen left open for one account never deletes or exports another that signed in meanwhile', async () => {
  const hq = await startHqServer();
  try {
    const shown = await member(hq, 'shown');
    const current = await member(hq, 'current');
    const before = await dump(hq);
    for (const accountId of [shown.userId, undefined, '', [current.userId, 'x'], { id: current.userId }]) {
      const refused = await current.call('DELETE', '/account', { ...DELETE, accountId });
      assert.equal(refused.status, 409);
      assert.equal(refused.json.error, 'HQ_ACCOUNT_CHANGED');
    }
    const exported = await current.call('GET', `/account/export?account=${shown.userId}`);
    assert.equal(exported.status, 409);
    assert.equal(exported.headers.get('content-disposition'), null);
    assert.equal((await current.call('GET', `/account/export?account=${current.userId}`)).status, 200);
    assert.deepEqual(await dump(hq), before);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] deletion and its record are one step, and two requests leave one record', async () => {
  const hq = await startHqServer();
  try {
    const m = await member(hq, 'atomic');
    const before = await dump(hq);
    // The record cannot be written: the whole deletion is taken back and the member still has the account.
    await hq.db.exec("CREATE TRIGGER no_proof BEFORE INSERT ON hq_audit_log WHEN NEW.action = 'account.deleted' BEGIN SELECT RAISE(ABORT, 'no proof'); END");
    assert.equal((await m.call('DELETE', '/account', { ...DELETE, accountId: m.userId })).status, 500);
    assert.deepEqual(await dump(hq), before);
    await hq.db.exec('DROP TRIGGER no_proof');
    const answers = await Promise.all([1, 2].map(() => m.call('DELETE', '/account', { ...DELETE, accountId: m.userId })));
    assert.deepEqual(answers.map((a) => a.status).sort(), [200, 401]);
    const proofs = (await dump(hq)).hq_audit_log.filter((row) => row.includes('account.deleted'));
    assert.equal(proofs.length, 1);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] a write that passed its sign-in check before the deletion leaves no counter with the old id', async () => {
  const hq = await startHqServer();
  try {
    const m = await member(hq, 'late');
    assert.equal((await m.call('DELETE', '/account', { ...DELETE, accountId: m.userId })).status, 200);
    // The late request: its session was read before the deletion, its counter comes after.
    let status = 0;
    const res = { status(code: number) { status = code; return this; }, json() { return this; }, set() { return this; } };
    let passed = false;
    await rateLimitHqWrites(hq.db)({ method: 'POST', hqUser: { id: m.userId } } as never, res as never, () => { passed = true; });
    assert.equal(status, 401);
    assert.equal(passed, false);
    assert.deepEqual(await hq.db.prepare('SELECT bucket_key FROM rate_limit_buckets WHERE bucket_key LIKE ?').all(`%${m.userId}%`), []);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] the export holds the member’s own data, names no other person and carries no full key', async () => {
  const hq = await startHqServer();
  try {
    const mine = await member(hq, 'mine');
    const other = await member(hq, 'other');
    const now = new Date().toISOString();
    // Invitations do not exist yet; write the rows they would make, in both directions.
    const join = hq.db.prepare('INSERT INTO hq_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)');
    await join.run(mine.ws, other.userId, 'viewer', now);
    await join.run(other.ws, mine.userId, 'viewer', now);
    await hq.db.prepare('INSERT INTO hq_audit_log (id, workspace_id, actor, action, meta_json, at) VALUES (?, ?, ?, ?, ?, ?)').run('aud_other', mine.ws, other.userId, 'agent.viewed', '{}', now);

    const res = await mine.call('GET', '/account/export');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const text = JSON.stringify(res.json);
    for (const secret of [other.userId, other.ws, 'other@example.com', 'other work', other.token, mine.token]) assert.equal(text.includes(secret), false, secret);
    assert.doesNotMatch(text, /token_hash|ciphertext/);
    assert.equal(res.json.workspaces.length, 1);
    assert.deepEqual(res.json.workspaces[0].members.map((m: Json) => m.user_id).sort(), ['other-member', mine.userId].sort());
    assert.ok(text.includes('mine work'));
    assert.equal((await mine.call('GET', '/account/summary')).json.counts.otherWorkspaces, 1);

    // Leaving takes the membership in the other office, not the office.
    assert.equal((await mine.call('DELETE', '/account', { ...DELETE, accountId: mine.userId })).status, 200);
    assert.equal((await other.call('GET', '/account/summary')).json.counts.workspaces, 1);
    assert.deepEqual((await hq.db.prepare('SELECT user_id FROM hq_members').all()).map((r: Json) => r.user_id), [other.userId]);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] the export holds what the member did in another office, and nothing of that office or its people', async () => {
  const hq = await startHqServer();
  try {
    const mine = await member(hq, 'mine');
    const other = await member(hq, 'other');
    const third = await member(hq, 'third');
    await hq.db.prepare('UPDATE hq_workspaces SET name = ? WHERE id = ?').run('Shared office', other.ws);
    for (const [who, role] of [[mine, 'admin'], [third, 'admin']] as const) {
      await hq.db.prepare('INSERT INTO hq_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(other.ws, who.userId, role, '2026-12-01T00:00:00.000Z');
    }
    const agentId = (await other.call('GET', `/workspaces/${other.ws}/agents`)).json.agents[0].id as string;
    const ask = (title: string) => createHqApproval(hq.db, { workspaceId: other.ws, agentId, title, detail: 'office detail' });
    const decide = async (who: typeof mine, title: string, decision: string, note: string) =>
      decideHqApproval(hq.db, other.ws, (await ask(title)).id, { decision, note, actor: who.userId, auditActor: who.userId });
    await decide(mine, 'office title one', 'approved', 'my own note');
    await decide(third, 'office title two', 'rejected', 'note of the third');
    await ask('office title three');

    const data = (await mine.call('GET', '/account/export')).json;
    assert.equal(data.user.providerUserId, (await hq.db.prepare('SELECT provider_subject FROM hq_users WHERE id = ?').get(mine.userId)).provider_subject);
    assert.match(data.sharedOfficesNote, /left out/);
    assert.equal(data.sharedOffices.length, 1);
    const [office] = data.sharedOffices;
    assert.deepEqual([office.name, office.role, office.joined_at], ['Shared office', 'admin', '2026-12-01T00:00:00.000Z']);
    assert.deepEqual(office.approvals.map((a: Json) => [a.status, a.decision_note]), [['approved', 'my own note']]);
    assert.deepEqual(office.audit.map((a: Json) => a.action), ['approval.approved']);
    for (const row of [...office.approvals.map((a: Json) => a.decided_at), ...office.audit.map((a: Json) => a.at)]) assert.ok(Date.parse(row));
    const text = JSON.stringify(data);
    for (const hidden of [other.ws, other.userId, third.userId, agentId, 'office title', 'office detail', 'note of the third', 'other work', 'other-one']) {
      assert.equal(text.includes(hidden), false, hidden);
    }
    // The owner's own file is as before: the office is theirs, not a shared one.
    assert.deepEqual((await other.call('GET', '/account/export')).json.sharedOffices, []);
  } finally {
    await hq.close();
  }
});

test('[UPM-HQ-01] signing in again for a deletion works only with the same account and never makes a new one', async () => {
  let githubId = 1;
  const fakeFetch = async (url: string) => {
    const body = url.includes('access_token') ? { access_token: 'gh-test-access' } : url.endsWith('/user') ? { id: githubId, login: `u${githubId}`, created_at: '2018-05-01T00:00:00Z' } : [];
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
  const cookieOf = (res: Response, name: string) => new RegExp(`${name}=([^;]*)`).exec(String(res.headers.get('set-cookie')))?.[1] || '';
  let whileAway: () => Promise<unknown> = async () => undefined;
  const signIn = async (session: string, query = '', back = 'code=c') => {
    const start = await fetch(`${hq.base}/auth/github/start${query}`, { redirect: 'manual', headers: { cookie: `hq_session=${session}` } });
    const state = new URL(String(start.headers.get('location'))).searchParams.get('state');
    await whileAway();
    const res = await fetch(`${hq.base}/auth/github/callback?${back}&state=${state}`, { redirect: 'manual', headers: { cookie: `hq_oauth=${cookieOf(start, 'hq_oauth')}; hq_session=${session}` } });
    return { to: res.headers.get('location'), session: cookieOf(res, 'hq_session') };
  };
  try {
    const first = await signIn('');
    assert.equal(first.to, '/hq/');
    const sessions = async () => Number((await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_sessions').get()).n);
    githubId = 2;
    assert.deepEqual(await signIn(first.session, '?next=delete'), { to: '/hq/?view=account&do=delete&auth_error=other_account', session: '' });
    assert.equal(Number((await hq.db.prepare('SELECT COUNT(*) AS n FROM hq_users').get()).n), 1);
    assert.equal(await sessions(), 1);
    assert.equal((await signIn(first.session, '?next=delete', 'error=access_denied')).to, '/hq/?view=account&do=delete&auth_error=cancelled');
    githubId = 1;
    const again = await signIn(first.session, '?next=delete');
    assert.equal(again.to, '/hq/?view=account&do=delete');
    assert.notEqual(again.session, '');
    // Without a session the address is an ordinary sign-in, and only the known value counts.
    assert.equal((await signIn('', '?next=delete')).to, '/hq/');
    assert.equal((await signIn(first.session, '?next=https://example.com')).to, '/hq/');
    // A sign-in left waiting in another tab while the account was deleted does not bring it back; the next one is a new start.
    const count = async (table: string) => Number((await hq.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).n);
    whileAway = () => hq.db.prepare('DELETE FROM hq_users').run();
    assert.deepEqual(await signIn(first.session), { to: '/hq/', session: '' });
    assert.equal(await count('hq_users'), 0);
    whileAway = async () => undefined;
    assert.notEqual((await signIn(first.session)).session, '');
    assert.equal(await count('hq_users'), 1);
  } finally {
    await hq.close();
  }
});

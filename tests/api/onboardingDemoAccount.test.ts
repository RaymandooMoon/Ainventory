import { deletionBody } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-onboarding-demo-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-onboarding-demo.db');

const [{ default: express }, { createApiRouter }, dbMod, demoMod, profileRoutesMod, quotaMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/onboardingDemoAccount.js'),
  import('../../server/routes/authAccountProfileRoutes.js'),
  import('../../server/aiQuotaService.js'),
]);

type DemoUser = {
  id?: number;
  username?: string;
  role?: string;
  profileCompleted?: boolean;
  onboarding?: { status?: string; currentStep?: string };
};
type Stmt = { run: (...a: unknown[]) => Promise<unknown>; get: (...a: unknown[]) => Promise<unknown> };
const db = (dbMod as unknown as { default: { prepare: (sql: string) => Stmt } }).default;

const VISITOR_RE = /^onboarding_demo_v_[a-f0-9]{16}$/;
const HOUR = 60 * 60 * 1000;
const purgeDeps = {
  unlinkUploadIfUnreferenced: async () => {},
  sanitizeOwnerPrefix: (s: string) => String(s),
  rateBuckets: new Map(),
  sanitizeSafeSlug: (s: string) => String(s || ''),
};

type UserRow = { id: number; username: string; default_closet: string; onboarding_status: string; created_at: string };
async function userByName(username: string) {
  return (await db.prepare('SELECT * FROM users WHERE username = ?').get(username)) as UserRow | undefined;
}

async function backdate(username: string, hoursAgo: number) {
  await db
    .prepare('UPDATE users SET created_at = ? WHERE username = ?')
    .run(new Date(Date.now() - hoursAgo * HOUR).toISOString(), username);
}

async function insertMember(username: string, authProvider: string, hoursAgo: number) {
  await db
    .prepare(
      `INSERT INTO users (username, email, password_hash, display_name, role, auth_provider, default_closet, closet_name, created_at)
       VALUES (?, ?, 'x', ?, 'member', ?, ?, ?, ?)`
    )
    .run(
      username,
      `${username}@example.test`,
      username,
      authProvider,
      `closet_${username}`,
      username,
      new Date(Date.now() - hoursAgo * HOUR).toISOString()
    );
}

describe('onboarding demo: one temporary account per visitor (POST /api/auth/onboarding-demo)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;

  const enterDemo = async () => {
    const res = await fetch(`${baseUrl}/api/auth/onboarding-demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(res.status, 200);
    return (await res.json()) as { token: string; user: DemoUser };
  };
  const me = (token: string) => fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  const quota = async (token: string) => {
    const res = await fetch(`${baseUrl}/api/auth/quota`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200);
    return (await res.json()) as { tier?: string; vton?: { limit?: number; used?: number; period?: string } };
  };

  before(async () => {
    const app = express();
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(server?.address() as AddressInfo).port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    const mod = dbMod as { closeAndFlushDatabase?: () => void };
    mod.closeAndFlushDatabase?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('gives each press its own member account whose onboarding starts unfinished at step 1', async () => {
    const a = await enterDemo();
    const b = await enterDemo();
    assert.ok(a.token.length > 10);
    assert.match(String(a.user.username), VISITOR_RE);
    assert.match(String(b.user.username), VISITOR_RE);
    assert.notEqual(a.user.username, b.user.username);
    for (const { user } of [a, b]) {
      assert.equal(user.role, 'member');
      assert.equal(user.profileCompleted, false);
      assert.equal(user.onboarding?.status, 'in_progress');
      assert.equal(user.onboarding?.currentStep, 'photo_capture');
    }
    const rowA = await userByName(String(a.user.username));
    const rowB = await userByName(String(b.user.username));
    assert.notEqual(rowA?.default_closet, rowB?.default_closet, 'each visitor has a closet of their own');
  });

  it('does not reset or sign out an earlier visitor when a second visitor starts', async () => {
    const first = await enterDemo();
    const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${first.token}` };
    const doneRes = await fetch(`${baseUrl}/api/auth/onboarding/complete`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        steps: { photo_capture: 'manual', identity_body: true, closet_seed: 'empty', first_tryon: true },
      }),
    });
    assert.equal(doneRes.status, 200);
    const row = await userByName(String(first.user.username));
    await db
      .prepare("INSERT INTO garments (name, category, subcategory, color_name, color_hex, closet_owner, image_url) VALUES ('demo tee', 'top', 'tshirt', 'white', '#FFFFFF', ?, '/seed/x.webp')")
      .run(row?.default_closet);

    const second = await enterDemo();
    assert.equal(second.user.onboarding?.currentStep, 'photo_capture');

    assert.equal((await me(first.token)).status, 200, 'the first visitor is still signed in');
    const kept = await userByName(String(first.user.username));
    assert.equal(kept?.onboarding_status, 'completed', "the first visitor's progress is kept");
    const left = (await db
      .prepare('SELECT COUNT(*) AS n FROM garments WHERE closet_owner = ?')
      .get(row?.default_closet)) as { n: number };
    assert.equal(Number(left.n), 1, "the first visitor's closet is kept");
  });

  it('counts AI usage of every demo account against one shared pool with the demo allowance', async () => {
    const a = await enterDemo();
    const b = await enterDemo();
    const before = await quota(b.token);
    assert.equal(before.vton?.limit, 20);
    assert.equal(before.vton?.period, 'daily');

    const rowA = await userByName(String(a.user.username));
    const subject = demoMod.resolveQuotaUserIdForUser(rowA, rowA?.id);
    assert.equal(subject, demoMod.ONBOARDING_DEMO_QUOTA_POOL);
    const consumed = await quotaMod.checkAndConsumeAiQuota(db, {
      userId: subject,
      role: 'member',
      subscriptionTier: demoMod.resolveQuotaTierForUser(rowA, 'free'),
      feature: 'vton_synthesize',
      units: 1,
    });
    assert.equal(consumed.allowed, true);

    const afterB = await quota(b.token);
    assert.equal(Number(afterB.vton?.used), Number(before.vton?.used) + 1, "A's fitting counts against B too");

    await insertMember('pool_check_member', 'local', 0);
    const member = await userByName('pool_check_member');
    assert.equal(demoMod.resolveQuotaUserIdForUser(member, member?.id), member?.id, 'real members keep their own quota');
    assert.equal(demoMod.resolveQuotaTierForUser(member, 'free'), 'free');
  });

  it('cleanup deletes only temporary demo accounts older than 24 hours', async () => {
    const expired = await enterDemo();
    const fresh = await enterDemo();
    const expiredName = String(expired.user.username);
    const expiredRow = await userByName(expiredName);
    await db
      .prepare("INSERT INTO garments (name, category, subcategory, color_name, color_hex, closet_owner, image_url) VALUES ('old tee', 'top', 'tshirt', 'white', '#FFFFFF', ?, '/seed/y.webp')")
      .run(expiredRow?.default_closet);
    await backdate(expiredName, 25);
    await backdate(String(fresh.user.username), 23);

    // The shared account and real members, all made long ago, must never be touched.
    await demoMod.ensureFreshOnboardingDemoAccount();
    await backdate(demoMod.ONBOARDING_DEMO_USERNAME, 24 * 30);
    await insertMember('old_real_member', 'local', 24 * 365);
    await insertMember('old_google_member', 'google', 24 * 365);
    // Look-alike names that are not temporary demo accounts.
    await insertMember('onboarding_demo_v_0123456789abcdef', 'local', 24 * 365);
    await insertMember('onboarding_demo_v_notavisitor', 'onboarding_demo', 24 * 365);

    const deleted = await profileRoutesMod.purgeExpiredOnboardingDemoVisitors(purgeDeps);
    assert.equal(deleted, 1);

    assert.equal(await userByName(expiredName), undefined, 'the expired visitor is deleted');
    const garments = (await db
      .prepare('SELECT COUNT(*) AS n FROM garments WHERE closet_owner = ?')
      .get(expiredRow?.default_closet)) as { n: number };
    assert.equal(Number(garments.n), 0, "the expired visitor's closet is emptied");
    assert.equal((await me(expired.token)).status, 401, 'the expired visitor session no longer works');

    assert.ok(await userByName(String(fresh.user.username)), 'a visitor under 24 hours is kept');
    assert.equal((await me(fresh.token)).status, 200);
    assert.ok(await userByName(demoMod.ONBOARDING_DEMO_USERNAME), 'the shared demo account is kept');
    assert.ok(await userByName('old_real_member'), 'real members are kept');
    assert.ok(await userByName('old_google_member'), 'real members are kept');
    assert.ok(await userByName('onboarding_demo_v_0123456789abcdef'), 'a real member with a look-alike name is kept');
    assert.ok(await userByName('onboarding_demo_v_notavisitor'), 'a name without the random suffix is kept');

    // Running it again finds nothing more.
    assert.equal(await profileRoutesMod.purgeExpiredOnboardingDemoVisitors(purgeDeps), 0);
  });

  it('sweeps expired visitors when the next visitor starts', async () => {
    const old = await enterDemo();
    await backdate(String(old.user.username), 48);
    await enterDemo();
    assert.equal(await userByName(String(old.user.username)), undefined);
  });

  it("deleting a visitor's account removes only that account", async () => {
    const a = await enterDemo();
    const b = await enterDemo();
    const res = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.token}` },
      body: JSON.stringify(await deletionBody(baseUrl, a.token)),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { purged?: boolean; demoReset?: boolean };
    assert.equal(body.purged, true);
    assert.notEqual(body.demoReset, true);
    assert.equal(await userByName(String(a.user.username)), undefined);
    assert.equal((await me(a.token)).status, 401);
    assert.equal((await me(b.token)).status, 200, 'the other visitor stays signed in');
  });

  it('the server sweep removes expired visitors without any new demo login', async () => {
    const apiMod = await import('../../server/api.js');
    const idle = await enterDemo();
    await backdate(String(idle.user.username), 30);
    const removed = await apiMod.sweepExpiredOnboardingDemoVisitors();
    assert.ok(removed >= 1);
    assert.equal(await userByName(String(idle.user.username)), undefined);
  });

  it('never sweeps a visitor account that has a linked sign-in', async () => {
    const linked = await enterDemo();
    const row = await userByName(String(linked.user.username));
    await db
      .prepare("INSERT INTO user_identities (user_id, provider, provider_sub, provider_email, email_verified) VALUES (?, 'google', ?, ?, 1)")
      .run(row?.id, `sub-${row?.id}`, `linked-${row?.id}@example.test`);
    await backdate(String(linked.user.username), 72);
    await profileRoutesMod.purgeExpiredOnboardingDemoVisitors(purgeDeps);
    assert.ok(await userByName(String(linked.user.username)));
  });

  it('shares closet-chat credits through the shared demo account and refuses payments', async () => {
    const a = await enterDemo();
    const b = await enterDemo();
    const rowA = await userByName(String(a.user.username));
    const rowB = await userByName(String(b.user.username));
    const creditA = await demoMod.resolveCreditUserIdForUser(rowA);
    const creditB = await demoMod.resolveCreditUserIdForUser(rowB);
    const shared = await userByName(demoMod.ONBOARDING_DEMO_USERNAME);
    assert.ok(shared, 'the shared demo row exists to hold the credits');
    assert.equal(creditA, Number(shared?.id));
    assert.equal(creditB, Number(shared?.id));
    const member = await userByName('old_real_member');
    assert.equal(await demoMod.resolveCreditUserIdForUser(member), Number(member?.id));

    // Formatted session users carry authProvider instead of auth_provider.
    assert.equal(demoMod.isOnboardingDemoAccount({ username: a.user.username, authProvider: 'onboarding_demo' }), true);
    assert.equal(demoMod.isOnboardingDemoAccount({ username: 'onboarding_demo_v_0123456789abcdef', authProvider: 'local' }), false);

    const pay = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.token}` },
      body: JSON.stringify({ planKey: 'pro_monthly' }),
    });
    assert.equal(pay.status, 403);
  });

  it('keeps password login locked for the demo accounts', async () => {
    const { user } = await enterDemo();
    for (const username of [demoMod.ONBOARDING_DEMO_USERNAME, String(user.username)]) {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'anything-at-all' }),
      });
      assert.equal(res.status, 401, username);
    }
  });
});

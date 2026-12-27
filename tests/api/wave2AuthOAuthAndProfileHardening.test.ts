// UPM-AUTH-02 UPM-STATS-04 UPM-ACCT-04 UPM-OPS-02 — Wave 2 API security & extraction regression tests
import { deletionBody } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave2-sec-api-'));
const isolatedDbPath = path.join(tmpDir, 'wave2-sec.db');
const isolatedOutboxDir = path.join(tmpDir, 'outbox');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.ALLOW_MOCK_APPLE_AUTH = 'true';
process.env.GOOGLE_CLIENT_ID = 'test-google-client-w2.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'test-google-secret-w2';
process.env.OAUTH_STATE_SECRET = 'wave2-test-oauth-state-secret-32chars';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

interface MemberCtx {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

describe('API: Wave 2 Hardening (M-01, H-07, H-08, M-11, M-14, L-04)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  let mockGoogleSub = 'w2_google_link_sub_01';
  let mockGoogleEmail = 'w2_google_link@gmail.com';

  async function registerMember(email: string, displayName: string): Promise<MemberCtx> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    const otpBody = (await otpRes.json()) as { devOtpCode?: string };
    const code = String(otpBody.devOtpCode || '');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'Password123!',
        displayName,
        gender: 'male',
      }),
    });
    assert.equal(regRes.status, 201);
    const body = (await regRes.json()) as {
      token: string;
      user: { id: number; email: string; defaultCloset: string };
    };
    return {
      id: body.user.id,
      token: body.token,
      email: body.user.email,
      defaultCloset: body.user.defaultCloset,
    };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use(
      '/api',
      createApiRouter({
        outboxDir: isolatedOutboxDir,
        exchangeGoogleAuthCode: async () => ({
          idToken: 'mock.google.idtoken',
          accessToken: 'mock_access_token',
        }),
        verifyGoogleIdToken: async (_idToken: string, expectedClientId: string, opts?: { expectedNonce?: string }) => ({
          sub: mockGoogleSub,
          email: mockGoogleEmail,
          email_verified: true,
          name: 'Wave2 Google Linker',
          aud: expectedClientId,
          iss: 'https://accounts.google.com',
          nonce: opts?.expectedNonce,
          exp: Math.floor(Date.now() / 1000) + 3600,
        }),
        fetchGooglePeopleProfile: async () => ({ gender: null, age: null, ageGroup: null }),
      })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin' }),
    });
    assert.equal(loginRes.status, 200);
    adminToken = String(((await loginRes.json()) as { token?: string }).token || '');
  });

  after(async () => {
    delete process.env.CBT_INVITE_GATE_ENABLED;
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof dbMod.closeAndFlushDatabase === 'function') {
      dbMod.closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks guest and other-user X-Profile-Key: user:N IDOR on /api/profile/config (M-01)', async () => {
    const memberA = await registerMember('m01_member_a@example.com', 'MemberA');
    const memberB = await registerMember('m01_member_b@example.com', 'MemberB');

    // Member A sets handedness = right
    const setA = await fetch(`${baseUrl}/api/profile/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberA.token}`,
      },
      body: JSON.stringify({ handedness: 'right' }),
    });
    assert.equal(setA.status, 200);

    // Unauthenticated guest tries to overwrite user:<A.id> to left
    const guestAttack = await fetch(`${baseUrl}/api/profile/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Profile-Key': `user:${memberA.id}`,
      },
      body: JSON.stringify({ handedness: 'left' }),
    });
    assert.equal(guestAttack.status, 200);

    // Member B also tries to overwrite A via X-Profile-Key header
    const memberBAttack = await fetch(`${baseUrl}/api/profile/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberB.token}`,
        'X-Profile-Key': `user:${memberA.id}`,
      },
      body: JSON.stringify({ handedness: 'left' }),
    });
    assert.equal(memberBAttack.status, 200);

    // Member A's handedness MUST remain 'right'
    const readA = await fetch(`${baseUrl}/api/profile/config`, {
      headers: { Authorization: `Bearer ${memberA.token}` },
    });
    assert.equal(readA.status, 200);
    const bodyA = (await readA.json()) as { config?: { handedness?: string } };
    assert.equal(bodyA.config?.handedness, 'right');
  });

  it('enforces CBT invite gate on new Apple sign-ups while letting existing Apple users sign in (H-07)', async () => {
    process.env.CBT_INVITE_GATE_ENABLED = 'true';
    try {
      // 1. New Apple sub without invite code -> 403 CBT_INVITE_REQUIRED
      const blockedRes = await fetch(`${baseUrl}/api/auth/apple`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appleSub: 'apple_cbt_sub_001',
          email: 'apple_cbt_001@example.com',
          fullName: 'Apple Gate Tester',
        }),
      });
      assert.equal(blockedRes.status, 403);
      const blockedBody = (await blockedRes.json()) as { code?: string };
      assert.equal(blockedBody.code, 'CBT_INVITE_REQUIRED');

      const notCreated = await dbMod.default
        .prepare("SELECT id FROM users WHERE apple_sub = 'apple_cbt_sub_001'")
        .get();
      assert.equal(notCreated, undefined);

      // 2. Create 1-use CBT invite code and sign up -> 200, used_count = 1
      const createInvite = await fetch(`${baseUrl}/api/admin/cbt/invites`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ code: 'APPLE-ONE-USE', maxUses: 1 }),
      });
      assert.equal(createInvite.status, 201);

      const okRes = await fetch(`${baseUrl}/api/auth/apple`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appleSub: 'apple_cbt_sub_001',
          email: 'apple_cbt_001@example.com',
          fullName: 'Apple Gate Tester',
          inviteCode: 'APPLE-ONE-USE',
        }),
      });
      assert.equal(okRes.status, 200);

      // 3. Reusing exhausted 1-use invite code for a different Apple sub -> 403 CBT_INVITE_EXHAUSTED
      const exhaustedRes = await fetch(`${baseUrl}/api/auth/apple`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appleSub: 'apple_cbt_sub_002',
          email: 'apple_cbt_002@example.com',
          inviteCode: 'APPLE-ONE-USE',
        }),
      });
      assert.equal(exhaustedRes.status, 403);
      const exhaustedBody = (await exhaustedRes.json()) as { code?: string };
      assert.equal(exhaustedBody.code, 'CBT_INVITE_EXHAUSTED');

      // 4. Existing Apple user re-login without invite code -> 200
      const reloginRes = await fetch(`${baseUrl}/api/auth/apple`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appleSub: 'apple_cbt_sub_001',
          email: 'apple_cbt_001@example.com',
        }),
      });
      assert.equal(reloginRes.status, 200);
    } finally {
      delete process.env.CBT_INVITE_GATE_ENABLED;
    }
  });

  it('rejects Google link callback when originating session was logged out or switched to another user (H-08)', async () => {
    const memberA = await registerMember('h08_member_a@example.com', 'LinkOwnerA');
    const memberB = await registerMember('h08_member_b@example.com', 'OtherUserB');

    // Helper to initiate /auth/google/start?mode=link and extract state + cookie
    const startLink = async (token: string) => {
      const startRes = await fetch(`${baseUrl}/api/auth/google/start?mode=link&returnTo=/app`, {
        headers: { Authorization: `Bearer ${token}` },
        redirect: 'manual',
      });
      assert.equal(startRes.status, 302);
      const location = String(startRes.headers.get('location') || '');
      const state = new URL(location).searchParams.get('state') || '';
      const setCookies = startRes.headers.getSetCookie?.() || [String(startRes.headers.get('set-cookie') || '')];
      const oauthCookie = setCookies
        .map((c) => c.split(';')[0])
        .find((c) => c.startsWith('ainv_google_oauth=')) || '';
      assert.ok(state && oauthCookie);
      return { state, oauthCookie };
    };

    // Case 1: Start link, then logout originating session -> callback MUST fail with link_session_invalid
    const flow1 = await startLink(memberA.token);
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberA.token}` },
    });
    assert.equal(logoutRes.status, 200);

    const cbAfterLogout = await fetch(
      `${baseUrl}/api/auth/google/callback?code=fake_code&state=${encodeURIComponent(flow1.state)}`,
      {
        headers: { Cookie: flow1.oauthCookie },
        redirect: 'manual',
      }
    );
    assert.equal(cbAfterLogout.status, 302);
    assert.match(String(cbAfterLogout.headers.get('location') || ''), /auth_error=link_session_invalid/);

    const linkedAfterLogout = await dbMod.default
      .prepare("SELECT * FROM user_identities WHERE user_id = ? AND provider = 'google'")
      .get(memberA.id);
    assert.equal(linkedAfterLogout, undefined);

    // Re-login A for Case 2 & Case 3
    const reloginA = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: memberA.email, password: 'Password123!' }),
    });
    const freshTokenA = String(((await reloginA.json()) as { token?: string }).token || '');

    // Case 2: Start link as A, but callback carries B's active session cookie -> link_session_invalid
    const flow2 = await startLink(freshTokenA);
    const cbWrongUser = await fetch(
      `${baseUrl}/api/auth/google/callback?code=fake_code&state=${encodeURIComponent(flow2.state)}`,
      {
        headers: { Cookie: `${flow2.oauthCookie}; ainventory_token=${memberB.token}` },
        redirect: 'manual',
      }
    );
    assert.equal(cbWrongUser.status, 302);
    assert.match(String(cbWrongUser.headers.get('location') || ''), /auth_error=link_session_invalid/);

    // Case 3: Active original session + state-cookie-only callback -> google_linked (preserves existing contract)
    const flow3 = await startLink(freshTokenA);
    const cbValid = await fetch(
      `${baseUrl}/api/auth/google/callback?code=fake_code&state=${encodeURIComponent(flow3.state)}`,
      {
        headers: { Cookie: flow3.oauthCookie },
        redirect: 'manual',
      }
    );
    assert.equal(cbValid.status, 302);
    assert.match(String(cbValid.headers.get('location') || ''), /auth_result=google_linked/);
  });

  it('blocks site_demo economy mutations and filters foreign garment IDs from laundry basket (M-11)', async () => {
    const demoRes = await fetch(`${baseUrl}/api/auth/site-demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embed: true }),
    });
    assert.equal(demoRes.status, 200);
    const demoToken = String(((await demoRes.json()) as { token?: string }).token || '');

    const demoEcoPut = await fetch(`${baseUrl}/api/user/economy`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${demoToken}` },
      body: JSON.stringify({ points: 999999 }),
    });
    assert.equal(demoEcoPut.status, 403);

    const memberA = await registerMember('m11_a@example.com', 'LaundryA');
    const memberB = await registerMember('m11_b@example.com', 'LaundryB');
    const ownIns = await dbMod.default
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
         VALUES (?, 'My Shirt', 'top', 'shirt', '화이트', '#FFFFFF', '/seed/st-01-black-oversized-bomber.webp', 'active')`
      )
      .run(memberA.defaultCloset);
    const foreignIns = await dbMod.default
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
         VALUES (?, 'Foreign Coat', 'outer', 'coat', '블랙', '#111111', '/seed/st-01-black-oversized-bomber.webp', 'active')`
      )
      .run(memberB.defaultCloset);
    const ownId = Number(ownIns.lastInsertRowid);
    const foreignId = Number(foreignIns.lastInsertRowid);

    const putBasket = await fetch(`${baseUrl}/api/laundry-basket`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${memberA.token}` },
      body: JSON.stringify({
        closet: memberA.defaultCloset,
        garmentIds: [ownId, foreignId],
        lastWashedByGarmentId: {
          [String(ownId)]: '2026-12-01',
          [String(foreignId)]: '2026-12-02',
        },
      }),
    });
    assert.equal(putBasket.status, 200);
    const basketBody = (await putBasket.json()) as {
      basket: { garmentIds: number[]; lastWashedByGarmentId: Record<string, string> };
    };
    assert.deepEqual(basketBody.basket.garmentIds, [ownId]);
    assert.equal(basketBody.basket.lastWashedByGarmentId[String(foreignId)], undefined);
  });

  it('purges economy, laundry basket, push subscriptions, and notification prefs on account deletion (M-14)', async () => {
    const member = await registerMember('m14_purge@example.com', 'PurgeMe');

    await fetch(`${baseUrl}/api/user/economy`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` },
      body: JSON.stringify({ points: 350 }),
    });
    await fetch(`${baseUrl}/api/laundry-basket`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` },
      body: JSON.stringify({ closet: member.defaultCloset, garmentIds: [501] }),
    });
    await dbMod.default
      .prepare(
        `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, platform)
         VALUES (?, 'https://push.example/m14', 'p256', 'auth', 'web')`
      )
      .run(member.id);
    await dbMod.default
      .prepare(
        `INSERT INTO notification_prefs (user_id, daily_weather_enabled, sleeper_weekly_enabled)
         VALUES (?, 1, 1)`
      )
      .run(member.id);

    const delRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` },
      body: JSON.stringify(await deletionBody(baseUrl, member.token)),
    });
    assert.equal(delRes.status, 200);

    const [eco, laundry, push, prefs] = await Promise.all([
      dbMod.default.prepare('SELECT user_id FROM user_economy_state WHERE user_id = ?').get(member.id),
      dbMod.default.prepare('SELECT garment_id FROM laundry_basket_items WHERE closet_owner = ?').get(member.defaultCloset),
      dbMod.default.prepare('SELECT id FROM push_subscriptions WHERE user_id = ?').get(member.id),
      dbMod.default.prepare('SELECT user_id FROM notification_prefs WHERE user_id = ?').get(member.id),
    ]);
    assert.equal(eco, undefined);
    assert.equal(laundry, undefined);
    assert.equal(push, undefined);
    assert.equal(prefs, undefined);
  });

  it('computes full newsletter counts beyond LIMIT 500 and blocks manual admin resubscribe (L-04, NL1)', async () => {
    const fixedConsent = '2025-01-15 09:30:00';
    await dbMod.default.transaction(async () => {
      for (let i = 0; i < 505; i += 1) {
        const status = i % 10 === 0 ? 'pending' : i % 15 === 0 ? 'unsubscribed' : 'subscribed';
        await dbMod.default
          .prepare(
            `INSERT INTO newsletter_subscribers (email, lang, source, status, consent_at)
             VALUES (?, 'ko', 'seed', ?, ?)`
          )
          .run(`nl_l04_${i}@example.com`, status, fixedConsent);
      }
    });

    const listRes = await fetch(`${baseUrl}/api/admin/newsletter/subscribers`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      total: number;
      activeCount: number;
      pendingCount: number;
      unsubscribedCount: number;
      subscribers: Array<{ id: number; email: string; consent_at: string }>;
    };
    assert.equal(listBody.subscribers.length, 500);
    assert.ok(listBody.total >= 505, `Expected full total >= 505, got ${listBody.total}`);
    assert.equal(
      listBody.activeCount + listBody.pendingCount + listBody.unsubscribedCount,
      listBody.total
    );

    const target = listBody.subscribers.find((s) => s.email.startsWith('nl_l04_'))!;
    assert.ok(target);
    assert.equal(target.consent_at, fixedConsent);

    const unsubRes = await fetch(`${baseUrl}/api/admin/newsletter/subscribers/${target.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'unsubscribed' }),
    });
    assert.equal(unsubRes.status, 200);

    const resubRes = await fetch(`${baseUrl}/api/admin/newsletter/subscribers/${target.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'subscribed' }),
    });
    assert.equal(resubRes.status, 409);
    const resubBody = (await resubRes.json()) as { code?: string };
    assert.equal(resubBody.code, 'NEWSLETTER_CONFIRMATION_REQUIRED');
    const rowAfter = (await dbMod.default
      .prepare('SELECT status, consent_at FROM newsletter_subscribers WHERE id = ?')
      .get(target.id)) as { status: string; consent_at: string };
    assert.equal(rowAfter.status, 'unsubscribed');
    assert.equal(rowAfter.consent_at, fixedConsent);
  });

  it('fails closed with 503 RBAC_UNAVAILABLE on proxy guard DB failure (H-06)', async () => {
    const demoRes = await fetch(`${baseUrl}/api/auth/site-demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embed: true }),
    });
    assert.equal(demoRes.status, 200);
    const demoToken = String(((await demoRes.json()) as { token?: string }).token || '');

    const origPrepare = dbMod.default.prepare.bind(dbMod.default);
    const origError = console.error;
    console.error = () => {};
    dbMod.default.prepare = (sql: string) => {
      if (/FROM\s+role_permissions/i.test(sql)) {
        return {
          all: async () => {
            throw new Error('simulated RBAC DB failure');
          },
          get: async () => {
            throw new Error('simulated RBAC DB failure');
          },
          run: async () => {
            throw new Error('simulated RBAC DB failure');
          },
        };
      }
      return origPrepare(sql);
    };
    try {
      const proxyRes = await fetch(`${baseUrl}/api/maps/autocomplete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${demoToken}`,
        },
        body: JSON.stringify({ input: '서울역' }),
      });
      assert.equal(proxyRes.status, 503);
      const body = (await proxyRes.json()) as { code?: string };
      assert.equal(body.code, 'RBAC_UNAVAILABLE');
    } finally {
      dbMod.default.prepare = origPrepare;
      console.error = origError;
    }
  });
});

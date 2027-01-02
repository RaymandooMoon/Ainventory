import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave4-test-'));
const isolatedDbPath = path.join(tmpDir, 'wave4.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.CBT_BATCH_API_TOKEN = 'wave4-test-batch-token-secret';

const [
  { default: express },
  { createApiRouter, resetAppleJwksCacheForTest, verifyAppleIdentityToken },
  dbMod,
  rateLimitMod,
  storageMod,
  reminderMod,
  pushMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/rateLimitStore.js'),
  import('../../server/storageAdapter.js'),
  import('../../scripts/send-daily-reminders.mjs'),
  import('../../server/pushNotificationService.js'),
]);

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

function signTestAppleJwt(
  privateKey: crypto.KeyObject,
  kid: string,
  payload: Record<string, unknown>
): string {
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })).toString(
    'base64url'
  );
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .sign('RSA-SHA256', Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'), privateKey)
    .toString('base64url');
  return `${headerB64}.${payloadB64}.${sig}`;
}

describe('Wave 4 Push Notifications, Apple JWKS Rotation, Distributed Scale Guards & Storage Prefix', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let member: TestUser | null = null;

  async function registerUser(email: string, displayName: string): Promise<TestUser> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.code || '');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'Password123!',
        displayName,
        gender: 'female',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      token: string;
      user: { id: number; email: string; defaultCloset: string };
    };
    return {
      id: regBody.user.id,
      token: regBody.token,
      email: regBody.user.email,
      defaultCloset: regBody.user.defaultCloset,
    };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
    member = await registerUser('wave4.member@example.com', 'Wave4 Member');
  });

  after(async () => {
    await new Promise<void>((resolve) => {
      if (server) server.close(() => resolve());
      else resolve();
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('reports the morning alert as live only with the schedule on and both push keys set', () => {
    const keys = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'] as const;
    const saved = keys.map((k) => process.env[k]);
    try {
      for (const k of keys) delete process.env[k];
      assert.equal(pushMod.isDailyWeatherPushLive({ PUSH_SCHEDULE_ENABLED: 'true' }), false);
      for (const k of keys) process.env[k] = 'placeholder';
      assert.equal(pushMod.isDailyWeatherPushLive({ PUSH_SCHEDULE_ENABLED: 'true' }), true);
      for (const value of [undefined, '', 'false', '1']) {
        assert.equal(pushMod.isDailyWeatherPushLive({ PUSH_SCHEDULE_ENABLED: value }), false);
      }
    } finally {
      keys.forEach((k, n) => (saved[n] === undefined ? delete process.env[k] : (process.env[k] = saved[n])));
    }
  });

  it('persists user notification prefs, push subscriptions, and exposes batch dispatch candidates', async () => {
    assert.ok(member);

    // 1) Initial defaults
    const getRes = await fetch(`${baseUrl}/api/notifications/prefs`, {
      headers: { Authorization: `Bearer ${member.token}` },
    });
    assert.equal(getRes.status, 200);
    const getBody = (await getRes.json()) as {
      ok: boolean;
      prefs: {
        dailyWeatherEnabled: boolean;
        sleeperWeeklyEnabled: boolean;
        subscriptionCount: number;
      };
    };
    assert.equal(getBody.ok, true);
    assert.equal(getBody.prefs.dailyWeatherEnabled, false);
    assert.equal(getBody.prefs.sleeperWeeklyEnabled, false);

    // 2) Enable daily weather & weekly sleeper preferences
    const putRes = await fetch(`${baseUrl}/api/notifications/prefs`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({
        dailyWeatherEnabled: true,
        dailyWeatherHourKst: 7,
        sleeperWeeklyEnabled: true,
      }),
    });
    assert.equal(putRes.status, 200);
    const putBody = (await putRes.json()) as {
      ok: boolean;
      prefs: { dailyWeatherEnabled: boolean; sleeperWeeklyEnabled: boolean };
    };
    assert.equal(putBody.prefs.dailyWeatherEnabled, true);
    assert.equal(putBody.prefs.sleeperWeeklyEnabled, true);

    // 3) Reject unsafe non-HTTPS endpoint
    const badSubRes = await fetch(`${baseUrl}/api/notifications/push/subscribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({ endpoint: 'http://insecure.example/push' }),
    });
    assert.equal(badSubRes.status, 400);

    // 4) Register valid Web Push endpoint
    const subEndpoint = 'https://fcm.googleapis.com/fcm/send/wave4-test-endpoint-001';
    const subRes = await fetch(`${baseUrl}/api/notifications/push/subscribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({
        endpoint: subEndpoint,
        keys: { p256dh: 'test-p256dh-key', auth: 'test-auth-secret' },
        platform: 'web',
      }),
    });
    assert.equal(subRes.status, 201);
    const subBody = (await subRes.json()) as {
      ok: boolean;
      prefs: { subscriptionCount: number };
    };
    assert.equal(subBody.ok, true);
    assert.equal(subBody.prefs.subscriptionCount, 1);

    // 5) Candidates routes reject anonymous caller; retired route always returns 410 to authorized callers
    const unauthCand = await fetch(`${baseUrl}/api/admin/notifications/candidates?kind=daily_weather`);
    assert.equal(unauthCand.status, 401);
    const unauthAudienceCand = await fetch(
      `${baseUrl}/api/admin/notifications/audience-candidates?kind=daily_weather&audience=owner`
    );
    assert.equal(unauthAudienceCand.status, 401);
    for (const qs of ['?kind=daily_weather', '?kind=daily_weather&audience=owner', '?kind=daily_weather&audience=all']) {
      const legacyRes = await fetch(`${baseUrl}/api/admin/notifications/candidates${qs}`, {
        headers: { Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}` },
      });
      assert.equal(legacyRes.status, 410);
      const legacyBody = (await legacyRes.json()) as Record<string, unknown>;
      assert.equal(legacyBody.code, 'USE_AUDIENCE_ROUTE');
      assert.equal('candidates' in legacyBody, false);
    }

    // 6) Candidates route succeeds with CBT_BATCH_API_TOKEN and integrates with reminder script dry-run
    const prevScheduleEnv = process.env.PUSH_SCHEDULE_ENABLED;
    process.env.PUSH_SCHEDULE_ENABLED = 'true';
    try {
      const batchResult = await reminderMod.runDailyReminderBatch({
        dryRun: true,
        kind: 'daily_weather',
        audience: 'all',
        apiBaseUrl: baseUrl,
        batchApiToken: 'wave4-test-batch-token-secret',
      });
      assert.equal(batchResult.ok, true);
      assert.equal(batchResult.skipped, false);
      assert.equal(batchResult.candidates, 1);
      assert.equal(batchResult.dispatched, 0);
      assert.equal(batchResult.previews?.[0]?.userId, member.id);
    } finally {
      if (prevScheduleEnv === undefined) delete process.env.PUSH_SCHEDULE_ENABLED;
      else process.env.PUSH_SCHEDULE_ENABLED = prevScheduleEnv;
    }

    // 7) Delete subscription cleanly
    const delRes = await fetch(`${baseUrl}/api/notifications/push/subscribe`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({ endpoint: subEndpoint }),
    });
    assert.equal(delRes.status, 200);
    const delBody = (await delRes.json()) as { ok: boolean; prefs: { subscriptionCount: number } };
    assert.equal(delBody.prefs.subscriptionCount, 0);
  });

  it('auto-refreshes Apple JWKS cache once when an unknown rotated kid arrives', async () => {
    resetAppleJwksCacheForTest();
    const pairA = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pairB = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwkA = { ...(pairA.publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'apple-kid-a' };
    const jwkB = { ...(pairB.publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'apple-kid-b' };

    let fetchCount = 0;
    const mockFetch = async () => {
      fetchCount += 1;
      const keys = fetchCount === 1 ? [jwkA] : [jwkA, jwkB];
      return new Response(JSON.stringify({ keys }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const exp = Math.floor(Date.now() / 1000) + 600;
    const tokenA = signTestAppleJwt(pairA.privateKey, 'apple-kid-a', {
      iss: 'https://appleid.apple.com',
      aud: 'com.ainventory.web',
      sub: 'apple-sub-a',
      email: 'a@privaterelay.appleid.com',
      exp,
    });
    const claimsA = await verifyAppleIdentityToken(tokenA, 'com.ainventory.web', {
      fetchImpl: mockFetch,
      ignoreEnvPem: true,
    });
    assert.equal(claimsA.sub, 'apple-sub-a');
    assert.equal(fetchCount, 1);

    // Rotated key B is not in cache yet -> should trigger exactly 1 automatic refresh & verify!
    const tokenB = signTestAppleJwt(pairB.privateKey, 'apple-kid-b', {
      iss: 'https://appleid.apple.com',
      aud: 'com.ainventory.web',
      sub: 'apple-sub-b',
      email: 'b@privaterelay.appleid.com',
      exp,
    });
    const claimsB = await verifyAppleIdentityToken(tokenB, 'com.ainventory.web', {
      fetchImpl: mockFetch,
      ignoreEnvPem: true,
    });
    assert.equal(claimsB.sub, 'apple-sub-b');
    assert.equal(fetchCount, 2);
  });

  it('enforces DB-backed distributed rate limiting and TTL locks across workers', async () => {
    const db = dbMod.default;
    const baseMs = 1_750_000_000_000;
    const key = `wave4-rl-${Date.now()}`;

    const r1 = await rateLimitMod.consumeDistributedRateLimit(db, key, {
      maxCount: 2,
      windowMs: 10_000,
      nowMs: baseMs,
    });
    const r2 = await rateLimitMod.consumeDistributedRateLimit(db, key, {
      maxCount: 2,
      windowMs: 10_000,
      nowMs: baseMs + 1000,
    });
    const r3 = await rateLimitMod.consumeDistributedRateLimit(db, key, {
      maxCount: 2,
      windowMs: 10_000,
      nowMs: baseMs + 2000,
    });
    assert.equal(r1.allowed, true);
    assert.equal(r2.allowed, true);
    assert.equal(r3.allowed, false);
    assert.ok(r3.retryAfterSec >= 1);

    // Window expiry resets counter cleanly
    const r4 = await rateLimitMod.consumeDistributedRateLimit(db, key, {
      maxCount: 2,
      windowMs: 10_000,
      nowMs: baseMs + 11_000,
    });
    assert.equal(r4.allowed, true);
    assert.equal(r4.count, 1);

    // Distributed TTL lock mutual exclusion
    const lockKey = `vton-lock-${Date.now()}`;
    const l1 = await rateLimitMod.acquireDistributedLock(db, lockKey, {
      ownerId: 'instance-a',
      ttlMs: 5_000,
      nowMs: baseMs,
    });
    const l2 = await rateLimitMod.acquireDistributedLock(db, lockKey, {
      ownerId: 'instance-b',
      ttlMs: 5_000,
      nowMs: baseMs + 1_000,
    });
    assert.equal(l1.acquired, true);
    assert.equal(l2.acquired, false);

    // After release, instance-b can acquire immediately
    await rateLimitMod.releaseDistributedLock(db, lockKey, 'instance-a');
    const l3 = await rateLimitMod.acquireDistributedLock(db, lockKey, {
      ownerId: 'instance-b',
      ttlMs: 5_000,
      nowMs: baseMs + 1_500,
    });
    assert.equal(l3.acquired, true);
  });

  it('records Wave 1-4 schema_migrations versions and scopes VTON cache keys by owner prefix', async () => {
    const db = dbMod.default;
    const rows = (await db
      .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
      .all()) as Array<{ version: string }>;
    const versions = rows.map((r) => r.version);
    assert.ok(versions.includes('20261201_001_wave1_indexes'));
    assert.ok(versions.includes('20261201_002_wave2_growth_sync'));
    assert.ok(versions.includes('20261201_003_wave3_vton_billing'));
    assert.ok(versions.includes('20261201_004_wave4_push_scale'));

    const localDir = fs.mkdtempSync(path.join(tmpDir, 'vton-prefix-'));
    const adapter = storageMod.createStorageAdapter({ vtonCacheDir: localDir });
    const scopedKey = adapter.buildOwnerVtonCacheKey('user_42', 'look_front_abc.webp');
    assert.equal(scopedKey, 'user_42/look_front_abc.webp');

    await adapter.putVtonCache(scopedKey, Buffer.from('user42-img'), 'image/webp');
    await adapter.putVtonCache('user_99/look_front_xyz.webp', Buffer.from('user99-img'), 'image/webp');

    const deletedCount = await adapter.deleteVtonCacheByOwnerPrefix('user_42');
    assert.equal(deletedCount, 1);
    assert.equal(await adapter.getVtonCache(scopedKey), null);
    assert.equal(
      (await adapter.getVtonCache('user_99/look_front_xyz.webp'))?.toString('utf8'),
      'user99-img'
    );
  });

  it('omits weekly recipients when their closet is empty or unreadable and keeps daily weather', async () => {
    const db = {
      exec() {},
      prepare(sql: string) {
        return {
          all(closet?: string) {
            if (!sql.includes('FROM garments')) {
              return ['empty', 'error', 'ready'].map((default_closet, user_id) => ({ default_closet, user_id }));
            }
            if (closet === 'error') throw new Error('lookup failed');
            return closet === 'ready' ? [{ name: 'Coat', created_at: '2025-01-01' }] : [];
          },
          get() {
            return undefined;
          },
        };
      },
    };
    const weekly = await pushMod.listDispatchCandidates(db, { kind: 'sleeper_weekly', nowMs: Date.UTC(2026, 0, 1) });
    assert.deepEqual(weekly.map((c: { defaultCloset: string }) => c.defaultCloset), ['ready']);
    const daily = await pushMod.listDispatchCandidates(db, { kind: 'daily_weather' });
    assert.equal(daily.length, 3);
    assert.ok(daily.every((c: { sleeperGarmentName: string | null }) => c.sleeperGarmentName === null));
  });

  it('excludes never-worn garments registered under 30 days ago and applies the Seoul date cutoff', async () => {
    const db = dbMod.default;
    // 2026-12-25T16:00:00Z is 2026-12-26 01:00:00 in Asia/Seoul (Seoul cutoff: 2026-11-26, UTC cutoff: 2026-11-25)
    const nowMs = Date.parse('2026-12-25T16:00:00Z');

    const enableSleeper = async (user: TestUser, endpoint: string) => {
      const prefRes = await fetch(`${baseUrl}/api/notifications/prefs`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ dailyWeatherEnabled: false, sleeperWeeklyEnabled: true }),
      });
      assert.equal(prefRes.status, 200);
      const subRes = await fetch(`${baseUrl}/api/notifications/push/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({
          endpoint,
          keys: { p256dh: 'test-p256dh-sleeper', auth: 'test-auth-sleeper' },
          platform: 'web',
        }),
      });
      assert.equal(subRes.status, 201);
    };

    const insertGarment = async (
      closetOwner: string,
      name: string,
      lastWornDate: string | null,
      createdAt: string
    ) => {
      await db
        .prepare(
          `INSERT INTO garments (
            closet_owner, name, category, subcategory, color_name, color_hex,
            seasons, min_temp, max_temp, wear_count, last_worn_date, status, image_url, created_at
          ) VALUES (?, ?, 'outer', 'coat', 'Black', '#111111', '["winter"]', -5, 10, 0, ?, 'active', '/seed/coat.webp', ?)`
        )
        .run(closetOwner, name, lastWornDate, createdAt);
    };

    const unwornUser = await registerUser('wave4.sleeper.unworn@example.com', 'Sleeper Unworn');
    await enableSleeper(unwornUser, 'https://fcm.googleapis.com/fcm/send/wave4-sleeper-unworn');

    // Registered 10 days ago and never worn -> must NOT trigger notice
    await insertGarment(unwornUser.defaultCloset, 'Recent Unworn Knit', null, '2026-12-16 01:00:00');
    // Registered at 2026-11-26 16:00:00 UTC = 2026-11-27 01:00:00 KST (29 Seoul days ago) -> must NOT trigger
    await insertGarment(unwornUser.defaultCloset, 'Seoul 29d Unworn Coat', null, '2026-11-26 16:00:00');

    const before30 = await pushMod.listDispatchCandidates(db, { kind: 'sleeper_weekly', nowMs });
    assert.equal(before30.some((c: { userId: number }) => c.userId === unwornUser.id), false);

    // Registered at 2026-11-25 18:00:00 UTC = 2026-11-26 03:00:00 KST (30 Seoul days ago) -> MUST trigger
    await insertGarment(unwornUser.defaultCloset, 'Seoul 30d Unworn Coat', null, '2026-11-25 18:00:00');
    const at30 = await pushMod.listDispatchCandidates(db, { kind: 'sleeper_weekly', nowMs });
    assert.equal(
      at30.find((c: { userId: number; sleeperGarmentName: string | null }) => c.userId === unwornUser.id)
        ?.sleeperGarmentName,
      'Seoul 30d Unworn Coat'
    );

    // Seoul vs UTC boundary on last_worn_date: 2026-11-26 is 30 days ago in Seoul (29 days in UTC)
    const boundaryUser = await registerUser('wave4.sleeper.seoul@example.com', 'Sleeper Seoul');
    await enableSleeper(boundaryUser, 'https://fcm.googleapis.com/fcm/send/wave4-sleeper-seoul');
    await insertGarment(boundaryUser.defaultCloset, 'Seoul Cutoff Coat', '2026-11-26', '2026-10-01 00:00:00');

    const boundaryCands = await pushMod.listDispatchCandidates(db, { kind: 'sleeper_weekly', nowMs });
    assert.equal(
      boundaryCands.find((c: { userId: number; sleeperGarmentName: string | null }) => c.userId === boundaryUser.id)
        ?.sleeperGarmentName,
      'Seoul Cutoff Coat'
    );
  });

  it('scopes owner audience to the single verified recipient header and keeps the address out of summaries', async () => {
    const db = dbMod.default;
    const enableDaily = async (user: TestUser, endpoints: string[]) => {
      const prefRes = await fetch(`${baseUrl}/api/notifications/prefs`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ dailyWeatherEnabled: true, sleeperWeeklyEnabled: false }),
      });
      assert.equal(prefRes.status, 200);
      for (const endpoint of endpoints) {
        const subRes = await fetch(`${baseUrl}/api/notifications/push/subscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
          body: JSON.stringify({
            endpoint,
            keys: { p256dh: 'test-owner-p256dh', auth: 'test-owner-auth' },
            platform: 'web',
          }),
        });
        assert.equal(subRes.status, 201);
      }
    };

    const ownerEmail = 'wave4.owner.target@example.com';
    const ownerHeaderValue = '  WAVE4.OWNER.TARGET@EXAMPLE.COM  ';
    const unverifiedEmail = 'wave4.unverified@example.com';
    const googleOnlyEmail = 'wave4.google.only@example.com';

    const ownerUser = await registerUser(ownerEmail, 'OwnerSecretName');
    const otherMember = await registerUser('wave4.other.member@example.com', 'OtherMemberSecretName');
    const adminUser = await registerUser('wave4.admin.member@example.com', 'AdminSecretName');
    const unverifiedUser = await registerUser(unverifiedEmail, 'UnverifiedSecretName');
    const googleOnlyUser = await registerUser(googleOnlyEmail, 'GoogleOnlySecretName');

    await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(adminUser.id);
    await db.prepare('UPDATE users SET verified_at = NULL WHERE id = ?').run(unverifiedUser.id);
    await db.prepare('UPDATE users SET verified_at = NULL WHERE id = ?').run(googleOnlyUser.id);
    await db
      .prepare(
        `INSERT INTO user_identities (user_id, provider, provider_sub, provider_email, email_verified)
         VALUES (?, 'google', 'google-sub-wave4-owner-only', ?, 1)`
      )
      .run(googleOnlyUser.id, googleOnlyEmail);

    const ownerEndpoints = [
      'https://fcm.googleapis.com/fcm/send/wave4-owner-phone-a',
      'https://fcm.googleapis.com/fcm/send/wave4-owner-phone-b',
    ];
    await enableDaily(ownerUser, ownerEndpoints);
    await enableDaily(otherMember, ['https://fcm.googleapis.com/fcm/send/wave4-other-endpoint']);
    await enableDaily(adminUser, ['https://fcm.googleapis.com/fcm/send/wave4-admin-endpoint']);
    await enableDaily(unverifiedUser, ['https://fcm.googleapis.com/fcm/send/wave4-unverified-endpoint']);
    await enableDaily(googleOnlyUser, ['https://fcm.googleapis.com/fcm/send/wave4-google-only-endpoint']);

    for (const badQs of ['?kind=daily_weather', '?kind=daily_weather&audience=', '?kind=daily_weather&audience=invalid']) {
      const badRes = await fetch(`${baseUrl}/api/admin/notifications/audience-candidates${badQs}`, {
        headers: { Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}` },
      });
      assert.equal(badRes.status, 400);
    }

    for (const badHeaders of [
      {},
      { 'X-Push-Test-Recipient': '   ' },
      { 'X-Push-Test-Recipient': 'not-an-email' },
    ] as Array<Record<string, string>>) {
      const missingHeaderRes = await fetch(
        `${baseUrl}/api/admin/notifications/audience-candidates?kind=daily_weather&audience=owner`,
        {
          headers: {
            Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}`,
            ...badHeaders,
          },
        }
      );
      assert.equal(missingHeaderRes.status, 400);
      const missingHeaderBody = (await missingHeaderRes.json()) as Record<string, unknown>;
      assert.equal(missingHeaderBody.code, 'TEST_RECIPIENT_REQUIRED');
      assert.equal('candidates' in missingHeaderBody, false);
    }

    const ownerRouteRes = await fetch(
      `${baseUrl}/api/admin/notifications/audience-candidates?kind=daily_weather&audience=owner`,
      {
        headers: {
          Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}`,
          'X-Push-Test-Recipient': ownerHeaderValue,
        },
      }
    );
    assert.equal(ownerRouteRes.status, 200);
    const ownerRouteBody = (await ownerRouteRes.json()) as Record<string, unknown> & {
      audience: string;
      recipientMatched: boolean;
      candidates: Array<{ userId: number; endpoint: string }>;
    };
    assert.equal(ownerRouteBody.audience, 'owner');
    assert.equal(ownerRouteBody.recipientMatched, true);
    assert.equal('adminCount' in ownerRouteBody, false);
    assert.equal(ownerRouteBody.candidates.length, 2);
    assert.ok(ownerRouteBody.candidates.every((c) => c.userId === ownerUser.id));

    const googleRouteRes = await fetch(
      `${baseUrl}/api/admin/notifications/audience-candidates?kind=daily_weather&audience=owner`,
      {
        headers: {
          Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}`,
          'X-Push-Test-Recipient': googleOnlyEmail,
        },
      }
    );
    assert.equal(googleRouteRes.status, 200);
    const googleRouteBody = (await googleRouteRes.json()) as {
      recipientMatched: boolean;
      candidates: Array<{ userId: number }>;
    };
    assert.equal(googleRouteBody.recipientMatched, true);
    assert.deepEqual(googleRouteBody.candidates.map((c) => c.userId), [googleOnlyUser.id]);

    const unverifiedRouteRes = await fetch(
      `${baseUrl}/api/admin/notifications/audience-candidates?kind=daily_weather&audience=owner`,
      {
        headers: {
          Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}`,
          'X-Push-Test-Recipient': unverifiedEmail,
        },
      }
    );
    assert.equal(unverifiedRouteRes.status, 200);
    const unverifiedRouteBody = (await unverifiedRouteRes.json()) as {
      audience: string;
      recipientMatched: boolean;
      candidates: Array<{ userId: number }>;
    };
    assert.equal(unverifiedRouteBody.audience, 'owner');
    assert.equal(unverifiedRouteBody.recipientMatched, false);
    assert.deepEqual(unverifiedRouteBody.candidates, []);

    const duplicateMatch = await pushMod.resolveUniqueVerifiedRecipientId(
      {
        prepare() {
          return {
            all() {
              return [{ id: 1 }, { id: 2 }];
            },
          };
        },
      },
      ownerEmail
    );
    assert.deepEqual(duplicateMatch, { matched: false, userId: null });

    for (const badBroadcastHeaders of [
      {},
      { 'X-Push-Broadcast': 'true' },
      { 'X-Push-Broadcast': 'ENABLED' },
    ] as Array<Record<string, string>>) {
      const blockedAllRes = await fetch(
        `${baseUrl}/api/admin/notifications/audience-candidates?kind=daily_weather&audience=all`,
        {
          headers: {
            Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}`,
            ...badBroadcastHeaders,
          },
        }
      );
      assert.equal(blockedAllRes.status, 403);
      const blockedAllBody = (await blockedAllRes.json()) as Record<string, unknown>;
      assert.equal(blockedAllBody.code, 'BROADCAST_NOT_ENABLED');
      assert.equal('candidates' in blockedAllBody, false);
    }

    const allRouteRes = await fetch(
      `${baseUrl}/api/admin/notifications/audience-candidates?kind=daily_weather&audience=all`,
      {
        headers: {
          Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}`,
          'X-Push-Broadcast': 'enabled',
        },
      }
    );
    assert.equal(allRouteRes.status, 200);
    const allRouteBody = (await allRouteRes.json()) as {
      audience: string;
      candidates: Array<{ userId: number }>;
    };
    assert.equal(allRouteBody.audience, 'all');
    assert.equal(allRouteBody.candidates.some((c) => c.userId === otherMember.id), true);
    assert.equal(allRouteBody.candidates.some((c) => c.userId === adminUser.id), true);

    assert.deepEqual(reminderMod.parseReminderArgs([]), {
      dryRun: false,
      kind: 'daily_weather',
      audience: 'owner',
    });
    assert.deepEqual(reminderMod.parseReminderArgs(['--audience', 'invalid', '--dry-run']), {
      dryRun: true,
      kind: 'daily_weather',
      audience: 'owner',
    });
    assert.deepEqual(reminderMod.parseReminderArgs(['--audience', 'all']), {
      dryRun: false,
      kind: 'daily_weather',
      audience: 'all',
    });
    assert.deepEqual(reminderMod.parseReminderArgs(['--audience', '--dry-run']), {
      dryRun: true,
      kind: 'daily_weather',
      audience: 'owner',
    });

    const sentEndpoints: string[] = [];
    let vapidCalls = 0;
    const mockWebPush = {
      setVapidDetails() {
        vapidCalls += 1;
      },
      async sendNotification(sub: { endpoint: string }) {
        sentEndpoints.push(sub.endpoint);
      },
    };

    // No secret: stops before making any HTTP request.
    let fetchCalls = 0;
    const prevRecipientEnv = process.env.PUSH_TEST_RECIPIENT_EMAIL;
    delete process.env.PUSH_TEST_RECIPIENT_EMAIL;
    try {
      for (const badSecret of ['', 'missing-at-sign']) {
        const missingSecretBatch = await reminderMod.runDailyReminderBatch({
          dryRun: false,
          kind: 'daily_weather',
          apiBaseUrl: 'https://push-test.invalid',
          batchApiToken: 'wave4-test-batch-token-secret',
          vapidPublicKey: 'test-vapid-public',
          vapidPrivateKey: 'test-vapid-private',
          testRecipientEmail: badSecret,
          webPushImpl: mockWebPush,
          skipWeatherFetch: true,
          fetchImpl: async () => {
            fetchCalls += 1;
            throw new Error('should not fetch');
          },
        });
        assert.equal(fetchCalls, 0);
        assert.equal(sentEndpoints.length, 0);
        assert.equal(vapidCalls, 0);
        assert.equal(missingSecretBatch.ok, false);
        assert.equal(missingSecretBatch.skipped, true);
        assert.equal(missingSecretBatch.skipReason, 'test_recipient_missing');
      }
    } finally {
      if (prevRecipientEnv !== undefined) {
        process.env.PUSH_TEST_RECIPIENT_EMAIL = prevRecipientEnv;
      }
    }

    // audience=all refuses to call the server unless PUSH_SCHEDULE_ENABLED is exactly 'true'.
    let broadcastFetchCalls = 0;
    const prevScheduleEnvAll = process.env.PUSH_SCHEDULE_ENABLED;
    try {
      for (const badFlag of [undefined, 'false', 'TRUE', '1', ' true ']) {
        if (badFlag === undefined) delete process.env.PUSH_SCHEDULE_ENABLED;
        else process.env.PUSH_SCHEDULE_ENABLED = badFlag;
        const disabledBroadcast = await reminderMod.runDailyReminderBatch({
          dryRun: false,
          kind: 'daily_weather',
          audience: 'all',
          apiBaseUrl: 'https://push-test.invalid',
          batchApiToken: 'wave4-test-batch-token-secret',
          vapidPublicKey: 'test-vapid-public',
          vapidPrivateKey: 'test-vapid-private',
          webPushImpl: mockWebPush,
          skipWeatherFetch: true,
          fetchImpl: async () => {
            broadcastFetchCalls += 1;
            throw new Error('should not fetch');
          },
        });
        assert.equal(broadcastFetchCalls, 0);
        assert.equal(sentEndpoints.length, 0);
        assert.equal(vapidCalls, 0);
        assert.equal(disabledBroadcast.ok, false);
        assert.equal(disabledBroadcast.skipped, true);
        assert.equal(disabledBroadcast.skipReason, 'broadcast_disabled');
        assert.equal(disabledBroadcast.candidates, 0);
        assert.equal(disabledBroadcast.receivers, 0);
        assert.equal(disabledBroadcast.dispatched, 0);
      }
    } finally {
      if (prevScheduleEnvAll === undefined) delete process.env.PUSH_SCHEDULE_ENABLED;
      else process.env.PUSH_SCHEDULE_ENABLED = prevScheduleEnvAll;
    }

    // Live owner run delivers strictly to the matched member; header only, never in URL, broadcast header, or output.
    let capturedOwnerUrl = '';
    let capturedOwnerHeader = '';
    let ownerSawBroadcastHeader = false;
    const prevScheduleEnvOwner = process.env.PUSH_SCHEDULE_ENABLED;
    process.env.PUSH_SCHEDULE_ENABLED = 'true';
    try {
      const ownerBatch = await reminderMod.runDailyReminderBatch({
        dryRun: false,
        kind: 'daily_weather',
        apiBaseUrl: baseUrl,
        batchApiToken: 'wave4-test-batch-token-secret',
        vapidPublicKey: 'test-vapid-public',
        vapidPrivateKey: 'test-vapid-private',
        testRecipientEmail: ownerHeaderValue,
        webPushImpl: mockWebPush,
        skipWeatherFetch: true,
        fetchImpl: async (url: string, init?: RequestInit) => {
          capturedOwnerUrl = url;
          const headers = new Headers(init?.headers);
          capturedOwnerHeader = headers.get('X-Push-Test-Recipient') || '';
          ownerSawBroadcastHeader = headers.has('X-Push-Broadcast');
          return fetch(url, init);
        },
      });
      assert.equal(capturedOwnerUrl.toLowerCase().includes(ownerEmail), false);
      assert.equal(capturedOwnerUrl.toLowerCase().includes(encodeURIComponent(ownerEmail)), false);
      assert.equal(capturedOwnerHeader, ownerEmail);
      assert.equal(ownerSawBroadcastHeader, false);
      assert.deepEqual(sentEndpoints.sort(), [...ownerEndpoints].sort());
      assert.equal(ownerBatch.ok, true);
      assert.equal(ownerBatch.audience, 'owner');
      assert.equal(ownerBatch.candidates, 2);
      assert.equal(ownerBatch.receivers, 1);
      assert.equal(ownerBatch.dispatched, 2);
      assert.equal(JSON.stringify(ownerBatch).toLowerCase().includes(ownerEmail), false);
      assert.equal(
        JSON.stringify(reminderMod.toPublicSummary(ownerBatch)).toLowerCase().includes(ownerEmail),
        false
      );
    } finally {
      if (prevScheduleEnvOwner === undefined) delete process.env.PUSH_SCHEDULE_ENABLED;
      else process.env.PUSH_SCHEDULE_ENABLED = prevScheduleEnvOwner;
    }

    // audience=all sends X-Push-Broadcast: enabled only after its env gate passes, and omits X-Push-Test-Recipient.
    let allSawHeader = false;
    let allBroadcastHeader = '';
    const prevScheduleEnvEnabled = process.env.PUSH_SCHEDULE_ENABLED;
    process.env.PUSH_SCHEDULE_ENABLED = 'true';
    try {
      await reminderMod.runDailyReminderBatch({
        dryRun: true,
        kind: 'daily_weather',
        audience: 'all',
        apiBaseUrl: baseUrl,
        batchApiToken: 'wave4-test-batch-token-secret',
        testRecipientEmail: ownerEmail,
        skipWeatherFetch: true,
        fetchImpl: async (url: string, init?: RequestInit) => {
          const headers = new Headers(init?.headers);
          allSawHeader = headers.has('X-Push-Test-Recipient');
          allBroadcastHeader = headers.get('X-Push-Broadcast') || '';
          return fetch(url, init);
        },
      });
    } finally {
      if (prevScheduleEnvEnabled === undefined) delete process.env.PUSH_SCHEDULE_ENABLED;
      else process.env.PUSH_SCHEDULE_ENABLED = prevScheduleEnvEnabled;
    }
    assert.equal(allSawHeader, false);
    assert.equal(allBroadcastHeader, 'enabled');

    // Unverified email is refused with test_recipient_not_found and sends nothing.
    const sentBeforeUnverified = sentEndpoints.length;
    const vapidBeforeUnverified = vapidCalls;
    const unverifiedBatch = await reminderMod.runDailyReminderBatch({
      dryRun: false,
      kind: 'daily_weather',
      audience: 'owner',
      apiBaseUrl: baseUrl,
      batchApiToken: 'wave4-test-batch-token-secret',
      vapidPublicKey: 'test-vapid-public',
      vapidPrivateKey: 'test-vapid-private',
      testRecipientEmail: unverifiedEmail,
      webPushImpl: mockWebPush,
      skipWeatherFetch: true,
    });
    assert.equal(sentEndpoints.length, sentBeforeUnverified);
    assert.equal(vapidCalls, vapidBeforeUnverified);
    assert.equal(unverifiedBatch.ok, false);
    assert.equal(unverifiedBatch.skipped, true);
    assert.equal(unverifiedBatch.skipReason, 'test_recipient_not_found');
    assert.equal(unverifiedBatch.candidates, 0);
    assert.equal(unverifiedBatch.receivers, 0);
    assert.equal(unverifiedBatch.dispatched, 0);
    assert.equal(JSON.stringify(unverifiedBatch).toLowerCase().includes(unverifiedEmail), false);
    assert.equal(
      JSON.stringify(reminderMod.toPublicSummary(unverifiedBatch)).toLowerCase().includes(unverifiedEmail),
      false
    );

    // Simulated bug where server reports recipientMatched === true yet returns two members.
    const sentBeforeTwo = sentEndpoints.length;
    const vapidBeforeTwo = vapidCalls;
    const twoMembersResult = await reminderMod.runDailyReminderBatch({
      dryRun: false,
      kind: 'daily_weather',
      audience: 'owner',
      apiBaseUrl: 'https://push-test.invalid',
      batchApiToken: 'wave4-test-batch-token-secret',
      vapidPublicKey: 'test-vapid-public',
      vapidPrivateKey: 'test-vapid-private',
      testRecipientEmail: ownerEmail,
      webPushImpl: mockWebPush,
      skipWeatherFetch: true,
      fetchImpl: async (url: string) => {
        assert.ok(url.includes('/api/admin/notifications/audience-candidates?'));
        return new Response(
          JSON.stringify({
            ok: true,
            kind: 'daily_weather',
            audience: 'owner',
            recipientMatched: true,
            candidates: [
              { userId: 101, endpoint: 'https://push.example/101', hasWebPushKeys: true, p256dh: 'p1', auth: 'a1' },
              { userId: 102, endpoint: 'https://push.example/102', hasWebPushKeys: true, p256dh: 'p2', auth: 'a2' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });
    assert.equal(sentEndpoints.length, sentBeforeTwo);
    assert.equal(vapidCalls, vapidBeforeTwo);
    assert.equal(twoMembersResult.ok, false);
    assert.equal(twoMembersResult.skipReason, 'owner_audience_has_more_than_one_member');
    assert.equal(twoMembersResult.receivers, 2);

    // Simulated old server that omits `audience` in its response (for owner, all, and mismatched audience).
    const prevScheduleEnvOldServer = process.env.PUSH_SCHEDULE_ENABLED;
    process.env.PUSH_SCHEDULE_ENABLED = 'true';
    try {
      for (const [requestedAudience, serverResponse] of [
        ['owner', { ok: true, kind: 'daily_weather', candidates: [{ userId: 201, endpoint: 'https://push.example/201', hasWebPushKeys: true, p256dh: 'p', auth: 'a' }] }],
        ['all', { ok: true, kind: 'daily_weather', candidates: [{ userId: 201, endpoint: 'https://push.example/201', hasWebPushKeys: true, p256dh: 'p', auth: 'a' }] }],
        ['owner', { ok: true, kind: 'daily_weather', audience: 'all', recipientMatched: true, candidates: [{ userId: 201, endpoint: 'https://push.example/201', hasWebPushKeys: true, p256dh: 'p', auth: 'a' }] }],
      ] as const) {
        let calledUrl = '';
        const sentBefore = sentEndpoints.length;
        const vapidBefore = vapidCalls;
        const unconfirmedResult = await reminderMod.runDailyReminderBatch({
          dryRun: false,
          kind: 'daily_weather',
          audience: requestedAudience,
          apiBaseUrl: 'https://push-test.invalid',
          batchApiToken: 'wave4-test-batch-token-secret',
          vapidPublicKey: 'test-vapid-public',
          vapidPrivateKey: 'test-vapid-private',
          testRecipientEmail: ownerEmail,
          webPushImpl: mockWebPush,
          skipWeatherFetch: true,
          fetchImpl: async (url: string) => {
            calledUrl = url;
            return new Response(JSON.stringify(serverResponse), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          },
        });
        assert.ok(calledUrl.includes('/api/admin/notifications/audience-candidates?'));
        assert.equal(sentEndpoints.length, sentBefore);
        assert.equal(vapidCalls, vapidBefore);
        assert.equal(unconfirmedResult.ok, false);
        assert.equal(unconfirmedResult.skipped, true);
        assert.equal(unconfirmedResult.skipReason, 'audience_not_confirmed');
        assert.equal(unconfirmedResult.candidates, 0);
        assert.equal(unconfirmedResult.receivers, 0);
        assert.equal(unconfirmedResult.dispatched, 0);
      }
    } finally {
      if (prevScheduleEnvOldServer === undefined) delete process.env.PUSH_SCHEDULE_ENABLED;
      else process.env.PUSH_SCHEDULE_ENABLED = prevScheduleEnvOldServer;
    }

    const summary = reminderMod.toPublicSummary({
      ...unverifiedBatch,
      recipientMatched: true,
      adminCount: 777777,
      testRecipientEmail: ownerEmail,
      email: ownerEmail,
      userId: 987654,
      displayName: 'PrivateMemberName',
      sleeperGarmentName: 'SecretCashmereCoat',
      endpoint: 'https://push.example/secret-endpoint',
      p256dh: 'secret-p256dh',
      auth: 'secret-auth',
      weatherText: '서울 5°C PrivateMemberName',
      previews: [
        {
          userId: 987654,
          platform: 'web',
          title: 'SecretCashmereCoat',
          body: `PrivateMemberName ${ownerEmail} https://push.example/secret-endpoint`,
        },
      ],
    });
    assert.deepEqual(Object.keys(summary).sort(), [
      'audience',
      'candidates',
      'dispatched',
      'dryRun',
      'failed',
      'kind',
      'ok',
      'pruned',
      'receivers',
      'skipReason',
      'skipped',
      'vapidConfigured',
    ]);
    assert.equal(summary.skipReason, 'test_recipient_not_found');
    assert.equal(reminderMod.toPublicSummary({ skipReason: 'broadcast_disabled' }).skipReason, 'broadcast_disabled');
    assert.equal(reminderMod.toPublicSummary({ skipReason: 'test_recipient_missing' }).skipReason, 'test_recipient_missing');
    assert.equal(reminderMod.toPublicSummary({ skipReason: 'audience_not_confirmed' }).skipReason, 'audience_not_confirmed');
    assert.equal(
      reminderMod.toPublicSummary({ skipReason: 'owner_audience_has_more_than_one_member' }).skipReason,
      'owner_audience_has_more_than_one_member'
    );
    assert.equal(reminderMod.toPublicSummary({ skipReason: 'owner_not_unique' }).skipReason, null);
    const serialized = JSON.stringify(summary);
    for (const forbidden of [
      'recipientMatched',
      'adminCount',
      '777777',
      '987654',
      ownerEmail,
      'PrivateMemberName',
      'SecretCashmereCoat',
      'https://push.example/secret-endpoint',
      'secret-p256dh',
      'secret-auth',
      '서울 5°C',
      'previews',
      'weatherText',
    ]) {
      assert.equal(serialized.includes(forbidden), false);
    }

    const sanitizedReason = reminderMod.toPublicSummary({
      skipReason: `${ownerEmail} https://push.example/secret-endpoint`,
    });
    assert.equal(sanitizedReason.skipReason, null);
  });
});

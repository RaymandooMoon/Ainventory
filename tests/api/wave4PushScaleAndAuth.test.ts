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

    // 5) Candidates route rejects anonymous caller
    const unauthCand = await fetch(`${baseUrl}/api/admin/notifications/candidates?kind=daily_weather`);
    assert.equal(unauthCand.status, 401);

    // 6) Candidates route succeeds with CBT_BATCH_API_TOKEN and integrates with reminder script dry-run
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

  it('scopes owner audience to a single admin and strips sensitive fields from public summaries', async () => {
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

    const normalUser = await registerUser('wave4.owner.normal@example.com', 'NormalSecretName');
    const adminOne = await registerUser('wave4.owner.admin1@example.com', 'AdminOneSecretName');
    await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(adminOne.id);

    await enableDaily(normalUser, ['https://fcm.googleapis.com/fcm/send/wave4-normal-endpoint-999']);
    await enableDaily(adminOne, [
      'https://fcm.googleapis.com/fcm/send/wave4-admin1-phone-a',
      'https://fcm.googleapis.com/fcm/send/wave4-admin1-phone-b',
    ]);

    const ownerRouteRes = await fetch(
      `${baseUrl}/api/admin/notifications/candidates?kind=daily_weather&audience=owner`,
      { headers: { Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}` } }
    );
    assert.equal(ownerRouteRes.status, 200);
    const ownerRouteBody = (await ownerRouteRes.json()) as {
      candidates: Array<{ userId: number }>;
    };
    assert.equal(ownerRouteBody.candidates.some((c) => c.userId === normalUser.id), false);
    assert.equal(ownerRouteBody.candidates.filter((c) => c.userId === adminOne.id).length, 2);

    const allRouteRes = await fetch(
      `${baseUrl}/api/admin/notifications/candidates?kind=daily_weather`,
      { headers: { Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}` } }
    );
    assert.equal(allRouteRes.status, 200);
    const allRouteBody = (await allRouteRes.json()) as {
      candidates: Array<{ userId: number }>;
    };
    assert.equal(allRouteBody.candidates.some((c) => c.userId === normalUser.id), true);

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

    const singleAdminBatch = await reminderMod.runDailyReminderBatch({
      dryRun: true,
      kind: 'daily_weather',
      apiBaseUrl: baseUrl,
      batchApiToken: 'wave4-test-batch-token-secret',
      skipWeatherFetch: true,
    });
    assert.equal(singleAdminBatch.ok, true);
    assert.equal(singleAdminBatch.audience, 'owner');
    assert.equal(singleAdminBatch.candidates, 2);
    assert.equal(singleAdminBatch.receivers, 1);

    const adminTwo = await registerUser('wave4.owner.admin2@example.com', 'AdminTwoSecretName');
    await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(adminTwo.id);
    await enableDaily(adminTwo, ['https://fcm.googleapis.com/fcm/send/wave4-admin2-phone-a']);

    let sendCalls = 0;
    let vapidCalls = 0;
    const mockWebPush = {
      setVapidDetails() {
        vapidCalls += 1;
      },
      async sendNotification() {
        sendCalls += 1;
      },
    };
    const multiAdminBatch = await reminderMod.runDailyReminderBatch({
      dryRun: false,
      kind: 'daily_weather',
      audience: 'owner',
      apiBaseUrl: baseUrl,
      batchApiToken: 'wave4-test-batch-token-secret',
      vapidPublicKey: 'test-vapid-public',
      vapidPrivateKey: 'test-vapid-private',
      webPushImpl: mockWebPush,
      skipWeatherFetch: true,
    });
    assert.equal(sendCalls, 0);
    assert.equal(vapidCalls, 0);
    assert.equal(multiAdminBatch.ok, false);
    assert.equal(multiAdminBatch.skipped, true);
    assert.equal(multiAdminBatch.skipReason, 'owner_audience_has_more_than_one_member');
    assert.equal(multiAdminBatch.audience, 'owner');
    assert.equal(multiAdminBatch.candidates, 3);
    assert.equal(multiAdminBatch.receivers, 2);
    assert.equal(multiAdminBatch.dispatched, 0);

    const summary = reminderMod.toPublicSummary({
      ...multiAdminBatch,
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
          body: 'PrivateMemberName https://push.example/secret-endpoint',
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
    const serialized = JSON.stringify(summary);
    for (const forbidden of [
      '987654',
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
      skipReason: 'PrivateMemberName https://push.example/secret-endpoint',
    });
    assert.equal(sanitizedReason.skipReason, null);
  });
});

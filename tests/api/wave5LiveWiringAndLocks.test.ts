import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave5-api-test-'));
const isolatedDbPath = path.join(tmpDir, 'wave5.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.USE_DISTRIBUTED_RATE_LIMIT = '1';
process.env.CBT_BATCH_API_TOKEN = 'wave5-batch-token-secret';

const [{ default: express }, { createApiRouter }, { createVtonRouter }, dbMod, reminderMod] =
  await Promise.all([
    import('express'),
    import('../../server/api.js'),
    import('../../server/vtonRouter.js'),
    import('../../server/db.js'),
    import('../../scripts/send-daily-reminders.mjs'),
  ]);

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

describe('Wave 5 Production Wiring: Distributed VTON Locks, Real Web Push Dispatch & 410 Auto-Prune', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let member: TestUser | null = null;
  let holdVtonResolve: (() => void) | null = null;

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
        gender: 'male',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      token: string;
      user: { id: number; email: string; defaultCloset: string };
    };
    // Realistic try-on sends photos/body data to Gemini: test members have agreed.
    const consentRes = await fetch(`${baseUrl}/api/auth/ai-consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regBody.token}` },
      body: JSON.stringify({ granted: true }),
    });
    assert.equal(consentRes.status, 200);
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
    app.use(
      '/api/vton',
      createVtonRouter({
        db: dbMod.default,
        synthesizeVtonLookImpl: async () => {
          await new Promise<void>((resolve) => {
            holdVtonResolve = resolve;
            setTimeout(resolve, 600);
          });
          return {
            ok: true,
            provider: 'mock-wave5-vton',
            compositeImageUrl:
              'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
          };
        },
      })
    );
    app.use('/api', createApiRouter());

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    member = await registerUser('wave5.user@example.com', 'Wave5 User');
  });

  after(async () => {
    await new Promise<void>((resolve) => {
      if (server) server.close(() => resolve());
      else resolve();
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks duplicate concurrent POST /api/vton/jobs for the exact same look with 409 and unlocks on finish', async () => {
    assert.ok(member);
    const payload = {
      viewAngleDeg: 0,
      turnaroundSheet: false,
      slots: {
        top: { id: 101, name: 'Cashmere Knit', category: 'top' },
        bottom: { id: 202, name: 'Wool Trousers', category: 'bottom' },
      },
    };

    const firstRes = await fetch(`${baseUrl}/api/vton/jobs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify(payload),
    });
    assert.equal(firstRes.status, 202);
    const firstBody = (await firstRes.json()) as { ok: boolean; job: { id: string } };
    assert.equal(firstBody.ok, true);
    const usedNow = async () => {
      const q = await fetch(`${baseUrl}/api/auth/quota`, { headers: { Authorization: `Bearer ${member?.token}` } });
      return Number(((await q.json()) as { vton?: { used?: number } }).vton?.used ?? -1);
    };
    const usedAfterFirst = await usedNow();

    // Immediate duplicate double-tap while first job is still holding the distributed lock -> 409 Conflict!
    const dupRes = await fetch(`${baseUrl}/api/vton/jobs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify(payload),
    });
    assert.equal(dupRes.status, 409);
    const dupBody = (await dupRes.json()) as { code: string };
    assert.equal(dupBody.code, 'VTON_JOB_ALREADY_RUNNING');
    assert.equal(await usedNow(), usedAfterFirst, 'a rejected duplicate gives its fitting back');

    // Release first job and wait briefly for completion + lock release
    if (holdVtonResolve) holdVtonResolve();
    await new Promise((r) => setTimeout(r, 150));

    // After release, submitting again succeeds with 202
    const retryRes = await fetch(`${baseUrl}/api/vton/jobs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify(payload),
    });
    assert.equal(retryRes.status, 202);
    if (holdVtonResolve) holdVtonResolve();
    await new Promise((r) => setTimeout(r, 100));
  });

  it('dispatches real web-push payloads with sleeper garment names and auto-prunes 410 Gone endpoints', async () => {
    assert.ok(member);

    // Seed an unworn sleeper garment for this member's personal closet
    await dbMod.default
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, seasons, min_temp, max_temp, wear_count, last_worn_date, status, image_url)
         VALUES (?, ?, 'outerwear', 'coat', 'Charcoal', '#222222', '["winter"]', -5, 10, 0, '2025-01-01', 'active', '/seed/coat.webp')`
      )
      .run(member.defaultCloset, '차콜 캐시미어 롱코트');

    // Enable both notifications
    await fetch(`${baseUrl}/api/notifications/prefs`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({ dailyWeatherEnabled: true, sleeperWeeklyEnabled: true }),
    });

    // Subscribe two endpoints: one active, one expired (will return 410 Gone)
    const activeEndpoint = 'https://push.example.com/wave5-active-01';
    const expiredEndpoint = 'https://push.example.com/wave5-expired-410';
    for (const endpoint of [activeEndpoint, expiredEndpoint]) {
      const subRes: Response = await fetch(`${baseUrl}/api/notifications/push/subscribe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${member.token}`,
        },
        body: JSON.stringify({
          endpoint,
          keys: { p256dh: 'mock-p256dh-val', auth: 'mock-auth-val' },
          platform: 'web',
        }),
      });
      assert.equal(subRes.status, 201);
    }

    const sentMessages: Array<{ endpoint: string; payload: Record<string, string> }> = [];
    let vapidConfiguredCalls = 0;
    const mockWebPush = {
      setVapidDetails() {
        vapidConfiguredCalls += 1;
      },
      async sendNotification(sub: { endpoint: string }, bodyStr: string) {
        if (sub.endpoint === expiredEndpoint) {
          const goneErr = new Error('Push subscription expired') as Error & { statusCode: number };
          goneErr.statusCode = 410;
          throw goneErr;
        }
        sentMessages.push({
          endpoint: sub.endpoint,
          payload: JSON.parse(bodyStr) as Record<string, string>,
        });
      },
    };

    // Sending to every member needs the switch that the schedule sets.
    const previousSwitch = process.env.PUSH_SCHEDULE_ENABLED;
    process.env.PUSH_SCHEDULE_ENABLED = 'true';
    const result = await reminderMod.runDailyReminderBatch({
      dryRun: false,
      kind: 'sleeper_weekly',
      audience: 'all',
      apiBaseUrl: baseUrl,
      batchApiToken: 'wave5-batch-token-secret',
      vapidPublicKey: 'mock-vapid-pub',
      vapidPrivateKey: 'mock-vapid-priv',
      skipWeatherFetch: true,
      webPushImpl: mockWebPush,
    });
    if (previousSwitch === undefined) delete process.env.PUSH_SCHEDULE_ENABLED;
    else process.env.PUSH_SCHEDULE_ENABLED = previousSwitch;

    assert.equal(result.ok, true);
    assert.equal(vapidConfiguredCalls, 1);
    assert.equal(result.candidates, 2);
    assert.equal(result.dispatched, 1);
    assert.equal(result.failed, 1);
    assert.equal(result.pruned, 1);
    assert.equal(sentMessages.length, 1);
    assert.match(sentMessages[0].payload.body, /차콜 캐시미어 롱코트/);

    // Verify expired endpoint was removed from DB while active endpoint remains!
    const prefsAfter = (await (
      await fetch(`${baseUrl}/api/notifications/prefs`, {
        headers: { Authorization: `Bearer ${member.token}` },
      })
    ).json()) as { prefs: { subscriptionCount: number } };
    assert.equal(prefsAfter.prefs.subscriptionCount, 1);
  });
});

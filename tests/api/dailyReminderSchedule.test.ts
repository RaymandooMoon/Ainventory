import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-daily-reminder-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'daily-reminder.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
const CBT_BATCH_TOKEN = ['cbt', 'batch', 'refused', 'token'].join('_');
const OPS_CRON_TOKEN = ['ops', 'cron', 'allowed', 'token'].join('_');
process.env.CBT_BATCH_API_TOKEN = CBT_BATCH_TOKEN;
process.env.OPS_CRON_TOKEN = OPS_CRON_TOKEN;
delete process.env.PUSH_SCHEDULE_ENABLED;

const [
  { default: express },
  dbMod,
  { createApiRouter },
  { createPostgresAdapterFromPool },
  { ensurePushTables },
  { DEFAULT_BATCH_DEADLINE_MS, dispatchDailyReminders },
  { registerDailyReminderRoutes },
  reminderScriptMod,
  { ensureOpsSchedulerTables },
] = await Promise.all([
  import('express'),
  import('../../server/db.js'),
  import('../../server/api.js'),
  import('../../server/dbAdapter.js'),
  import('../../server/pushNotificationService.js'),
  import('../../server/dailyReminderBatch.js'),
  import('../../server/dailyReminderRoutes.js'),
  import('../../scripts/send-daily-reminders.mjs'),
  import('../../server/opsBriefingRouter.js'),
]);

interface SentPush {
  endpoint: string;
  payload: { title: string; body: string; url: string; tag: string };
}

describe('Daily weather push scheduler route, shared batch loop, and workflow wiring', () => {
  let db: any;
  let server: http.Server;
  let apiServer: http.Server;
  let baseUrl = '';
  let apiBaseUrl = '';

  const queriedSubTables: string[] = [];
  const sentPushes: SentPush[] = [];
  let failNextCandidateRead = false;
  let currentNow = new Date('2026-12-26T22:30:00Z'); // 2026-12-27 07:30 KST
  let weatherMode: 'ok' | 'fail' = 'ok';
  let sendHandler: (sub: { endpoint: string }, bodyStr: string) => Promise<void> = async (
    sub,
    bodyStr
  ) => {
    sentPushes.push({ endpoint: sub.endpoint, payload: JSON.parse(bodyStr) });
  };

  const envState: Record<string, string | undefined> = {
    APP_PUBLIC_ORIGIN: 'https://ainvtry.com',
    OPS_SCHEDULER_SA_EMAILS: 'ainventory-api-run@ainventory-514018.iam.gserviceaccount.com',
    OPS_CRON_TOKEN,
    CBT_BATCH_API_TOKEN: CBT_BATCH_TOKEN,
    PUSH_SCHEDULE_ENABLED: undefined,
    VAPID_PUBLIC_KEY: 'test-vapid-public-key',
    VAPID_PRIVATE_KEY: 'test-vapid-private-key',
    VAPID_SUBJECT: 'mailto:ops@ainvtry.com',
  };

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('api.open-meteo.com')) {
      if (weatherMode === 'fail') {
        return { ok: false, status: 500 } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ current: { temperature_2m: 3.4, weather_code: 0 } }),
      } as Response;
    }
    throw new Error(`Unexpected external fetch: ${url}`);
  };

  const mockVerifyOidc = async (token: string) => {
    const exp = String(Math.floor(currentNow.getTime() / 1000) + 300);
    if (token === 'hdr.valid-sa.sig') {
      return {
        iss: 'https://accounts.google.com',
        email: 'ainventory-api-run@ainventory-514018.iam.gserviceaccount.com',
        email_verified: 'true',
        aud: 'https://ainvtry.com',
        exp,
      };
    }
    if (token === 'hdr.wrong-sa.sig') {
      return {
        iss: 'https://accounts.google.com',
        email: 'other@evil.iam.gserviceaccount.com',
        email_verified: 'true',
        aud: 'https://ainvtry.com',
        exp,
      };
    }
    return null;
  };

  const mockWebPush = {
    setVapidDetails() {},
    async sendNotification(sub: { endpoint: string }, bodyStr: string) {
      await sendHandler(sub, bodyStr);
    },
  };

  async function seedMember(
    email: string,
    displayName: string,
    enabled: boolean,
    subs: Array<{ endpoint: string; p256dh: string | null; auth: string | null }>
  ): Promise<number> {
    const insertUser = await db
      .prepare(
        `INSERT INTO users (username, email, password_hash, display_name, default_closet, verified_at)
         VALUES (?, ?, 'hashed', ?, ?, '2026-12-01T00:00:00Z')`
      )
      .run(`u_${email.replace(/[^a-z0-9]/gi, '_')}`, email, displayName, `closet_${displayName}`);
    const userId = Number(insertUser.lastInsertRowid);
    await db
      .prepare(
        `INSERT INTO notification_prefs (user_id, daily_weather_enabled, daily_weather_hour_kst, sleeper_weekly_enabled)
         VALUES (?, ?, 7, 0)`
      )
      .run(userId, enabled ? 1 : 0);
    for (const sub of subs) {
      await db
        .prepare(
          `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, platform)
           VALUES (?, ?, ?, ?, 'web')`
        )
        .run(userId, sub.endpoint, sub.p256dh, sub.auth);
    }
    return userId;
  }

  async function postDaily(
    headers: Record<string, string> = { Authorization: `Bearer ${OPS_CRON_TOKEN}` },
    body: unknown = { kind: 'daily_weather' }
  ) {
    return fetch(`${baseUrl}/api/ops/daily-reminders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  }

  before(async () => {
    await dbMod.initDb();
    db = dbMod.default;
    await ensurePushTables(db);
    await ensureOpsSchedulerTables(db);

    const spyingDb = {
      exec: (sql: string) => db.exec(sql),
      prepare(sql: string) {
        if (/push_subscriptions|notification_prefs/i.test(sql)) {
          queriedSubTables.push(sql);
        }
        if (failNextCandidateRead && /FROM notification_prefs/i.test(sql)) {
          const fail = async () => {
            throw new Error('simulated_db_read_failure');
          };
          return { all: fail, get: fail, run: fail };
        }
        return db.prepare(sql);
      },
    };

    const app = express();
    app.use(express.json());
    const router = express.Router();
    registerDailyReminderRoutes(router, {
      db: spyingDb,
      env: envState,
      fetchImpl: mockFetch,
      verifyOidcToken: mockVerifyOidc,
      nowProvider: () => currentNow,
      webPushImpl: mockWebPush,
    });
    app.use('/api', router);

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const fullApp = express();
    fullApp.use(express.json());
    fullApp.use('/api', createApiRouter());
    apiServer = await new Promise<http.Server>((resolve) => {
      const s = fullApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const apiAddr = apiServer.address();
    if (!apiAddr || typeof apiAddr === 'string') throw new Error('Failed to bind api server');
    apiBaseUrl = `http://127.0.0.1:${apiAddr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects missing, wrong, invalid OIDC, and CBT batch tokens with 401 and bad kinds with 400', async () => {
    for (const headers of [
      {},
      { Authorization: 'Bearer wrong-token' },
      { 'X-Ops-Token': 'wrong-token' },
      { Authorization: 'Bearer hdr.wrong-sa.sig' },
      { Authorization: `Bearer ${CBT_BATCH_TOKEN}` },
      { 'X-CBT-Batch-Token': CBT_BATCH_TOKEN },
      { 'X-Ops-Token': CBT_BATCH_TOKEN },
    ] as Array<Record<string, string>>) {
      const res = await postDaily(headers);
      assert.equal(res.status, 401);
      const body = (await res.json()) as { ok: boolean; code: string };
      assert.equal(body.ok, false);
      assert.equal(body.code, 'OPS_UNAUTHORIZED');
    }

    // Live createApiRouter smoke test: route sits before session auth.
    const liveUnauth = await fetch(`${apiBaseUrl}/api/ops/daily-reminders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'daily_weather' }),
    });
    assert.equal(liveUnauth.status, 401);
    const liveUnauthBody = (await liveUnauth.json()) as { code: string };
    assert.equal(liveUnauthBody.code, 'OPS_UNAUTHORIZED');

    for (const badBody of [{}, { kind: 'sleeper_weekly' }, { kind: 'other' }, { kind: 123 }]) {
      const res = await postDaily({ Authorization: `Bearer ${OPS_CRON_TOKEN}` }, badBody);
      assert.equal(res.status, 400);
      const body = (await res.json()) as { code: string };
      assert.equal(body.code, 'INVALID_REMINDER_KIND');
    }
  });

  it('skips without reading subscriptions when schedule is off, VAPID keys are missing, or outside 07:00-10:00 KST', async () => {
    sentPushes.length = 0;

    for (const flag of [undefined, '', 'false', 'TRUE', 'True', '1', ' true ']) {
      envState.PUSH_SCHEDULE_ENABLED = flag;
      queriedSubTables.length = 0;
      const res = await postDaily();
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true, skipped: true, reason: 'schedule_off' });
      assert.deepEqual(queriedSubTables, []);
    }

    envState.PUSH_SCHEDULE_ENABLED = 'true';
    const prevPub = envState.VAPID_PUBLIC_KEY;
    const prevPriv = envState.VAPID_PRIVATE_KEY;
    try {
      for (const [pub, priv] of [
        ['', prevPriv],
        [prevPub, ''],
        ['   ', '   '],
      ]) {
        envState.VAPID_PUBLIC_KEY = pub;
        envState.VAPID_PRIVATE_KEY = priv;
        queriedSubTables.length = 0;
        const res = await postDaily();
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { ok: true, skipped: true, reason: 'vapid_missing' });
        assert.deepEqual(queriedSubTables, []);
      }
    } finally {
      envState.VAPID_PUBLIC_KEY = prevPub;
      envState.VAPID_PRIVATE_KEY = prevPriv;
    }

    // 06:59 KST -> too_early; 10:00 KST and 12:00 KST -> too_late
    for (const [iso, expectedReason] of [
      ['2026-12-26T21:59:00Z', 'too_early'],
      ['2026-12-27T01:00:00Z', 'too_late'],
      ['2026-12-27T03:00:00Z', 'too_late'],
    ] as const) {
      currentNow = new Date(iso);
      queriedSubTables.length = 0;
      const res = await postDaily();
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true, skipped: true, reason: expectedReason });
      assert.deepEqual(queriedSubTables, []);
    }
    assert.equal(sentPushes.length, 0);
  });

  it('sends once per KST day to opted-in active keyed subscriptions, logs counts only, handles weather fallback, and blocks concurrent/retry duplicates', async () => {
    await db.prepare('DELETE FROM push_subscriptions').run();
    await db.prepare('DELETE FROM notification_prefs').run();
    await db.prepare('DELETE FROM ops_briefing_dispatches').run();

    const optedInA = await seedMember('opted.a@example.com', 'PrivateNameA', true, [
      { endpoint: 'https://push.example/opted-a-1', p256dh: 'p1', auth: 'a1' },
      { endpoint: 'https://push.example/opted-a-2', p256dh: 'p2', auth: 'a2' },
    ]);
    await seedMember('opted.off@example.com', 'PrivateNameOff', false, [
      { endpoint: 'https://push.example/opted-off', p256dh: 'p3', auth: 'a3' },
    ]);
    await seedMember('keyless@example.com', 'PrivateNameKeyless', true, [
      { endpoint: 'https://push.example/no-p256dh', p256dh: null, auth: 'a4' },
      { endpoint: 'https://push.example/blank-auth', p256dh: 'p5', auth: '   ' },
    ]);
    // Simulate a deleted user whose preference and subscription rows were orphaned.
    await db
      .prepare(
        `INSERT INTO notification_prefs (user_id, daily_weather_enabled, daily_weather_hour_kst, sleeper_weekly_enabled)
         VALUES (999999, 1, 7, 0)`
      )
      .run();
    await db
      .prepare(
        `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, platform)
         VALUES (999999, 'https://push.example/deleted-user', 'p6', 'a6', 'web')`
      )
      .run();

    envState.PUSH_SCHEDULE_ENABLED = 'true';
    currentNow = new Date('2026-12-26T22:30:00Z'); // 2026-12-27 07:30 KST
    weatherMode = 'ok';
    sentPushes.length = 0;

    const capturedLogs: string[] = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      capturedLogs.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;

    let firstBody: Record<string, unknown>;
    try {
      const first = await postDaily({ Authorization: 'Bearer hdr.valid-sa.sig' });
      assert.equal(first.status, 200);
      firstBody = (await first.json()) as Record<string, unknown>;
    } finally {
      process.stdout.write = origWrite;
    }

    assert.deepEqual(firstBody, {
      ok: true,
      skipped: false,
      kind: 'daily_weather',
      candidates: 2,
      receivers: 1,
      dispatched: 2,
      failed: 0,
      pruned: 0,
      deferred: 0,
    });
    assert.deepEqual(
      sentPushes.map((s) => s.endpoint).sort(),
      ['https://push.example/opted-a-1', 'https://push.example/opted-a-2']
    );
    assert.ok(sentPushes.every((s) => s.payload.body.includes('서울 3°C · 맑음')));

    // Counts-only checks across HTTP answer, log line, and persisted dispatch row.
    const dispatchRow = (await db
      .prepare('SELECT dispatch_key, subject FROM ops_briefing_dispatches WHERE dispatch_key = ?')
      .get('push:daily_weather:2026-12-27')) as { dispatch_key: string; subject: string } | undefined;
    assert.equal(dispatchRow?.dispatch_key, 'push:daily_weather:2026-12-27');
    // The test runner writes its own reports to stdout too, and any digit can turn up in their bytes.
    const serverLogs = capturedLogs.filter((chunk) => chunk.startsWith('{"event":'));
    assert.equal(serverLogs.length, 1);
    const serializedAll = `${JSON.stringify(firstBody)}\n${serverLogs.join('')}\n${dispatchRow?.subject || ''}`;
    for (const forbidden of [
      'PrivateNameA',
      'PrivateNameOff',
      'PrivateNameKeyless',
      'opted.a@example.com',
      'https://push.example/',
      String(optedInA),
      '서울 3°C',
    ]) {
      assert.equal(serializedAll.includes(forbidden), false, `Must not leak ${forbidden}`);
    }

    // Second call on the same KST date sends nothing.
    const second = await postDaily();
    assert.equal(second.status, 200);
    assert.deepEqual(await second.json(), { ok: true, skipped: true, reason: 'already_sent' });
    assert.equal(sentPushes.length, 2);

    // Weather fetch failure on the next day still sends without weather text.
    currentNow = new Date('2026-12-27T22:30:00Z'); // 2026-12-28 07:30 KST
    weatherMode = 'fail';
    sentPushes.length = 0;
    const noWeatherRes = await postDaily();
    assert.equal(noWeatherRes.status, 200);
    const noWeatherBody = (await noWeatherRes.json()) as { dispatched: number };
    assert.equal(noWeatherBody.dispatched, 2);
    assert.ok(
      sentPushes.every(
        (s) => s.payload.body === '출근 전 내 옷장 기준 오늘의 추천 코디를 바로 확인해 보세요.'
      )
    );

    // Two concurrent calls on a fresh KST day: exactly one sends and the other skips.
    currentNow = new Date('2026-12-28T22:30:00Z'); // 2026-12-29 07:30 KST
    sentPushes.length = 0;
    sendHandler = async (sub, bodyStr) => {
      await new Promise((r) => setTimeout(r, 20));
      sentPushes.push({ endpoint: sub.endpoint, payload: JSON.parse(bodyStr) });
    };
    const pair = await Promise.all([postDaily(), postDaily()]);
    const pairBodies = (await Promise.all(pair.map((r) => r.json()))) as Array<{
      skipped: boolean;
      reason?: string;
      dispatched?: number;
    }>;
    assert.equal(pairBodies.filter((b) => b.skipped === false && b.dispatched === 2).length, 1);
    assert.equal(
      pairBodies.filter((b) => b.skipped === true && b.reason === 'already_sent').length,
      1
    );
    assert.equal(sentPushes.length, 2);

    // 09:59 KST is still inside the allowed window.
    currentNow = new Date('2026-12-30T00:59:00Z'); // 2026-12-30 09:59 KST
    sentPushes.length = 0;
    sendHandler = async (sub, bodyStr) => {
      sentPushes.push({ endpoint: sub.endpoint, payload: JSON.parse(bodyStr) });
    };
    const lateAllowed = await postDaily();
    assert.equal(lateAllowed.status, 200);
    assert.equal(((await lateAllowed.json()) as { dispatched: number }).dispatched, 2);
  });

  it('prunes 404 and 410 endpoints while keeping active and 500-failing endpoints', async () => {
    await db.prepare('DELETE FROM push_subscriptions').run();
    await db.prepare('DELETE FROM notification_prefs').run();
    await seedMember('prune@example.com', 'PruneMember', true, [
      { endpoint: 'https://push.example/keep-ok', p256dh: 'p1', auth: 'a1' },
      { endpoint: 'https://push.example/gone-404', p256dh: 'p2', auth: 'a2' },
      { endpoint: 'https://push.example/gone-410', p256dh: 'p3', auth: 'a3' },
      { endpoint: 'https://push.example/keep-500', p256dh: 'p4', auth: 'a4' },
    ]);

    envState.PUSH_SCHEDULE_ENABLED = 'true';
    currentNow = new Date('2026-12-30T22:30:00Z'); // 2026-12-31 07:30 KST
    weatherMode = 'fail';
    sendHandler = async (sub) => {
      if (sub.endpoint.endsWith('404')) {
        throw Object.assign(new Error('Not Found'), { statusCode: 404 });
      }
      if (sub.endpoint.endsWith('410')) {
        throw Object.assign(new Error('Gone'), { statusCode: 410 });
      }
      if (sub.endpoint.endsWith('500')) {
        throw Object.assign(new Error('Server Error'), { statusCode: 500 });
      }
    };

    const res = await postDaily();
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      ok: true,
      skipped: false,
      kind: 'daily_weather',
      candidates: 4,
      receivers: 1,
      dispatched: 1,
      failed: 3,
      pruned: 2,
      deferred: 0,
    });

    const remaining = (await db
      .prepare('SELECT endpoint FROM push_subscriptions ORDER BY endpoint ASC')
      .all()) as Array<{ endpoint: string }>;
    assert.deepEqual(
      remaining.map((r) => r.endpoint),
      ['https://push.example/keep-500', 'https://push.example/keep-ok']
    );
  });

  it('caps concurrency at 10, enforces per-send timeouts, and defers remaining sends past deadline', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const candidates25 = Array.from({ length: 25 }, (_, i) => ({
      userId: i + 1,
      endpoint: `https://push.example/c-${i}`,
      hasWebPushKeys: true,
      p256dh: `p-${i}`,
      auth: `a-${i}`,
    }));
    const concurrentRes = await dispatchDailyReminders({
      kind: 'daily_weather',
      loadCandidates: async () => candidates25,
      vapidPublicKey: 'pub',
      vapidPrivateKey: 'priv',
      skipWeatherFetch: true,
      concurrency: 50,
      webPushImpl: {
        setVapidDetails() {},
        async sendNotification() {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((r) => setTimeout(r, 15));
          inFlight -= 1;
        },
      },
    });
    assert.equal(concurrentRes.dispatched, 25);
    assert.ok(maxInFlight <= 10, `Expected maxInFlight <= 10, got ${maxInFlight}`);
    assert.ok(maxInFlight >= 2, `Expected concurrent execution, got ${maxInFlight}`);

    const timeoutRes = await dispatchDailyReminders({
      kind: 'daily_weather',
      loadCandidates: async () => [
        { userId: 1, endpoint: 'https://push.example/fast', hasWebPushKeys: true, p256dh: 'p1', auth: 'a1' },
        { userId: 2, endpoint: 'https://push.example/hang', hasWebPushKeys: true, p256dh: 'p2', auth: 'a2' },
      ],
      vapidPublicKey: 'pub',
      vapidPrivateKey: 'priv',
      skipWeatherFetch: true,
      sendTimeoutMs: 40,
      webPushImpl: {
        setVapidDetails() {},
        sendNotification(sub: { endpoint: string }) {
          if (sub.endpoint.endsWith('/hang')) {
            return new Promise<void>(() => {});
          }
          return Promise.resolve();
        },
      },
    });
    assert.equal(timeoutRes.dispatched, 1);
    assert.equal(timeoutRes.failed, 1);

    const deadlineRes = await dispatchDailyReminders({
      kind: 'daily_weather',
      loadCandidates: async () => candidates25.slice(0, 12),
      vapidPublicKey: 'pub',
      vapidPrivateKey: 'priv',
      skipWeatherFetch: true,
      concurrency: 2,
      deadlineMs: 30,
      webPushImpl: {
        setVapidDetails() {},
        async sendNotification() {
          await new Promise((r) => setTimeout(r, 25));
        },
      },
    });
    assert.ok(deadlineRes.deferred > 0, 'Expected remaining candidates to be deferred after deadline');
    assert.equal(deadlineRes.dispatched + deadlineRes.failed + deadlineRes.deferred, 12);
  });

  it('keeps the CLI owner HTTP test flow and Postgres claim query clean', async () => {
    await db.prepare('DELETE FROM push_subscriptions').run();
    await db.prepare('DELETE FROM notification_prefs').run();
    const ownerEmail = 'owner.ws1@example.com';
    await seedMember(ownerEmail, 'OwnerWs1', true, [
      { endpoint: 'https://push.example/owner-ws1', p256dh: 'po', auth: 'ao' },
    ]);

    const sentTo: string[] = [];
    const ownerResult = await reminderScriptMod.runDailyReminderBatch({
      dryRun: false,
      kind: 'daily_weather',
      audience: 'owner',
      apiBaseUrl,
      batchApiToken: CBT_BATCH_TOKEN,
      vapidPublicKey: 'pub',
      vapidPrivateKey: 'priv',
      testRecipientEmail: ownerEmail,
      skipWeatherFetch: true,
      webPushImpl: {
        setVapidDetails() {},
        async sendNotification(sub: { endpoint: string }) {
          sentTo.push(sub.endpoint);
        },
      },
    });
    assert.equal(ownerResult.ok, true);
    assert.equal(ownerResult.candidates, 1);
    assert.equal(ownerResult.receivers, 1);
    assert.equal(ownerResult.dispatched, 1);
    assert.deepEqual(sentTo, ['https://push.example/owner-ws1']);
    assert.equal(JSON.stringify(reminderScriptMod.toPublicSummary(ownerResult)).includes(ownerEmail), false);

    const executedSql: string[] = [];
    const pgAdapter = createPostgresAdapterFromPool({
      async query(sql: string) {
        executedSql.push(sql);
        return { rows: [], rowCount: 1 };
      },
      async connect() {
        return {
          query: async (sql: string) => {
            executedSql.push(sql);
            return { rows: [], rowCount: 1 };
          },
          release() {},
        };
      },
    }) as any;
    const pgDb = pgAdapter.db || pgAdapter;
    await pgDb
      .prepare(
        `INSERT INTO ops_briefing_dispatches (dispatch_key, kst_date, slot, subject, sent_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(dispatch_key) DO NOTHING`
      )
      .run('push:daily_weather:2026-12-27', '2026-12-27', 'daily_weather', 'sending', '2026-12-26T22:30:00Z');
    assert.equal(executedSql.length, 1);
    assert.doesNotMatch(executedSql[0], /RETURNING\s+id/i);
  });

  it('releases the claim when reading recipients fails before sending, and keeps it once sending starts', async () => {
    await db.prepare('DELETE FROM push_subscriptions').run();
    await db.prepare('DELETE FROM notification_prefs').run();
    await seedMember('retry.ws2@example.com', 'RetryMember', true, [
      { endpoint: 'https://push.example/retry-ws2', p256dh: 'pr', auth: 'ar' },
    ]);

    envState.PUSH_SCHEDULE_ENABLED = 'true';
    currentNow = new Date('2027-01-01T22:30:00Z'); // 2027-01-02 07:30 KST
    weatherMode = 'fail';
    sentPushes.length = 0;
    sendHandler = async (sub, bodyStr) => {
      sentPushes.push({ endpoint: sub.endpoint, payload: JSON.parse(bodyStr) });
    };

    // 1) Failure while reading recipients (no send started): claim is deleted so retry succeeds.
    failNextCandidateRead = true;
    try {
      const failedReadRes = await postDaily();
      assert.equal(failedReadRes.status, 500);
      const failedBody = (await failedReadRes.json()) as { ok: boolean; code: string };
      assert.equal(failedBody.ok, false);
      assert.equal(failedBody.code, 'DAILY_REMINDER_FAILED');
    } finally {
      failNextCandidateRead = false;
    }
    const releasedRow = await db
      .prepare('SELECT dispatch_key FROM ops_briefing_dispatches WHERE dispatch_key = ?')
      .get('push:daily_weather:2027-01-02');
    assert.equal(releasedRow, undefined);

    const retryRes = await postDaily();
    assert.equal(retryRes.status, 200);
    assert.equal(((await retryRes.json()) as { dispatched: number }).dispatched, 1);
    assert.equal(sentPushes.length, 1);

    // 2) Failure after the first send starts: claim stays so retry returns already_sent.
    currentNow = new Date('2027-01-02T22:30:00Z'); // 2027-01-03 07:30 KST
    let dispatchCalls = 0;
    const midRunApp = express();
    midRunApp.use(express.json());
    const midRunRouter = express.Router();
    registerDailyReminderRoutes(midRunRouter, {
      db,
      env: envState,
      fetchImpl: mockFetch,
      verifyOidcToken: mockVerifyOidc,
      nowProvider: () => currentNow,
      dispatchImpl: async (opts) => {
        dispatchCalls += 1;
        opts.onBeforeFirstSend?.();
        throw new Error('simulated_mid_run_failure');
      },
    });
    midRunApp.use('/api', midRunRouter);
    const midRunServer = await new Promise<http.Server>((resolve) => {
      const s = midRunApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const midAddr = midRunServer.address();
      if (!midAddr || typeof midAddr === 'string') throw new Error('Failed to bind midRunServer');
      const midUrl = `http://127.0.0.1:${midAddr.port}/api/ops/daily-reminders`;

      const firstFail = await fetch(midUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPS_CRON_TOKEN}` },
        body: JSON.stringify({ kind: 'daily_weather' }),
      });
      assert.equal(firstFail.status, 500);
      assert.equal(dispatchCalls, 1);

      const keptRow = (await db
        .prepare('SELECT dispatch_key, subject FROM ops_briefing_dispatches WHERE dispatch_key = ?')
        .get('push:daily_weather:2027-01-03')) as { dispatch_key: string; subject: string } | undefined;
      assert.equal(keptRow?.dispatch_key, 'push:daily_weather:2027-01-03');
      assert.equal(keptRow?.subject, 'sending');

      const blockedRetry = await fetch(midUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPS_CRON_TOKEN}` },
        body: JSON.stringify({ kind: 'daily_weather' }),
      });
      assert.equal(blockedRetry.status, 200);
      assert.deepEqual(await blockedRetry.json(), { ok: true, skipped: true, reason: 'already_sent' });
      assert.equal(dispatchCalls, 1);
    } finally {
      await new Promise<void>((resolve) => midRunServer.close(() => resolve()));
    }
  });

  it('wires setup-gcp-scheduler.sh, deploy-cloud-run.yml, and daily-weather-push.yml safely off by default', () => {
    assert.equal(DEFAULT_BATCH_DEADLINE_MS, 100_000);
    const scheduler = fs.readFileSync(path.join(ROOT, 'scripts/setup-gcp-scheduler.sh'), 'utf8');
    assert.match(scheduler, /up to 6 GCP Cloud Scheduler jobs/);
    assert.match(scheduler, /"ainventory-daily-weather-push"/);
    assert.match(scheduler, /"30 7 \* \* \*"/);
    assert.match(scheduler, /"\/api\/ops\/daily-reminders"/);
    assert.match(scheduler, /"120s"/);
    assert.match(scheduler, /if \[\[ "\$\{PUSH_SCHEDULE_ENABLED:-\}" == "true" \]\]; then/);
    assert.match(scheduler, /gcloud scheduler jobs delete "ainventory-daily-weather-push"/);

    const deployWf = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy-cloud-run.yml'), 'utf8');
    assert.match(deployWf, /--timeout=120/);
    assert.match(deployWf, /PUSH_SCHEDULE_ENABLED: \$\{\{ vars\.PUSH_SCHEDULE_ENABLED \}\}/);
    assert.match(deployWf, /PUSH_SCHEDULE_FLAG="false"/);
    assert.match(deployWf, /\|PUSH_SCHEDULE_ENABLED=\$\{PUSH_SCHEDULE_FLAG\}/);
    assert.match(deployWf, /export PUSH_SCHEDULE_ENABLED="false"/);

    const pushWf = fs.readFileSync(path.join(ROOT, '.github/workflows/daily-weather-push.yml'), 'utf8');
    assert.match(pushWf, /workflow_dispatch:/);
    assert.doesNotMatch(pushWf, /^\s*schedule:/m);
    assert.doesNotMatch(pushWf, /30 22 \* \* \*/);
    assert.match(pushWf, /if: github\.event_name == 'workflow_dispatch'/);
    assert.match(pushWf, /AUDIENCE="owner"/);
  });
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-ops-briefing-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'ops-briefing.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.CBT_BATCH_API_TOKEN = ['cbt', 'batch', 'test', 'token'].join('_');

const [
  { default: express },
  dbMod,
  { createApiRouter },
  { createPostgresAdapterFromPool },
  { ensureCbtFeedbackTable },
  { defaultVerifyGoogleOidcToken, registerOpsBriefingRoutes },
] = await Promise.all([
  import('express'),
  import('../../server/db.js'),
  import('../../server/api.js'),
  import('../../server/dbAdapter.js'),
  import('../../server/cbtFeedbackService.js'),
  import('../../server/opsBriefingRouter.js'),
]);

describe('[UPM-OPS-03] GCP Cloud Scheduler Ops Briefing & Watchdog API (server/opsBriefingRouter.js)', () => {
  let db: any;
  let server: http.Server;
  let apiServer: http.Server;
  let baseUrl = '';
  let apiBaseUrl = '';
  const sentEmails: Array<{ subject: string; html: string; text: string }> = [];
  let healthMode: 'ok' | 'all_down' | 'partial_down' = 'ok';
  let currentNow = new Date('2026-12-01T23:00:00Z'); // 2026-12-02 08:00 KST
  let envResendKey = ['re', 'test', 'cloudrun', 'key'].join('_');

  const opsToken = ['ops', 'test', 'secret'].join('_');
  const nowSecFixed = () => Math.floor(currentNow.getTime() / 1000);

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('api.resend.com/emails')) {
      const payload = JSON.parse(String(init?.body || '{}'));
      sentEmails.push({
        subject: String(payload.subject || ''),
        html: String(payload.html || ''),
        text: String(payload.text || ''),
      });
      return { ok: true, status: 200, json: async () => ({ id: `em_${sentEmails.length}` }) } as Response;
    }
    if (url.includes('api.github.com/repos/')) {
      if (url.includes('/actions/runs')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            workflow_runs: [
              {
                name: 'Deploy Ainventory API to GCP Cloud Run (Seoul)',
                status: 'completed',
                conclusion: 'success',
                html_url: 'https://github.com/RaymandooMoon/Ainventory/actions/runs/1',
                head_sha: 'abcdef123456',
                created_at: '2026-12-01T22:00:00Z',
              },
            ],
          }),
        } as Response;
      }
      return { ok: true, status: 200, json: async () => [] } as Response;
    }
    if (url.includes('/api/cbt/feedback/health')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, openCount: 1, p0OpenCount: 0 }),
      } as Response;
    }
    if (healthMode === 'all_down') {
      return { ok: false, status: 503 } as Response;
    }
    if (healthMode === 'partial_down' && url.includes('/api/auth/config')) {
      return { ok: false, status: 502 } as Response;
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response;
  };

  const mockVerifyOidc = async (token: string) => {
    const baseExp = String(nowSecFixed() + 300);
    if (token === 'hdr.valid-sa.sig') {
      return {
        iss: 'https://accounts.google.com',
        email: 'ainventory-api-run@ainventory-514018.iam.gserviceaccount.com',
        email_verified: 'true',
        aud: 'https://ainvtry.com',
        exp: baseExp,
      };
    }
    if (token === 'hdr.wrong-sa.sig') {
      return {
        iss: 'https://accounts.google.com',
        email: 'attacker@evil.iam.gserviceaccount.com',
        email_verified: 'true',
        aud: 'https://ainvtry.com',
        exp: baseExp,
      };
    }
    if (token === 'hdr.bad-iss.sig') {
      return {
        iss: 'https://evil.example.com',
        email: 'ainventory-api-run@ainventory-514018.iam.gserviceaccount.com',
        email_verified: 'true',
        aud: 'https://ainvtry.com',
        exp: baseExp,
      };
    }
    if (token === 'hdr.unverified.sig') {
      return {
        iss: 'https://accounts.google.com',
        email: 'ainventory-api-run@ainventory-514018.iam.gserviceaccount.com',
        email_verified: 'false',
        aud: 'https://ainvtry.com',
        exp: baseExp,
      };
    }
    if (token === 'hdr.expired.sig') {
      return {
        iss: 'https://accounts.google.com',
        email: 'ainventory-api-run@ainventory-514018.iam.gserviceaccount.com',
        email_verified: 'true',
        aud: 'https://ainvtry.com',
        exp: String(nowSecFixed() - 60),
      };
    }
    if (token === 'hdr.missing-exp.sig') {
      return {
        iss: 'https://accounts.google.com',
        email: 'ainventory-api-run@ainventory-514018.iam.gserviceaccount.com',
        email_verified: 'true',
        aud: 'https://ainvtry.com',
      };
    }
    if (token === 'hdr.bad-aud.sig') {
      return {
        iss: 'https://accounts.google.com',
        email: 'ainventory-api-run@ainventory-514018.iam.gserviceaccount.com',
        email_verified: 'true',
        aud: 'https://other-service.example.com',
        exp: baseExp,
      };
    }
    return null;
  };

  before(async () => {
    await dbMod.initDb();
    db = dbMod.default;
    await ensureCbtFeedbackTable(db);

    const dynamicEnv = new Proxy(
      {
        ...process.env,
        APP_PUBLIC_ORIGIN: 'https://ainvtry.com',
        OPS_SCHEDULER_SA_EMAILS: 'ainventory-api-run@ainventory-514018.iam.gserviceaccount.com',
        OPS_CRON_TOKEN: opsToken,
        NEWSLETTER_NOTIFY_EMAIL: 'raymond@ainvtry.com',
      } as Record<string, string | undefined>,
      {
        get(target, prop) {
          if (prop === 'RESEND_API_KEY') return envResendKey;
          return target[String(prop)];
        },
      }
    );

    const app = express();
    app.use(express.json());
    const router = express.Router();
    registerOpsBriefingRoutes(router, {
      db,
      env: dynamicEnv as NodeJS.ProcessEnv,
      fetchImpl: mockFetch,
      verifyOidcToken: mockVerifyOidc,
      nowProvider: () => currentNow,
      watchdogRetryDelayMs: 0,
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

  it('verifies defaultVerifyGoogleOidcToken input validation, URL encoding, and error handling', async () => {
    assert.equal(await defaultVerifyGoogleOidcToken('not-a-jwt'), null);
    let requestedUrl = '';
    const validClaims = await defaultVerifyGoogleOidcToken('a.b.c', (async (u: RequestInfo | URL) => {
      requestedUrl = String(u);
      return { ok: true, status: 200, json: async () => ({ iss: 'https://accounts.google.com' }) } as Response;
    }) as typeof fetch);
    assert.ok(requestedUrl.includes('tokeninfo?id_token=a.b.c'));
    assert.equal(validClaims?.iss, 'https://accounts.google.com');

    assert.equal(
      await defaultVerifyGoogleOidcToken('a.b.c', (async () => ({ ok: false, status: 400 }) as Response) as typeof fetch),
      null
    );
    assert.equal(
      await defaultVerifyGoogleOidcToken('a.b.c', (async () => {
        throw new Error('network down');
      }) as typeof fetch),
      null
    );
  });

  it('rejects unauthenticated, invalid OIDC (iss/verified/exp/missing-exp/aud), and wrong shared tokens with 401 OPS_UNAUTHORIZED', async () => {
    for (const endpoint of ['/api/ops/founder-briefing', '/api/ops/health-watchdog']) {
      const unauth = await fetch(`${baseUrl}${endpoint}`, { method: 'POST' });
      assert.equal(unauth.status, 401);
      const body = (await unauth.json()) as any;
      assert.equal(body.code, 'OPS_UNAUTHORIZED');
    }

    const badTokens = [
      'hdr.wrong-sa.sig',
      'hdr.bad-iss.sig',
      'hdr.unverified.sig',
      'hdr.expired.sig',
      'hdr.missing-exp.sig',
      'hdr.bad-aud.sig',
      'hdr.unknown.sig',
    ];
    for (const tok of badTokens) {
      const res = await fetch(`${baseUrl}/api/ops/founder-briefing`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ slot: 'morning' }),
      });
      assert.equal(res.status, 401, `Expected 401 for ${tok}`);
    }

    const wrongShared = await fetch(`${baseUrl}/api/ops/health-watchdog`, {
      method: 'POST',
      headers: { 'X-Ops-Token': 'wrong_token' },
    });
    assert.equal(wrongShared.status, 401);

    // Real createApiRouter() smoke test confirming /ops/* runs before user session auth
    for (const endpoint of ['/api/ops/founder-briefing', '/api/ops/health-watchdog']) {
      const liveUnauth = await fetch(`${apiBaseUrl}${endpoint}`, { method: 'POST' });
      assert.equal(liveUnauth.status, 401);
      const liveBody = (await liveUnauth.json()) as any;
      assert.equal(liveBody.code, 'OPS_UNAUTHORIZED');
    }
  });

  it('handles dryRun, live DB CBT stats, idempotent dispatch persistence, force resend, evening/auto slot, and skipped missing key', async () => {
    sentEmails.length = 0;
    currentNow = new Date('2026-12-01T23:00:00Z'); // 2026-12-02 08:00 KST

    // Seed 4 CBT feedback reports: 1 open p0_crash + 1 resolved high + 1 deployed p0_crash + 1 dismissed high -> openCritical must be 1
    await db
      .prepare(
        `INSERT INTO cbt_feedback_reports (category, severity, message, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('crash', 'p0_crash', 'open crash bug', 'new', '2026-12-01T21:00:00Z', '2026-12-01T21:00:00Z');
    await db
      .prepare(
        `INSERT INTO cbt_feedback_reports (category, severity, message, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('bug', 'high', 'already fixed bug', 'resolved', '2026-12-01T21:30:00Z', '2026-12-01T21:45:00Z');
    await db
      .prepare(
        `INSERT INTO cbt_feedback_reports (category, severity, message, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('crash', 'p0_crash', 'deployed crash fix', 'deployed', '2026-12-01T20:00:00Z', '2026-12-01T20:30:00Z');
    await db
      .prepare(
        `INSERT INTO cbt_feedback_reports (category, severity, message, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('bug', 'high', 'dismissed high report', 'dismissed', '2026-12-01T20:15:00Z', '2026-12-01T20:45:00Z');

    // 1. dryRun -> no email sent, no row in ops_briefing_dispatches
    const dry = await fetch(`${baseUrl}/api/ops/founder-briefing`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'auto', dryRun: true }),
    });
    assert.equal(dry.status, 200);
    const dryBody = (await dry.json()) as any;
    assert.equal(dryBody.status, 'dry_run');
    assert.equal(dryBody.slot, 'morning');
    assert.equal(dryBody.emailSent, false);
    assert.equal(sentEmails.length, 0);
    const afterDryRow = await db
      .prepare('SELECT * FROM ops_briefing_dispatches WHERE dispatch_key = ?')
      .get('2026-12-02:morning');
    assert.equal(afterDryRow, undefined);

    // 2. Live OIDC morning send -> sends email with real CBT stats & persists row
    const first = await fetch(`${baseUrl}/api/ops/founder-briefing`, {
      method: 'POST',
      headers: { Authorization: 'Bearer hdr.valid-sa.sig', 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'morning' }),
    });
    assert.equal(first.status, 200);
    const body1 = (await first.json()) as any;
    assert.equal(body1.status, 'sent');
    assert.equal(body1.dispatchKey, '2026-12-02:morning');
    assert.equal(body1.emailSent, true);
    assert.equal(body1.cbtIncluded, true);
    assert.equal(sentEmails.length, 1);
    assert.ok(sentEmails[0].text.includes('주요 미해결 1건'));
    assert.ok(!sentEmails[0].html.includes('· </li>'));

    const persisted1 = await db
      .prepare('SELECT dispatch_key, slot, sent_at FROM ops_briefing_dispatches WHERE dispatch_key = ?')
      .get('2026-12-02:morning');
    assert.equal(persisted1?.dispatch_key, '2026-12-02:morning');
    assert.equal(persisted1?.slot, 'morning');

    // 3. Duplicate retry without force -> already_sent
    const second = await fetch(`${baseUrl}/api/ops/founder-briefing`, {
      method: 'POST',
      headers: { Authorization: 'Bearer hdr.valid-sa.sig', 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'morning' }),
    });
    const body2 = (await second.json()) as any;
    assert.equal(body2.status, 'already_sent');
    assert.equal(body2.emailSent, false);
    assert.equal(sentEmails.length, 1);

    // 4. force=true -> re-sends and updates sent_at via ON CONFLICT DO UPDATE
    currentNow = new Date('2026-12-01T23:05:00Z');
    const forced = await fetch(`${baseUrl}/api/ops/founder-briefing`, {
      method: 'POST',
      headers: { Authorization: 'Bearer hdr.valid-sa.sig', 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'morning', force: true }),
    });
    const forcedBody = (await forced.json()) as any;
    assert.equal(forcedBody.status, 'sent');
    assert.equal(forcedBody.emailSent, true);
    assert.equal(sentEmails.length, 2);
    const persisted2 = await db
      .prepare('SELECT sent_at FROM ops_briefing_dispatches WHERE dispatch_key = ?')
      .get('2026-12-02:morning');
    assert.equal(persisted2?.sent_at, '2026-12-01T23:05:00.000Z');

    // 5. Missing RESEND_API_KEY + evening slot -> skipped cleanly
    const prevKey = envResendKey;
    envResendKey = '';
    try {
      const skipped = await fetch(`${baseUrl}/api/ops/founder-briefing`, {
        method: 'POST',
        headers: { 'X-Ops-Token': opsToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ slot: 'evening' }),
      });
      const skipBody = (await skipped.json()) as any;
      assert.equal(skipBody.status, 'skipped');
      assert.equal(skipBody.slot, 'evening');
      assert.equal(skipBody.skipReason, 'missing_resend_api_key');
    } finally {
      envResendKey = prevKey;
    }
  });

  it('deduplicates partial/full outages, respects dryRun, persists ops_watchdog_state, and sends recovery alerts', async () => {
    sentEmails.length = 0;

    // 1. Healthy -> silent & records is_outage=0
    healthMode = 'ok';
    const okRes = await fetch(`${baseUrl}/api/ops/health-watchdog`, {
      method: 'POST',
      headers: { 'X-Ops-Token': opsToken },
    });
    const okBody = (await okRes.json()) as any;
    assert.equal(okBody.status, 'healthy');
    assert.equal(okBody.emailSent, false);
    const stateOk = await db
      .prepare('SELECT is_outage FROM ops_watchdog_state WHERE state_key = ?')
      .get('prod_critical_endpoints');
    assert.equal(Number(stateOk?.is_outage), 0);

    // 2. Partial outage with dryRun=true -> does NOT send email or flip DB state
    healthMode = 'partial_down';
    const dryOut = await fetch(`${baseUrl}/api/ops/health-watchdog`, {
      method: 'POST',
      headers: { 'X-Ops-Token': opsToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ dryRun: true }),
    });
    const dryOutBody = (await dryOut.json()) as any;
    assert.equal(dryOutBody.status, 'outage_alerted');
    assert.equal(dryOutBody.emailSent, false);
    assert.equal(sentEmails.length, 0);
    const stateStillOk = await db
      .prepare('SELECT is_outage FROM ops_watchdog_state WHERE state_key = ?')
      .get('prod_critical_endpoints');
    assert.equal(Number(stateStillOk?.is_outage), 0);

    // 3. Real partial outage -> 1 alert sent & DB is_outage=1
    const out1 = await fetch(`${baseUrl}/api/ops/health-watchdog`, {
      method: 'POST',
      headers: { 'X-Ops-Token': opsToken },
    });
    const out1Body = (await out1.json()) as any;
    assert.equal(out1Body.status, 'outage_alerted');
    assert.equal(out1Body.emailSent, true);
    assert.equal(sentEmails.length, 1);
    const stateDown = await db
      .prepare('SELECT is_outage, last_error FROM ops_watchdog_state WHERE state_key = ?')
      .get('prod_critical_endpoints');
    assert.equal(Number(stateDown?.is_outage), 1);
    assert.ok(String(stateDown?.last_error || '').includes('HTTP 502'));

    // 4. Ongoing outage -> deduplicated (no spam)
    healthMode = 'all_down';
    const out2 = await fetch(`${baseUrl}/api/ops/health-watchdog`, {
      method: 'POST',
      headers: { 'X-Ops-Token': opsToken },
    });
    const out2Body = (await out2.json()) as any;
    assert.equal(out2Body.status, 'outage_ongoing');
    assert.equal(out2Body.emailSent, false);
    assert.equal(sentEmails.length, 1);

    // 5. Recovered -> 1 recovery email & DB is_outage=0
    healthMode = 'ok';
    const rec = await fetch(`${baseUrl}/api/ops/health-watchdog`, {
      method: 'POST',
      headers: { 'X-Ops-Token': opsToken },
    });
    const recBody = (await rec.json()) as any;
    assert.equal(recBody.status, 'recovered');
    assert.equal(recBody.emailSent, true);
    assert.equal(sentEmails.length, 2);
    assert.match(sentEmails[1].subject, /^\[iNVTRY 정상 복구\]/);
    const stateRec = await db
      .prepare('SELECT is_outage FROM ops_watchdog_state WHERE state_key = ?')
      .get('prod_critical_endpoints');
    assert.equal(Number(stateRec?.is_outage), 0);
  });

  it('executes ops_briefing_dispatches and ops_watchdog_state upserts cleanly on Postgres adapter without RETURNING id', async () => {
    const executedSql: string[] = [];
    const fakePool = {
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
    };
    const pgAdapter = createPostgresAdapterFromPool(fakePool) as any;
    const pgDb = pgAdapter.db || pgAdapter;
    await pgDb
      .prepare(
        `INSERT INTO ops_briefing_dispatches (dispatch_key, kst_date, slot, subject, sent_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(dispatch_key) DO UPDATE SET subject = excluded.subject, sent_at = excluded.sent_at`
      )
      .run('2026-12-02:morning', '2026-12-02', 'morning', 'subj', '2026-12-01T23:00:00Z');
    await pgDb
      .prepare(
        `INSERT INTO ops_watchdog_state (state_key, is_outage, started_at, last_checked_at, last_error)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(state_key) DO UPDATE SET is_outage = excluded.is_outage`
      )
      .run('prod_critical_endpoints', 0, null, '2026-12-01T23:00:00Z', null);

    assert.equal(executedSql.length, 2);
    assert.ok(
      executedSql.every((s) => !/RETURNING\s+id/i.test(s)),
      `Postgres adapter must never append RETURNING id for ops tables: ${executedSql.join(' | ')}`
    );
  });

  it('serves GET /api/admin/cbt-feedback/daily-health with Bearer, X-CBT-Batch-Token, 401/403 guards, and sinceIso filtering', async () => {
    const token = process.env.CBT_BATCH_API_TOKEN || '';

    const unauth = await fetch(`${apiBaseUrl}/api/admin/cbt-feedback/daily-health`);
    assert.equal(unauth.status, 401);

    const invalidToken = await fetch(`${apiBaseUrl}/api/admin/cbt-feedback/daily-health`, {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    assert.equal(invalidToken.status, 401);

    // Non-admin member gets 403
    const otpRes = await fetch(`${apiBaseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'regular.ops@example.com' }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; code?: string };
    const otpCode = String(otpBody.devPreviewCode || otpBody.code || '');
    const regRes = await fetch(`${apiBaseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'regular.ops@example.com',
        code: otpCode,
        password: 'OpsUserPass123!',
        displayName: 'Regular User',
        gender: 'female',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as { token?: string };
    assert.ok(regBody.token);
    const forbidden = await fetch(`${apiBaseUrl}/api/admin/cbt-feedback/daily-health`, {
      headers: { Authorization: `Bearer ${regBody.token}` },
    });
    assert.equal(forbidden.status, 403);

    // X-CBT-Batch-Token works
    const byHeader = await fetch(`${apiBaseUrl}/api/admin/cbt-feedback/daily-health`, {
      headers: { 'X-CBT-Batch-Token': token },
    });
    assert.equal(byHeader.status, 200);
    const headerBody = (await byHeader.json()) as any;
    assert.equal(headerBody.ok, true);
    assert.equal(headerBody.stats?.openCritical, 1);

    // Authorization: Bearer + sinceIso query works
    const byBearer = await fetch(
      `${apiBaseUrl}/api/admin/cbt-feedback/daily-health?sinceIso=2026-12-01T21:15:00Z`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    assert.equal(byBearer.status, 200);
    const bearerBody = (await byBearer.json()) as any;
    assert.equal(bearerBody.ok, true);
    assert.equal(bearerBody.stats?.sinceIso, '2026-12-01T21:15:00Z');
    assert.equal(bearerBody.stats?.totalReportsSince, 1);
    assert.equal(bearerBody.stats?.openCritical, 1);
  });

  it('dispatches POST /api/ops/dev-hq-hourly-report once per KST hour and deduplicates redundant fallback calls without external network calls', async () => {
    sentEmails.length = 0;
    currentNow = new Date('2026-12-08T05:00:00Z'); // 2026-12-08 14:00 KST

    const origGlobalFetch = globalThis.fetch;
    const unexpectedExternalUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith('http://127.0.0.1:')) {
        unexpectedExternalUrls.push(url);
        throw new Error(`Unexpected external fetch during test: ${url}`);
      }
      return origGlobalFetch(input, init);
    }) as typeof fetch;

    try {
      const unauth = await fetch(`${baseUrl}/api/ops/dev-hq-hourly-report`, { method: 'POST' });
      assert.equal(unauth.status, 401);

      const first = await fetch(`${baseUrl}/api/ops/dev-hq-hourly-report`, {
        method: 'POST',
        headers: { 'X-Ops-Token': opsToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(first.status, 200);
      const firstBody = (await first.json()) as any;
      assert.equal(firstBody.ok, true);
      assert.equal(firstBody.status, 'sent');
      assert.equal(firstBody.emailSent, true);
      assert.equal(firstBody.dispatchKey, 'dev-hq-hourly:2026-12-08:14');
      assert.equal(sentEmails.length, 1);

      // Simulated GitHub Actions :17 fallback in the same KST hour must NOT double-send
      currentNow = new Date('2026-12-08T05:17:00Z');
      const second = await fetch(`${baseUrl}/api/ops/dev-hq-hourly-report`, {
        method: 'POST',
        headers: { 'X-Ops-Token': opsToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(second.status, 200);
      const secondBody = (await second.json()) as any;
      assert.equal(secondBody.ok, true);
      assert.equal(secondBody.status, 'already_sent');
      assert.equal(secondBody.emailSent, false);
      assert.equal(sentEmails.length, 1);

      // Two calls at the same moment: one sends, the other never says that it was sent by itself.
      currentNow = new Date('2026-12-08T06:00:00Z');
      const pair = await Promise.all([0, 1].map(async () => {
        const res = await fetch(`${baseUrl}/api/ops/dev-hq-hourly-report`, {
          method: 'POST',
          headers: { 'X-Ops-Token': opsToken, 'Content-Type': 'application/json' },
          body: '{}',
        });
        return ((await res.json()) as any).status as string;
      }));
      assert.equal(sentEmails.length, 2);
      assert.equal(pair.filter((status) => status === 'sent').length, 1);
      assert.ok(pair.some((status) => status === 'sending' || status === 'already_sent'), pair.join());
      assert.deepEqual(unexpectedExternalUrls, []);
    } finally {
      globalThis.fetch = origGlobalFetch;
    }
  });
});

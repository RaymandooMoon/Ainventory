import { deletionBody } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ErrorRequestHandler } from 'express';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-privacy-leaks-api-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'privacy-leaks.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.GCS_SCRATCH_BUCKET;
delete process.env.RESEND_API_KEY;

const [{ default: express }, { createApiRouter }, dbMod, analyticsMod, startMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/productAnalyticsService.js'),
  import('../../server/start.js'),
]);

interface MemberCtx {
  id: number;
  token: string;
  email: string;
}

interface FeedbackRow {
  id: number;
  user_id: string | null;
  user_email: string | null;
  user_display_name: string | null;
  message: string;
  route: string | null;
  device_info: string | null;
  diagnostics_json: string | null;
  triage_summary: string | null;
  triage_recommendation: string | null;
  triage_plan_json: string | null;
  founder_note: string | null;
}

const db = dbMod.default;

describe('API: privacy leak fixes (error log path, analytics allowlist/value filter, feedback erasure)', () => {
  let apiBaseUrl = '';
  let apiServer: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let errBaseUrl = '';
  let errServer: ReturnType<ReturnType<typeof express>['listen']> | null = null;

  async function registerMember(email: string, displayName: string): Promise<MemberCtx> {
    const otpRes = await fetch(`${apiBaseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    const code = String(((await otpRes.json()) as { devOtpCode?: string }).devOtpCode || '');
    const regRes = await fetch(`${apiBaseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code, password: 'Password123!', displayName, gender: 'female' }),
    });
    assert.equal(regRes.status, 201);
    const body = (await regRes.json()) as {
      token: string;
      user: { id: number; email: string };
    };
    return { id: body.user.id, token: body.token, email: body.user.email };
  }

  before(async () => {
    await dbMod.initDb();

    // 실제 API 라우터 서버를 띄운다.
    const apiApp = express();
    apiApp.use('/api', createApiRouter({ outboxDir: path.join(tmpDir, 'outbox') }));
    await new Promise<void>((resolve) => {
      const listener = apiApp.listen(0, '127.0.0.1', () => {
        apiBaseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
        resolve();
      });
      apiServer = listener;
    });

    // server/start.js의 500 오류 미들웨어를 그대로 연결해 경로 로그를 검증한다.
    const appWithRouter = startMod.app as unknown as {
      router?: { stack?: Array<{ handle?: unknown }> };
      _router?: { stack?: Array<{ handle?: unknown }> };
    };
    const stack = appWithRouter.router?.stack ?? appWithRouter._router?.stack ?? [];
    const errorLayer = [...stack]
      .reverse()
      .find((layer) => typeof layer.handle === 'function' && layer.handle.length === 4);
    assert.ok(
      errorLayer && typeof errorLayer.handle === 'function',
      'server/start.js must register a 4-arg error handler'
    );

    const errApp = express();
    errApp.get('/api/test-error-leak', () => {
      const boom = new Error('simulated api crash') as Error & { code?: string };
      boom.code = 'E_LEAK_TEST';
      throw boom;
    });
    errApp.use(errorLayer.handle as ErrorRequestHandler);
    await new Promise<void>((resolve) => {
      const listener = errApp.listen(0, '127.0.0.1', () => {
        errBaseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
        resolve();
      });
      errServer = listener;
    });
  });

  after(async () => {
    if (errServer) await new Promise<void>((resolve) => errServer?.close(() => resolve()));
    if (apiServer) await new Promise<void>((resolve) => apiServer?.close(() => resolve()));
    if (typeof dbMod.closeAndFlushDatabase === 'function') dbMod.closeAndFlushDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('logs API 500 error path without query string in server/start.js', async () => {
    const loggedLines: string[] = [];
    const origError = console.error;
    console.error = (...args: unknown[]) => {
      loggedLines.push(args.map((part) => String(part)).join(' '));
    };
    try {
      const res = await fetch(
        `${errBaseUrl}/api/test-error-leak?token=secret_query_val&email=victim@example.com`
      );
      assert.equal(res.status, 500);
    } finally {
      console.error = origError;
    }

    const joined = loggedLines.join('\n');
    assert.equal(joined.includes('GET /api/test-error-leak code=E_LEAK_TEST'), true);
    assert.equal(joined.includes('?'), false, 'query separator must not appear in error log');
    assert.equal(joined.includes('secret_query_val'), false, 'query token must not leak to logs');
    assert.equal(joined.includes('victim@example.com'), false, 'query email must not leak to logs');
  });

  it('keeps only allowlisted analytics keys and drops email, phone, token, and data URL values', async () => {
    // 시크릿 스캐너 오탐을 피하기 위해 테스트용 토큰 문자열을 조합한다.
    const jwtFixture = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJ1c2VyXzEifQ', 'sigPayload123456'].join('.');
    const bearerFixture = ['Bearer ', 'tok', 'AbCdEf1234567890'].join('');
    const apiKeyFixture = ['sk', '-', 'testFixture1234567890'].join('');
    const hexTokenFixture = 'a1b2c3d4'.repeat(4);
    const dataUrlFixture = ['data:', 'image/png;base64,', 'AAAA'].join('');

    await analyticsMod.recordProductEvents(db, {
      sessionId: 'sess-allowlist-check',
      platform: 'web',
      events: [
        {
          event_name: 'onboarding_complete',
          props: {
            closetChoice: 'capsule',
            photoMode: 'camera',
            customNote: 'should be dropped',
            userMemo: 'not allowlisted',
            extraFlag: true,
          },
        },
        {
          event_name: 'store_check_completed',
          props: {
            category: 'top',
            ratio: '9:16',
            count: 3,
            isPro: false,
            source: 'alice@example.com',
            partner: '010-1234-5678',
            mall: '01012345678',
            climate: '+82 10-9876-5432',
            platform: jwtFixture,
            provider: bearerFixture,
            planKey: apiKeyFixture,
            gapKey: hexTokenFixture,
            action: dataUrlFixture,
            mode: '(415) 555-0199',
          },
        },
        {
          event_name: 'wear_logged',
          props: {
            source: 'only-email@example.com',
            status: '010-2222-3333',
          },
        },
        {
          event_name: 'gap_rec_clicked',
          props: {
            action: 'copy',
            category: 'outer',
            climate: 'mild',
            closetChoice: 'capsule',
            count: 4,
            dayTarget: 'today',
            decision: 'buy',
            format: 'json',
            gapKey: 'beige_trench_coat',
            isPro: true,
            itemCount: 5,
            mall: '29cm',
            mode: 'editorial',
            partner: 'laundrygo',
            photoMode: 'upload',
            planKey: 'pro_monthly',
          },
        },
        {
          event_name: 'resale_kit_exported',
          props: {
            platform: 'danggeun',
            provider: 'portone',
            ratio: '4:5',
            source: 'studio_quick',
            status: 'worn',
            target: 'real',
            unlockOutfitsCount: 7,
          },
        },
      ],
    });

    const rows = (await db
      .prepare(
        `SELECT event_name, props_json FROM product_events
         WHERE session_id = 'sess-allowlist-check'
         ORDER BY id ASC`
      )
      .all()) as Array<{ event_name: string; props_json: string | null }>;

    assert.equal(rows.length, 5);
    assert.deepEqual(JSON.parse(String(rows[0].props_json)), {
      closetChoice: 'capsule',
      photoMode: 'camera',
    });
    assert.deepEqual(JSON.parse(String(rows[1].props_json)), {
      category: 'top',
      ratio: '9:16',
      count: 3,
      isPro: false,
    });
    assert.equal(rows[2].props_json, null);
    assert.deepEqual(JSON.parse(String(rows[3].props_json)), {
      action: 'copy',
      category: 'outer',
      climate: 'mild',
      closetChoice: 'capsule',
      count: 4,
      dayTarget: 'today',
      decision: 'buy',
      format: 'json',
      gapKey: 'beige_trench_coat',
      isPro: true,
      itemCount: 5,
      mall: '29cm',
      mode: 'editorial',
      partner: 'laundrygo',
      photoMode: 'upload',
      planKey: 'pro_monthly',
    });
    assert.deepEqual(JSON.parse(String(rows[4].props_json)), {
      platform: 'danggeun',
      provider: 'portone',
      ratio: '4:5',
      source: 'studio_quick',
      status: 'worn',
      target: 'real',
      unlockOutfitsCount: 7,
    });
  });

  it('empties triage fields, founder_note, and route on member feedback rows during account deletion', async () => {
    const member = await registerMember('feedback_erase_member@example.com', 'Feedback Member');
    const other = await registerMember('feedback_erase_other@example.com', 'Other Member');
    const nowIso = new Date().toISOString();

    const insertSql = `INSERT INTO cbt_feedback_reports (
      user_id, user_email, user_display_name, category, severity, message,
      route, device_info, diagnostics_json, status,
      triage_summary, triage_recommendation, triage_plan_json, founder_note,
      created_at, updated_at
    ) VALUES (?, ?, ?, 'bug', 'normal', ?, ?, 'iOS 19', '{"path":"/closet"}', 'triaged', ?, ?, ?, ?, ?, ?)`;

    // user_id로 연결된 회원 피드백 행을 넣는다.
    await db
      .prepare(insertSql)
      .run(
        String(member.id),
        member.email,
        'Feedback Member',
        'Member bug report text',
        '/closet?owner=private',
        'Summary mentioning member email',
        'Follow up directly with member',
        '{"summary":"fix for member"}',
        'Founder private memo about member',
        nowIso,
        nowIso
      );

    // 이메일만 일치하는 회원 피드백 행도 함께 검증한다.
    await db
      .prepare(insertSql)
      .run(
        null,
        member.email.toUpperCase(),
        'Feedback Member',
        'Email-only matched report',
        '/stats?tab=personal',
        'Email-matched triage summary',
        'Email-matched recommendation',
        '{"summary":"email match plan"}',
        'Email-matched founder note',
        nowIso,
        nowIso
      );

    // 다른 회원 피드백 행은 그대로 유지돼야 한다.
    await db
      .prepare(insertSql)
      .run(
        String(other.id),
        other.email,
        'Other Member',
        'Other member bug report',
        '/calendar',
        'Other triage summary',
        'Other recommendation',
        '{"summary":"other plan"}',
        'Other founder note',
        nowIso,
        nowIso
      );

    const delRes = await fetch(`${apiBaseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify(await deletionBody(apiBaseUrl, member.token)),
    });
    assert.equal(delRes.status, 200);

    const rows = (await db
      .prepare(
        `SELECT id, user_id, user_email, user_display_name, message, route,
                device_info, diagnostics_json, triage_summary, triage_recommendation,
                triage_plan_json, founder_note
         FROM cbt_feedback_reports
         ORDER BY id ASC`
      )
      .all()) as FeedbackRow[];

    assert.equal(rows.length, 3);
    for (const erased of [rows[0], rows[1]]) {
      assert.equal(erased.user_id, null);
      assert.equal(erased.user_email, null);
      assert.equal(erased.user_display_name, null);
      assert.equal(erased.message, '[deleted]');
      assert.equal(erased.device_info, null);
      assert.equal(erased.diagnostics_json, null);
      assert.equal(erased.triage_summary, null);
      assert.equal(erased.triage_recommendation, null);
      assert.equal(erased.triage_plan_json, null);
      assert.equal(erased.founder_note, null);
      assert.equal(erased.route, null);
    }

    assert.equal(rows[2].user_id, String(other.id));
    assert.equal(rows[2].user_email, other.email);
    assert.equal(rows[2].message, 'Other member bug report');
    assert.equal(rows[2].route, '/calendar');
    assert.equal(rows[2].triage_summary, 'Other triage summary');
    assert.equal(rows[2].triage_recommendation, 'Other recommendation');
    assert.equal(rows[2].triage_plan_json, '{"summary":"other plan"}');
    assert.equal(rows[2].founder_note, 'Other founder note');
  });
});

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-devhq-api-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'devhq.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';

const [
  { default: express },
  dbMod,
  { ensureScaleGuardTables },
  { ensureDevHqTables, registerDevHqRoutes, workflowOutcomeLabel },
] = await Promise.all([
  import('express'),
  import('../../server/db.js'),
  import('../../server/rateLimitStore.js'),
  import('../../server/devHqRouter.js'),
]);

describe('[UPM-OPS-05] Dual-Tier Autonomous HQ API (/api/dev-hq/*)', () => {
  let server: http.Server;
  let baseUrl = '';
  let mockSessionUser: { id: number; email: string; role: string; auth_provider?: string } | null =
    null;
  let simulateResendFailure = false;
  const sentEmails: Array<{ subject: string; to: string[] }> = [];
  const chairmanToken = ['chairman', 'test', 'emergency', 'token', '2026', 'secure'].join('_');
  const resendTestKey = ['re', 'devhq', 'test', 'key'].join('_');
  const hashedSessionTaskId = (sessionId: string) =>
    `live-${crypto.createHash('sha256').update(sessionId, 'utf8').digest('hex').slice(0, 12)}`;

  before(async () => {
    await dbMod.initDb();
    await ensureScaleGuardTables(dbMod.default);
    await ensureDevHqTables(dbMod.default);

    const app = express();
    app.use(express.json());
    const router = express.Router();

    registerDevHqRoutes(router, {
      db: dbMod.default,
      env: {
        NODE_ENV: 'test',
        CHAIRMAN_EMAIL: 'raymond@ainvtry.com',
        DEV_HQ_CHAIRMAN_TOKEN: chairmanToken,
        RESEND_API_KEY: resendTestKey,
      },
      resolveOptionalSessionUser: async () => mockSessionUser,
      fetchImpl: (async (url: unknown, init?: RequestInit) => {
        const targetUrl = String(url || '');
        if (!targetUrl.includes('resend.com')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ workflow_runs: [] }),
          } as Response;
        }
        if (simulateResendFailure) {
          return {
            ok: false,
            status: 503,
            text: async () => 'Service Unavailable',
          } as Response;
        }
        const parsed = JSON.parse(String(init?.body || '{}'));
        sentEmails.push({ subject: parsed.subject, to: parsed.to });
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: `re_msg_${sentEmails.length}` }),
        } as Response;
      }) as typeof fetch,
    });

    app.use('/api', router);
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves sanitized Tier-1 Public Investor state and minutes to unauthenticated visitors with 0 confidential fields', async () => {
    mockSessionUser = null;
    const stateRes = await fetch(`${baseUrl}/api/dev-hq/state`);
    assert.equal(stateRes.status, 200);
    const stateBody = await stateRes.json();

    assert.equal(stateBody.tier, 'public_investor');
    assert.equal(stateBody.chairmanAuthenticated, false);
    assert.equal(stateBody.executives.length, 3);
    assert.equal(stateBody.departments.length, 13);
    assert.equal('chairmanLedger' in stateBody, false);
    assert.equal(JSON.stringify(stateBody).includes('만두님'), false);

    const minRes = await fetch(`${baseUrl}/api/dev-hq/minutes`);
    assert.equal(minRes.status, 200);
    const minBody = await minRes.json();
    assert.equal(minBody.tier, 'public_investor');
    assert.equal(minBody.minutes[0].redactedForPublic, true);
    assert.equal('resolutions' in minBody.minutes[0], false);
  });

  it('blocks unauthenticated and regular member POSTs to /api/dev-hq/chairman-command with 403', async () => {
    mockSessionUser = { id: 7, email: 'visitor@example.com', role: 'member' };
    const res = await fetch(`${baseUrl}/api/dev-hq/chairman-command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetWing: 'ALL_WINGS',
        directive: 'Unauthorized command attempt',
        reportChannel: 'CEO_DIRECT_REPORT',
      }),
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.code, 'CHAIRMAN_AUTH_REQUIRED');
  });

  it('unlocks Tier-2 Chairman ledger & dispatches 2-channel Resend reports for verified Chairman OAuth or token without self-DoS', async () => {
    // 1. Valid Chairman emergency token succeeds across >10 consecutive calls without consuming brute-force bucket
    mockSessionUser = null;
    for (let i = 0; i < 10; i += 1) {
      const tokenStateRes = await fetch(`${baseUrl}/api/dev-hq/state`, {
        headers: { 'X-Chairman-Token': chairmanToken },
      });
      assert.equal(tokenStateRes.status, 200);
      const tokenState = await tokenStateRes.json();
      assert.equal(tokenState.tier, 'chairman');
      assert.equal(tokenState.chairmanAuthenticated, true);
      assert.ok(tokenState.chairmanLedger);
      assert.equal(tokenState.chairmanLedger.uscpaMarginGuardTargetPct, 65);
      // Month-to-date Gemini spend (estimate) is chairman-only and always labeled as an estimate.
      assert.equal(tokenState.chairmanLedger.geminiSpend.estimated, true);
      assert.match(tokenState.chairmanLedger.geminiSpend.month, /^\d{4}-\d{2}$/);
      assert.equal(typeof tokenState.chairmanLedger.geminiSpend.costUsd, 'number');
      assert.ok(tokenState.chairmanLedger.geminiSpend.capUsd > 0);
    }

    // 2. Unlock via verified Chairman Google OAuth session & issue directive + Resend report
    mockSessionUser = {
      id: 1,
      email: 'raymond@ainvtry.com',
      role: 'member',
      auth_provider: 'google',
    };

    const directiveText = '가상 사옥 60FPS 프레임 안정성 및 모바일 뷰포트 점검 보고';
    const cmdRes = await fetch(`${baseUrl}/api/dev-hq/chairman-command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        commandType: 'STRATEGIC_DIRECTIVE',
        targetWing: 'CTO_WING',
        directive: directiveText,
        reportChannel: 'CEO_DIRECT_REPORT',
        sendEmailNow: true,
      }),
    });
    assert.equal(cmdRes.status, 201);
    const cmdJson = await cmdRes.json();
    assert.equal(cmdJson.ok, true);
    assert.equal(cmdJson.emailResult.delivered, true);
    assert.equal(sentEmails.length, 1);
    assert.deepEqual(sentEmails[0].to, ['raymond@ainvtry.com']);
    assert.ok(sentEmails[0].subject.startsWith('[iNVTRY CEO 직보]'));

    // 3. Read-after-write verification in chairmanLedger.recentChairmanCommands
    const verifyLedgerRes = await fetch(`${baseUrl}/api/dev-hq/state`);
    const verifyLedgerJson = await verifyLedgerRes.json();
    assert.equal(
      verifyLedgerJson.chairmanLedger.recentChairmanCommands[0].directive,
      directiveText
    );
  });

  it('rejects disallowed targetWing and empty directive payloads with 400 validation codes', async () => {
    mockSessionUser = {
      id: 1,
      email: 'raymond@ainvtry.com',
      role: 'member',
      auth_provider: 'google',
    };

    const badWingRes = await fetch(`${baseUrl}/api/dev-hq/chairman-command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetWing: 'UNKNOWN_WING',
        directive: 'Check target wing allowlist',
        reportChannel: 'CEO_DIRECT_REPORT',
      }),
    });
    assert.equal(badWingRes.status, 400);
    const badWingBody = await badWingRes.json();
    assert.equal(badWingBody.code, 'INVALID_TARGET_WING');

    const emptyDirectiveRes = await fetch(`${baseUrl}/api/dev-hq/chairman-command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetWing: 'ALL_WINGS',
        directive: '   ',
        reportChannel: 'CEO_DIRECT_REPORT',
      }),
    });
    assert.equal(emptyDirectiveRes.status, 400);
    const emptyDirectiveBody = await emptyDirectiveRes.json();
    assert.equal(emptyDirectiveBody.code, 'INVALID_DIRECTIVE');
  });

  it('persists Chairman directive with email_dispatched=0 when Resend upstream returns 503', async () => {
    mockSessionUser = {
      id: 1,
      email: 'raymond@ainvtry.com',
      role: 'member',
      auth_provider: 'google',
    };
    simulateResendFailure = true;
    try {
      const outageDirective = '이메일 게이트웨이 일시 장애 시에도 원장 기록 보존 검증';
      const cmdRes = await fetch(`${baseUrl}/api/dev-hq/chairman-command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetWing: 'ARO_WING',
          directive: outageDirective,
          reportChannel: 'ALL_HANDS_MINUTES_REPORT',
          sendEmailNow: true,
        }),
      });
      assert.equal(cmdRes.status, 201);
      const cmdJson = await cmdRes.json();
      assert.equal(cmdJson.ok, true);
      assert.equal(cmdJson.emailResult.delivered, false);
      assert.equal(cmdJson.emailResult.reason, 'DELIVERY_FAILED');

      const stateRes = await fetch(`${baseUrl}/api/dev-hq/state`);
      const stateJson = await stateRes.json();
      assert.equal(
        stateJson.chairmanLedger.recentChairmanCommands[0].directive,
        outageDirective
      );
      assert.equal(
        Number(stateJson.chairmanLedger.recentChairmanCommands[0].email_dispatched),
        0
      );
    } finally {
      simulateResendFailure = false;
    }
  });

  it('locks out X-Chairman-Token brute-force attempts after 8 failed guesses', async () => {
    mockSessionUser = null;
    for (let attempt = 1; attempt <= 8; attempt += 1) {
      const failRes = await fetch(`${baseUrl}/api/dev-hq/state`, {
        headers: { 'X-Chairman-Token': `wrong_chairman_token_guess_${attempt}_padding_2026` },
      });
      assert.equal(failRes.status, 200);
      const failBody = await failRes.json();
      assert.equal(failBody.tier, 'public_investor');
      assert.equal(failBody.chairmanAuthenticated, false);
    }

    // 9th attempt from the locked IP is rejected even with the valid token during the lockout window
    const lockedRes = await fetch(`${baseUrl}/api/dev-hq/state`, {
      headers: { 'X-Chairman-Token': chairmanToken },
    });
    assert.equal(lockedRes.status, 200);
    const lockedBody = await lockedRes.json();
    assert.equal(lockedBody.tier, 'public_investor');
    assert.equal(lockedBody.chairmanAuthenticated, false);
  });

  it('enforces fail-closed auth, dual-tier redaction, secret scrubbing, and COMPLETE revert on POST /api/dev-hq/agent-telemetry', async () => {
    mockSessionUser = null;

    const unauthRes = await fetch(`${baseUrl}/api/dev-hq/agent-telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'stitch-test-01',
        action: 'START',
        actorIds: ['dept-cto-stitch'],
        source: 'STITCH_MCP',
      }),
    });
    assert.equal(unauthRes.status, 403);

    const startRes = await fetch(`${baseUrl}/api/dev-hq/agent-telemetry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Agent-Telemetry-Token': chairmanToken,
      },
      body: JSON.stringify({
        sessionId: 'stitch-test-01',
        action: 'START',
        actorIds: ['dept-cto-stitch', 'exec-cto'],
        collaboratorId: 'exec-cto',
        source: 'STITCH_MCP',
        titlePublicKo: 'Prism · 디자인 에셋 생성 중',
        titlePublicEn: 'Prism · Generating design assets',
        detailKo: 'Stitch MCP 실행 (/home/antigravity/secret Bearer sk_live_1234567890abcdef)',
        detailEn: 'Running Stitch MCP (/home/antigravity/secret Bearer sk_live_1234567890abcdef)',
        ttlSec: 180,
      }),
    });
    assert.equal(startRes.status, 200);
    const startBody = await startRes.json();
    assert.equal(startBody.status, 'ACTIVE');

    // Tier-1 public investor receives hashed session id and sanitized public title only
    const pubStateRes = await fetch(`${baseUrl}/api/dev-hq/state`);
    const pubState = await pubStateRes.json();
    assert.equal(pubState.liveOperations.mode, 'ACTIVE');
    assert.equal(JSON.stringify(pubState).includes('stitch-test-01'), false);
    const pubLive = pubState.liveOperations.activeTasks.find(
      (t: { id: string }) => t.id === hashedSessionTaskId('stitch-test-01')
    );
    assert.ok(pubLive);
    assert.equal(pubLive.titleKo, 'Prism · 디자인 에셋 생성 중');
    assert.equal(pubLive.outcome, null);
    assert.equal(pubLive.evidence, 'self_reported');

    // Tier-2 Chairman receives scrubbed detail (local paths & tokens redacted)
    mockSessionUser = {
      id: 1,
      email: 'raymond@ainvtry.com',
      role: 'member',
      auth_provider: 'google',
    };
    const chairStateRes = await fetch(`${baseUrl}/api/dev-hq/state`);
    const chairState = await chairStateRes.json();
    const chairLive = chairState.liveOperations.activeTasks.find(
      (t: { id: string }) => t.id === 'live-stitch-test-01'
    );
    assert.ok(chairLive);
    assert.ok(chairLive.titleKo.includes('[workspace]'));
    assert.ok(chairLive.titleKo.includes('[REDACTED]'));
    assert.ok(!chairLive.titleKo.includes('sk_live_'));
    assert.equal(chairLive.outcome, null);
    assert.equal(chairLive.evidence, 'self_reported');

    // COMPLETE pulse immediately removes the active session
    const stopRes = await fetch(`${baseUrl}/api/dev-hq/agent-telemetry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Agent-Telemetry-Token': chairmanToken,
      },
      body: JSON.stringify({
        sessionId: 'stitch-test-01',
        action: 'COMPLETE',
        source: 'STITCH_MCP',
      }),
    });
    assert.equal(stopRes.status, 200);

    const afterStateRes = await fetch(`${baseUrl}/api/dev-hq/state`);
    const afterState = await afterStateRes.json();
    const stillActive = afterState.liveOperations.activeTasks.find(
      (t: { id: string }) => t.id === 'live-stitch-test-01'
    );
    assert.equal(stillActive, undefined);
  });

  it('stores a failed or skipped loop run as such, never as completed', async () => {
    const send = (body: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/dev-hq/agent-telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Telemetry-Token': chairmanToken },
        body: JSON.stringify({ source: 'AUTONOMOUS_LOOP', ...body }),
      });
    for (const [action, status] of [
      ['FAIL', 'FAILED'],
      ['SKIP', 'SKIPPED'],
      ['COMPLETE', 'COMPLETED'],
    ]) {
      const sessionId = `ops-loop-${action}`;
      const started = await send({ sessionId, action: 'START', actorIds: ['exec-ceo'], titlePublicKo: '루프' });
      assert.equal(started.status, 200);
      const ended = await send({ sessionId, action });
      assert.equal(ended.status, 200);
      assert.equal((await ended.json()).status, status);
      const state = await (await fetch(`${baseUrl}/api/dev-hq/state`)).json();
      assert.ok(
        !state.liveOperations.activeTasks.some((t: { id: string }) => t.id === `live-${sessionId}`)
      );
    }
    assert.equal((await send({ sessionId: 'x', action: 'DONE' })).status, 400);
  });

  it('keeps ended sessions ended, handles missing sessions, reports expired as unknown, and redacts chairman details', async () => {
    const send = (body: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/dev-hq/agent-telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Telemetry-Token': chairmanToken },
        body: JSON.stringify({ source: 'AUTONOMOUS_LOOP', ...body }),
      });

    // 1. COMPLETE/FAIL/SKIP for a missing session answers UNKNOWN_SESSION, and remembers the end persistently
    const missingRes = await send({ sessionId: 'missing-session-never-started', action: 'COMPLETE' });
    assert.equal(missingRes.status, 200);
    assert.deepEqual(await missingRes.json(), {
      ok: true,
      sessionId: 'missing-session-never-started',
      status: 'UNKNOWN_SESSION',
    });
    const missingRow = await dbMod.default
      .prepare('SELECT status, actor_ids_json FROM dev_hq_live_sessions WHERE session_id = ?')
      .get('missing-session-never-started');
    assert.equal(missingRow?.status, 'COMPLETED');
    assert.equal(missingRow?.actor_ids_json, '[]');
    const lateStartAfterMissingComplete = await send({
      sessionId: 'missing-session-never-started',
      action: 'START',
      actorIds: ['exec-cto'],
      titlePublicKo: '늦은 시작 시도',
    });
    assert.equal(lateStartAfterMissingComplete.status, 200);
    assert.deepEqual(await lateStartAfterMissingComplete.json(), {
      ok: true,
      sessionId: 'missing-session-never-started',
      status: 'INACTIVE',
    });

    const missingFailRes = await send({ sessionId: 'missing-fail-before-start', action: 'FAIL' });
    assert.equal(missingFailRes.status, 200);
    assert.deepEqual(await missingFailRes.json(), {
      ok: true,
      sessionId: 'missing-fail-before-start',
      status: 'UNKNOWN_SESSION',
    });
    const lateStartAfterMissingFail = await send({
      sessionId: 'missing-fail-before-start',
      action: 'START',
      actorIds: ['exec-cto'],
      titlePublicKo: '실패 뒤 늦은 시작',
    });
    assert.equal(lateStartAfterMissingFail.status, 200);
    assert.deepEqual(await lateStartAfterMissingFail.json(), {
      ok: true,
      sessionId: 'missing-fail-before-start',
      status: 'INACTIVE',
    });

    // 2. Late START after FAIL must not reopen the session
    const privateDetailKo = '의장님 전용 내부 실패 상세';
    const privateDetailEn = 'Chairman-only internal failure detail';
    assert.equal(
      (
        await send({
          sessionId: 'late-start-after-fail',
          action: 'START',
          actorIds: ['exec-cto'],
          titlePublicKo: '배포 점검',
          titlePublicEn: 'Deploy check',
          detailKo: privateDetailKo,
          detailEn: privateDetailEn,
        })
      ).status,
      200
    );
    const failRes = await send({ sessionId: 'late-start-after-fail', action: 'FAIL' });
    assert.equal(failRes.status, 200);
    assert.equal((await failRes.json()).status, 'FAILED');

    const lateStartRes = await send({
      sessionId: 'late-start-after-fail',
      action: 'START',
      actorIds: ['exec-cto'],
      titlePublicKo: '재시작 시도',
    });
    assert.equal(lateStartRes.status, 200);
    assert.deepEqual(await lateStartRes.json(), {
      ok: true,
      sessionId: 'late-start-after-fail',
      status: 'INACTIVE',
    });
    const failedRow = await dbMod.default
      .prepare('SELECT status FROM dev_hq_live_sessions WHERE session_id = ?')
      .get('late-start-after-fail');
    assert.equal(failedRow?.status, 'FAILED');

    // 3. FAIL then COMPLETE: first end wins and returns unchanged: true
    assert.equal(
      (
        await send({
          sessionId: 'fail-then-complete',
          action: 'START',
          actorIds: ['exec-ceo'],
          titlePublicKo: '첫 종료 우선 테스트',
          titlePublicEn: 'First end wins test',
        })
      ).status,
      200
    );
    assert.equal((await (await send({ sessionId: 'fail-then-complete', action: 'FAIL' })).json()).status, 'FAILED');
    const secondEndRes = await send({ sessionId: 'fail-then-complete', action: 'COMPLETE' });
    assert.equal(secondEndRes.status, 200);
    assert.deepEqual(await secondEndRes.json(), {
      ok: true,
      sessionId: 'fail-then-complete',
      status: 'FAILED',
      unchanged: true,
    });

    // 4. Expiry without an end report yields outcome 'unknown' and honest titles, excluding >24h rows
    const expiredPrivateKo = '만료된 세션 의장 전용 상세';
    const expiredPrivateEn = 'Expired session chairman-only detail';
    assert.equal(
      (
        await send({
          sessionId: 'expired-no-end',
          action: 'START',
          actorIds: ['dept-cto-backend'],
          titlePublicKo: '만료 공개 작업',
          titlePublicEn: 'Expired public task',
          detailKo: expiredPrivateKo,
          detailEn: expiredPrivateEn,
        })
      ).status,
      200
    );
    await dbMod.default
      .prepare('UPDATE dev_hq_live_sessions SET expires_at_ms = ? WHERE session_id = ?')
      .run(Date.now() - 1000, 'expired-no-end');

    const olderThan24h = Date.now() - 25 * 60 * 60 * 1000;
    await dbMod.default
      .prepare(
        `INSERT INTO dev_hq_live_sessions
         (session_id, actor_ids_json, collaborator_id, source, status,
          title_public_ko, title_public_en, detail_chairman_ko, detail_chairman_en,
          updated_at_ms, expires_at_ms)
         VALUES (?, ?, NULL, 'AUTONOMOUS_LOOP', 'EXPIRED', '오래된 만료', 'Old expired', '오래된 만료 상세', 'Old expired detail', ?, ?)`
      )
      .run('expired-older-than-24h', JSON.stringify(['exec-cto']), olderThan24h, olderThan24h);

    // Public tier sees public titles only, never chairman detail text
    mockSessionUser = null;
    const pubState = await (await fetch(`${baseUrl}/api/dev-hq/state`)).json();
    const pubRecent = pubState.liveOperations.recentCompletedTasks as Array<{
      id: string;
      status: string;
      outcome: string | null;
      evidence: string;
      titleKo: string;
      titleEn: string;
      timestamp: string;
    }>;
    assert.ok(pubRecent.length <= 6);
    for (let i = 1; i < pubRecent.length; i += 1) {
      assert.ok(Date.parse(pubRecent[i - 1].timestamp) >= Date.parse(pubRecent[i].timestamp));
    }
    assert.equal(pubRecent.some((t) => t.id === hashedSessionTaskId('expired-older-than-24h')), false);
    assert.equal(pubRecent.some((t) => t.id === hashedSessionTaskId('missing-session-never-started')), false);
    assert.equal(pubRecent.some((t) => t.id === hashedSessionTaskId('missing-fail-before-start')), false);
    assert.equal(JSON.stringify(pubState).includes('late-start-after-fail'), false);
    assert.equal(JSON.stringify(pubState).includes('fail-then-complete'), false);
    assert.equal(JSON.stringify(pubState).includes('expired-no-end'), false);
    assert.equal(JSON.stringify(pubState).includes(privateDetailKo), false);
    assert.equal(JSON.stringify(pubState).includes(privateDetailEn), false);
    assert.equal(JSON.stringify(pubState).includes(expiredPrivateKo), false);
    assert.equal(JSON.stringify(pubState).includes(expiredPrivateEn), false);

    const pubLateFail = pubRecent.find((t) => t.id === hashedSessionTaskId('late-start-after-fail'));
    assert.ok(pubLateFail);
    assert.equal(pubLateFail.outcome, 'failed');
    assert.equal(pubLateFail.evidence, 'self_reported');
    assert.equal(pubLateFail.titleKo, '배포 점검');

    const pubFirstEnd = pubRecent.find((t) => t.id === hashedSessionTaskId('fail-then-complete'));
    assert.ok(pubFirstEnd);
    assert.equal(pubFirstEnd.outcome, 'failed');
    assert.equal(pubFirstEnd.evidence, 'self_reported');

    const pubExpired = pubRecent.find((t) => t.id === hashedSessionTaskId('expired-no-end'));
    assert.ok(pubExpired);
    assert.equal(pubExpired.status, 'RECENT_COMPLETED');
    assert.equal(pubExpired.outcome, 'unknown');
    assert.equal(pubExpired.evidence, 'self_reported');
    assert.ok(pubExpired.titleKo.includes('끝났는지 모름'));
    assert.ok(pubExpired.titleKo.includes('만료 공개 작업'));
    assert.ok(pubExpired.titleEn.includes('Ended without a report'));
    assert.ok(pubExpired.titleEn.includes('Expired public task'));

    // Chairman tier sees chairman details on ended and expired sessions
    mockSessionUser = {
      id: 1,
      email: 'raymond@ainvtry.com',
      role: 'member',
      auth_provider: 'google',
    };
    const chairState = await (await fetch(`${baseUrl}/api/dev-hq/state`)).json();
    const chairRecent = chairState.liveOperations.recentCompletedTasks as typeof pubRecent;
    const chairLateFail = chairRecent.find((t) => t.id === 'live-late-start-after-fail');
    assert.ok(chairLateFail);
    assert.equal(chairLateFail.titleKo, privateDetailKo);
    const chairExpired = chairRecent.find((t) => t.id === 'live-expired-no-end');
    assert.ok(chairExpired);
    assert.ok(chairExpired.titleKo.includes('끝났는지 모름'));
    assert.ok(chairExpired.titleKo.includes(expiredPrivateKo));
    assert.ok(chairExpired.titleEn.includes('Ended without a report'));
    assert.ok(chairExpired.titleEn.includes(expiredPrivateEn));
    mockSessionUser = null;
  });

  it('replaces sensitive public titles entirely on write and read without rewriting older rows', async () => {
    mockSessionUser = null;
    const send = (body: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/dev-hq/agent-telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Telemetry-Token': chairmanToken },
        body: JSON.stringify(body),
      });

    const cases = [
      '문의 user@example.com 전달',
      '연락 010-1234-5678 확인',
      '대표번호 +82 10 1234 5678',
      '해외 +1 (415) 555-0199 연락',
      '콜백 https://ainvtry.com/cb?token=abc',
      'PAT github_pat_11ABCDEFG12345',
      'GH ghp_1234567890abcdef',
      'OpenAI sk-proj-1234567890',
      'Google AIzaSyDummyKey12345',
      'Slack xoxb-123456-abcdef',
      'JWT eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig',
      'ID abcdefghijkl123456789012',
    ];

    for (let i = 0; i < cases.length; i += 1) {
      const sessionId = `sanitize-write-${i}`;
      const res = await send({
        sessionId,
        action: 'START',
        actorIds: ['dept-cto-stitch'],
        source: 'STITCH_MCP',
        titlePublicKo: cases[i],
        titlePublicEn: cases[i],
      });
      assert.equal(res.status, 200, cases[i]);
      const row = await dbMod.default
        .prepare('SELECT title_public_ko, title_public_en FROM dev_hq_live_sessions WHERE session_id = ?')
        .get(sessionId);
      assert.equal(row?.title_public_ko, '디자인 작업', cases[i]);
      assert.equal(row?.title_public_en, 'Design task', cases[i]);
    }

    // Legacy stored row with sensitive data must be sanitized on read without rewriting DB
    const legacyNow = Date.now();
    const legacyTitleKo = '구형 고객 user@example.com 전화 010-9876-5432';
    const legacyTitleEn = 'Legacy https://example.com/a?b=1 sk-abcdef123456';
    await dbMod.default
      .prepare(
        `INSERT INTO dev_hq_live_sessions
         (session_id, actor_ids_json, collaborator_id, source, status,
          title_public_ko, title_public_en, detail_chairman_ko, detail_chairman_en,
          updated_at_ms, expires_at_ms)
         VALUES (?, ?, NULL, 'AGENT_TASK', 'COMPLETED', ?, ?, '내부 상세', 'Internal detail', ?, ?)`
      )
      .run('legacy-sensitive-ended', JSON.stringify(['exec-cto']), legacyTitleKo, legacyTitleEn, legacyNow, legacyNow);

    const pubState = await (await fetch(`${baseUrl}/api/dev-hq/state`)).json();
    const pubLegacy = pubState.liveOperations.recentCompletedTasks.find(
      (t: { id: string }) => t.id === hashedSessionTaskId('legacy-sensitive-ended')
    );
    assert.ok(pubLegacy);
    assert.equal(pubLegacy.titleKo, '에이전트 작업');
    assert.equal(pubLegacy.titleEn, 'Agent task');

    const storedAfterRead = await dbMod.default
      .prepare('SELECT title_public_ko, title_public_en FROM dev_hq_live_sessions WHERE session_id = ?')
      .get('legacy-sensitive-ended');
    assert.equal(storedAfterRead?.title_public_ko, legacyTitleKo);
    assert.equal(storedAfterRead?.title_public_en, legacyTitleEn);
  });

  it('rejects HEARTBEAT and START for expired sessions with 409 EXPIRED_SESSION and deduplicates repeated active START messages', async () => {
    const send = (body: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/dev-hq/agent-telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Telemetry-Token': chairmanToken },
        body: JSON.stringify({ source: 'AGENT_TASK', ...body }),
      });

    const repeatId = 'repeat-active-start';
    const firstStart = await send({
      sessionId: repeatId,
      action: 'START',
      actorIds: ['exec-cto'],
      titlePublicKo: '반복 시작 테스트',
      ttlSec: 60,
    });
    assert.equal(firstStart.status, 200);
    const beforeRow = await dbMod.default
      .prepare('SELECT expires_at_ms, updated_at_ms FROM dev_hq_live_sessions WHERE session_id = ?')
      .get(repeatId);
    const countBefore = await dbMod.default
      .prepare(`SELECT COUNT(*) AS cnt FROM dev_hq_ain_talk_messages WHERE body_ko LIKE '반복 시작 테스트%'`)
      .get();
    assert.equal(Number(countBefore?.cnt || 0), 1);

    const secondStart = await send({
      sessionId: repeatId,
      action: 'START',
      actorIds: ['exec-cto'],
      titlePublicKo: '변경되면 안 되는 제목',
      ttlSec: 240,
    });
    assert.equal(secondStart.status, 200);
    const afterRow = await dbMod.default
      .prepare('SELECT title_public_ko, expires_at_ms, updated_at_ms FROM dev_hq_live_sessions WHERE session_id = ?')
      .get(repeatId);
    assert.equal(afterRow?.title_public_ko, '반복 시작 테스트');
    assert.equal(Number(afterRow?.updated_at_ms), Number(beforeRow?.updated_at_ms));
    assert.ok(Number(afterRow?.expires_at_ms) > Number(beforeRow?.expires_at_ms));
    const countAfter = await dbMod.default
      .prepare(`SELECT COUNT(*) AS cnt FROM dev_hq_ain_talk_messages WHERE body_ko LIKE '반복 시작 테스트%'`)
      .get();
    assert.equal(Number(countAfter?.cnt || 0), 1);

    // Expire the session and verify neither HEARTBEAT nor START revives it
    await dbMod.default
      .prepare('UPDATE dev_hq_live_sessions SET expires_at_ms = ? WHERE session_id = ?')
      .run(Date.now() - 5000, repeatId);

    const hbRes = await send({ sessionId: repeatId, action: 'HEARTBEAT', actorIds: ['exec-cto'] });
    assert.equal(hbRes.status, 409);
    const hbBody = await hbRes.json();
    assert.equal(hbBody.ok, false);
    assert.equal(hbBody.code, 'EXPIRED_SESSION');

    const startExpiredRes = await send({ sessionId: repeatId, action: 'START', actorIds: ['exec-cto'] });
    assert.equal(startExpiredRes.status, 409);
    const startExpiredBody = await startExpiredRes.json();
    assert.equal(startExpiredBody.ok, false);
    assert.equal(startExpiredBody.code, 'EXPIRED_SESSION');

    const stillExpired = await dbMod.default
      .prepare('SELECT status FROM dev_hq_live_sessions WHERE session_id = ?')
      .get(repeatId);
    assert.equal(stillExpired?.status, 'EXPIRED');
  });

  it('shows recent commits as unknown without deploy claims, keeps bad dates null, and marks directives as received', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    const now = Date.now();
    const ghApp = express();
    const ghRouter = express.Router();
    const commitTestDb = {
      exec: async () => {},
      prepare: (sql: string) => ({
        run: async () => ({ changes: 0 }),
        get: async () => undefined,
        all: async () => {
          if (sql.includes('dev_hq_chairman_commands')) {
            return [
              {
                id: 901,
                command_type: 'STRATEGIC_DIRECTIVE',
                target_wing: 'CTO_WING',
                directive: '배포 확인 대기',
                created_at: new Date(now - 60_000).toISOString(),
              },
            ];
          }
          return [];
        },
      }),
    };
    registerDevHqRoutes(ghRouter, {
      db: commitTestDb,
      env: {
        NODE_ENV: 'development',
        DEV_HQ_DISABLE_GITHUB_POLL: '0',
        GITHUB_REPOSITORY: 'RaymandooMoon/Ainventory-honest-test',
      },
      fetchImpl: (async (url: unknown) => {
        const target = String(url || '');
        if (target.includes('/actions/runs')) {
          return { ok: true, status: 200, json: async () => ({ workflow_runs: [] }) } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              sha: 'cafebabe1234567',
              commit: { message: 'feat: recent commit check', author: { date: new Date(now - 60_000).toISOString() } },
            },
            {
              sha: '0badcafe1234567',
              commit: { message: 'fix: missing date commit', author: { date: 'not-a-date' } },
            },
            {
              sha: 'feedface1234567',
              commit: { message: 'leak user@example.com secret', author: {} },
            },
          ],
        } as Response;
      }) as typeof fetch,
    });
    ghApp.use('/api', ghRouter);
    const ghServer = http.createServer(ghApp);
    await new Promise<void>((resolve) => ghServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = ghServer.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const res = await fetch(`http://127.0.0.1:${port}/api/dev-hq/state`);
      assert.equal(res.status, 200);
      const body = await res.json();
      const active = body.liveOperations.activeTasks as Array<{ id: string; source: string; titleKo: string }>;
      const recent = body.liveOperations.recentCompletedTasks as Array<{
        id: string;
        outcome: string | null;
        titleKo: string;
        timestamp: string | null;
      }>;

      assert.equal(active.some((t) => t.source === 'GIT_COMMIT'), false);
      const freshCommit = recent.find((t) => t.id === 'git-cafebab');
      assert.ok(freshCommit);
      assert.equal(freshCommit.outcome, 'unknown');
      assert.ok(freshCommit.titleKo.startsWith('최근 커밋'));
      assert.equal(freshCommit.titleKo.includes('배포 검증'), false);

      const invalidDateCommit = recent.find((t) => t.id === 'git-0badcaf');
      assert.ok(invalidDateCommit);
      assert.equal(invalidDateCommit.timestamp, null);
      assert.equal(invalidDateCommit.outcome, 'unknown');

      const missingDateCommit = recent.find((t) => t.id === 'git-feedfac');
      assert.ok(missingDateCommit);
      assert.equal(missingDateCommit.timestamp, null);
      assert.equal(missingDateCommit.titleKo.includes('user@example.com'), false);
      assert.equal(missingDateCommit.titleKo, '최근 커밋 (feedfac)');

      const directiveTasks = active.filter((t) => t.source === 'CHAIRMAN_DIRECTIVE');
      assert.ok(directiveTasks.length > 0);
      for (const task of directiveTasks) {
        assert.ok(task.titleKo.includes('지시 접수됨'));
        assert.equal(task.titleKo.includes('집행 중'), false);
      }
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      await new Promise<void>((resolve) => ghServer.close(() => resolve()));
    }
  });

  it('names workflow outcomes accurately and never marks a failed GitHub run as success', async () => {
    assert.deepEqual(workflowOutcomeLabel('failure'), { outcome: 'failed', ko: '실패', en: 'failed' });
    assert.deepEqual(workflowOutcomeLabel('timed_out'), { outcome: 'failed', ko: '실패', en: 'failed' });
    assert.deepEqual(workflowOutcomeLabel('startup_failure'), { outcome: 'failed', ko: '실패', en: 'failed' });
    assert.deepEqual(workflowOutcomeLabel('cancelled'), { outcome: 'cancelled', ko: '취소', en: 'cancelled' });
    assert.deepEqual(workflowOutcomeLabel('skipped'), { outcome: 'skipped', ko: '건너뜀', en: 'skipped' });
    assert.deepEqual(workflowOutcomeLabel('neutral'), { outcome: 'unknown', ko: '종료', en: 'ended' });
    assert.deepEqual(workflowOutcomeLabel('stale'), { outcome: 'unknown', ko: '종료', en: 'ended' });
    assert.deepEqual(workflowOutcomeLabel('action_required'), { outcome: 'unknown', ko: '종료', en: 'ended' });
    assert.deepEqual(workflowOutcomeLabel('success'), { outcome: 'success', ko: '완료', en: 'done' });
    assert.deepEqual(workflowOutcomeLabel(null), { outcome: 'unknown', ko: '종료', en: 'ended' });

    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    const ghApp = express();
    const ghRouter = express.Router();
    const now = Date.now();
    registerDevHqRoutes(ghRouter, {
      db: null,
      env: {
        NODE_ENV: 'development',
        DEV_HQ_DISABLE_GITHUB_POLL: '0',
        GITHUB_REPOSITORY: 'RaymandooMoon/Ainventory',
      },
      fetchImpl: (async (url: unknown) => {
        const target = String(url || '');
        if (target.includes('/actions/runs')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              workflow_runs: [
                { id: 101, name: 'CI', status: 'completed', conclusion: 'failure', updated_at: new Date(now - 1000).toISOString() },
                { id: 102, name: 'E2E', status: 'completed', conclusion: 'timed_out', updated_at: new Date(now - 2000).toISOString() },
                { id: 103, name: 'Boot', status: 'completed', conclusion: 'startup_failure', updated_at: new Date(now - 3000).toISOString() },
                { id: 104, name: 'Check', status: 'completed', conclusion: 'neutral', updated_at: new Date(now - 4000).toISOString() },
              ],
            }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              sha: 'deadbeef1234567',
              commit: { message: 'fix: server guard', author: { date: new Date(now - 30 * 60_000).toISOString() } },
            },
          ],
        } as Response;
      }) as typeof fetch,
    });
    ghApp.use('/api', ghRouter);
    const ghServer = http.createServer(ghApp);
    await new Promise<void>((resolve) => ghServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = ghServer.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const res = await fetch(`http://127.0.0.1:${port}/api/dev-hq/state`);
      assert.equal(res.status, 200);
      const body = await res.json();
      const recent = body.liveOperations.recentCompletedTasks as Array<{
        id: string;
        outcome: string | null;
        evidence: string;
      }>;
      assert.equal(recent.length, 5);
      for (const failedId of ['gh-run-101', 'gh-run-102', 'gh-run-103']) {
        const entry = recent.find((t) => t.id === failedId);
        assert.ok(entry);
        assert.equal(entry.outcome, 'failed');
        assert.notEqual(entry.outcome, 'success');
        assert.equal(entry.evidence, 'measured');
      }
      const neutralEntry = recent.find((t) => t.id === 'gh-run-104');
      assert.ok(neutralEntry);
      assert.equal(neutralEntry.outcome, 'unknown');
      assert.equal(neutralEntry.evidence, 'measured');
      const commitEntry = recent.find((t) => t.id === 'git-deadbee');
      assert.ok(commitEntry);
      assert.equal(commitEntry.outcome, 'unknown');
      assert.equal(commitEntry.evidence, 'measured');
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      await new Promise<void>((resolve) => ghServer.close(() => resolve()));
    }
  });

  it('persists AIN Talk messages with @mention replies and enforces CISA dual-tier redaction on private rooms', async () => {
    // 1. Unauthenticated user cannot post or read private finance room
    mockSessionUser = null;
    const unauthPost = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: 'all-hands', body: 'Unauthorized chat' }),
    });
    assert.equal(unauthPost.status, 403);

    const unauthPrivate = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages?roomId=finance`);
    assert.equal(unauthPrivate.status, 403);

    // 2. Chairman posts to private finance room & public design room with @Prism mention
    mockSessionUser = {
      id: 1,
      email: 'raymond@ainvtry.com',
      role: 'member',
      auth_provider: 'google',
    };
    const privPost = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: 'finance', body: 'USCPA 마진 방어선 확인 부탁해요' }),
    });
    assert.equal(privPost.status, 201);

    const designPost = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: 'design', body: '@Prism 다크모드 여백 점검해 주세요' }),
    });
    assert.equal(designPost.status, 201);
    const designJson = await designPost.json();
    assert.equal(designJson.ok, true);
    assert.equal(designJson.reply.senderName, 'Prism');

    // 3. Unauthenticated GET /messages only sees public messages, never private finance room
    mockSessionUser = null;
    const pubListRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages`);
    assert.equal(pubListRes.status, 200);
    const pubList = await pubListRes.json();
    assert.equal(pubList.messages.some((m: { roomId: string }) => m.roomId === 'finance'), false);
    assert.equal(pubList.messages.some((m: { roomId: string }) => m.roomId === 'design'), true);
  });

  it('guards AIN Talk agent-inbox and agent-reply with CISA bridge token, tracks completion, and dispatches CEO email', async () => {
    // 1. Unauthenticated requests rejected with 403
    const unauthInbox = await fetch(`${baseUrl}/api/dev-hq/ain-talk/agent-inbox`);
    assert.equal(unauthInbox.status, 403);

    const unauthReply = await fetch(`${baseUrl}/api/dev-hq/ain-talk/agent-reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: 'ceo-dm', bodyKo: 'Unauthorized reply' }),
    });
    assert.equal(unauthReply.status, 403);

    // 2. Authorized bridge fetches pending Chairman directives from earlier test
    const inboxRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/agent-inbox`, {
      headers: { Authorization: `Bearer ${chairmanToken}` },
    });
    assert.equal(inboxRes.status, 200);
    const inboxData = await inboxRes.json();
    assert.equal(inboxData.ok, true);
    assert.ok(inboxData.count >= 2);
    const pendingIds = inboxData.directives.map((d: { id: number }) => d.id);

    // 3. Post completion reply, mark directives completed, and dispatch email
    const emailsBefore = sentEmails.length;
    const replyRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/agent-reply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${chairmanToken}`,
      },
      body: JSON.stringify({
        roomId: 'finance',
        outcome: 'completed',
        directiveMessageIds: pendingIds,
        bodyKo: '의장님 지시하신 마진 방어선 및 다크모드 여백 점검 완료 후 배포했습니다.',
        commitSha: 'abc1234',
        sendEmail: true,
        emailSubject: 'AIN Talk 지시 처리 완료 보고',
      }),
    });
    assert.equal(replyRes.status, 201);
    const replyData = await replyRes.json();
    assert.equal(replyData.ok, true);
    assert.deepEqual(replyData.markedDirectiveIds, pendingIds);
    assert.equal(replyData.emailDispatched, true);
    assert.equal(sentEmails.length, emailsBefore + 1);

    // 4. Subsequent pending inbox query returns 0 pending directives
    const afterRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/agent-inbox`, {
      headers: { Authorization: `Bearer ${chairmanToken}` },
    });
    assert.equal(afterRes.status, 200);
    const afterData = await afterRes.json();
    assert.equal(afterData.count, 0);
  });

  it('dispatches HMAC-signed 1-click approval email on AIN Talk directive and enforces GET read-only + POST execution', async () => {
    mockSessionUser = {
      id: 1,
      email: 'raymond@ainvtry.com',
      role: 'member',
      auth_provider: 'google',
    };
    const emailsBefore = sentEmails.length;
    const postRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId: 'ceo-dm',
        body: '책상 꾸미기 기능 배포 승인 요청해줘',
        requestApprovalEmail: true,
      }),
    });
    assert.equal(postRes.status, 201);
    const postJson = await postRes.json();
    assert.equal(postJson.approvalEmailSent, true);
    assert.equal(sentEmails.length, emailsBefore + 1);
    assert.ok(typeof postJson.approvalUrl === 'string' && postJson.approvalUrl.includes('/approve?sig='));

    const parsedUrl = new URL(postJson.approvalUrl);
    const sig = parsedUrl.searchParams.get('sig') || '';
    const exp = parsedUrl.searchParams.get('exp') || '';
    const dirId = postJson.message.id;

    // Tampered signature rejected with 403
    const badGet = await fetch(`${baseUrl}/api/dev-hq/ain-talk/directives/${dirId}/approve?sig=bad&exp=${exp}`);
    assert.equal(badGet.status, 403);

    // Valid GET renders read-only HTML confirmation form with zero inline <script>
    const okGet = await fetch(`${baseUrl}/api/dev-hq/ain-talk/directives/${dirId}/approve?sig=${sig}&exp=${exp}`);
    assert.equal(okGet.status, 200);
    const html = await okGet.text();
    assert.ok(html.includes('승인하고 자율 개발 실행'));
    assert.equal(html.includes('<script'), false);

    // Valid POST executes approval and posts status to AIN Talk
    mockSessionUser = null;
    const okPost = await fetch(`${baseUrl}/api/dev-hq/ain-talk/directives/${dirId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sig, exp, approval_mode: 'auto_deploy', chairman_note: '바로 진행' }),
    });
    assert.equal(okPost.status, 200);
    const execJson = await okPost.json();
    assert.equal(execJson.ok, true);
    assert.equal(execJson.directiveId, dirId);
  });

  it('persists AIN Talk image attachments and serves live Chairman Dev Monitor dashboard data with dual-tier redaction', async () => {
    mockSessionUser = {
      id: 1,
      email: 'raymond@ainvtry.com',
      role: 'member',
      auth_provider: 'google',
    };
    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
    const postRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId: 'design',
        body: '시안 스크린샷 첨부합니다',
        attachmentUrl: tinyPng,
        attachmentName: 'mockup.png',
        attachmentMime: 'image/png',
      }),
    });
    assert.equal(postRes.status, 201);
    const postJson = await postRes.json();
    assert.equal(postJson.message.attachmentName, 'mockup.png');
    assert.equal(postJson.message.attachmentUrl, tinyPng);

    // Chairman GET /dev-monitor sees full directive status list
    const chairMon = await fetch(`${baseUrl}/api/dev-hq/dev-monitor`);
    assert.equal(chairMon.status, 200);
    const chairJson = await chairMon.json();
    assert.equal(chairJson.ok, true);
    assert.equal(chairJson.chairmanAuthenticated, true);
    assert.ok(Array.isArray(chairJson.directives) && chairJson.directives.length > 0);

    // Public visitor GET /dev-monitor gets redacted empty directives array
    mockSessionUser = null;
    const pubMon = await fetch(`${baseUrl}/api/dev-hq/dev-monitor`);
    assert.equal(pubMon.status, 200);
    const pubJson = await pubMon.json();
    assert.equal(pubJson.ok, true);
    assert.equal(pubJson.chairmanAuthenticated, false);
    assert.deepEqual(pubJson.directives, []);
  });

  it('filters unknown actorIds and collaboratorId from public GET /api/dev-hq/state while preserving them for signed-in Chairman', async () => {
    const now = Date.now();
    let viewer: { id: number; email: string; role: string; auth_provider: string } | null = null;
    const rosterDb = {
      exec: async () => {},
      prepare: (sql: string) => ({
        run: async () => ({ changes: 0 }),
        get: async () => undefined,
        all: async () => {
          if (sql.includes("WHERE status = 'ACTIVE'")) {
            return [
              {
                session_id: 'roster-mixed-active',
                actor_ids_json: JSON.stringify(['exec-cto', 'ghost-internal']),
                collaborator_id: 'ghost-collab',
                source: 'AGENT_TASK',
                status: 'ACTIVE',
                title_public_ko: '혼합 담당자 작업',
                title_public_en: 'Mixed actor task',
                detail_chairman_ko: '혼합 담당자 상세',
                detail_chairman_en: 'Mixed actor detail',
                updated_at_ms: now,
                expires_at_ms: now + 60_000,
              },
              {
                session_id: 'roster-unknown-active',
                actor_ids_json: JSON.stringify(['ghost-only']),
                collaborator_id: 'exec-ceo',
                source: 'AGENT_TASK',
                status: 'ACTIVE',
                title_public_ko: '미등록 담당자 작업',
                title_public_en: 'Unknown actor task',
                detail_chairman_ko: '미등록 담당자 상세',
                detail_chairman_en: 'Unknown actor detail',
                updated_at_ms: now - 1000,
                expires_at_ms: now + 60_000,
              },
            ];
          }
          if (sql.includes("WHERE status IN ('COMPLETED', 'FAILED', 'SKIPPED')")) {
            return [
              {
                session_id: 'roster-mixed-ended',
                actor_ids_json: JSON.stringify(['dept-cto-qc', 'internal-bot']),
                collaborator_id: 'internal-lead',
                source: 'AGENT_TASK',
                status: 'COMPLETED',
                title_public_ko: '종료 혼합 담당자 작업',
                title_public_en: 'Ended mixed actor task',
                detail_chairman_ko: '종료 혼합 상세',
                detail_chairman_en: 'Ended mixed detail',
                updated_at_ms: now - 2000,
                expires_at_ms: now - 2000,
              },
            ];
          }
          return [];
        },
      }),
    };
    const rosterApp = express();
    const rosterRouter = express.Router();
    registerDevHqRoutes(rosterRouter, {
      db: rosterDb,
      env: { NODE_ENV: 'test', CHAIRMAN_EMAIL: 'raymond@ainvtry.com' },
      resolveOptionalSessionUser: async () => viewer,
    });
    rosterApp.use('/api', rosterRouter);
    const rosterServer = http.createServer(rosterApp);
    await new Promise<void>((resolve) => rosterServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = rosterServer.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;

      const pubRes = await fetch(`http://127.0.0.1:${port}/api/dev-hq/state`);
      assert.equal(pubRes.status, 200);
      const pubBody = await pubRes.json();
      assert.equal(pubBody.liveOperations.activeTaskCount, 1);
      assert.equal(pubBody.liveOperations.mode, 'ACTIVE');
      const pubMixedActive = pubBody.liveOperations.activeTasks.find(
        (t: { id: string }) => t.id === hashedSessionTaskId('roster-mixed-active')
      );
      assert.ok(pubMixedActive);
      assert.deepEqual(pubMixedActive.actorIds, ['exec-cto']);
      assert.equal(pubMixedActive.collaboratorId, null);
      assert.equal(
        pubBody.liveOperations.activeTasks.some(
          (t: { id: string }) => t.id === hashedSessionTaskId('roster-unknown-active')
        ),
        false
      );
      const pubMixedEnded = pubBody.liveOperations.recentCompletedTasks.find(
        (t: { id: string }) => t.id === hashedSessionTaskId('roster-mixed-ended')
      );
      assert.ok(pubMixedEnded);
      assert.deepEqual(pubMixedEnded.actorIds, ['dept-cto-qc']);
      assert.equal(pubMixedEnded.collaboratorId, null);
      const pubSerialized = JSON.stringify(pubBody);
      for (const secretId of ['ghost-internal', 'ghost-collab', 'ghost-only', 'internal-bot', 'internal-lead']) {
        assert.equal(pubSerialized.includes(secretId), false);
      }

      viewer = {
        id: 1,
        email: 'raymond@ainvtry.com',
        role: 'member',
        auth_provider: 'google',
      };
      const chairRes = await fetch(`http://127.0.0.1:${port}/api/dev-hq/state`);
      assert.equal(chairRes.status, 200);
      const chairBody = await chairRes.json();
      assert.equal(chairBody.liveOperations.activeTaskCount, 2);
      const chairMixedActive = chairBody.liveOperations.activeTasks.find(
        (t: { id: string }) => t.id === 'live-roster-mixed-active'
      );
      assert.ok(chairMixedActive);
      assert.deepEqual(chairMixedActive.actorIds, ['exec-cto', 'ghost-internal']);
      assert.equal(chairMixedActive.collaboratorId, 'ghost-collab');
      const chairUnknownActive = chairBody.liveOperations.activeTasks.find(
        (t: { id: string }) => t.id === 'live-roster-unknown-active'
      );
      assert.ok(chairUnknownActive);
      assert.deepEqual(chairUnknownActive.actorIds, ['ghost-only']);
      assert.equal(chairUnknownActive.collaboratorId, 'exec-ceo');
      const chairMixedEnded = chairBody.liveOperations.recentCompletedTasks.find(
        (t: { id: string }) => t.id === 'live-roster-mixed-ended'
      );
      assert.ok(chairMixedEnded);
      assert.deepEqual(chairMixedEnded.actorIds, ['dept-cto-qc', 'internal-bot']);
      assert.equal(chairMixedEnded.collaboratorId, 'internal-lead');
    } finally {
      await new Promise<void>((resolve) => rosterServer.close(() => resolve()));
    }
  });

  it('checks full GitHub workflow names and commit messages for sensitive content before truncating', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    const now = Date.now();
    const benignLongCommit = `feat: ${'m'.repeat(80)}`;
    const ghApp = express();
    const ghRouter = express.Router();
    registerDevHqRoutes(ghRouter, {
      db: null,
      env: {
        NODE_ENV: 'development',
        DEV_HQ_DISABLE_GITHUB_POLL: '0',
        GITHUB_REPOSITORY: 'RaymandooMoon/Ainventory-sensitivity-test',
      },
      fetchImpl: (async (url: unknown) => {
        const target = String(url || '');
        if (target.includes('/actions/runs')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              workflow_runs: [
                {
                  id: 701,
                  name: `Deploy pipeline ${'x'.repeat(60)} user@example.com`,
                  status: 'in_progress',
                  updated_at: new Date(now - 1000).toISOString(),
                },
                {
                  id: 702,
                  name: `Verify ${'y'.repeat(60)} sk-1234567890abcdef`,
                  status: 'completed',
                  conclusion: 'success',
                  updated_at: new Date(now - 2000).toISOString(),
                },
              ],
            }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              sha: 'aaaa11122233344',
              commit: {
                message: `chore: ${'z'.repeat(70)} secret@example.com`,
                author: { date: new Date(now - 3000).toISOString() },
              },
            },
            {
              sha: 'bbbb11122233344',
              commit: {
                message: `fix: ${'w'.repeat(60)} abcdefghijkl123456789012`,
                author: { date: new Date(now - 4000).toISOString() },
              },
            },
            {
              sha: 'cccc11122233344',
              commit: {
                message: benignLongCommit,
                author: { date: new Date(now - 5000).toISOString() },
              },
            },
          ],
        } as Response;
      }) as typeof fetch,
    });
    ghApp.use('/api', ghRouter);
    const ghServer = http.createServer(ghApp);
    await new Promise<void>((resolve) => ghServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = ghServer.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const res = await fetch(`http://127.0.0.1:${port}/api/dev-hq/state`);
      assert.equal(res.status, 200);
      const body = await res.json();

      const activeRun = body.liveOperations.activeTasks.find(
        (t: { id: string }) => t.id === 'gh-run-701'
      );
      assert.ok(activeRun);
      assert.equal(activeRun.titleKo, 'CI 워크플로 작업');
      assert.equal(activeRun.titleEn, 'CI workflow task');

      const completedRun = body.liveOperations.recentCompletedTasks.find(
        (t: { id: string }) => t.id === 'gh-run-702'
      );
      assert.ok(completedRun);
      assert.equal(completedRun.titleKo, 'CI 워크플로 작업');
      assert.equal(completedRun.titleEn, 'CI workflow task');

      const emailCommit = body.liveOperations.recentCompletedTasks.find(
        (t: { id: string }) => t.id === 'git-aaaa111'
      );
      assert.ok(emailCommit);
      assert.equal(emailCommit.titleKo, '최근 커밋 (aaaa111)');
      assert.equal(emailCommit.titleEn, 'Recent commit (aaaa111)');

      const tokenCommit = body.liveOperations.recentCompletedTasks.find(
        (t: { id: string }) => t.id === 'git-bbbb111'
      );
      assert.ok(tokenCommit);
      assert.equal(tokenCommit.titleKo, '최근 커밋 (bbbb111)');
      assert.equal(tokenCommit.titleEn, 'Recent commit (bbbb111)');

      const safeCommit = body.liveOperations.recentCompletedTasks.find(
        (t: { id: string }) => t.id === 'git-cccc111'
      );
      assert.ok(safeCommit);
      assert.equal(safeCommit.titleKo, `최근 커밋 (cccc111): ${benignLongCommit.slice(0, 72)}`);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      await new Promise<void>((resolve) => ghServer.close(() => resolve()));
    }
  });

  it('re-reads real status with unchanged: true when end-signal and START race-branch UPDATEs change 0 rows', async () => {
    const future = Date.now() + 60_000;
    const selectQueues: Record<string, Array<Record<string, unknown> | undefined>> = {
      'race-end-1': [undefined, { status: 'ACTIVE' }, { status: 'FAILED' }],
      'race-start-existing': [
        { status: 'ACTIVE', actor_ids_json: JSON.stringify(['exec-cto']) },
        { status: 'SKIPPED', expires_at_ms: future },
      ],
      'race-start-insert': [
        undefined,
        { status: 'ACTIVE', actor_ids_json: JSON.stringify(['exec-cto']) },
        { status: 'FAILED', expires_at_ms: future },
      ],
    };
    const raceDb = {
      exec: async () => {},
      prepare: (sql: string) => ({
        run: async () => {
          if (sql.includes('rate_limit_buckets')) return { changes: 1 };
          return { changes: 0 };
        },
        get: async (...params: unknown[]) => {
          if (sql.includes('rate_limit_buckets')) {
            return { count: 1, expires_at_ms: future };
          }
          if (sql.includes('FROM dev_hq_live_sessions')) {
            const id = String(params[0] || '');
            return selectQueues[id]?.shift();
          }
          return undefined;
        },
        all: async () => [],
      }),
    };
    const raceApp = express();
    raceApp.use(express.json());
    const raceRouter = express.Router();
    registerDevHqRoutes(raceRouter, {
      db: raceDb,
      env: { NODE_ENV: 'test', DEV_HQ_CHAIRMAN_TOKEN: chairmanToken },
    });
    raceApp.use('/api', raceRouter);
    const raceServer = http.createServer(raceApp);
    await new Promise<void>((resolve) => raceServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = raceServer.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const send = (body: Record<string, unknown>) =>
        fetch(`http://127.0.0.1:${port}/api/dev-hq/agent-telemetry`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Agent-Telemetry-Token': chairmanToken },
          body: JSON.stringify({ source: 'AGENT_TASK', ...body }),
        });

      const endRaceRes = await send({ sessionId: 'race-end-1', action: 'COMPLETE' });
      assert.equal(endRaceRes.status, 200);
      assert.deepEqual(await endRaceRes.json(), {
        ok: true,
        sessionId: 'race-end-1',
        status: 'FAILED',
        unchanged: true,
      });

      const startExistingRes = await send({
        sessionId: 'race-start-existing',
        action: 'START',
        actorIds: ['exec-cto'],
      });
      assert.equal(startExistingRes.status, 200);
      assert.deepEqual(await startExistingRes.json(), {
        ok: true,
        sessionId: 'race-start-existing',
        status: 'SKIPPED',
        unchanged: true,
      });

      const startInsertRes = await send({
        sessionId: 'race-start-insert',
        action: 'START',
        actorIds: ['exec-cto'],
      });
      assert.equal(startInsertRes.status, 200);
      assert.deepEqual(await startInsertRes.json(), {
        ok: true,
        sessionId: 'race-start-insert',
        status: 'FAILED',
        unchanged: true,
      });

      for (const [id, queue] of Object.entries(selectQueues)) {
        assert.equal(queue.length, 0, `expected all scripted reads consumed for ${id}`);
      }
    } finally {
      await new Promise<void>((resolve) => raceServer.close(() => resolve()));
    }
  });

  it('ignores stale HEARTBEAT sentAtMs with unchanged: true and refreshes when current or omitted', async () => {
    const send = (body: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/dev-hq/agent-telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Telemetry-Token': chairmanToken },
        body: JSON.stringify({ source: 'AGENT_TASK', ...body }),
      });

    const sessionId = 'hb-sent-at-ms';
    const startRes = await send({
      sessionId,
      action: 'START',
      actorIds: ['exec-cto'],
      ttlSec: 60,
      titlePublicKo: '하트비트 순서 테스트',
      detailKo: '최초 상세',
      detailEn: 'Initial detail',
    });
    assert.equal(startRes.status, 200);

    const before = await dbMod.default
      .prepare(
        'SELECT updated_at_ms, expires_at_ms, detail_chairman_ko, detail_chairman_en FROM dev_hq_live_sessions WHERE session_id = ?'
      )
      .get(sessionId);
    assert.ok(before);

    // Stale sentAtMs older than updated_at_ms refreshes nothing and responds with unchanged: true
    const staleRes = await send({
      sessionId,
      action: 'HEARTBEAT',
      actorIds: ['exec-cto'],
      ttlSec: 180,
      sentAtMs: Number(before.updated_at_ms) - 1000,
      detailKo: '덮어쓰기 금지 상세',
      detailEn: 'Should not overwrite',
    });
    assert.equal(staleRes.status, 200);
    assert.deepEqual(await staleRes.json(), {
      ok: true,
      sessionId,
      status: 'ACTIVE',
      unchanged: true,
    });
    const afterStale = await dbMod.default
      .prepare(
        'SELECT updated_at_ms, expires_at_ms, detail_chairman_ko, detail_chairman_en FROM dev_hq_live_sessions WHERE session_id = ?'
      )
      .get(sessionId);
    assert.equal(Number(afterStale?.updated_at_ms), Number(before.updated_at_ms));
    assert.equal(Number(afterStale?.expires_at_ms), Number(before.expires_at_ms));
    assert.equal(afterStale?.detail_chairman_ko, before.detail_chairman_ko);
    assert.equal(afterStale?.detail_chairman_en, before.detail_chairman_en);

    // Equal sentAtMs refreshes normally
    const currentRes = await send({
      sessionId,
      action: 'HEARTBEAT',
      actorIds: ['exec-cto'],
      ttlSec: 180,
      sentAtMs: Number(before.updated_at_ms),
      detailKo: '하트비트 갱신 테스트',
      detailEn: 'Refreshed detail',
    });
    assert.equal(currentRes.status, 200);
    const currentBody = await currentRes.json();
    assert.equal(currentBody.status, 'ACTIVE');
    assert.equal('unchanged' in currentBody, false);
    const afterCurrent = await dbMod.default
      .prepare('SELECT expires_at_ms, detail_chairman_ko FROM dev_hq_live_sessions WHERE session_id = ?')
      .get(sessionId);
    assert.ok(Number(afterCurrent?.expires_at_ms) > Number(before.expires_at_ms));
    assert.equal(afterCurrent?.detail_chairman_ko, '하트비트 갱신 테스트');

    // Omitted sentAtMs behaves as before and refreshes normally
    const omittedRes = await send({
      sessionId,
      action: 'HEARTBEAT',
      actorIds: ['exec-cto'],
      ttlSec: 300,
      detailKo: '기본 하트비트 테스트',
    });
    assert.equal(omittedRes.status, 200);
    const omittedBody = await omittedRes.json();
    assert.equal(omittedBody.status, 'ACTIVE');
    assert.equal('unchanged' in omittedBody, false);
    const afterOmitted = await dbMod.default
      .prepare('SELECT expires_at_ms, detail_chairman_ko FROM dev_hq_live_sessions WHERE session_id = ?')
      .get(sessionId);
    assert.ok(Number(afterOmitted?.expires_at_ms) > Number(afterCurrent?.expires_at_ms));
    assert.equal(afterOmitted?.detail_chairman_ko, '기본 하트비트 테스트');
  });

  it('counts pending and total directives beyond LIMIT 20 on GET /api/dev-hq/dev-monitor without leaking counts publicly', async () => {
    const prevUser = mockSessionUser;
    const insertedIds: number[] = [];
    const baseFutureMs = Date.now() + 100_000;
    try {
      const before = await dbMod.default
        .prepare(
          `SELECT COUNT(*) AS total_count,
                  COALESCE(SUM(CASE WHEN r.status IS NULL OR r.status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_count
           FROM dev_hq_ain_talk_messages m
           LEFT JOIN dev_hq_ain_talk_directive_runs r ON r.message_id = m.id
           WHERE m.sender_kind = 'chairman'`
        )
        .get();
      const beforeTotal = Number(before?.total_count || 0);
      const beforePending = Number(before?.pending_count || 0);

      for (let i = 0; i < 2; i += 1) {
        const res = await dbMod.default
          .prepare(
            `INSERT INTO dev_hq_ain_talk_messages
             (room_id, sender_id, sender_name, sender_role_ko, sender_kind, body_ko, body_en, is_private, created_at_ms)
             VALUES ('ceo-dm', 'chairman', '의장님', 'Chairman', 'chairman', ?, ?, 1, ?)`
          )
          .run(`오래된 대기 지시 ${i + 1}`, `Old pending ${i + 1}`, i + 1);
        insertedIds.push(Number(res.lastInsertRowid));
      }

      for (let i = 0; i < 20; i += 1) {
        const res = await dbMod.default
          .prepare(
            `INSERT INTO dev_hq_ain_talk_messages
             (room_id, sender_id, sender_name, sender_role_ko, sender_kind, body_ko, body_en, is_private, created_at_ms)
             VALUES ('ceo-dm', 'chairman', '의장님', 'Chairman', 'chairman', ?, ?, 1, ?)`
          )
          .run(`최근 완료 지시 ${i + 1}`, `Recent completed ${i + 1}`, baseFutureMs + i);
        const msgId = Number(res.lastInsertRowid);
        insertedIds.push(msgId);
        await dbMod.default
          .prepare(
            `INSERT INTO dev_hq_ain_talk_directive_runs
             (message_id, status, summary_ko, commit_sha, evidence, processed_at_ms)
             VALUES (?, 'completed', '완료', 'abcdef1', 'self_reported', ?)`
          )
          .run(msgId, baseFutureMs + i);
      }

      mockSessionUser = {
        id: 1,
        email: 'raymond@ainvtry.com',
        role: 'member',
        auth_provider: 'google',
      };
      const chairRes = await fetch(`${baseUrl}/api/dev-hq/dev-monitor`);
      assert.equal(chairRes.status, 200);
      const chairJson = await chairRes.json();
      assert.equal(chairJson.directives.length, 20);
      assert.equal(
        chairJson.directives.every((d: { status: string }) => d.status === 'completed'),
        true
      );
      assert.equal(chairJson.summary.pendingDirectives, beforePending + 2);
      assert.equal(chairJson.summary.totalDirectives, beforeTotal + 22);
      assert.equal(chairJson.summary.directivesTruncated, true);

      mockSessionUser = null;
      const pubRes = await fetch(`${baseUrl}/api/dev-hq/dev-monitor`);
      assert.equal(pubRes.status, 200);
      const pubJson = await pubRes.json();
      assert.deepEqual(pubJson.directives, []);
      assert.equal(pubJson.summary.totalDirectives, null);
      assert.equal(pubJson.summary.directivesTruncated, false);
    } finally {
      mockSessionUser = prevUser;
      for (const id of insertedIds) {
        await dbMod.default.prepare('DELETE FROM dev_hq_ain_talk_directive_runs WHERE message_id = ?').run(id);
        await dbMod.default.prepare('DELETE FROM dev_hq_ain_talk_messages WHERE id = ?').run(id);
      }
    }
  });
});

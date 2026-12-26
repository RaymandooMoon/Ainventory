import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { ensureDevHqTables, registerDevHqRoutes } from '../../server/devHqRouter.js';
import { ensureCbtFeedbackTable, getCbtDailyHealthStats } from '../../server/cbtFeedbackService.js';
import { buildHourlyCeoReportPayload, checkHourlyCall, checkHourlyResponse } from '../../scripts/send-dev-hq-hourly-report.mjs';
import { runTriageBatch } from '../../scripts/cbt-triage-batch.mjs';
import { renderDailyDigestEmail } from '../../scripts/cbt-daily-digest.mjs';
import { loadPendingSecretsSummary, formatCbtHealthStats, renderFounderBriefingEmail } from '../../scripts/send-founder-briefing-email.mjs';


async function request(db: DatabaseSync, approval?: string, duplicate = false, json = false) {
  const path = approval ? '/dev-hq/ain-talk/directives/:id/approve' : '/dev-hq/state';
  type Handler = (req: object, res: object) => Promise<any>;
  const handlers = new Map<string, Handler>();
  const register = (route: string, ...steps: Handler[]) => handlers.set(route, steps.at(-1)!);
  const router = { get: approval ? () => {} : register, post: approval ? register : () => {} };
  const auth = randomUUID();
  const env = {
    NODE_ENV: 'test', DEV_HQ_CHAIRMAN_TOKEN: auth,
    GITHUB_ACTIONS_DISPATCH_TOKEN: approval === 'approved_pending_token' ? '' : randomUUID(),
  };
  let calls = 0;
  registerDevHqRoutes(router, {
    db, env, fetchImpl: async () => {
      calls++;
      return new Response(null, { status: approval === 'failed' ? 503 : 204 });
    },
  });
  const result = await handlers.get(path)!({
    headers: { 'x-chairman-token': auth }, params: { id: '1' }, body: {}, query: {},
    accepts: () => !json, is: () => json,
  }, {
    setHeader() {}, status() { return this; }, type() { return this; },
    json: (data: unknown) => data, send: (html: string) => html,
  });
  if (duplicate) assert.equal(calls, 0);
  return result;
}

test('live tasks and ledger distinguish old open P0 from high and closed reports', async () => {
  const db = new DatabaseSync(':memory:');
  const missing = await request(db);
  assert.equal(missing.chairmanLedger.cbtFeedbackSummary.p0Open, null);
  assert.equal(missing.chairmanLedger.cbtFeedbackSummary.status, 'not_checked');
  await ensureCbtFeedbackTable(db);
  const insert = db.prepare("INSERT INTO cbt_feedback_reports (severity,status,message,created_at,updated_at) VALUES (?,?,'','2000','2000')");
  insert.run('high', 'new');
  insert.run('p0_crash', 'resolved');
  const high = await request(db);
  assert.equal(high.chairmanLedger.cbtFeedbackSummary.totalOpen, 1);
  assert.equal(high.chairmanLedger.cbtFeedbackSummary.p0Open, 0);
  assert.equal(high.liveOperations.activeTasks.some((t: {source:string}) => t.source === 'CBT_FEEDBACK'), false);
  insert.run('p0_crash', 'pr_opened');
  for (let i = 0; i < 6; i++) insert.run('normal', 'new');
  const state = await request(db);
  assert.deepEqual(state.chairmanLedger.cbtFeedbackSummary, { status: 'ok', totalOpen: 8, p0Open: 1 });
  assert.ok(state.liveOperations.activeTasks.some((t: {id:string}) => t.id === 'cbt-p0-1'));
  assert.equal((await getCbtDailyHealthStats(db)).openCritical, 2);
  db.close();
});

test('missing user counts stay unknown', async () => {
  const db = new DatabaseSync(':memory:');
  await ensureCbtFeedbackTable(db);
  const stats = await getCbtDailyHealthStats(db);
  assert.equal(stats.totalOpen, 0);
  assert.equal(stats.p0OpenCount, 0);
  assert.equal(formatCbtHealthStats(stats).totalUsers, '–');
  db.close();
});

test('founder briefing leaves a failed CBT read unexplained', () => {
  const report = renderFounderBriefingEmail({
    health: { criticalHealthy: true, checks: [] },
    cbt: formatCbtHealthStats(null),
    github: { available: false },
    secrets: {},
  });
  for (const body of [report.html, report.text]) {
    assert.match(body, /CBT 수치 –/);
  }
});

test('hourly report reads daily-health stats and preserves unknown counts', async () => {
  for (const stats of [{totalOpen: 4, p0OpenCount: 1}, null]) {
    const report = await buildHourlyCeoReportPayload({
      env: { CBT_BATCH_API_TOKEN: randomUUID() },
      fetchImpl: async url => String(url).endsWith('/api/admin/cbt-feedback/daily-health') && stats
        ? Response.json({ok: true, stats}) : new Response(null, {status: 503}),
    });
    assert.match(report.summaryLines.join('\n'), stats ? /미처리 4건 · P0 긴급 1건/ : /미처리 –건 · P0 긴급 –건/);
  }
});

test('digest uses measured crashes and calls and never reports missing data as healthy', async () => {
  for (const healthStats of [{byCategory:{crash:2}, bySeverity:{p0_crash:1}, aiUsage:{totalCallsSince:5}}, null]) {
    const batch = await runTriageBatch({dryRun:true, batchApiToken:randomUUID(),
      fetchImpl: async () => Response.json({reports:[], healthStats})});
    const digest = renderDailyDigestEmail({healthStats:batch.healthStats});
    for (const body of [digest.html, digest.text]) {
      assert.doesNotMatch(body, /정상|이상 없이|서버 상태/);
      assert.match(body, healthStats ? /크래시 제보 2건/ : /크래시 제보 –건/);
      assert.match(body, healthStats ? /5회/ : /–회/);
    }
  }
});

for (const [status, label, color] of [
  ['failed','실행 요청 실패','#b91c1c'],
  ['approved_pending_token','토큰 대기 중','#92400e'],
  ['approved_dispatched','승인 처리 완료','#16a34a'],
]) {
  test('approval HTML and duplicate response for ' + status, async () => {
    const db = new DatabaseSync(':memory:');
    await ensureDevHqTables(db);
    db.exec("INSERT INTO dev_hq_ain_talk_messages (room_id,sender_id,sender_name,sender_kind,body_ko,body_en,created_at_ms) VALUES ('dm','','','chairman','','',1)");
    const first = await request(db, status);
    assert.equal(db.prepare('SELECT status FROM dev_hq_ain_talk_directive_runs').get()?.status, status);
    // Simulate losing the retry claim while a concurrent run has already finished.
    db.exec("CREATE TRIGGER lost_claim BEFORE UPDATE ON dev_hq_ain_talk_directive_runs BEGIN SELECT RAISE(IGNORE); END");
    const repeat = await request(db, status, true);
    assert.match(repeat, /No new request was sent/);
    for (const html of [first, repeat]) {
      assert.match(html, new RegExp('<title>[^<]*' + label));
      assert.match(html, new RegExp('<h1[^>]*color:' + color + '[^>]*>[^<]*' + label));
      if (status !== 'approved_dispatched') assert.doesNotMatch(html, /✓|이미 승인|승인 완료/);
    }
    const result = await request(db, status, true, true);
    assert.equal(result.status, status);
    assert.equal(result.alreadyApproved, true);
    db.close();
  });
}

test('chairman state and daily briefing distinguish unread checklists from empty lists', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let contents: string | undefined;
  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (path: fs.PathOrFileDescriptor, encoding: BufferEncoding) => {
    if (!String(path).endsWith('PRODUCTION_SECRETS_CHECKLIST.json')) return read(path, encoding);
    if (contents === undefined) throw new Error('missing');
    return contents;
  });
  for (contents of [undefined, '{', '{}', '{"items":false}']) {
    const state = await request(db);
    assert.deepEqual(state.chairmanLedger.secretsReadiness, {
      pendingTotal: null, pendingP0: null, registeredTotal: null,
    });
    const hourly = await buildHourlyCeoReportPayload({ env: {} });
    assert.match(hourly.summaryLines.join('\n'), /운영 시크릿 –/);
    const secrets = loadPendingSecretsSummary();
    assert.equal(secrets.totalCount, null);
    assert.equal(secrets.pendingCount, null);
    assert.deepEqual(secrets.byPriority, {P0: null, P1: null, P2: null, P3: null});
    const report = renderFounderBriefingEmail({
      health: { criticalHealthy: true, checks: [] }, github: {}, secrets, cbt: formatCbtHealthStats(null),
    });
    for (const body of [report.html, report.text]) {
      assert.match(body, /미등록 운영 시크릿.*총 –건/);
      assert.match(body, /P0:(?:<\/strong>)?\s*–/);
      assert.doesNotMatch(body, /모두 정상 운영/);
    }
  }
  contents = '{"items":[]}';
  assert.deepEqual((await request(db)).chairmanLedger.secretsReadiness, {
    pendingTotal: 0, pendingP0: 0, registeredTotal: 0,
  });
  assert.equal(loadPendingSecretsSummary().pendingCount, 0);
});

test('hourly report counts up to 100 and marks only lists with another page', async () => {
  for (const next of ['commits', 'pulls', 'neither']) {
    const report = await buildHourlyCeoReportPayload({
      env: { GITHUB_TOKEN: randomUUID() },
      fetchImpl: async url => {
        const { pathname, searchParams } = new URL(String(url));
        const limit = Number(searchParams.get('per_page'));
        if (pathname.endsWith('/runs')) return Response.json({workflow_runs: Array(limit).fill({})});
        const count = next === 'neither' ? 12 : 100;
        const link = pathname.endsWith('/' + next) ? '<page2>; rel="next", <end>; rel="last"' : '<page1>; rel="prev"';
        return Response.json(Array(Math.min(count, limit)).fill({sha:'abcdef0'}), {headers: {link}});
      },
    });
    const exact = next === 'neither' ? '12건' : '100건';
    const lower = '100건 이상 / 100 or more';
    const [commits, ci] = report.summaryLines;
    assert.ok(commits.includes(`신규 커밋 ${next === 'commits' ? lower : exact} —`));
    assert.ok(ci.endsWith(`오픈 PR ${next === 'pulls' ? lower : exact}`));
    assert.match(ci, /최근 8건 중/);
  }
});

test('hourly workflow requires a send or a matching prior dispatch and fails closed', () => {
  const now = new Date('2026-12-08T15:15:00Z');
  const prior = {ok:true, status:'already_sent', emailSent:false, dispatchKey:'dev-hq-hourly:2026-12-09:00'};
  const sent = {ok:true, status:'sent', emailSent:true, skipReason:null};
  const check = (body: unknown) => checkHourlyResponse(body, now);
  assert.equal(check(sent), 'sent');
  assert.equal(check(prior), 'already_sent');
  assert.throws(() => check({...prior, status:'dry_run', skipReason:'DRY_RUN'}), /UNEXPECTED_DRY_RUN/);
  assert.equal(checkHourlyResponse(prior, new Date('2026-12-08T16:02:00Z')), 'already_sent', 'the hour turned meanwhile');
  const skipped = (skipReason: string) => ({ok:true, status:'skipped', emailSent:false, skipReason});
  assert.throws(() => check(skipped('DELIVERY_FAILED')), /DELIVERY_FAILED/);
  assert.equal(check(skipped('RESEND_API_KEY_NOT_CONFIGURED')), 'not_tried');
  for (const body of [null, {}, {...sent, ok:false}, {...sent, emailSent:false},
    {...prior, dispatchKey:'dev-hq-hourly:2026-12-08:23'},
    {...prior, status:'skipped', skipReason:'private detail'}]) {
    assert.throws(() => check(body), /^Error: UNCONFIRMED_HOURLY_REPORT$/);
  }
});

test('the direct script takes over only when the server says that it has no mail key', () => {
  const call = (httpCode: string, curlExit = '0', body = '{}') => checkHourlyCall({ httpCode, curlExit, readBody: () => body });
  assert.equal(call('200', '0', JSON.stringify({ status: 'skipped', skipReason: 'RESEND_API_KEY_NOT_CONFIGURED' })), 'not_tried');
  for (const [code, exit] of [['401', '0'], ['403', '0'], ['404', '0'], ['409', '0'], ['000', '6'], ['000', '7'], ['000', '28'], ['200', '18'], ['500', '0'], ['503', '0']]) {
    assert.throws(() => call(code, exit), /UNCONFIRMED_HOURLY_REPORT/, `${code} ${exit}`);
  }
  assert.throws(() => call('200', '0', 'private detail'), /^Error: INVALID_RESPONSE$/);
});

test('the response check exits 0, 3 or 1 and never logs the answer', t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'hourly-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const input = join(dir, 'input');
  const answer = (rest: object) => JSON.stringify({ ok: true, emailSent: false, detail: 'private detail', ...rest });
  for (const [body, code, line] of [
    [answer({ status: 'sent', emailSent: true, skipReason: null }), 0, 'sent'],
    [answer({ status: 'skipped', skipReason: 'RESEND_API_KEY_NOT_CONFIGURED' }), 3, 'not_tried'],
    [answer({ status: 'skipped', skipReason: 'DELIVERY_FAILED' }), 1, 'DELIVERY_FAILED'],
  ] as const) {
    fs.writeFileSync(input, body);
    const result = spawnSync(process.execPath, ['scripts/send-dev-hq-hourly-report.mjs', '--check-response', '200', '0', input], {
      env: {}, encoding: 'utf8',
    });
    assert.equal(result.status, code, line);
    assert.equal(`${result.stdout}${result.stderr}`.trim(), `[hourly-ceo-report] ${line}`);
  }
});

test('direct hourly script exits 1 on Resend refusal without logging provider details', t => {
  const path = join(tmpdir(), randomUUID());
  const log = fs.openSync(path, 'wx+');
  t.after(() => {
    fs.closeSync(log);
    fs.unlinkSync(path);
  });
  const stub = 'globalThis.fetch = async () => Response.json({message:"private detail"}, {status:429})';
  const result = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(stub),
    'scripts/send-dev-hq-hourly-report.mjs'], {
    env: {PATH: process.env.PATH, RESEND_API_KEY: randomUUID()}, stdio: ['ignore', log, log],
  });
  const output = fs.readFileSync(path, 'utf8');
  assert.equal(result.status, 1, output);
  assert.match(output, /DELIVERY_FAILED/);
  assert.doesNotMatch(output, /private detail/);
});

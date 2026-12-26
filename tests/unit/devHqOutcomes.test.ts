import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ensureDevHqTables, registerDevHqRoutes } from '../../server/devHqRouter.js';
import { ensureCbtFeedbackTable, getCbtDailyHealthStats } from '../../server/cbtFeedbackService.js';
import { buildHourlyCeoReportPayload } from '../../scripts/send-dev-hq-hourly-report.mjs';
import { runTriageBatch } from '../../scripts/cbt-triage-batch.mjs';
import { renderDailyDigestEmail } from '../../scripts/cbt-daily-digest.mjs';
import { formatCbtHealthStats, renderFounderBriefingEmail } from '../../scripts/send-founder-briefing-email.mjs';

const runner = process.env.VITEST ? 'vitest' : 'node:test';
const { test }: typeof import('node:test') = await import(runner);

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
  for (const healthStats of [{bySeverity:{p0_crash:2}, aiUsage:{totalCallsSince:5}}, null]) {
    const batch = await runTriageBatch({dryRun:true, batchApiToken:randomUUID(),
      fetchImpl: async () => Response.json({reports:[], healthStats})});
    const digest = renderDailyDigestEmail({healthStats:batch.healthStats});
    for (const body of [digest.html, digest.text]) {
      assert.doesNotMatch(body, /정상 운영|이상 없이/);
      assert.match(body, healthStats ? /크래시 2건/ : /크래시 –건/);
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

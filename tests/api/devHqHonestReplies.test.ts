import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';

import { ensureDevHqTables, registerDevHqRoutes } from '../../server/devHqRouter.js';

interface RecordedEmail {
  subject: string;
  html: string;
  text: string;
}

interface MockStatement {
  run: (...params: unknown[]) => Promise<{ changes: number; lastInsertRowid?: number }>;
  get: (...params: unknown[]) => Promise<unknown>;
  all: (...params: unknown[]) => Promise<unknown[]>;
}

interface MockDb {
  exec: (sql?: string) => Promise<void>;
  transaction: <T>(fn: (txDb: MockDb) => Promise<T>) => Promise<T>;
  prepare: (sql: string) => MockStatement;
}

describe('devHqRouter honest replies (C4/C5)', () => {
  const chairmanToken = ['honest', 'chairman', 'test', 'token', '2026', 'abcde'].join('_');
  const resendTestKey = ['re', 'honest', 'test', 'key'].join('_');

  let server: http.Server;
  let baseUrl = '';
  let sentEmails: RecordedEmail[] = [];
  let fetchCalls = 0;
  let resendStatus = 200;
  let envResendKey = resendTestKey;
  let operations: string[] = [];

  let failCommandInsert:
    | 'none'
    | 'throw'
    | 'zero'
    | 'zero_id_one_row'
    | 'neg_id_one_row'
    | 'valid_id_zero_row' = 'none';
  let failCommandUpdate: 'none' | 'zero' | 'two' | 'throw' = 'none';
  let failDirectiveUpsertAt: number | null = null;
  let directiveUpsertCalls = 0;
  let failReadMessages = false;
  let failReadInbox = false;
  let failReadMonitor = false;
  let failReadCbt = false;
  let writeCount = 0;
  let txCalls = 0;
  let nextCmdId = 2;
  let nextMsgId = 10;

  const commands = new Map<
    number,
    { id: number; email_dispatched: number; email_status: string | null; directive: string }
  >();
  const messages = new Map<number, { id: number; room_id: string; sender_kind: string; body_ko: string; body_en: string; is_private: number; created_at_ms: number; created_at: string }>();
  const runs = new Map<number, { message_id: number; status: string; summary_ko: string; commit_sha: string; evidence: string; processed_at_ms: number }>();

  const mockDb: MockDb = {
    exec: async () => {},
    async transaction<T>(fn: (txDb: MockDb) => Promise<T>): Promise<T> {
      txCalls += 1;
      const savedCommands = new Map(Array.from(commands.entries()).map(([k, v]) => [k, { ...v }]));
      const savedMessages = new Map(Array.from(messages.entries()).map(([k, v]) => [k, { ...v }]));
      const savedRuns = new Map(Array.from(runs.entries()).map(([k, v]) => [k, { ...v }]));
      const savedNextCmdId = nextCmdId;
      const savedNextMsgId = nextMsgId;
      const savedWriteCount = writeCount;
      try {
        return await fn(mockDb);
      } catch (err) {
        commands.clear();
        for (const [k, v] of savedCommands) commands.set(k, v);
        messages.clear();
        for (const [k, v] of savedMessages) messages.set(k, v);
        runs.clear();
        for (const [k, v] of savedRuns) runs.set(k, v);
        nextCmdId = savedNextCmdId;
        nextMsgId = savedNextMsgId;
        writeCount = savedWriteCount;
        throw err;
      }
    },
    prepare(sql: string) {
      const cleanSql = sql.replace(/\s+/g, ' ').trim();
      return {
        async run(...params: unknown[]) {
          if (cleanSql.includes('rate_limit_buckets')) {
            return { changes: 1, lastInsertRowid: 1 };
          }
          if (cleanSql.includes('INSERT INTO dev_hq_chairman_commands')) {
            operations.push('insert_command');
            if (failCommandInsert === 'throw') throw new Error('DB_WRITE_BOOM');
            if (failCommandInsert === 'zero') return { changes: 0, lastInsertRowid: 0 };
            if (failCommandInsert === 'zero_id_one_row') return { changes: 1, lastInsertRowid: 0 };
            if (failCommandInsert === 'neg_id_one_row') return { changes: 1, lastInsertRowid: -1 };
            if (failCommandInsert === 'valid_id_zero_row') return { changes: 0, lastInsertRowid: 77 };
            const id = nextCmdId++;
            commands.set(id, {
              id,
              directive: String(params[2] || ''),
              email_dispatched: Number(params[5] || 0),
              email_status: params[6] === null || params[6] === undefined ? null : String(params[6]),
            });
            writeCount += 1;
            return { changes: 1, lastInsertRowid: id };
          }
          if (cleanSql.includes('UPDATE dev_hq_chairman_commands')) {
            operations.push('update_command');
            if (failCommandUpdate === 'throw') throw new Error('DB_UPDATE_BOOM');
            if (failCommandUpdate === 'zero') return { changes: 0 };
            const id = Number(params[2]);
            const row = commands.get(id);
            if (row) {
              row.email_dispatched = Number(params[0] || 0);
              row.email_status = String(params[1] || '');
            }
            writeCount += 1;
            if (failCommandUpdate === 'two') return { changes: 2 };
            return { changes: row ? 1 : 0 };
          }
          if (cleanSql.includes('INSERT INTO dev_hq_ain_talk_messages')) {
            const id = nextMsgId++;
            messages.set(id, {
              id,
              room_id: String(params[0] || 'ceo-dm'),
              sender_kind: 'employee',
              body_ko: String(params[4] || ''),
              body_en: String(params[5] || ''),
              is_private: Number(params[6] ?? 1),
              created_at_ms: Number(params[7] || Date.now()),
              created_at: new Date().toISOString(),
            });
            writeCount += 1;
            return { changes: 1, lastInsertRowid: id };
          }
          if (cleanSql.includes('INSERT INTO dev_hq_ain_talk_directive_runs')) {
            directiveUpsertCalls += 1;
            if (failDirectiveUpsertAt !== null && directiveUpsertCalls === failDirectiveUpsertAt) {
              throw new Error('DIRECTIVE_UPSERT_BOOM');
            }
            const msgId = Number(params[0]);
            runs.set(msgId, {
              message_id: msgId,
              status: String(params[1] || ''),
              summary_ko: String(params[2] || ''),
              commit_sha: String(params[3] || ''),
              evidence: String(params[4] || ''),
              processed_at_ms: Number(params[5] || Date.now()),
            });
            writeCount += 1;
            return { changes: 1, lastInsertRowid: msgId };
          }
          return { changes: 0, lastInsertRowid: 0 };
        },
        async get(...params: unknown[]) {
          if (cleanSql.includes('rate_limit_buckets')) {
            return { count: 1, expires_at_ms: Date.now() + 60_000 };
          }
          if (cleanSql.includes('FROM dev_hq_ain_talk_messages WHERE id = ?')) {
            return messages.get(Number(params[0]));
          }
          if (cleanSql.includes('FROM cbt_feedback_reports')) {
            if (failReadCbt) throw new Error('CBT_READ_BOOM');
            return { cnt: 0 };
          }
          if (
            cleanSql.startsWith('SELECT COUNT(*) AS total_count') &&
            cleanSql.includes('FROM dev_hq_ain_talk_messages m LEFT JOIN dev_hq_ain_talk_directive_runs r')
          ) {
            if (failReadMonitor) throw new Error('DB_MON_DOWN');
            const chairman = Array.from(messages.values()).filter((m) => m.sender_kind === 'chairman');
            const pending = chairman.filter((m) => {
              const status = runs.get(m.id)?.status;
              return status === undefined || status === 'pending';
            });
            return { total_count: chairman.length, pending_count: pending.length };
          }
          return undefined;
        },
        async all(...params: unknown[]) {
          if (cleanSql.startsWith('PRAGMA table_info(dev_hq_chairman_commands)')) {
            return [{ name: 'email_status' }];
          }
          if (cleanSql.startsWith('PRAGMA table_info(dev_hq_ain_talk_directive_runs)')) {
            return [{ name: 'evidence' }, { name: 'chairman_note' }];
          }
          if (cleanSql.startsWith('PRAGMA table_info(dev_hq_ain_talk_messages)')) {
            return [
              { name: 'attachment_url' },
              { name: 'attachment_name' },
              { name: 'attachment_mime' },
              { name: 'a2ui_messages_json' },
            ];
          }
          if (cleanSql.includes('FROM cbt_feedback_reports')) {
            if (failReadCbt) throw new Error('CBT_READ_BOOM');
            return [];
          }
          if (cleanSql.includes('FROM dev_hq_chairman_commands')) {
            return Array.from(commands.values()).sort((a, b) => b.id - a.id);
          }
          if (cleanSql.includes('FROM dev_hq_ain_talk_messages WHERE sender_kind = \'chairman\' AND id IN')) {
            return params
              .map((p) => messages.get(Number(p)))
              .filter((m): m is NonNullable<typeof m> => Boolean(m && m.sender_kind === 'chairman'))
              .map((m) => ({ id: m.id }));
          }
          if (cleanSql.includes('FROM dev_hq_ain_talk_messages m LEFT JOIN dev_hq_ain_talk_directive_runs r')) {
            if (cleanSql.includes('LIMIT 20') && failReadMonitor) throw new Error('DB_MON_DOWN');
            if (cleanSql.includes('LIMIT 100') && failReadInbox) throw new Error('DB_INBOX_DOWN');
            return Array.from(messages.values())
              .filter((m) => m.sender_kind === 'chairman')
              .map((m) => {
                const r = runs.get(m.id);
                return {
                  ...m,
                  run_status: r?.status ?? null,
                  commit_sha: r?.commit_sha ?? '',
                  evidence: r?.evidence ?? '',
                  processed_at_ms: r?.processed_at_ms ?? null,
                };
              });
          }
          if (cleanSql.includes('FROM dev_hq_ain_talk_messages')) {
            if (failReadMessages) throw new Error('DB_MSG_DOWN');
            return Array.from(messages.values());
          }
          if (cleanSql.includes('FROM dev_hq_ain_talk_directive_runs')) {
            return Array.from(runs.values());
          }
          return [];
        },
      };
    },
  };

  before(async () => {
    commands.set(1, {
      id: 1,
      directive: '과거 NULL 메일 상태 지시',
      email_dispatched: 0,
      email_status: null,
    });
    // Seed chairman directives and one legacy completed row (without commit_sha or evidence)
    messages.set(1, {
      id: 1,
      room_id: 'ceo-dm',
      sender_kind: 'chairman',
      body_ko: '지시 1',
      body_en: 'Directive 1',
      is_private: 1,
      created_at_ms: Date.now() - 2000,
      created_at: new Date().toISOString(),
    });
    messages.set(2, {
      id: 2,
      room_id: 'ceo-dm',
      sender_kind: 'chairman',
      body_ko: '과거 지시',
      body_en: 'Legacy directive',
      is_private: 1,
      created_at_ms: Date.now() - 5000,
      created_at: new Date().toISOString(),
    });
    messages.set(3, {
      id: 3,
      room_id: 'ceo-dm',
      sender_kind: 'chairman',
      body_ko: '지시 3',
      body_en: 'Directive 3',
      is_private: 1,
      created_at_ms: Date.now() - 1000,
      created_at: new Date().toISOString(),
    });
    runs.set(2, {
      message_id: 2,
      status: 'completed',
      summary_ko: '과거 기록',
      commit_sha: '',
      evidence: '',
      processed_at_ms: Date.now() - 4000,
    });

    await ensureDevHqTables(mockDb);
    const app = express();
    app.use(express.json());
    const router = express.Router();
    const env = new Proxy(
      {
        NODE_ENV: 'test',
        CHAIRMAN_EMAIL: 'raymond@ainvtry.com',
        DEV_HQ_CHAIRMAN_TOKEN: chairmanToken,
      } as Record<string, string>,
      {
        get(target, prop) {
          if (prop === 'RESEND_API_KEY') return envResendKey;
          return target[String(prop)];
        },
      }
    );

    registerDevHqRoutes(router, {
      db: mockDb,
      env,
      fetchImpl: (async (url: unknown, init?: RequestInit) => {
        fetchCalls += 1;
        operations.push('fetch_email');
        if (!String(url || '').includes('resend.com')) {
          throw new Error(`Unexpected URL in test: ${String(url)}`);
        }
        if (resendStatus >= 400) {
          return { ok: false, status: resendStatus, text: async () => 'fail' } as Response;
        }
        const parsed = JSON.parse(String(init?.body || '{}'));
        sentEmails.push({ subject: parsed.subject, html: parsed.html, text: parsed.text });
        return { ok: true, status: 200, json: async () => ({ id: `em_${sentEmails.length}` }) } as Response;
      }) as typeof fetch,
    });
    app.use('/api', router);
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('sends no mail when saving a chairman command fails or lacks a real id', async () => {
    const cases: ReadonlyArray<{
      mode: typeof failCommandInsert;
      expectStatus: number;
    }> = [
      { mode: 'throw', expectStatus: 503 },
      { mode: 'zero', expectStatus: 500 },
      { mode: 'zero_id_one_row', expectStatus: 500 },
      { mode: 'neg_id_one_row', expectStatus: 500 },
      { mode: 'valid_id_zero_row', expectStatus: 500 },
    ];
    for (const row of cases) {
      failCommandInsert = row.mode;
      fetchCalls = 0;
      sentEmails = [];
      const res = await fetch(`${baseUrl}/api/dev-hq/chairman-command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
        body: JSON.stringify({
          targetWing: 'ALL_WINGS',
          directive: `Save failure check (${row.mode})`,
          reportChannel: 'ALL_HANDS_MINUTES_REPORT',
          sendEmailNow: true,
        }),
      });
      assert.equal(res.status, row.expectStatus, row.mode);
      const body = await res.json();
      assert.equal(body.ok, false, row.mode);
      assert.equal(body.emailStatus, 'not_sent', row.mode);
      assert.equal(fetchCalls, 0, row.mode);
      assert.equal(sentEmails.length, 0, row.mode);
    }
    failCommandInsert = 'none';
  });

  it('saves before mailing, sends draft minutes without fabricated audit/quorum, and records sent/failed/not_configured', async () => {
    operations = [];
    sentEmails = [];
    fetchCalls = 0;
    resendStatus = 200;
    envResendKey = resendTestKey;

    const okRes = await fetch(`${baseUrl}/api/dev-hq/chairman-command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
      body: JSON.stringify({
        targetWing: 'CTO_WING',
        directive: '초안 보고 테스트',
        reportChannel: 'ALL_HANDS_MINUTES_REPORT',
        sendEmailNow: true,
      }),
    });
    assert.equal(okRes.status, 201);
    const okJson = await okRes.json();
    assert.equal(okJson.ok, true);
    assert.equal(okJson.emailStatus, 'sent');
    assert.deepEqual(operations, ['insert_command', 'fetch_email', 'update_command']);
    assert.equal(commands.get(okJson.commandId)?.email_status, 'sent');
    assert.ok(sentEmails[0].html.includes('감사 확인 전 (초안) / Not audited yet (draft)'));
    assert.equal(sentEmails[0].html.includes('ARO 내부통제 감찰 서명'), false);
    assert.equal(sentEmails[0].html.includes('18.0x'), false);

    resendStatus = 503;
    const failRes = await fetch(`${baseUrl}/api/dev-hq/chairman-command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
      body: JSON.stringify({
        targetWing: 'CTO_WING',
        directive: '발송 실패 테스트',
        reportChannel: 'CEO_DIRECT_REPORT',
        sendEmailNow: true,
      }),
    });
    assert.equal(failRes.status, 201);
    const failJson = await failRes.json();
    assert.equal(failJson.ok, true);
    assert.equal(failJson.emailStatus, 'failed');
    assert.equal(commands.get(failJson.commandId)?.email_status, 'failed');

    envResendKey = '';
    fetchCalls = 0;
    const uncfgRes = await fetch(`${baseUrl}/api/dev-hq/chairman-command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
      body: JSON.stringify({
        targetWing: 'CTO_WING',
        directive: '키 미설정 테스트',
        reportChannel: 'CEO_DIRECT_REPORT',
        sendEmailNow: true,
      }),
    });
    assert.equal(uncfgRes.status, 201);
    const uncfgJson = await uncfgRes.json();
    assert.equal(uncfgJson.ok, true);
    assert.equal(uncfgJson.emailStatus, 'not_configured');
    assert.equal(fetchCalls, 0);
    assert.equal(commands.get(uncfgJson.commandId)?.email_status, 'not_configured');
    envResendKey = resendTestKey;
    resendStatus = 200;
  });

  it('returns 503 with ok:false on DB read failures instead of empty lists', async () => {
    failReadMessages = true;
    failReadInbox = true;
    failReadMonitor = true;
    try {
      const msgRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages`, {
        headers: { 'X-Chairman-Token': chairmanToken },
      });
      assert.equal(msgRes.status, 503);
      assert.equal((await msgRes.json()).ok, false);

      const inboxRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/agent-inbox`, {
        headers: { Authorization: `Bearer ${chairmanToken}` },
      });
      assert.equal(inboxRes.status, 503);
      assert.equal((await inboxRes.json()).ok, false);

      const monRes = await fetch(`${baseUrl}/api/dev-hq/dev-monitor`, {
        headers: { 'X-Chairman-Token': chairmanToken },
      });
      assert.equal(monRes.status, 503);
      assert.equal((await monRes.json()).ok, false);
    } finally {
      failReadMessages = false;
      failReadInbox = false;
      failReadMonitor = false;
    }
  });

  it('rejects unknown directive ids and missing outcomes without changing state, and stores unverified completed as reported', async () => {
    const writesBefore = writeCount;

    const missingOutcome = await fetch(`${baseUrl}/api/dev-hq/ain-talk/agent-reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chairmanToken}` },
      body: JSON.stringify({ roomId: 'ceo-dm', directiveMessageIds: [1], bodyKo: 'no outcome' }),
    });
    assert.equal(missingOutcome.status, 400);
    assert.equal((await missingOutcome.json()).code, 'INVALID_OUTCOME');

    const badId = await fetch(`${baseUrl}/api/dev-hq/ain-talk/agent-reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chairmanToken}` },
      body: JSON.stringify({
        roomId: 'ceo-dm',
        outcome: 'completed',
        directiveMessageIds: ['bad-id'],
        bodyKo: 'invalid id',
      }),
    });
    assert.equal(badId.status, 400);

    const unknownId = await fetch(`${baseUrl}/api/dev-hq/ain-talk/agent-reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chairmanToken}` },
      body: JSON.stringify({
        roomId: 'ceo-dm',
        outcome: 'completed',
        directiveMessageIds: [9999],
        bodyKo: 'unknown directive',
        commitSha: 'abc1234',
      }),
    });
    assert.equal(unknownId.status, 404);
    const unknownJson = await unknownId.json();
    assert.equal(unknownJson.ok, false);
    assert.deepEqual(unknownJson.missingDirectiveIds, [9999]);
    assert.equal(writeCount, writesBefore);

    // completed without commitSha -> stored as 'reported' ("보고됨, 확인 전")
    const noEvidenceRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/agent-reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chairmanToken}` },
      body: JSON.stringify({
        roomId: 'ceo-dm',
        outcome: 'completed',
        directiveMessageIds: [1],
        bodyKo: '완료했다고 보고합니다 (커밋 없음)',
      }),
    });
    assert.equal(noEvidenceRes.status, 201);
    const noEvidenceJson = await noEvidenceRes.json();
    assert.equal(noEvidenceJson.outcome, 'reported');
    assert.equal(noEvidenceJson.evidenceSource, 'unverified');
    assert.equal(noEvidenceJson.statusLabelKo, '보고됨, 확인 전');
    assert.equal(runs.get(1)?.status, 'reported');

    // Legacy row (id=2) stays untouched after reads
    const monRes = await fetch(`${baseUrl}/api/dev-hq/dev-monitor`, {
      headers: { 'X-Chairman-Token': chairmanToken },
    });
    assert.equal(monRes.status, 200);
    assert.equal(runs.get(2)?.status, 'completed');
    assert.equal(runs.get(2)?.commit_sha, '');
    assert.equal(runs.get(2)?.evidence, '');
  });

  it('(1) returns per-source read state and honest PR counts (per_page=100 / or more) in dev-monitor (table)', async () => {
    interface DevMonitorCase {
      readonly name: string;
      readonly runsOk: boolean;
      readonly prsOk: boolean;
      readonly commitsOk: boolean;
      readonly prCount: number;
      readonly pullsLink?: string;
      readonly runs?: ReadonlyArray<{ id: number; name: string; status: string; conclusion: string }>;
      readonly running: number | null;
      readonly failed: number | null;
      readonly prs: number | null;
      readonly prsListed: number;
      readonly prsTruncated: boolean;
      readonly prsLabelKo: string | null;
      readonly prsLabelEn: string | null;
      readonly sample: number | null;
    }
    const cases: ReadonlyArray<DevMonitorCase> = [
      {
        name: 'all_ok',
        runsOk: true,
        prsOk: true,
        commitsOk: true,
        prCount: 2,
        running: 1,
        failed: 1,
        prs: 2,
        prsListed: 2,
        prsTruncated: false,
        prsLabelKo: '2',
        prsLabelEn: '2',
        sample: 2,
      },
      {
        name: 'prs_12_lists_6_counts_12',
        runsOk: true,
        prsOk: true,
        commitsOk: true,
        prCount: 12,
        running: 1,
        failed: 1,
        prs: 12,
        prsListed: 6,
        prsTruncated: false,
        prsLabelKo: '12',
        prsLabelEn: '12',
        sample: 2,
      },
      {
        name: 'prs_100_marks_or_more',
        runsOk: true,
        prsOk: true,
        commitsOk: true,
        prCount: 100,
        running: 1,
        failed: 1,
        prs: 100,
        prsListed: 6,
        prsTruncated: true,
        prsLabelKo: '100개 이상',
        prsLabelEn: '100 or more',
        sample: 2,
      },
      {
        name: 'prs_link_next_marks_or_more',
        runsOk: true,
        prsOk: true,
        commitsOk: true,
        prCount: 3,
        pullsLink: '<https://api.github.com/repos/o/r/pulls?state=open&per_page=100&page=2>; rel="next"',
        running: 1,
        failed: 1,
        prs: 3,
        prsListed: 3,
        prsTruncated: true,
        prsLabelKo: '3개 이상',
        prsLabelEn: '3 or more',
        sample: 2,
      },
      {
        name: 'runs_fail',
        runsOk: false,
        prsOk: true,
        commitsOk: true,
        prCount: 2,
        running: null,
        failed: null,
        prs: 2,
        prsListed: 2,
        prsTruncated: false,
        prsLabelKo: '2',
        prsLabelEn: '2',
        sample: null,
      },
      {
        name: 'prs_fail',
        runsOk: true,
        prsOk: false,
        commitsOk: true,
        prCount: 0,
        running: 1,
        failed: 1,
        prs: null,
        prsListed: 0,
        prsTruncated: false,
        prsLabelKo: null,
        prsLabelEn: null,
        sample: 2,
      },
      {
        name: 'commits_fail',
        runsOk: true,
        prsOk: true,
        commitsOk: false,
        prCount: 2,
        running: 1,
        failed: 1,
        prs: 2,
        prsListed: 2,
        prsTruncated: false,
        prsLabelKo: '2',
        prsLabelEn: '2',
        sample: 2,
      },
      {
        name: 'every_failed_conclusion_counts',
        runsOk: true,
        prsOk: true,
        commitsOk: true,
        prCount: 0,
        runs: ['timed_out', 'startup_failure', 'action_required', 'failure', 'cancelled', 'skipped', 'success'].map(
          (conclusion, i) => ({ id: i + 1, name: `CI ${i + 1}`, status: 'completed', conclusion })
        ),
        running: 0,
        failed: 4,
        prs: 0,
        prsListed: 0,
        prsTruncated: false,
        prsLabelKo: '0',
        prsLabelEn: '0',
        sample: 7,
      },
      {
        name: 'all_fail',
        runsOk: false,
        prsOk: false,
        commitsOk: false,
        prCount: 0,
        running: null,
        failed: null,
        prs: null,
        prsListed: 0,
        prsTruncated: false,
        prsLabelKo: null,
        prsLabelEn: null,
        sample: null,
      },
    ];

    const testMonRes = await fetch(`${baseUrl}/api/dev-hq/dev-monitor`, {
      headers: { 'X-Chairman-Token': chairmanToken },
    });
    assert.equal(testMonRes.status, 200);
    const testMonJson = await testMonRes.json();
    const listedPending = testMonJson.directives.filter((d: { status: string }) => d.status === 'pending');
    assert.equal(testMonJson.summary.totalDirectives, testMonJson.directives.length);
    assert.equal(testMonJson.summary.pendingDirectives, listedPending.length);
    assert.ok(testMonJson.summary.totalDirectives > testMonJson.summary.pendingDirectives);
    assert.deepEqual(testMonJson.sourceStatus, {
      runs: 'skipped',
      prs: 'skipped',
      commits: 'skipped',
    });
    assert.equal(testMonJson.summary.runningWorkflows, null);
    assert.equal(testMonJson.summary.failedWorkflows, null);
    assert.equal(testMonJson.summary.openPrs, null);
    assert.equal(testMonJson.summary.openPrsTruncated, false);
    assert.equal(testMonJson.summary.openPrsLabelKo, null);
    assert.equal(testMonJson.summary.openPrsLabelEn, null);

    let activeCase: DevMonitorCase = cases[0];
    const requestedPullUrls: string[] = [];
    const ghApp = express();
    const ghRouter = express.Router();
    registerDevHqRoutes(ghRouter, {
      db: mockDb,
      env: {
        NODE_ENV: 'development',
        DEV_HQ_CHAIRMAN_TOKEN: chairmanToken,
        GITHUB_REPOSITORY: 'RaymandooMoon/Ainventory',
      },
      fetchImpl: (async (url: unknown) => {
        const target = String(url || '');
        if (target.includes('/actions/runs')) {
          if (!activeCase.runsOk) return { ok: false, status: 502 } as Response;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              workflow_runs: activeCase.runs ?? [
                { id: 1, name: 'CI A', status: 'in_progress', conclusion: null, html_url: 'https://github.com/o/r/actions/runs/1' },
                { id: 2, name: 'CI B', status: 'completed', conclusion: 'failure', html_url: 'https://github.com/o/r/actions/runs/2' },
              ],
            }),
          } as Response;
        }
        if (target.includes('/pulls')) {
          requestedPullUrls.push(target);
          if (!activeCase.prsOk) return { ok: false, status: 500 } as Response;
          return {
            ok: true,
            status: 200,
            headers: {
              get: (k: string) => (k.toLowerCase() === 'link' ? activeCase.pullsLink || null : null),
            },
            json: async () =>
              Array.from({ length: activeCase.prCount }, (_, i) => ({
                number: 11 + i,
                title: `PR ${11 + i}`,
                html_url: `https://github.com/o/r/pull/${11 + i}`,
              })),
          } as Response;
        }
        if (!activeCase.commitsOk) return { ok: false, status: 503 } as Response;
        return {
          ok: true,
          status: 200,
          json: async () => [{ sha: 'abcdef1234567', commit: { message: 'fix: monitor' } }],
        } as Response;
      }) as typeof fetch,
    });
    ghApp.use('/api', ghRouter);
    const ghServer = http.createServer(ghApp);
    await new Promise<void>((resolve) => ghServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = ghServer.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      for (const row of cases) {
        activeCase = row;
        const res = await fetch(`http://127.0.0.1:${port}/api/dev-hq/dev-monitor`, {
          headers: { 'X-Chairman-Token': chairmanToken },
        });
        assert.equal(res.status, 200, row.name);
        const body = await res.json();
        assert.deepEqual(
          body.sourceStatus,
          {
            runs: row.runsOk ? 'ok' : 'error',
            prs: row.prsOk ? 'ok' : 'error',
            commits: row.commitsOk ? 'ok' : 'error',
          },
          row.name
        );
        assert.equal(body.openPrs.length, row.prsListed, row.name);
        assert.equal(body.summary.runningWorkflows, row.running, row.name);
        assert.equal(body.summary.failedWorkflows, row.failed, row.name);
        assert.equal(body.summary.openPrs, row.prs, row.name);
        assert.equal(body.summary.openPrsTruncated, row.prsTruncated, row.name);
        assert.equal(body.summary.openPrsLabelKo, row.prsLabelKo, row.name);
        assert.equal(body.summary.openPrsLabelEn, row.prsLabelEn, row.name);
        assert.equal(body.summary.runsSampleSize, row.sample, row.name);
      }
      assert.equal(requestedPullUrls.length, cases.length);
      for (const reqUrl of requestedPullUrls) {
        assert.ok(reqUrl.includes('per_page=100'), reqUrl);
        assert.equal(reqUrl.includes('per_page=6'), false, reqUrl);
      }
    } finally {
      await new Promise<void>((resolve) => ghServer.close(() => resolve()));
    }
  });

  it('(2) checks email_status UPDATE row count, returns email_status in history, and reports failed CBT as not checked (table)', async () => {
    const updateCases: ReadonlyArray<{
      mode: typeof failCommandUpdate;
      recorded: boolean;
    }> = [
      { mode: 'none', recorded: true },
      { mode: 'zero', recorded: false },
      { mode: 'two', recorded: false },
      { mode: 'throw', recorded: false },
    ];
    resendStatus = 200;
    envResendKey = resendTestKey;
    try {
      for (const row of updateCases) {
        failCommandUpdate = row.mode;
        const res = await fetch(`${baseUrl}/api/dev-hq/chairman-command`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
          body: JSON.stringify({
            targetWing: 'CTO_WING',
            directive: `Update check (${row.mode})`,
            reportChannel: 'CEO_DIRECT_REPORT',
            sendEmailNow: true,
          }),
        });
        assert.equal(res.status, 201, row.mode);
        const body = await res.json();
        assert.equal(body.emailStatus, 'sent', row.mode);
        assert.equal(body.emailStatusRecorded, row.recorded, row.mode);
        assert.equal(body.emailStatusLabelKo, '메일 서비스가 접수함', row.mode);
        assert.equal(body.emailStatusLabelEn, 'accepted by the mail service', row.mode);
      }
    } finally {
      failCommandUpdate = 'none';
    }

    failReadCbt = true;
    try {
      const stateRes = await fetch(`${baseUrl}/api/dev-hq/state`, {
        headers: { 'X-Chairman-Token': chairmanToken },
      });
      assert.equal(stateRes.status, 200);
      const stateJson = await stateRes.json();
      assert.deepEqual(stateJson.chairmanLedger.cbtFeedbackSummary, {
        status: 'not_checked',
        totalOpen: null,
        p0Open: null,
        labelKo: '확인 전',
        labelEn: 'Not checked',
      });
      const history = stateJson.chairmanLedger.recentChairmanCommands as Array<{
        id: number;
        email_status: string | null;
        email_status_label: string;
      }>;
      const legacyCmd = history.find((c) => c.id === 1);
      assert.ok(legacyCmd);
      assert.equal(legacyCmd.email_status, null);
      assert.equal(legacyCmd.email_status_label, '기록 없음 / Not recorded');
      assert.equal(commands.get(1)?.email_status, null);
      const sentCmd = history.find((c) => c.email_status === 'sent');
      assert.ok(sentCmd);
      assert.equal(sentCmd.email_status_label, '메일 서비스가 접수함 / accepted by the mail service');
    } finally {
      failReadCbt = false;
    }
  });

  it('(3) enforces directive id, commit sha, and atomic transaction rollback on agent-reply (table)', async () => {
    const cases: ReadonlyArray<{
      name: string;
      payload: Record<string, unknown>;
      status: number;
      code?: string;
      outcome?: string;
      storedSha?: string;
    }> = [
      {
        name: 'missing_ids',
        payload: { roomId: 'ceo-dm', outcome: 'completed', bodyKo: 'no ids' },
        status: 400,
        code: 'DIRECTIVE_REQUIRED',
      },
      {
        name: 'empty_ids',
        payload: { roomId: 'ceo-dm', outcome: 'completed', directiveMessageIds: [], bodyKo: 'empty' },
        status: 400,
        code: 'DIRECTIVE_REQUIRED',
      },
      {
        name: 'boolean_id',
        payload: { roomId: 'ceo-dm', outcome: 'completed', directiveMessageIds: [true], bodyKo: 'bool' },
        status: 400,
        code: 'INVALID_DIRECTIVE_ID',
      },
      {
        name: 'zero_id',
        payload: { roomId: 'ceo-dm', outcome: 'completed', directiveMessageIds: [0], bodyKo: 'zero' },
        status: 400,
        code: 'INVALID_DIRECTIVE_ID',
      },
      {
        name: 'short_sha_6',
        payload: { roomId: 'ceo-dm', outcome: 'completed', directiveMessageIds: [1], bodyKo: 'short', commitSha: 'abc123' },
        status: 400,
        code: 'INVALID_COMMIT_SHA',
      },
      {
        name: 'non_hex_sha',
        payload: { roomId: 'ceo-dm', outcome: 'completed', directiveMessageIds: [1], bodyKo: 'bad hex', commitSha: 'abc123g' },
        status: 400,
        code: 'INVALID_COMMIT_SHA',
      },
      {
        name: 'stripped_fake_sha',
        payload: { roomId: 'ceo-dm', outcome: 'completed', directiveMessageIds: [1], bodyKo: 'fake', commitSha: 'xyz1' },
        status: 400,
        code: 'INVALID_COMMIT_SHA',
      },
      {
        name: 'too_long_sha_41',
        payload: { roomId: 'ceo-dm', outcome: 'completed', directiveMessageIds: [1], bodyKo: 'long', commitSha: 'a'.repeat(41) },
        status: 400,
        code: 'INVALID_COMMIT_SHA',
      },
      {
        name: 'valid_sha_7_upper',
        payload: { roomId: 'ceo-dm', outcome: 'completed', directiveMessageIds: [1], bodyKo: 'ok7', commitSha: 'ABC1234' },
        status: 201,
        outcome: 'completed',
        storedSha: 'abc1234',
      },
      {
        name: 'valid_sha_40',
        payload: { roomId: 'ceo-dm', outcome: 'completed', directiveMessageIds: [1], bodyKo: 'ok40', commitSha: 'b'.repeat(40) },
        status: 201,
        outcome: 'completed',
        storedSha: 'b'.repeat(40),
      },
      {
        name: 'empty_sha_reported',
        payload: { roomId: 'ceo-dm', outcome: 'completed', directiveMessageIds: [1], bodyKo: 'empty sha', commitSha: '' },
        status: 201,
        outcome: 'reported',
        storedSha: '',
      },
    ];

    for (const row of cases) {
      const writesBefore = writeCount;
      const res = await fetch(`${baseUrl}/api/dev-hq/ain-talk/agent-reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chairmanToken}` },
        body: JSON.stringify(row.payload),
      });
      assert.equal(res.status, row.status, row.name);
      const body = await res.json();
      if (row.code) {
        assert.equal(body.code, row.code, row.name);
        assert.equal(writeCount, writesBefore, row.name);
      } else {
        assert.equal(body.outcome, row.outcome, row.name);
        assert.equal(runs.get(1)?.commit_sha, row.storedSha, row.name);
      }
    }

    // Rollback test: fail on 2nd directive state update -> reply and 1st update both rolled back, no mail sent
    const prevMessagesSize = messages.size;
    const prevRun1 = runs.get(1) ? { ...runs.get(1)! } : undefined;
    const prevRun3 = runs.get(3);
    const txBefore = txCalls;
    fetchCalls = 0;
    directiveUpsertCalls = 0;
    failDirectiveUpsertAt = 2;
    try {
      const rollbackRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/agent-reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chairmanToken}` },
        body: JSON.stringify({
          roomId: 'ceo-dm',
          outcome: 'completed',
          directiveMessageIds: [1, 3],
          bodyKo: '롤백 검증',
          commitSha: 'deadbeef',
          sendEmail: true,
        }),
      });
      assert.equal(rollbackRes.status, 503);
      assert.equal((await rollbackRes.json()).code, 'DB_SAVE_FAILED');
      assert.equal(txCalls, txBefore + 1);
      assert.equal(messages.size, prevMessagesSize);
      assert.deepEqual(runs.get(1), prevRun1);
      assert.equal(runs.get(3), prevRun3);
      assert.equal(fetchCalls, 0);
    } finally {
      failDirectiveUpsertAt = null;
    }

    // Missing db.transaction -> 503 TRANSACTION_UNAVAILABLE
    const noTxApp = express();
    noTxApp.use(express.json());
    const noTxRouter = express.Router();
    const dbWithoutTx = { exec: mockDb.exec, prepare: mockDb.prepare };
    registerDevHqRoutes(noTxRouter, {
      db: dbWithoutTx,
      env: { NODE_ENV: 'test', DEV_HQ_CHAIRMAN_TOKEN: chairmanToken },
    });
    noTxApp.use('/api', noTxRouter);
    const noTxServer = http.createServer(noTxApp);
    await new Promise<void>((resolve) => noTxServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = noTxServer.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const writesBefore = writeCount;
      const res = await fetch(`http://127.0.0.1:${port}/api/dev-hq/ain-talk/agent-reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chairmanToken}` },
        body: JSON.stringify({
          roomId: 'ceo-dm',
          outcome: 'completed',
          directiveMessageIds: [1],
          bodyKo: 'no tx',
          commitSha: 'abcdef1',
        }),
      });
      assert.equal(res.status, 503);
      assert.equal((await res.json()).code, 'TRANSACTION_UNAVAILABLE');
      assert.equal(writeCount, writesBefore);
    } finally {
      await new Promise<void>((resolve) => noTxServer.close(() => resolve()));
    }
  });

  it('(4) serves public minutes as unaudited and skips caching schema when any required column is missing (table)', async () => {
    const minRes = await fetch(`${baseUrl}/api/dev-hq/minutes`);
    assert.equal(minRes.status, 200);
    const minJson = await minRes.json();
    assert.ok(Array.isArray(minJson.minutes) && minJson.minutes.length > 0);
    for (const m of minJson.minutes) {
      assert.equal(m.sodCompliance, null);
      assert.equal(m.auditStatus, 'unverified');
      assert.equal(m.auditStatusKo, '감사 확인 전');
      assert.equal(m.auditStatusEn, 'Not audited yet');
    }

    const schemaCases = [
      { name: 'all_present', omit: '', expectCached: true },
      { name: 'missing_email_status', omit: 'email_status', expectCached: false },
      { name: 'missing_evidence', omit: 'evidence', expectCached: false },
      { name: 'missing_attachment_url', omit: 'attachment_url', expectCached: false },
      { name: 'missing_a2ui_messages_json', omit: 'a2ui_messages_json', expectCached: false },
    ] as const;

    for (const row of schemaCases) {
      let execCalls = 0;
      let createCalls = 0;
      const schemaDb = {
        exec: async (sql: string) => {
          execCalls += 1;
          if (sql.includes('CREATE TABLE')) createCalls += 1;
        },
        prepare: (sql: string) => ({
          all: async () => {
            const cols = sql.includes('dev_hq_chairman_commands')
              ? ['email_status']
              : sql.includes('dev_hq_ain_talk_directive_runs')
                ? ['evidence', 'chairman_note']
                : sql.includes('dev_hq_ain_talk_messages')
                  ? ['attachment_url', 'attachment_name', 'attachment_mime', 'a2ui_messages_json']
                  : [];
            return cols.filter((c) => c !== row.omit).map((name) => ({ name }));
          },
        }),
      };
      await ensureDevHqTables(schemaDb);
      const firstPassExecs = execCalls;
      assert.ok(firstPassExecs >= 1, row.name);
      assert.equal(createCalls, 1, row.name);
      execCalls = 0;
      await ensureDevHqTables(schemaDb);
      assert.equal(execCalls, row.expectCached ? 0 : firstPassExecs, row.name);
      assert.equal(createCalls, row.expectCached ? 1 : 2, row.name);
    }
  });
});

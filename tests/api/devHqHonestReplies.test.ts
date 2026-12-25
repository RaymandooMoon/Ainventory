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

  let failCommandInsert: 'none' | 'throw' | 'zero' = 'none';
  let failReadMessages = false;
  let failReadInbox = false;
  let failReadMonitor = false;
  let writeCount = 0;
  let nextCmdId = 1;
  let nextMsgId = 10;

  const commands = new Map<number, { id: number; email_dispatched: number; email_status: string; directive: string }>();
  const messages = new Map<number, { id: number; room_id: string; sender_kind: string; body_ko: string; body_en: string; is_private: number; created_at_ms: number; created_at: string }>();
  const runs = new Map<number, { message_id: number; status: string; summary_ko: string; commit_sha: string; evidence: string; processed_at_ms: number }>();

  const mockDb = {
    exec: async () => {},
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
            const id = nextCmdId++;
            commands.set(id, {
              id,
              directive: String(params[2] || ''),
              email_dispatched: Number(params[5] || 0),
              email_status: String(params[6] || 'not_requested'),
            });
            writeCount += 1;
            return { changes: 1, lastInsertRowid: id };
          }
          if (cleanSql.includes('UPDATE dev_hq_chairman_commands')) {
            operations.push('update_command');
            const id = Number(params[2]);
            const row = commands.get(id);
            if (row) {
              row.email_dispatched = Number(params[0] || 0);
              row.email_status = String(params[1] || '');
            }
            writeCount += 1;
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
          return undefined;
        },
        async all(...params: unknown[]) {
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
    // Seed one chairman directive and one legacy completed row (without commit_sha or evidence)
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

  it('sends no mail when saving a chairman command fails (throw or 0 rows)', async () => {
    for (const mode of ['throw', 'zero'] as const) {
      failCommandInsert = mode;
      fetchCalls = 0;
      sentEmails = [];
      const res = await fetch(`${baseUrl}/api/dev-hq/chairman-command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
        body: JSON.stringify({
          targetWing: 'ALL_WINGS',
          directive: `Save failure check (${mode})`,
          reportChannel: 'ALL_HANDS_MINUTES_REPORT',
          sendEmailNow: true,
        }),
      });
      assert.equal(res.status >= 500, true);
      const body = await res.json();
      assert.equal(body.ok, false);
      assert.equal(body.emailStatus, 'not_sent');
      assert.equal(fetchCalls, 0);
      assert.equal(sentEmails.length, 0);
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
});

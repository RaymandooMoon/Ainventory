// [UPM-HQ-02] Usage collectors: OpenAI/Anthropic response parsing, cents conversion, runner isolation
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectOpenAiUsage, parseOpenAiCompletionsUsage, parseOpenAiCosts } from '../../server/hq/usageCollectors/openaiUsage.js';
import { collectAnthropicUsage, parseAnthropicCost, parseAnthropicUsage } from '../../server/hq/usageCollectors/anthropicUsage.js';
import { runHqUsageCollection } from '../../server/hq/usageCollectors/runUsageCollection.js';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { listHqConnectors, loadDecryptedHqConnectors, saveHqConnector } from '../../server/hq/hqConnectors.js';
import { ensureHqSchema } from '../../server/hq/hqSchema.js';
import { listHqUsage, normalizeUsageReport } from '../../server/hq/hqUsage.js';

const DAY1 = Date.UTC(2026, 11, 9) / 1000;
// A write needs its workspace to exist: the entitlement row is what an account deletion removes.
const seedWorkspaces = async (db: any) => {
  await ensureHqSchema(db);
  for (const id of ['ws_a', 'ws_b']) {
    await db.prepare('INSERT INTO hq_entitlements (workspace_id, plan, max_agents, appearance_change, appearance_rechoose_remaining, gemini_brief_daily, retention_days, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, 'beta', 5, 1, 1, 1, 90, '2026-12-01T00:00:00.000Z');
  }
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('[UPM-HQ-02] OpenAI parsers sum tokens and dollar costs per day bucket', () => {
  const usage = parseOpenAiCompletionsUsage({ data: [{ start_time: DAY1, results: [{ input_tokens: 10, output_tokens: 3 }, { input_tokens: 5, output_tokens: 2 }] }] });
  assert.deepEqual(usage, [{ day: '2026-12-09', tokensIn: 15, tokensOut: 5 }]);
  const costs = parseOpenAiCosts({ data: [{ start_time: DAY1, results: [{ amount: { value: 0.25, currency: 'usd' } }, { amount: { value: 0.5 } }] }] });
  assert.deepEqual(costs, [{ day: '2026-12-09', costUsd: 0.75 }]);
  assert.deepEqual(parseOpenAiCosts({}), []);
});

test('[UPM-HQ-02] Anthropic parsers count cache tokens as input and convert cents to dollars', () => {
  const usage = parseAnthropicUsage({
    data: [{ starting_at: '2026-12-09T00:00:00Z', results: [{ uncached_input_tokens: 100, cache_read_input_tokens: 20, cache_creation: { ephemeral_5m_input_tokens: 5, ephemeral_1h_input_tokens: 1 }, output_tokens: 30 }] }],
  });
  assert.deepEqual(usage, [{ day: '2026-12-09', tokensIn: 126, tokensOut: 30 }]);
  assert.deepEqual(parseAnthropicCost({ data: [{ starting_at: '2026-12-09T00:00:00Z', results: [{ amount: '123.45', currency: 'USD' }] }] }), [{ day: '2026-12-09', costUsd: 1.2345 }]);
});

test('[UPM-HQ-02] collectors send the admin key only in the provider header and map 401 to an auth code', async () => {
  const seen: Array<{ url: string; headers: Record<string, string> }> = [];
  const fake = async (url: string, init: { headers: Record<string, string> }) => {
    seen.push({ url, headers: init.headers });
    return json({ data: [] });
  };
  const now = new Date(Date.UTC(2026, 11, 10));
  await collectOpenAiUsage({ adminKey: 'k-openai', days: 2, now, fetchImpl: fake as never });
  await collectAnthropicUsage({ adminKey: 'k-anthropic', days: 2, now, fetchImpl: fake as never });
  assert.ok(seen.every((s) => s.url.startsWith('https://api.openai.com/v1/organization/') || s.url.startsWith('https://api.anthropic.com/v1/organizations/')));
  assert.equal(seen.filter((s) => s.headers.Authorization === 'Bearer k-openai').length, 2);
  assert.equal(seen.filter((s) => s.headers['x-api-key'] === 'k-anthropic').length, 2);
  assert.ok(seen.every((s) => !s.url.includes('k-openai') && !s.url.includes('k-anthropic')));

  await assert.rejects(
    collectOpenAiUsage({ adminKey: 'bad', now, fetchImpl: (async () => json({}, 401)) as never }),
    (err: { code?: string; message: string }) => err.code === 'COLLECTOR_AUTH_REJECTED' && !err.message.includes('bad')
  );
});

test('[UPM-HQ-02] the collection pass writes provider rows and one failing connector does not stop the others', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-col-'));
  const handle = await createDatabaseAdapter({ dbPath: path.join(dir, 'c.db') });
  const db = handle.db;
  const env = { HQ_CREDENTIAL_ENC_KEY: 'b'.repeat(64), NODE_ENV: 'test' };
  try {
    await seedWorkspaces(db);
    await saveHqConnector(db, 'ws_a', { age16Confirmed: true, provider: 'openai', adminKey: ['sk', 'admin', 'X'.repeat(30)].join('-') }, env);
    await saveHqConnector(db, 'ws_b', { age16Confirmed: true, provider: 'anthropic', adminKey: ['sk', 'ant', 'admin01', 'Y'.repeat(30)].join('-') }, env);
    const now = new Date(Date.UTC(2026, 11, 10, 6));
    const collectors = {
      openai: async () => [{ day: '2026-12-09', tokensIn: 7, tokensOut: 3, costUsd: 0.5, errors: 0 }],
      anthropic: async () => {
        throw Object.assign(new Error('nope'), { code: 'COLLECTOR_AUTH_REJECTED' });
      },
    };
    const summary = await runHqUsageCollection(db, { env, now, collectors: collectors as never });
    assert.equal(summary.connectors, 2);
    assert.equal(summary.rows, 1);
    assert.deepEqual(summary.failures.map((f: { code: string }) => f.code), ['COLLECTOR_AUTH_REJECTED']);
    const rows = await listHqUsage(db, 'ws_a', 7, now);
    assert.deepEqual(rows.map((r: { agentId: string; source: string; tokensIn: number }) => [r.agentId, r.source, r.tokensIn]), [['connector:openai', 'openai', 7]]);

    await runHqUsageCollection(db, { env, now, collectors: collectors as never });
    const again = await listHqUsage(db, 'ws_a', 7, now);
    assert.equal(again[0].tokensIn, 7, 'collector rows replace the day total instead of double counting');

    const logged: unknown[][] = [];
    const wrongKey = await runHqUsageCollection(db, {
      env: { ...env, HQ_CREDENTIAL_ENC_KEY: 'c'.repeat(64) },
      now,
      collectors: collectors as never,
      logger: { error: (...args: unknown[]) => logged.push(args) } as unknown as Console,
    });
    assert.equal(wrongKey.connectors, 0, 'undecryptable rows are skipped');
    assert.equal(wrongKey.decryptFailures, 2);
    assert.deepEqual(wrongKey.failures.map((f: { code: string }) => f.code), ['CONNECTOR_DECRYPT_FAILED', 'CONNECTOR_DECRYPT_FAILED']);
    assert.equal(logged.length, 2);
    const serialized = JSON.stringify({ wrongKey, logged });
    assert.ok(!serialized.includes('X'.repeat(10)) && !serialized.includes('c'.repeat(16)) && !serialized.includes('"ct"'));
    const wsAConnectors = await listHqConnectors(db, 'ws_a');
    assert.equal(wsAConnectors[0].lastError, 'CONNECTOR_DECRYPT_FAILED');
    assert.equal(wsAConnectors[0].lastErrorAt, now.toISOString());
    const wsBConnectors = await listHqConnectors(db, 'ws_b');
    assert.equal(wsBConnectors[0].lastError, 'CONNECTOR_DECRYPT_FAILED');
  } finally {
    handle.closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('[UPM-HQ-02] two workspaces on the same provider keep separate usage rows (no cross-tenant overwrite)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-col2-'));
  const handle = await createDatabaseAdapter({ dbPath: path.join(dir, 'c.db') });
  const db = handle.db;
  const env = { HQ_AGE_GATE_FROM: '2000-01-01', HQ_CREDENTIAL_ENC_KEY: 'd'.repeat(64), NODE_ENV: 'test' };
  try {
    await seedWorkspaces(db);
    const key = (c: string) => ['sk', 'admin', c.repeat(30)].join('-');
    await saveHqConnector(db, 'ws_a', { age16Confirmed: true, provider: 'openai', adminKey: key('A') }, env);
    await saveHqConnector(db, 'ws_b', { age16Confirmed: true, provider: 'openai', adminKey: key('B') }, env);
    // Simulate a key saved before the age question. The default pass below must still read both.
    await db.prepare('UPDATE hq_connector_credentials SET age_confirmed_at = NULL WHERE workspace_id = ?').run('ws_a');
    const paused = await loadDecryptedHqConnectors(db, env, { pauseUnconfirmed: true });
    assert.deepEqual(paused.connectors.map((c) => c.workspaceId), ['ws_b']);
    assert.deepEqual(paused.failures, []);
    const now = new Date(Date.UTC(2026, 11, 10, 6));
    const collectors = {
      openai: async ({ adminKey }: { adminKey: string }) => [{ day: '2026-12-09', tokensIn: adminKey.endsWith('A') ? 1 : 2, tokensOut: 0, costUsd: 0, errors: 0 }],
    };
    await runHqUsageCollection(db, { env, now, collectors: collectors as never });
    const a = await listHqUsage(db, 'ws_a', 7, now);
    const b = await listHqUsage(db, 'ws_b', 7, now);
    assert.deepEqual([a.length, a[0].tokensIn, b.length, b[0].tokensIn], [1, 1, 1, 2]);
  } finally {
    handle.closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('[UPM-HQ-02] collectors start at safeDays - 1 UTC midnight, stay within normalizeUsageReport, and follow pagination', async () => {
  const now = new Date(Date.UTC(2026, 11, 31, 0, 5));
  const openAiUrls: string[] = [];
  const openAiRows = await collectOpenAiUsage({
    adminKey: 'k-openai',
    days: 2,
    now,
    fetchImpl: (async (url: string) => {
      openAiUrls.push(url);
      if (url.includes('/usage/completions')) {
        if (!url.includes('page=p2')) {
          return json({
            data: [{ start_time: Date.UTC(2026, 11, 30) / 1000, results: [{ input_tokens: 10, output_tokens: 2 }] }],
            has_more: true,
            next_page: 'p2',
          });
        }
        return json({
          data: [{ start_time: Date.UTC(2026, 11, 31) / 1000, results: [{ input_tokens: 5, output_tokens: 1 }] }],
          has_more: false,
          next_page: null,
        });
      }
      return json({ data: [{ start_time: Date.UTC(2026, 11, 31) / 1000, results: [{ amount: { value: 0.5 } }] }] });
    }) as never,
  });
  const expectedStart2 = Date.UTC(2026, 11, 30) / 1000;
  assert.ok(openAiUrls.every((u) => u.includes(`start_time=${expectedStart2}`)));
  assert.ok(openAiUrls.some((u) => u.includes('page=p2')));
  assert.deepEqual(openAiRows, [
    { day: '2026-12-30', tokensIn: 10, tokensOut: 2, costUsd: 0, errors: 0 },
    { day: '2026-12-31', tokensIn: 5, tokensOut: 1, costUsd: 0.5, errors: 0 },
  ]);

  const anthropicUrls: string[] = [];
  const anthropicRows = await collectAnthropicUsage({
    adminKey: 'k-anthropic',
    days: 31,
    now,
    fetchImpl: (async (url: string) => {
      anthropicUrls.push(url);
      if (url.includes('/cost_report')) {
        if (!url.includes('page=c2')) {
          return json({
            data: [{ starting_at: '2026-12-01T00:00:00Z', results: [{ amount: '100' }] }],
            has_more: true,
            next_page: 'c2',
          });
        }
        return json({
          data: [{ starting_at: '2026-12-31T00:00:00Z', results: [{ amount: '200' }] }],
          has_more: false,
          next_page: null,
        });
      }
      return json({ data: [{ starting_at: '2026-12-01T00:00:00Z', results: [{ uncached_input_tokens: 4, output_tokens: 1 }] }] });
    }) as never,
  });
  assert.ok(anthropicUrls.every((u) => u.includes(`starting_at=${encodeURIComponent('2026-12-01T00:00:00Z')}`)));
  assert.ok(anthropicUrls.some((u) => u.includes('page=c2')));
  for (const row of anthropicRows) normalizeUsageReport(row, now, { source: 'anthropic' });
  assert.deepEqual(anthropicRows, [
    { day: '2026-12-01', tokensIn: 4, tokensOut: 1, costUsd: 1, errors: 0 },
    { day: '2026-12-31', tokensIn: 0, tokensOut: 0, costUsd: 2, errors: 0 },
  ]);

  await assert.rejects(
    collectOpenAiUsage({
      adminKey: 'k-openai',
      days: 2,
      now,
      fetchImpl: (async () => json({ data: [], has_more: true, next_page: 'loop' })) as never,
    }),
    (err: { code?: string }) => err.code === 'COLLECTOR_PAGINATION_LOOP'
  );
});

test('[UPM-HQ-02] collector failures persist lastError until success, allow >50M tokens, and keep self_report capped', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-col3-'));
  const handle = await createDatabaseAdapter({ dbPath: path.join(dir, 'c.db') });
  const db = handle.db;
  const env = { HQ_CREDENTIAL_ENC_KEY: 'e'.repeat(64), NODE_ENV: 'test' };
  const silent = { error: () => {} };
  try {
    await db.exec(
      'CREATE TABLE hq_connector_credentials (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, provider TEXT NOT NULL, ciphertext TEXT NOT NULL, masked_prefix TEXT NOT NULL, created_at TEXT NOT NULL, last_polled_at TEXT)'
    );
    await seedWorkspaces(db);
    await saveHqConnector(db, 'ws_a', { age16Confirmed: true, provider: 'anthropic', adminKey: ['sk', 'ant', 'admin01', 'Z'.repeat(30)].join('-') }, env);
    const now = new Date(Date.UTC(2026, 11, 10, 6));

    const failSummary = await runHqUsageCollection(db, {
      env,
      now,
      logger: silent as unknown as Console,
      collectors: {
        anthropic: async () => {
          throw Object.assign(new Error('denied'), { code: 'COLLECTOR_AUTH_REJECTED' });
        },
      } as never,
    });
    assert.equal(failSummary.failures.length, 1);
    const afterFail = await listHqConnectors(db, 'ws_a');
    assert.equal(afterFail[0].lastError, 'COLLECTOR_AUTH_REJECTED');
    assert.equal(afterFail[0].lastErrorAt, now.toISOString());

    const later = new Date(Date.UTC(2026, 11, 10, 7));
    const okSummary = await runHqUsageCollection(db, {
      env,
      now: later,
      logger: silent as unknown as Console,
      collectors: {
        anthropic: async () => [{ day: '2026-12-10', tokensIn: 80_000_000, tokensOut: 1_000, costUsd: 12, errors: 0 }],
      } as never,
    });
    assert.equal(okSummary.rows, 1);
    assert.equal(okSummary.failures.length, 0);
    const afterOk = await listHqConnectors(db, 'ws_a');
    assert.equal(afterOk[0].lastError, null);
    assert.equal(afterOk[0].lastErrorAt, null);
    assert.equal(afterOk[0].lastPolledAt, later.toISOString());
    const usage = await listHqUsage(db, 'ws_a', 7, later);
    assert.equal(usage[0].tokensIn, 80_000_000);

    assert.throws(
      () => normalizeUsageReport({ day: '2026-12-10', tokensIn: 80_000_000, tokensOut: 0 }, later, { source: 'self_report' }),
      (err: { code?: string }) => err.code === 'HQ_USAGE_OUT_OF_RANGE'
    );
  } finally {
    handle.closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('[UPM-HQ-02] a slow older collection never overwrites a newer result, neither its figures nor its error', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-col-late-'));
  const handle = await createDatabaseAdapter({ dbPath: path.join(dir, 'd.db') });
  const db = handle.db;
  const env = { HQ_CREDENTIAL_ENC_KEY: 'd'.repeat(64) };
  const older = new Date(Date.UTC(2026, 11, 10, 6, 0));
  const newer = new Date(Date.UTC(2026, 11, 10, 6, 15));
  const newest = new Date(Date.UTC(2026, 11, 10, 6, 30));
  const logger = { error: () => {} } as unknown as Console;
  const pass = (now: Date, collect: () => Promise<unknown[]>) =>
    runHqUsageCollection(db, { env, now, logger, collectors: { openai: collect } as never });
  const row = (tokensIn: number) => [{ day: '2026-12-10', tokensIn, tokensOut: 1, costUsd: 1, errors: 0 }];
  const denied = async () => {
    throw Object.assign(new Error('denied'), { code: 'COLLECTOR_AUTH_REJECTED' });
  };
  try {
    await seedWorkspaces(db);
    await saveHqConnector(db, 'ws_a', { age16Confirmed: true, provider: 'openai', adminKey: `sk-admin-${'X'.repeat(30)}` }, env, older);

    // The older pass starts first and answers last.
    let answerOlder: (rows: unknown[]) => void = () => {};
    const olderPass = pass(older, () => new Promise((resolve) => { answerOlder = resolve; }));
    assert.equal((await pass(newer, async () => row(200))).rows, 1);
    answerOlder(row(100));
    const late = await olderPass;
    assert.deepEqual([late.rows, late.failures.length], [0, 0]);
    assert.equal((await listHqUsage(db, 'ws_a', 7, newer))[0].tokensIn, 200);
    assert.equal((await listHqConnectors(db, 'ws_a'))[0].lastPolledAt, newer.toISOString());

    // A late older failure does not mark a connector that has worked since.
    assert.equal((await pass(older, denied)).failures.length, 0);
    assert.equal((await listHqConnectors(db, 'ws_a'))[0].lastError, null);

    // A late older success does not clear a newer failure.
    assert.equal((await pass(newest, denied)).failures.length, 1);
    assert.equal((await pass(newer, async () => row(300))).rows, 0);
    const [connector] = await listHqConnectors(db, 'ws_a');
    assert.equal(connector.lastError, 'COLLECTOR_AUTH_REJECTED');
    assert.equal(connector.lastErrorAt, newest.toISOString());
    assert.equal((await listHqUsage(db, 'ws_a', 7, newest))[0].tokensIn, 200);
  } finally {
    handle.closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('[UPM-HQ-02] "more pages" without a page token fails instead of storing a part as the whole', async () => {
  const now = new Date(Date.UTC(2026, 11, 10, 6));
  await assert.rejects(
    collectOpenAiUsage({
      adminKey: 'k-openai',
      days: 2,
      now,
      fetchImpl: (async () => json({ data: [{ start_time: DAY1, results: [] }], has_more: true, next_page: null })) as never,
    }),
    (err: { code?: string }) => err.code === 'COLLECTOR_PAGINATION_INCOMPLETE'
  );
});

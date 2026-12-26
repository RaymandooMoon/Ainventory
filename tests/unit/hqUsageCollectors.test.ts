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
import { saveHqConnector } from '../../server/hq/hqConnectors.js';
import { ensureHqSchema } from '../../server/hq/hqSchema.js';
import { listHqUsage } from '../../server/hq/hqUsage.js';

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
    await saveHqConnector(db, 'ws_a', { provider: 'openai', adminKey: ['sk', 'admin', 'X'.repeat(30)].join('-') }, env);
    await saveHqConnector(db, 'ws_b', { provider: 'anthropic', adminKey: ['sk', 'ant', 'admin01', 'Y'.repeat(30)].join('-') }, env);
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

    const wrongKey = await runHqUsageCollection(db, { env: { ...env, HQ_CREDENTIAL_ENC_KEY: 'c'.repeat(64) }, now, collectors: collectors as never });
    assert.equal(wrongKey.connectors, 0, 'undecryptable rows are skipped');
  } finally {
    handle.closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('[UPM-HQ-02] two workspaces on the same provider keep separate usage rows (no cross-tenant overwrite)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-col2-'));
  const handle = await createDatabaseAdapter({ dbPath: path.join(dir, 'c.db') });
  const db = handle.db;
  const env = { HQ_CREDENTIAL_ENC_KEY: 'd'.repeat(64), NODE_ENV: 'test' };
  try {
    await seedWorkspaces(db);
    const key = (c: string) => ['sk', 'admin', c.repeat(30)].join('-');
    await saveHqConnector(db, 'ws_a', { provider: 'openai', adminKey: key('A') }, env);
    await saveHqConnector(db, 'ws_b', { provider: 'openai', adminKey: key('B') }, env);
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

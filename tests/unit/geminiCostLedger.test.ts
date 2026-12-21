// Gemini month-to-date cost ledger + GEMINI_MONTHLY_CAP_USD watch (mocked responses only, no network)
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { estimateGeminiCostUsd, GEMINI_PRICE_TABLE, resolveGeminiPrice } from '../../server/geminiCostPriceTable.js';
import {
  configureGeminiCostLedger,
  defaultGeminiCapNotifier,
  flushGeminiCostLedger,
  geminiCapLevel,
  getGeminiMonthToDate,
  resetGeminiCostLedger,
  resolveGeminiMonthlyCapUsd,
  trackGeminiCost,
} from '../../server/geminiCostLedger.js';
import { recordGeminiUsage, resetGeminiUsageSnapshot } from '../../server/geminiUsageTelemetry.js';

const NOW = new Date('2026-12-15T03:00:00Z');

/** A response that costs exactly `usd` on gemini-2.5-flash (output at $2.50 / 1M tokens). */
function responseCosting(usd: number) {
  return { usageMetadata: { promptTokenCount: 0, candidatesTokenCount: Math.round((usd / 2.5) * 1e6) } };
}

describe('geminiCostPriceTable', () => {
  it('matches the most specific prefix and falls back (priced=false) for unknown models', () => {
    assert.equal(resolveGeminiPrice('gemini-2.5-flash-lite').price.match, 'gemini-2.5-flash-lite');
    assert.equal(resolveGeminiPrice('models/gemini-2.5-flash').price.match, 'gemini-2.5-flash');
    assert.equal(resolveGeminiPrice('gemini-3.1-flash-lite-image').price.match, 'gemini-3.1-flash-lite-image');
    assert.equal(resolveGeminiPrice('gemini-4-hydrogen').priced, true);
    const unknown = resolveGeminiPrice('some-new-model');
    assert.equal(unknown.priced, false);
    assert.equal(unknown.price, GEMINI_PRICE_TABLE.fallback);
    assert.match(GEMINI_PRICE_TABLE.note, /Estimates only/);
  });

  it('prices cached input, thinking and image output separately', () => {
    // 1M prompt (half cached) + 100k text out + 50k thinking on gemini-2.5-flash
    const text = estimateGeminiCostUsd(
      { promptTokens: 1_000_000, cachedTokens: 500_000, outputTokens: 100_000, thoughtTokens: 50_000 },
      'gemini-2.5-flash'
    );
    assert.equal(text.costUsd, 0.5 * 0.3 + 0.5 * 0.03 + 0.15 * 2.5);
    // One image (~1290 tokens) on the flash-lite image model is billed at the image rate.
    const image = estimateGeminiCostUsd({ promptTokens: 0, outputTokens: 1290, imageOutputTokens: 1290 }, 'gemini-3.1-flash-lite-image');
    assert.equal(image.costUsd, Math.round(1290 * 30) / 1e6);
    // Garbage input never produces NaN or negatives.
    assert.equal(estimateGeminiCostUsd({ promptTokens: -5, outputTokens: Number.NaN }, 'gemini-2.5-flash').costUsd, 0);
  });
});

describe('geminiCostLedger cap levels and env', () => {
  it('defaults the cap to 200 USD and ignores invalid values', () => {
    assert.equal(resolveGeminiMonthlyCapUsd({}), 200);
    assert.equal(resolveGeminiMonthlyCapUsd({ GEMINI_MONTHLY_CAP_USD: 'abc' }), 200);
    assert.equal(resolveGeminiMonthlyCapUsd({ GEMINI_MONTHLY_CAP_USD: '-1' }), 200);
    assert.equal(resolveGeminiMonthlyCapUsd({ GEMINI_MONTHLY_CAP_USD: ' 50 ' }), 50);
    assert.equal(geminiCapLevel(159.99, 200), null);
    assert.equal(geminiCapLevel(160, 200), 'warn_80');
    assert.equal(geminiCapLevel(200, 200), 'cap_100');
    assert.equal(geminiCapLevel(2.4, 3), 'warn_80', 'exact 80% despite 3 * 0.8 float error');
  });

  it('the default notifier never sends under NODE_ENV=test or without a Resend key', async () => {
    const base = { level: 'cap_100' as const, month: '2026-12', costUsd: 210, capUsd: 200, topFeatures: [], now: NOW };
    assert.deepEqual(await defaultGeminiCapNotifier({ ...base, env: { NODE_ENV: 'test', RESEND_API_KEY: ['re', 'test', 'key'].join('_') } }), {
      sent: false,
      skipped: 'test_env',
    });
  });
});

describe('geminiCostLedger with a database', () => {
  let dir = '';
  let handle: any;
  let alerts: any[] = [];

  beforeEach(async () => {
    resetGeminiUsageSnapshot();
    resetGeminiCostLedger();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-cost-'));
    handle = await createDatabaseAdapter({ databaseUrl: '', dbPath: path.join(dir, 'cost.db') });
    alerts = [];
    configureGeminiCostLedger({
      db: handle.db,
      env: { NODE_ENV: 'test', GEMINI_MONTHLY_CAP_USD: '10' },
      now: () => NOW,
      notify: async (alert: any) => {
        alerts.push(alert);
      },
    });
  });

  afterEach(() => {
    resetGeminiCostLedger();
    handle?.closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('records per feature/model from recordGeminiUsage and reports month-to-date spend', async () => {
    recordGeminiUsage({ feature: 'vton_generate', model: 'gemini-2.5-flash', response: responseCosting(1), logger: () => {} });
    recordGeminiUsage({ feature: 'vton_generate', model: 'gemini-2.5-flash', response: responseCosting(1), logger: () => {} });
    recordGeminiUsage({ feature: 'closet_ai_chat', model: 'mystery-model', response: { usageMetadata: { promptTokenCount: 1000 } }, logger: () => {} });
    // A response without usageMetadata records nothing.
    recordGeminiUsage({ feature: 'closet_ai_chat', model: 'gemini-2.5-flash', response: { text: 'hi' }, logger: () => {} });
    await flushGeminiCostLedger();

    const mtd = await getGeminiMonthToDate({ now: NOW });
    assert.equal(mtd.month, '2026-12');
    assert.equal(mtd.source, 'db');
    assert.equal(mtd.estimated, true);
    assert.equal(mtd.calls, 3);
    assert.equal(mtd.capUsd, 10);
    assert.equal(mtd.costUsd, 2);
    assert.equal(mtd.pctOfCap, 20);
    assert.equal(mtd.status, 'ok');
    assert.deepEqual(mtd.byFeature[0], { feature: 'vton_generate', calls: 2, costUsd: 2 });
    assert.deepEqual(mtd.unpricedModels, ['mystery-model']);
    assert.equal(alerts.length, 0);

    // Another month is a separate bucket.
    const next = await getGeminiMonthToDate({ now: new Date('2027-01-02T00:00:00Z') });
    assert.equal(next.calls, 0);
  });

  it('alerts once at 80% and once at 100%, even across instances sharing the database', async () => {
    trackGeminiCost({ feature: 'vton_generate', model: 'gemini-2.5-flash', outputTokens: 3_200_000 }); // $8 = 80%
    trackGeminiCost({ feature: 'vton_generate', model: 'gemini-2.5-flash', outputTokens: 40_000 }); // $8.10
    await flushGeminiCostLedger();
    assert.deepEqual(
      alerts.map((a) => [a.level, a.month, a.capUsd]),
      [['warn_80', '2026-12', 10]]
    );
    assert.deepEqual(alerts[0].topFeatures, [{ feature: 'vton_generate', costUsd: 8 }]);

    // A second instance (fresh in-memory state, same DB) must not re-send the 80% alert.
    configureGeminiCostLedger({
      db: handle.db,
      env: { NODE_ENV: 'test', GEMINI_MONTHLY_CAP_USD: '10' },
      now: () => NOW,
      notify: async (alert: any) => {
        alerts.push(alert);
      },
    });
    trackGeminiCost({ feature: 'garment_vision_analyze', model: 'gemini-2.5-flash', outputTokens: 400_000 }); // $9.10
    trackGeminiCost({ feature: 'garment_vision_analyze', model: 'gemini-2.5-flash', outputTokens: 400_000 }); // $10.10
    trackGeminiCost({ feature: 'garment_vision_analyze', model: 'gemini-2.5-flash', outputTokens: 400_000 }); // $11.10
    await flushGeminiCostLedger();
    assert.deepEqual(alerts.map((a) => a.level), ['warn_80', 'cap_100']);
    const mtd = await getGeminiMonthToDate({ now: NOW });
    assert.equal(mtd.status, 'over');
    assert.equal(mtd.costUsd, 11.1);
  });

  it('jumping past 100% sends only the cap alert; a failed send is released and retried', async () => {
    let fail = true;
    configureGeminiCostLedger({
      db: handle.db,
      env: { NODE_ENV: 'test', GEMINI_MONTHLY_CAP_USD: '10' },
      now: () => NOW,
      notify: async (alert: any) => {
        if (fail) throw new Error('mail down');
        alerts.push(alert);
      },
    });
    trackGeminiCost({ feature: 'vton_generate', model: 'gemini-2.5-flash', outputTokens: 4_400_000 }); // $11
    await flushGeminiCostLedger();
    assert.equal(alerts.length, 0);
    fail = false;
    trackGeminiCost({ feature: 'vton_generate', model: 'gemini-2.5-flash', outputTokens: 4_000 });
    trackGeminiCost({ feature: 'vton_generate', model: 'gemini-2.5-flash', outputTokens: 4_000 });
    await flushGeminiCostLedger();
    assert.deepEqual(alerts.map((a) => a.level), ['cap_100']);
  });

  it('ignores malformed image-modality metadata instead of throwing', () => {
    const response = JSON.parse(
      '{"usageMetadata":{"candidatesTokenCount":10,"candidatesTokensDetails":[{"modality":{"toString":null},"tokenCount":5},{"modality":"IMAGE","tokenCount":4}]}}'
    );
    const ev = recordGeminiUsage({ feature: 'vton_generate', model: 'gemini-3.1-flash-lite-image', response, logger: () => {} });
    assert.equal(ev?.imageOutputTokens, 4);
  });

  it('never throws into the caller, even when the database fails', async () => {
    const brokenDb = {
      exec: async () => {
        throw new Error('db down');
      },
      prepare: () => {
        throw new Error('db down');
      },
    };
    configureGeminiCostLedger({ db: brokenDb, env: { NODE_ENV: 'test' }, now: () => NOW, notify: async () => {} });
    assert.doesNotThrow(() => trackGeminiCost({ feature: 'x', model: 'gemini-2.5-flash', outputTokens: 10 }));
    assert.doesNotThrow(() => trackGeminiCost(null));
    const ev = recordGeminiUsage({ feature: 'x', model: 'gemini-2.5-flash', response: responseCosting(0.01), logger: () => {} });
    assert.equal(ev?.type, 'gemini_usage');
    await flushGeminiCostLedger();
    assert.equal((await getGeminiMonthToDate({ db: null, now: NOW })).source, 'memory');
  });
});

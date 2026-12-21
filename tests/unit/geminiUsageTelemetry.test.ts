// Unit tests for bounded, privacy-safe Gemini token & prompt-cache telemetry
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { resetGeminiCostLedger } from '../../server/geminiCostLedger.js';
import {
  extractGeminiUsage,
  getGeminiUsageSnapshot,
  recordGeminiUsage,
  resetGeminiUsageSnapshot,
} from '../../server/geminiUsageTelemetry.js';

describe('geminiUsageTelemetry', () => {
  beforeEach(() => {
    resetGeminiUsageSnapshot();
    resetGeminiCostLedger();
  });

  it('extracts token counts and cacheHitRatio from usageMetadata and returns null when absent', () => {
    assert.equal(extractGeminiUsage(null), null);
    assert.equal(extractGeminiUsage({ candidates: [] }), null);

    const extracted = extractGeminiUsage({
      usageMetadata: {
        promptTokenCount: 1000,
        cachedContentTokenCount: 750,
        candidatesTokenCount: 200,
        thoughtsTokenCount: 50,
        totalTokenCount: 1250,
      },
    });
    assert.deepEqual(extracted, {
      promptTokens: 1000,
      cachedTokens: 750,
      outputTokens: 200,
      thoughtTokens: 50,
      imageOutputTokens: 0,
      totalTokens: 1250,
      cacheHitRatio: 0.75,
    });
  });

  it('aggregates bounded counters per feature/model and emits redacted numeric JSON logs only', () => {
    const lines: string[] = [];
    const logger = (line: string) => lines.push(line);

    recordGeminiUsage({
      feature: 'closet_ai_chat',
      model: 'gemini-4-hydrogen',
      response: {
        text: 'SECRET_USER_TEXT_MUST_NOT_APPEAR',
        usageMetadata: { promptTokenCount: 400, cachedContentTokenCount: 100, candidatesTokenCount: 80 },
      },
      logger,
    });
    recordGeminiUsage({
      feature: 'closet_ai_chat',
      model: 'gemini-4-hydrogen',
      response: {
        usageMetadata: { promptTokenCount: 600, cachedContentTokenCount: 300, candidatesTokenCount: 120 },
      },
      logger,
    });

    assert.equal(lines.length, 2);
    assert.equal(lines[0].includes('SECRET_USER_TEXT_MUST_NOT_APPEAR'), false);
    const event = JSON.parse(lines[0]);
    assert.equal(event.type, 'gemini_usage');
    assert.equal(event.feature, 'closet_ai_chat');
    assert.equal(event.cachedTokens, 100);

    const snap = getGeminiUsageSnapshot();
    assert.equal(snap.totals.calls, 2);
    assert.equal(snap.totals.promptTokens, 1000);
    assert.equal(snap.totals.cachedTokens, 400);
    assert.equal(snap.totals.outputTokens, 200);
    assert.equal(snap.totals.totalTokens, 1200);
    assert.equal(snap.totals.cacheHitRatio, 0.4);
    assert.equal(snap.buckets.length, 1);
  });

  it('sanitizes weird labels and ignores negative/NaN counts', () => {
    const extracted = extractGeminiUsage({
      usageMetadata: {
        promptTokenCount: -10,
        cachedContentTokenCount: 'bad',
        candidatesTokenCount: 12.9,
      },
    });
    assert.deepEqual(extracted, {
      promptTokens: 0,
      cachedTokens: 0,
      outputTokens: 12,
      thoughtTokens: 0,
      imageOutputTokens: 0,
      totalTokens: 12,
      cacheHitRatio: 0,
    });
    const ev = recordGeminiUsage({
      feature: 'bad label\nwith spaces',
      model: 'gemini 4',
      response: { usageMetadata: { promptTokenCount: 10 } },
      logger: () => {},
    });
    assert.equal(ev?.feature, 'bad_label_with_spaces');
    assert.equal(ev?.model, 'gemini_4');
  });
});

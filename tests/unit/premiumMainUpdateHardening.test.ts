import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createGeminiAntiSpoofChecker,
  evaluateLiveMotionHeuristics,
  validateAndInspectReceipt,
} from '../../server/possessionAntiSpoofService.js';
import { normalizeLegitGrailsVerdict } from '../../server/authenticity/adapters/legitgrailsAdapter.js';
import { normalizeKrPartnerVerdict } from '../../server/authenticity/adapters/krPartnerAdapter.js';

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0X8AAAAASUVORK5CYII=';
const SAMPLE_PNG_BUFFER = Buffer.from(SAMPLE_PNG_DATA_URL.split(',')[1], 'base64');

function makeConsentDb(consentedIds: ReadonlyArray<number>) {
  const allowed = new Set(consentedIds);
  return {
    prepare: () => ({
      get: async (userId: unknown) =>
        allowed.has(Number(userId))
          ? { ai_processing_consent_at: '2026-12-26T00:00:00.000Z' }
          : { ai_processing_consent_at: null },
    }),
  };
}

describe('Premium Main Update Hardening Unit Tests (Anti-Spoofing, Receipt Validation, Partner Adapters)', () => {
  it('evaluateLiveMotionHeuristics flags static screen replays and accepts real 3D camera movement', () => {
    const staticCheck = evaluateLiveMotionHeuristics({
      motionDelta: 0.0005,
      divergence: 0.004,
      motionTelemetry: {
        pixelDelta: 0.001,
        dx: 0,
        dy: 0,
        scaleRatio: 1,
        gyroDelta: 0,
        durationMs: 450,
      },
    });
    assert.equal(staticCheck.isSpoof, true);
    assert.equal(staticCheck.reason, 'static_frame_detected');
    assert.ok(staticCheck.signals.includes('zero_pixel_motion'));

    const tooFastCheck = evaluateLiveMotionHeuristics({
      motionDelta: 0.2,
      divergence: 0.2,
      motionTelemetry: {
        pixelDelta: 0.12,
        dx: 0.04,
        dy: 0.01,
        scaleRatio: 1.02,
        gyroDelta: 6.5,
        durationMs: 40,
      },
    });
    assert.equal(tooFastCheck.isSpoof, true);
    assert.equal(tooFastCheck.reason, 'burst_interval_too_short');
    assert.ok(tooFastCheck.signals.includes('instant_burst_injection'));

    const realCheck = evaluateLiveMotionHeuristics({
      motionDelta: 0.14,
      divergence: 0.22,
      motionTelemetry: {
        pixelDelta: 0.09,
        dx: 0.03,
        dy: -0.01,
        scaleRatio: 1.04,
        gyroDelta: 8.2,
        durationMs: 460,
      },
    });
    assert.equal(realCheck.isSpoof, false);
    assert.deepEqual(realCheck.signals, []);
  });

  it('createGeminiAntiSpoofChecker blocks high-confidence screen replay or catalog screenshots from Gemini Vision', async () => {
    const syntheticKey = ['unit', 'mock', 'vision', 'token'].join('-');
    let fetchCalls = 0;
    const checker = createGeminiAntiSpoofChecker({
      env: { GEMINI_API_KEY: syntheticKey },
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        isSpoof: true,
                        reason: 'screen_replay_detected',
                        confidence: 94,
                        signals: ['lcd_moire', 'monitor_bezel'],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    const db = makeConsentDb([101]);
    const inputBase = {
      frameA: { mime: 'image/png', buffer: SAMPLE_PNG_BUFFER },
      frameB: { mime: 'image/png', buffer: SAMPLE_PNG_BUFFER },
      purpose: 'closet_register',
      motionDelta: 0.12,
      divergence: 0.25,
      motionTelemetry: { pixelDelta: 0.09, dx: 0.02, dy: 0.01, scaleRatio: 1.02, gyroDelta: 5.5, durationMs: 450 },
    };

    const outcome = await checker({ ...inputBase, db, userId: 101 });
    assert.equal(outcome.isSpoof, true);
    assert.equal(outcome.reason, 'screen_replay_detected');
    assert.ok(outcome.signals.includes('lcd_moire'));
    assert.equal(fetchCalls, 1);

    const noConsent = await checker({ ...inputBase, db, userId: 102 });
    assert.equal(noConsent.isSpoof, false);
    assert.equal(noConsent.aiSkippedReason, 'AI_CONSENT_REQUIRED');
    assert.ok(noConsent.signals.includes('ai_consent_required'));
    assert.equal(fetchCalls, 1);
  });

  it('validateAndInspectReceipt validates image magic bytes, reports honest refund limitation, and blocks non-receipt photos when Vision rejects', async () => {
    const db = makeConsentDb([201]);

    const invalidRes = await validateAndInspectReceipt({
      receiptImageData: 'data:text/plain;base64,aGVsbG8=',
      db,
      userId: 201,
      env: {},
    });
    assert.equal(invalidRes.ok, false);
    assert.equal(invalidRes.code, 'INVALID_RECEIPT_IMAGE');

    const basicOk = await validateAndInspectReceipt({
      receiptImageData: SAMPLE_PNG_DATA_URL,
      db,
      userId: 201,
      env: {},
    });
    assert.equal(basicOk.ok, true);
    if (!basicOk.ok) assert.fail('Expected receipt magic-bytes check to succeed');
    assert.equal(basicOk.meta?.refundTrackingAvailable, false);
    assert.equal(basicOk.meta?.inspectionMode, 'magic_bytes_only');

    const syntheticKey = ['unit', 'mock', 'receipt', 'token'].join('-');
    let visionCalls = 0;
    const visionFetch = async () => {
      visionCalls += 1;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      isLikelyReceipt: false,
                      confidence: 95,
                      storeName: '',
                      purchaseDate: '',
                      totalAmountKrw: null,
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const visionReject = await validateAndInspectReceipt({
      receiptImageData: SAMPLE_PNG_DATA_URL,
      db,
      userId: 201,
      env: { GEMINI_API_KEY: syntheticKey },
      fetchImpl: visionFetch,
    });
    assert.equal(visionReject.ok, false);
    assert.equal(visionReject.code, 'INVALID_RECEIPT_IMAGE');
    assert.equal(visionCalls, 1);

    const noConsentOk = await validateAndInspectReceipt({
      receiptImageData: SAMPLE_PNG_DATA_URL,
      db,
      userId: 202,
      env: { GEMINI_API_KEY: syntheticKey },
      fetchImpl: visionFetch,
    });
    assert.equal(noConsentOk.ok, true);
    if (!noConsentOk.ok) assert.fail('Expected receipt without consent to keep image unchecked');
    assert.equal(noConsentOk.verified, false);
    assert.equal(noConsentOk.aiSkippedReason, 'AI_CONSENT_REQUIRED');
    assert.equal(noConsentOk.meta?.inspectionMode, 'consent_missing');
    assert.equal(noConsentOk.meta?.verified, false);
    assert.equal(noConsentOk.meta?.aiSkippedReason, 'AI_CONSENT_REQUIRED');
    assert.equal(visionCalls, 1);
  });

  it('normalizes Global LegitGrails and Korean domestic partner verdicts consistently', () => {
    assert.equal(normalizeLegitGrailsVerdict('legit'), 'authentic');
    assert.equal(normalizeLegitGrailsVerdict('replica'), 'counterfeit');
    assert.equal(normalizeLegitGrailsVerdict('more_photos_required'), 'additional_photos_needed');
    assert.equal(normalizeLegitGrailsVerdict('unable_to_verify'), 'inconclusive');

    assert.equal(normalizeKrPartnerVerdict('정품'), 'authentic');
    assert.equal(normalizeKrPartnerVerdict('가품'), 'counterfeit');
    assert.equal(normalizeKrPartnerVerdict('추가사진요청'), 'additional_photos_needed');
    assert.equal(normalizeKrPartnerVerdict('판정보류'), 'inconclusive');
  });
});

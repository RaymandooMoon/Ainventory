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
    const checker = createGeminiAntiSpoofChecker({
      env: { GEMINI_API_KEY: syntheticKey },
      fetchImpl: async () =>
        new Response(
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
        ),
    });

    const outcome = await checker({
      frameA: { mime: 'image/png', buffer: SAMPLE_PNG_BUFFER },
      frameB: { mime: 'image/png', buffer: SAMPLE_PNG_BUFFER },
      purpose: 'closet_register',
      motionDelta: 0.12,
      divergence: 0.25,
      motionTelemetry: { pixelDelta: 0.09, dx: 0.02, dy: 0.01, scaleRatio: 1.02, gyroDelta: 5.5, durationMs: 450 },
    });
    assert.equal(outcome.isSpoof, true);
    assert.equal(outcome.reason, 'screen_replay_detected');
    assert.ok(outcome.signals.includes('lcd_moire'));
  });

  it('validateAndInspectReceipt validates image magic bytes, reports honest refund limitation, and blocks non-receipt photos when Vision rejects', async () => {
    const invalidRes = await validateAndInspectReceipt({
      receiptImageData: 'data:text/plain;base64,aGVsbG8=',
      env: {},
    });
    assert.equal(invalidRes.ok, false);
    assert.equal(invalidRes.code, 'INVALID_RECEIPT_IMAGE');

    const basicOk = await validateAndInspectReceipt({
      receiptImageData: SAMPLE_PNG_DATA_URL,
      env: {},
    });
    assert.equal(basicOk.ok, true);
    assert.equal(basicOk.meta?.refundTrackingAvailable, false);
    assert.equal(basicOk.meta?.inspectionMode, 'magic_bytes_only');

    const syntheticKey = ['unit', 'mock', 'receipt', 'token'].join('-');
    const visionReject = await validateAndInspectReceipt({
      receiptImageData: SAMPLE_PNG_DATA_URL,
      env: { GEMINI_API_KEY: syntheticKey },
      fetchImpl: async () =>
        new Response(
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
        ),
    });
    assert.equal(visionReject.ok, false);
    assert.equal(visionReject.code, 'INVALID_RECEIPT_IMAGE');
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

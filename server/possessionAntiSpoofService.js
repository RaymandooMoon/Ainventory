/**
 * server/possessionAntiSpoofService.js
 * ---------------------------------------------------------------------------
 * Server-side Anti-Spoofing (Screen-Replay / Catalog Detection + Measured
 * Motion Telemetry Verification) and Purchase Receipt Proof Validator.
 *
 * Security notes:
 *  - Never throws raw upstream errors or logs secrets.
 *  - In production, combines deterministic frame-divergence & motion telemetry
 *    checks with optional Gemini Vision screen-replay inspection.
 *  - Receipt validation checks magic bytes + optional Gemini Vision extraction
 *    while honestly flagging `refundTrackingAvailable: false` until direct
 *    commerce order/refund API integration ships in a future project.
 */

import { AI_CONSENT_REQUIRED_CODE, hasLiveAiProcessingConsent } from './aiProcessingConsent.js';
import {
  CAPTURE_CHECK_UNAVAILABLE_CODE,
  computeBufferSha256,
  decodeImageDataUrl,
  getMotionPromptSpec,
  normalizeMotionMatch,
} from './possessionProofService.js';
import { recordGeminiUsage } from './geminiUsageTelemetry.js';

const ANTI_SPOOF_TIMEOUT_MS = 8_000;
const RECEIPT_INSPECT_TIMEOUT_MS = 10_000;
const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;
export const MIN_LIVE_FRAME_DIVERGENCE = 0.0015;

function readGeminiKey(env = process.env) {
  return String(
    env.GEMINI_API_KEY || env.GOOGLE_API_KEY || env.GOOGLE_GENAI_API_KEY || ''
  ).trim();
}

function parseJsonObjectLoose(rawText) {
  const clean = String(rawText || '').trim();
  if (!clean) return null;
  const fenced = clean.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : clean;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Deterministic motion & frame-divergence heuristic check.
 * Rejects micro-identical replays and zero-motion telemetry while preserving
 * compatibility with callers sending a numeric `motionDelta`.
 *
 * @param {{
 *   divergence?: number;
 *   motionDelta?: number | null;
 *   motionTelemetry?: Record<string, unknown> | null;
 *   expectedMotionCode?: string;
 * }} params
 */
export function evaluateLiveMotionHeuristics({
  divergence = 0,
  motionDelta = null,
  motionTelemetry = null,
}) {
  if (!Number.isFinite(Number(divergence)) || Number(divergence) < MIN_LIVE_FRAME_DIVERGENCE) {
    return {
      isSpoof: true,
      reason: 'static_frame_detected',
      signals: ['low_frame_divergence'],
    };
  }

  if (motionDelta !== null && motionDelta !== undefined && Number.isFinite(Number(motionDelta))) {
    if (Number(motionDelta) <= 0) {
      return {
        isSpoof: true,
        reason: 'insufficient_motion_delta',
        signals: ['zero_motion_delta'],
      };
    }
  }

  if (motionTelemetry && typeof motionTelemetry === 'object') {
    const durationMs = Number(motionTelemetry.durationMs);
    if (Number.isFinite(durationMs) && durationMs > 0 && durationMs < 120) {
      return {
        isSpoof: true,
        reason: 'burst_interval_too_short',
        signals: ['instant_burst_injection'],
      };
    }
    const pixelDelta = Number(motionTelemetry.pixelDelta);
    if (Number.isFinite(pixelDelta) && pixelDelta < 0.0015) {
      return {
        isSpoof: true,
        reason: 'static_frame_detected',
        signals: ['zero_pixel_motion'],
      };
    }
  }

  return { isSpoof: false, reason: null, signals: [] };
}

function buildUnavailableVerdict(reason, detail = '') {
  const safeReason = String(reason || 'unavailable').slice(0, 64);
  const safeDetail = detail ? String(detail).slice(0, 48) : '';
  console.warn(
    '[antiSpoof] Capture check did not run:',
    safeDetail ? `${safeReason} (${safeDetail})` : safeReason
  );
  return {
    isSpoof: false,
    unavailable: true,
    code: CAPTURE_CHECK_UNAVAILABLE_CODE,
    reason: safeReason,
    signals: ['vision_unavailable'],
  };
}

/**
 * Factory returning an `antiSpoofChecker` compatible with `verifyCaptureProof`.
 *
 * @param {{
 *   env?: Record<string, string | undefined>;
 *   fetchImpl?: typeof globalThis.fetch | null;
 *   db?: any;
 * }} [options]
 * @returns {(input: Record<string, any>) => Promise<any>}
 */
export function createGeminiAntiSpoofChecker({
  env = process.env,
  fetchImpl = null,
  db = null,
} = {}) {
  const customFetchProvided = typeof fetchImpl === 'function';
  const activeFetch = customFetchProvided ? fetchImpl : globalThis.fetch;

  /**
   * @param {{
   *   frameA: { mime: string; buffer: Buffer };
   *   frameB: { mime: string; buffer: Buffer };
   *   purpose?: string;
   *   motionDelta?: number | null;
   *   motionTelemetry?: Record<string, unknown> | null;
   *   divergence?: number;
   *   expectedMotionCode?: string;
   *   db?: any;
   *   userId?: number | string | null;
   * }} input
   */
  return async function checkLiveCaptureAntiSpoof({
    frameA,
    frameB,
    purpose,
    motionDelta = null,
    motionTelemetry = null,
    divergence = 0,
    expectedMotionCode = '',
    db: callDb = null,
    userId = null,
  }) {
    const heuristic = evaluateLiveMotionHeuristics({
      divergence,
      motionDelta,
      motionTelemetry,
      expectedMotionCode,
    });
    if (heuristic.isSpoof) {
      return heuristic;
    }

    const apiKey = readGeminiKey(env);
    const shouldCallVision =
      Boolean(apiKey) &&
      typeof activeFetch === 'function' &&
      (customFetchProvided || env.NODE_ENV !== 'test');

    if (!shouldCallVision) {
      const skipReason = !apiKey
        ? 'missing_api_key'
        : typeof activeFetch !== 'function'
          ? 'fetch_unavailable'
          : 'test_fetch_not_provided';
      return buildUnavailableVerdict(skipReason);
    }

    const consentDb = callDb ?? db;
    if (!(await hasLiveAiProcessingConsent(consentDb, userId))) {
      return {
        isSpoof: false,
        reason: null,
        signals: ['ai_consent_required'],
        aiSkippedReason: AI_CONSENT_REQUIRED_CODE,
      };
    }

    const modelName = String(
      env.ANTI_SPOOF_GEMINI_MODEL || env.CLOSET_AI_GEMINI_MODEL || 'gemini-3.1-flash-lite'
    ).trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`;

    const motionSpec = getMotionPromptSpec(expectedMotionCode);
    const promptLines = [
      'You are a physical-possession anti-spoofing inspector for a wardrobe authentication camera.',
      `Capture purpose: ${String(purpose || 'closet_register')}.`,
      'Compare Frame A and Frame B captured 450ms apart.',
      'Determine whether this is a spoofed re-photograph of a digital screen (monitor, smartphone, tablet showing visible screen bezels, RGB pixel grid/moire, browser or shopping app UI chrome) or a flat printed catalog page, rather than a real physical garment in a real environment.',
      'Be conservative: only set isSpoof=true when clear screen-replay or catalog-photo artifacts are visible (confidence >= 75).',
    ];
    if (motionSpec) {
      promptLines.push(
        `Requested motion between Frame A and Frame B: ${motionSpec}.`,
        'Set motion_match to "yes" if Frame B differs from Frame A as that motion would make it, "no" if the frames clearly show no such change or another motion, or "unclear" if it cannot be told from two frames.',
        'Return ONLY compact JSON: {"isSpoof": boolean, "reason": "screen_replay_detected"|"catalog_photo_detected"|"ok", "confidence": number, "signals": string[], "motion_match": "yes"|"no"|"unclear"}'
      );
    } else {
      promptLines.push(
        'Return ONLY compact JSON: {"isSpoof": boolean, "reason": "screen_replay_detected"|"catalog_photo_detected"|"ok", "confidence": number, "signals": string[]}'
      );
    }
    const prompt = promptLines.join('\n');

    try {
      const resp = await activeFetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        signal:
          typeof AbortSignal?.timeout === 'function'
            ? AbortSignal.timeout(ANTI_SPOOF_TIMEOUT_MS)
            : undefined,
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                {
                  inlineData: {
                    mimeType: frameA.mime,
                    data: frameA.buffer.toString('base64'),
                  },
                },
                {
                  inlineData: {
                    mimeType: frameB.mime,
                    data: frameB.buffer.toString('base64'),
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 200,
            responseMimeType: 'application/json',
          },
        }),
      });

      if (!resp.ok) {
        return buildUnavailableVerdict('vision_http_error', `status=${Number(resp.status) || 0}`);
      }

      let data;
      try {
        data = await resp.json();
      } catch {
        return buildUnavailableVerdict('invalid_json_response');
      }
      recordGeminiUsage({ feature: 'possession_anti_spoof', model: modelName, response: data });
      const rawText = (data?.candidates?.[0]?.content?.parts || [])
        .map((p) => (typeof p?.text === 'string' ? p.text : ''))
        .join('');
      const verdict = parseJsonObjectLoose(rawText);
      if (!verdict) {
        return buildUnavailableVerdict('unreadable_verdict');
      }
      if (typeof verdict.isSpoof !== 'boolean') {
        return buildUnavailableVerdict('invalid_verdict_shape');
      }

      const confidence = Math.max(0, Math.min(100, Number(verdict.confidence) || 0));
      const signals = Array.isArray(verdict.signals)
        ? verdict.signals.map((s) => String(s).slice(0, 48)).slice(0, 6)
        : [];
      if (verdict.isSpoof === true && confidence >= 75) {
        const reason =
          verdict.reason === 'catalog_photo_detected'
            ? 'catalog_photo_detected'
            : 'screen_replay_detected';
        return { isSpoof: true, reason, confidence, signals };
      }
      if (!motionSpec) {
        return { isSpoof: false, reason: null, confidence, signals };
      }
      const motionMatch = normalizeMotionMatch(verdict.motion_match);
      if (motionMatch === 'no' && !signals.includes('motion_not_seen')) {
        signals.push('motion_not_seen');
      } else if (motionMatch === 'unclear' && !signals.includes('motion_unclear')) {
        signals.push('motion_unclear');
      }
      return { isSpoof: false, reason: null, confidence, signals, motion_match: motionMatch };
    } catch (err) {
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      return buildUnavailableVerdict(isTimeout ? 'vision_timeout' : 'vision_error');
    }
  };
}

/**
 * Validate a purchase receipt or order confirmation image submitted as ownership
 * proof when saving an official-lookup garment or promoting a wishlist item.
 *
 * @param {{
 *   receiptImageData: string;
 *   purchaseStore?: string;
 *   purchaseDate?: string;
 *   db?: any;
 *   userId?: number | string | null;
 *   env?: Record<string, string | undefined>;
 *   fetchImpl?: typeof globalThis.fetch | null;
 * }} params
 * @returns {Promise<any>}
 */
export async function validateAndInspectReceipt({
  receiptImageData,
  purchaseStore = '',
  purchaseDate = '',
  db = null,
  userId = null,
  env = process.env,
  fetchImpl = null,
}) {
  const decoded = decodeImageDataUrl(receiptImageData);
  if (!decoded) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_RECEIPT_IMAGE',
      error: '유효한 영수증 또는 주문내역 이미지(JPG/PNG/WebP)를 올려주세요.',
    };
  }
  if (decoded.buffer.length > MAX_RECEIPT_BYTES) {
    return {
      ok: false,
      status: 413,
      code: 'RECEIPT_IMAGE_TOO_LARGE',
      error: '영수증 이미지는 4MB 이하만 등록할 수 있습니다.',
    };
  }

  const imageSha256 = computeBufferSha256(decoded.buffer);
  const hasConsent = await hasLiveAiProcessingConsent(db, userId);
  const customFetchProvided = typeof fetchImpl === 'function';
  const activeFetch = customFetchProvided ? fetchImpl : globalThis.fetch;
  const apiKey = readGeminiKey(env);
  const shouldCallVision =
    hasConsent &&
    Boolean(apiKey) &&
    typeof activeFetch === 'function' &&
    (customFetchProvided || env.NODE_ENV !== 'test');

  let extractedStore = String(purchaseStore || '').trim().slice(0, 80);
  let extractedDate = String(purchaseDate || '').trim().slice(0, 20);
  let extractedAmountKrw = null;
  let receiptVerified = false;
  let inspectionMode = hasConsent ? 'magic_bytes_only' : 'consent_missing';

  if (shouldCallVision) {
    const modelName = String(
      env.ANTI_SPOOF_GEMINI_MODEL || env.CLOSET_AI_GEMINI_MODEL || 'gemini-3.1-flash-lite'
    ).trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`;
    const prompt = [
      'Inspect this image and decide if it is a purchase receipt, payment slip, tax invoice, or online store order confirmation.',
      'Extract storeName (string), purchaseDate (YYYY-MM-DD or empty), and totalAmountKrw (number or null) if readable.',
      'Return ONLY compact JSON: {"isLikelyReceipt": boolean, "confidence": number, "storeName": string, "purchaseDate": string, "totalAmountKrw": number|null}',
    ].join('\n');

    try {
      const resp = await activeFetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        signal:
          typeof AbortSignal?.timeout === 'function'
            ? AbortSignal.timeout(RECEIPT_INSPECT_TIMEOUT_MS)
            : undefined,
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                {
                  inlineData: {
                    mimeType: decoded.mime,
                    data: decoded.buffer.toString('base64'),
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 200,
            responseMimeType: 'application/json',
          },
        }),
      });

      if (resp.ok) {
        const data = await resp.json();
        recordGeminiUsage({ feature: 'possession_receipt_inspect', model: modelName, response: data });
        const rawText = (data?.candidates?.[0]?.content?.parts || [])
          .map((p) => (typeof p?.text === 'string' ? p.text : ''))
          .join('');
        const parsed = parseJsonObjectLoose(rawText);
        if (parsed && typeof parsed.isLikelyReceipt === 'boolean') {
          inspectionMode = 'gemini_vision';
          const confidence = Math.max(0, Math.min(100, Number(parsed.confidence) || 0));
          if (parsed.isLikelyReceipt === false && confidence >= 80) {
            return {
              ok: false,
              status: 422,
              code: 'INVALID_RECEIPT_IMAGE',
              error:
                '영수증이나 주문 확인 내역으로 확인되지 않았습니다. 결제 영수증 또는 주문 상세 화면을 올려주세요.',
            };
          }
          if (parsed.isLikelyReceipt === true) {
            receiptVerified = true;
            if (!extractedStore && typeof parsed.storeName === 'string') {
              extractedStore = parsed.storeName.trim().slice(0, 80);
            }
            if (!extractedDate && typeof parsed.purchaseDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.purchaseDate.trim())) {
              extractedDate = parsed.purchaseDate.trim();
            }
            if (parsed.totalAmountKrw != null && Number.isFinite(Number(parsed.totalAmountKrw))) {
              extractedAmountKrw = Math.max(0, Math.round(Number(parsed.totalAmountKrw)));
            }
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || 'unknown');
      console.warn('[receiptProof] Gemini Vision inspection skipped:', msg.slice(0, 140));
    }
  }

  const receiptCheck = receiptVerified ? 'checked' : 'not_checked';
  return {
    ok: true,
    mime: decoded.mime,
    imageSha256,
    purchaseStore: extractedStore,
    purchaseDate: extractedDate,
    receiptVerified,
    receiptCheck,
    ...(hasConsent
      ? {}
      : {
          verified: false,
          aiSkippedReason: AI_CONSENT_REQUIRED_CODE,
        }),
    meta: {
      proofType: 'receipt',
      imageSha256,
      inspectionMode,
      receiptVerified,
      receiptCheck,
      ...(hasConsent
        ? {}
        : {
            verified: false,
            aiSkippedReason: AI_CONSENT_REQUIRED_CODE,
          }),
      storeName: extractedStore || null,
      purchaseDate: extractedDate || null,
      totalAmountKrw: extractedAmountKrw,
      refundTrackingAvailable: false,
      refundNoticeKo: '영수증 등록은 환불 여부를 실시간 반영하지 못합니다. 추후 쇼핑몰 주문 연동으로 지원 예정입니다.',
      refundNoticeEn: 'Receipt proof cannot track post-purchase refunds yet; direct store order sync is planned.',
    },
  };
}

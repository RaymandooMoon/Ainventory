/**
 * server/authenticity/adapters/legitgrailsAdapter.js
 * ---------------------------------------------------------------------------
 * Dedicated Global Primary Authenticity Partner Adapter — LegitGrails API v1.
 *
 * Isolates LegitGrails HTTP contract, status/verdict normalization, live order
 * polling, supplemental live photo submission (`additional_photos_needed`),
 * and transparent sandbox preview mode when `LEGITGRAILS_API_KEY` is unset.
 */

import crypto from 'node:crypto';

export const LEGITGRAILS_SPEC = Object.freeze({
  id: 'legitgrails',
  region: 'global',
  nameKo: 'LegitGrails 글로벌 감정',
  nameEn: 'LegitGrails Global',
  badgeKo: '글로벌 1순위',
  badgeEn: 'Global Primary',
  summaryKo: '전 세계 150+ 럭셔리 메종·스니커즈 전문 다중 감정사 + AI 교차 판독 API',
  summaryEn: 'Dual human expert & AI authentication covering 150+ luxury maisons and sneakers.',
  standardTurnaroundHours: 12,
  expressTurnaroundHours: 2,
  standardPriceKrw: 19000,
  expressPriceKrw: 29000,
  supportsProMonthlyCredit: true,
  defaultApiUrl: 'https://api.legitgrails.com/v1/orders',
});

export function normalizeLegitGrailsVerdict(rawVerdict) {
  const token = String(rawVerdict || '').trim().toLowerCase();
  if (['authentic', 'legit', 'pass', 'passed', 'genuine'].includes(token)) return 'authentic';
  if (['counterfeit', 'replica', 'fake', 'not_authentic', 'fail', 'failed'].includes(token)) {
    return 'counterfeit';
  }
  if (
    ['additional_photos_needed', 'more_photos_required', 'need_more_photos', 'action_required'].includes(
      token
    )
  ) {
    return 'additional_photos_needed';
  }
  if (['inconclusive', 'unable_to_verify', 'indeterminate'].includes(token)) return 'inconclusive';
  if (['cancelled', 'canceled', 'refunded'].includes(token)) return 'cancelled';
  if (['in_review', 'processing', 'pending', 'submitted'].includes(token)) return 'in_review';
  return token;
}

/**
 * Builds a fallback event id from the fields that identify the partner request
 * (partner, order, verdict, sorted requested angles, trimmed notes, certificate code)
 * when a partner omits `event_id`. Delivery timestamps and extra metadata are excluded
 * so retries with a new delivery time deduplicate as one event.
 *
 * @param {string} partnerId
 * @param {string} externalOrderId
 * @param {string} verdict
 * @param {Record<string, any> | null | undefined} body
 */
export function buildWebhookEventId(partnerId, externalOrderId, verdict, body) {
  const explicitEventId =
    body?.event_id === null || body?.event_id === undefined ? '' : String(body.event_id).trim();
  if (explicitEventId) return explicitEventId.slice(0, 128);
  const rawAngles = body?.requested_angles || body?.missing_angles;
  const sortedAngles = Array.isArray(rawAngles)
    ? rawAngles
        .map((a) => String(a || '').trim().slice(0, 64))
        .filter(Boolean)
        .slice(0, 6)
        .sort()
    : [];
  const notes = String(body?.notes || body?.summary || body?.reason || body?.comment_ko || '')
    .trim()
    .slice(0, 500);
  const certificateCode = String(
    body?.certificate_code || body?.certificate_id || body?.cert_no || ''
  ).trim();
  const digest = crypto
    .createHash('sha256')
    .update(JSON.stringify([partnerId, externalOrderId, verdict, sortedAngles, notes, certificateCode]))
    .digest('hex')
    .slice(0, 32);
  const prefix = `${partnerId}:${externalOrderId}:${verdict}`.slice(0, 128 - 1 - digest.length);
  return `${prefix}:${digest}`;
}

export function createLegitGrailsAdapter(meta, { env = process.env, resolveSafeHttpsUrl }) {
  const resolveEndpoint = () =>
    resolveSafeHttpsUrl(env.LEGITGRAILS_API_URL || LEGITGRAILS_SPEC.defaultApiUrl);
  const resolveApiKey = () => String(env.LEGITGRAILS_API_KEY || '').trim();

  return {
    id: LEGITGRAILS_SPEC.id,
    meta,
    normalizeWebhookPayload(body) {
      const externalOrderId = String(body?.order_id || body?.external_order_id || body?.id || '').trim();
      const verdict = normalizeLegitGrailsVerdict(body?.verdict || body?.result || body?.status);
      const requestedAngles = Array.isArray(body?.requested_angles || body?.missing_angles)
        ? (body.requested_angles || body.missing_angles)
            .map((a) => String(a || '').trim().slice(0, 64))
            .filter(Boolean)
            .slice(0, 6)
        : [];
      return {
        externalOrderId,
        verdict,
        confidence: body?.confidence ?? null,
        notes: String(body?.notes || body?.summary || body?.reason || '').trim().slice(0, 500),
        certificateCode: body?.certificate_code || body?.certificate_id || null,
        requestedAngles,
        eventId: buildWebhookEventId(LEGITGRAILS_SPEC.id, externalOrderId, verdict, body),
      };
    },

    async submitOrder({ submissionUid, garment, turnaroundTier, angles, callbackUrl, fetchImpl = globalThis.fetch }) {
      if (!meta.available) {
        return {
          ok: false,
          status: 503,
          code: 'PARTNER_UNAVAILABLE',
          error: meta.comingSoonReasonKo || '선택한 감정기관이 아직 활성화되지 않았습니다.',
        };
      }

      if (meta.mode === 'sandbox') {
        return {
          ok: true,
          mode: 'sandbox',
          externalOrderId: `sbx_${meta.id}_${crypto.randomBytes(6).toString('hex')}`,
          estimatedHours:
            turnaroundTier === 'express' ? meta.expressTurnaroundHours : meta.standardTurnaroundHours,
        };
      }

      const apiUrl = resolveEndpoint();
      const apiKey = resolveApiKey();
      if (!apiUrl || !apiKey) {
        return {
          ok: false,
          status: 503,
          code: 'PARTNER_CONFIG_INVALID',
          error: 'LegitGrails API 엔드포인트 설정이 올바르지 않습니다.',
        };
      }

      try {
        const resp = await fetchImpl(apiUrl, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
            'X-Ainventory-Partner': meta.id,
          },
          signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(15_000) : undefined,
          body: JSON.stringify({
            external_reference_id: submissionUid,
            brand: String(garment.brand || '').slice(0, 80),
            category: String(garment.category || 'apparel').slice(0, 40),
            item_name: String(garment.name || '').slice(0, 120),
            turnaround: turnaroundTier === 'express' ? 'express' : 'standard',
            webhook_url: callbackUrl || null,
            photos: angles.map((a) => ({
              angle: a.angleKey,
              image_sha256: a.imageSha256,
              content_type: a.mimeType,
              data_url: a.imageDataUrl,
            })),
          }),
        });
        if (!resp.ok) {
          return {
            ok: false,
            status: 502,
            code: 'PARTNER_UPSTREAM_REJECTED',
            error: '외부 감정기관 접수 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
          };
        }
        const body = await resp.json();
        const externalOrderId = String(body?.order_id || body?.id || '').trim();
        if (!externalOrderId) {
          return {
            ok: false,
            status: 502,
            code: 'PARTNER_INVALID_RESPONSE',
            error: '감정기관으로부터 주문 번호를 받지 못했습니다.',
          };
        }
        return {
          ok: true,
          mode: 'live',
          externalOrderId,
          estimatedHours:
            turnaroundTier === 'express' ? meta.expressTurnaroundHours : meta.standardTurnaroundHours,
        };
      } catch {
        return {
          ok: false,
          status: 502,
          code: 'PARTNER_NETWORK_ERROR',
          error: '감정기관 서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.',
        };
      }
    },

    async fetchOrderStatus({ externalOrderId, fetchImpl = globalThis.fetch }) {
      if (meta.mode === 'sandbox') {
        return { ok: true, mode: 'sandbox', verdict: 'in_review', unchanged: true };
      }
      const baseUrl = resolveEndpoint();
      const apiKey = resolveApiKey();
      if (!baseUrl || !apiKey || !externalOrderId) {
        return { ok: false, status: 503, code: 'PARTNER_CONFIG_INVALID', error: '파트너 상태 조회 설정이 올바르지 않습니다.' };
      }
      const statusUrl = resolveSafeHttpsUrl(
        `${baseUrl.replace(/\/+$/, '')}/${encodeURIComponent(String(externalOrderId))}`
      );
      if (!statusUrl) {
        return { ok: false, status: 400, code: 'PARTNER_CONFIG_INVALID', error: '유효하지 않은 파트너 조회 주소입니다.' };
      }
      try {
        const resp = await fetchImpl(statusUrl, {
          method: 'GET',
          redirect: 'error',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'X-Ainventory-Partner': meta.id,
          },
          signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(12_000) : undefined,
        });
        if (!resp.ok) {
          return { ok: false, status: 502, code: 'PARTNER_STATUS_FETCH_FAILED', error: '감정 상태를 조회하지 못했습니다.' };
        }
        const body = await resp.json();
        const normalized = this.normalizeWebhookPayload({ ...body, order_id: externalOrderId });
        return { ok: true, mode: 'live', ...normalized };
      } catch {
        return { ok: false, status: 502, code: 'PARTNER_NETWORK_ERROR', error: '감정기관 상태 조회 중 통신 오류가 발생했습니다.' };
      }
    },

    async submitAdditionalPhotos({ externalOrderId, angles, fetchImpl = globalThis.fetch }) {
      if (meta.mode === 'sandbox') {
        return { ok: true, mode: 'sandbox', acceptedCount: angles.length };
      }
      const baseUrl = resolveEndpoint();
      const apiKey = resolveApiKey();
      if (!baseUrl || !apiKey || !externalOrderId) {
        return { ok: false, status: 503, code: 'PARTNER_CONFIG_INVALID', error: '파트너 추가 사진 전송 설정이 올바르지 않습니다.' };
      }
      const photosUrl = resolveSafeHttpsUrl(
        `${baseUrl.replace(/\/+$/, '')}/${encodeURIComponent(String(externalOrderId))}/photos`
      );
      if (!photosUrl) {
        return { ok: false, status: 400, code: 'PARTNER_CONFIG_INVALID', error: '유효하지 않은 파트너 주소입니다.' };
      }
      try {
        const resp = await fetchImpl(photosUrl, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
            'X-Ainventory-Partner': meta.id,
          },
          signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(15_000) : undefined,
          body: JSON.stringify({
            photos: angles.map((a) => ({
              angle: a.angleKey,
              image_sha256: a.imageSha256,
              content_type: a.mimeType,
              data_url: a.imageDataUrl,
            })),
          }),
        });
        if (!resp.ok) {
          return { ok: false, status: 502, code: 'PARTNER_UPSTREAM_REJECTED', error: '추가 사진 전송에 실패했습니다.' };
        }
        return { ok: true, mode: 'live', acceptedCount: angles.length };
      } catch {
        return { ok: false, status: 502, code: 'PARTNER_NETWORK_ERROR', error: '감정기관 서버와 통신하지 못했습니다.' };
      }
    },
  };
}

/**
 * server/authenticity/adapters/krPartnerAdapter.js
 * ---------------------------------------------------------------------------
 * Dedicated Korean Domestic Authenticity Partner Adapter (`kr_atelier_partner`).
 *
 * Activates dynamically via `KR_AUTH_PARTNER_ENABLED=1` + B2B endpoint/keys
 * with zero code changes so users can directly choose between Global and
 * Korean domestic labs inside AuthenticityGuardModal.
 */

import crypto from 'node:crypto';
import { normalizeLegitGrailsVerdict } from './legitgrailsAdapter.js';

export const KR_ATELIER_PARTNER_SPEC = Object.freeze({
  id: 'kr_atelier_partner',
  region: 'korea',
  nameKo: '국내 제휴 명품감정원',
  nameEn: 'Korea Domestic Partner Lab',
  badgeKo: '국내 제휴',
  badgeEn: 'Korea Domestic',
  summaryKo: '국내 유통 라벨·병행수입 개체 특화 한국어 감정서 발급 제휴 기관',
  summaryEn: 'Korean domestic luxury lab specialized in local retail tags and Korean certificates.',
  standardTurnaroundHours: 24,
  expressTurnaroundHours: 4,
  standardPriceKrw: 15000,
  expressPriceKrw: 24000,
  supportsProMonthlyCredit: true,
  defaultApiUrl: '',
});

export function normalizeKrPartnerVerdict(rawVerdict) {
  const token = String(rawVerdict || '').trim().toLowerCase();
  if (['정품', 'genuine_kr', 'verified_kr'].includes(token)) return 'authentic';
  if (['가품', 'fake_kr', 'counterfeit_kr'].includes(token)) return 'counterfeit';
  if (['추가사진요청', 'additional_photos', 'retake_required'].includes(token)) {
    return 'additional_photos_needed';
  }
  if (['판정보류', '감정불가'].includes(token)) return 'inconclusive';
  return normalizeLegitGrailsVerdict(token);
}

export function createKrPartnerAdapter(meta, { env = process.env, resolveSafeHttpsUrl }) {
  const resolveEndpoint = () => resolveSafeHttpsUrl(env.KR_AUTH_PARTNER_API_URL || '');
  const resolveApiKey = () => String(env.KR_AUTH_PARTNER_API_KEY || '').trim();

  return {
    id: KR_ATELIER_PARTNER_SPEC.id,
    meta,
    normalizeWebhookPayload(body) {
      const externalOrderId = String(body?.order_id || body?.external_order_id || body?.id || '').trim();
      const verdict = normalizeKrPartnerVerdict(body?.verdict || body?.result || body?.status);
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
        notes: String(body?.notes || body?.summary || body?.comment_ko || '').trim().slice(0, 500),
        certificateCode: body?.certificate_code || body?.cert_no || null,
        requestedAngles,
        eventId: String(body?.event_id || `${KR_ATELIER_PARTNER_SPEC.id}:${externalOrderId}:${verdict}`).slice(
          0,
          128
        ),
      };
    },

    async submitOrder({ submissionUid, garment, turnaroundTier, angles, callbackUrl, fetchImpl = globalThis.fetch }) {
      if (!meta.available) {
        return {
          ok: false,
          status: 503,
          code: 'PARTNER_UNAVAILABLE',
          error: meta.comingSoonReasonKo || '선택한 국내 감정기관이 아직 활성화되지 않았습니다.',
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
          error: '국내 감정 파트너 API 엔드포인트 설정이 올바르지 않습니다.',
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
            locale: 'ko-KR',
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
            error: '국내 감정기관 접수 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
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
          error: '국내 감정기관 서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.',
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
        return { ok: false, status: 503, code: 'PARTNER_CONFIG_INVALID', error: '국내 파트너 상태 조회 설정이 올바르지 않습니다.' };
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
        return { ok: false, status: 502, code: 'PARTNER_NETWORK_ERROR', error: '국내 감정기관 상태 조회 중 통신 오류가 발생했습니다.' };
      }
    },

    async submitAdditionalPhotos({ externalOrderId, angles, fetchImpl = globalThis.fetch }) {
      if (meta.mode === 'sandbox') {
        return { ok: true, mode: 'sandbox', acceptedCount: angles.length };
      }
      const baseUrl = resolveEndpoint();
      const apiKey = resolveApiKey();
      if (!baseUrl || !apiKey || !externalOrderId) {
        return { ok: false, status: 503, code: 'PARTNER_CONFIG_INVALID', error: '추가 사진 전송 설정이 올바르지 않습니다.' };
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
        return { ok: false, status: 502, code: 'PARTNER_NETWORK_ERROR', error: '국내 감정기관 서버와 통신하지 못했습니다.' };
      }
    },
  };
}

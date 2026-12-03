/**
 * server/authenticity/partnerRegistry.js
 * ---------------------------------------------------------------------------
 * Phase 3 — Authenticity Guard Multi-Partner Adapter Registry:
 *  - Global Primary Partner (`legitgrails`): LegitGrails API v1 (always available;
 *    dispatches live HTTP orders when `LEGITGRAILS_API_KEY` is configured, or
 *    transparent sandbox/preview mode before live B2B keys are provisioned).
 *  - Selectable Korean Domestic Partner (`kr_atelier_partner`): activates
 *    automatically via `KR_AUTH_PARTNER_ENABLED=1` + `KR_AUTH_PARTNER_API_URL` +
 *    `KR_AUTH_PARTNER_API_KEY` + `KR_AUTH_PARTNER_WEBHOOK_SECRET` with zero
 *    code changes, letting users choose between Global & Domestic appraisers.
 */

import crypto from 'node:crypto';
import net from 'node:net';

export const DEFAULT_PRO_MONTHLY_AUTH_CREDITS = 1;
export const MASTER_APPRAISER_EXPRESS_DISCOUNT_RATE = 0.2; // 20% off Express via Archivist T3 skill

export const CATEGORY_REQUIRED_ANGLES = Object.freeze({
  apparel: Object.freeze([
    Object.freeze({ key: 'front_overall', labelKo: '전체 정면 샷', labelEn: 'Full Front View' }),
    Object.freeze({ key: 'brand_neck_label', labelKo: '메인 브랜드 라벨', labelEn: 'Main Brand Label' }),
    Object.freeze({ key: 'care_wash_tag', labelKo: '케어 · 세탁 라벨', labelEn: 'Care & Wash Tag' }),
    Object.freeze({ key: 'stitching_hardware', labelKo: '봉제 · 지퍼 디테일', labelEn: 'Stitching & Hardware' }),
  ]),
  shoes: Object.freeze([
    Object.freeze({ key: 'side_profile', labelKo: '측면 실루엣', labelEn: 'Side Profile' }),
    Object.freeze({ key: 'insole_logo', labelKo: '인솔 로고 각인', labelEn: 'Insole Logo Stamp' }),
    Object.freeze({ key: 'size_tag_tongue', labelKo: '사이즈 · 텅 라벨', labelEn: 'Size & Tongue Tag' }),
    Object.freeze({ key: 'outsole_heel', labelKo: '아웃솔 · 힐카운터', labelEn: 'Outsole & Heel' }),
  ]),
  bag_accessory: Object.freeze([
    Object.freeze({ key: 'front_overall', labelKo: '전체 정면 샷', labelEn: 'Full Front View' }),
    Object.freeze({ key: 'brand_stamp', labelKo: '브랜드 로고 각인', labelEn: 'Brand Logo Stamp' }),
    Object.freeze({ key: 'serial_date_code', labelKo: '시리얼 · 데이트 코드', labelEn: 'Serial / Date Code' }),
    Object.freeze({ key: 'hardware_clasp', labelKo: '금속 버클 · 각인', labelEn: 'Hardware & Clasp' }),
  ]),
});

export function getRequiredAnglesForCategory(category, subcategory = '') {
  const cat = String(category || '').trim().toLowerCase();
  const sub = String(subcategory || '').trim().toLowerCase();
  if (cat === 'shoes') return CATEGORY_REQUIRED_ANGLES.shoes;
  if (
    cat === 'bag' ||
    cat === 'accessory' ||
    cat === 'jewelry' ||
    ['bag', 'tote', 'crossbody', 'wallet', 'clutch', 'watch', 'belt'].includes(sub)
  ) {
    return CATEGORY_REQUIRED_ANGLES.bag_accessory;
  }
  return CATEGORY_REQUIRED_ANGLES.apparel;
}

export function isProductionRuntime(env = process.env) {
  return (
    env.NODE_ENV === 'production' ||
    Boolean(env.K_SERVICE) ||
    env.RENDER === 'true'
  );
}

/**
 * Sandbox verdict simulation is NEVER permitted in production runtimes.
 * Permitted only in `NODE_ENV=test` or local dev with `ALLOW_SANDBOX_AUTH_SIMULATION=true`.
 */
export function isSandboxSimulationAllowed(env = process.env) {
  if (isProductionRuntime(env)) return false;
  return env.NODE_ENV === 'test' || String(env.ALLOW_SANDBOX_AUTH_SIMULATION || '').trim() === 'true';
}

function isPrivateOrLocalHostname(rawHostname) {
  const host = String(rawHostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const octets = host.split('.').map(Number);
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (ipVersion === 6) {
    if (host === '::' || host === '::1') return true;
    if (
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb') ||
      host.startsWith('ff')
    ) {
      return true;
    }
    // Block all IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (host.startsWith('::ffff:')) return true;
    return false;
  }
  return false;
}

export function resolveSafePartnerHttpsUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password || parsed.hash) return null;
    if (isPrivateOrLocalHostname(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function timingSafeHexEquals(expectedHex, providedHeader) {
  const cleanProvided = String(providedHeader || '')
    .trim()
    .replace(/^sha256=/i, '')
    .toLowerCase();
  const cleanExpected = String(expectedHex || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanProvided) || !/^[0-9a-f]{64}$/.test(cleanExpected)) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(cleanExpected, 'hex'), Buffer.from(cleanProvided, 'hex'));
}

export function verifyPartnerWebhookSignature(partnerId, rawBody, signatureHeader, env = process.env) {
  const id = String(partnerId || '').trim().toLowerCase();
  const secret =
    id === 'legitgrails'
      ? String(env.LEGITGRAILS_WEBHOOK_SECRET || '').trim()
      : id === 'kr_atelier_partner'
        ? String(env.KR_AUTH_PARTNER_WEBHOOK_SECRET || '').trim()
        : '';

  // Fail closed when webhook secret is not configured or raw payload is missing
  if (!secret || secret.length < 16) return false;
  if (!Buffer.isBuffer(rawBody) && typeof rawBody !== 'string') return false;
  const payloadBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  if (payloadBuf.length === 0) return false;

  const expectedHex = crypto.createHmac('sha256', secret).update(payloadBuf).digest('hex');
  return timingSafeHexEquals(expectedHex, signatureHeader);
}

const PARTNER_SPECS = Object.freeze({
  legitgrails: Object.freeze({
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
  }),
  kr_atelier_partner: Object.freeze({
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
  }),
});

export function listAuthenticityPartners(env = process.env) {
  const lgApiKey = String(env.LEGITGRAILS_API_KEY || '').trim();
  const krEnabled = String(env.KR_AUTH_PARTNER_ENABLED || '').trim() === '1';
  const krApiUrl = resolveSafePartnerHttpsUrl(env.KR_AUTH_PARTNER_API_URL || '');
  const krApiKey = String(env.KR_AUTH_PARTNER_API_KEY || '').trim();
  const krDisplayNameKo = String(env.KR_AUTH_PARTNER_NAME_KO || PARTNER_SPECS.kr_atelier_partner.nameKo).trim();
  const krDisplayNameEn = String(env.KR_AUTH_PARTNER_NAME_EN || PARTNER_SPECS.kr_atelier_partner.nameEn).trim();

  return [
    {
      ...PARTNER_SPECS.legitgrails,
      available: true,
      mode: lgApiKey ? 'live' : 'sandbox',
      comingSoonReasonKo: null,
      comingSoonReasonEn: null,
    },
    {
      ...PARTNER_SPECS.kr_atelier_partner,
      nameKo: krDisplayNameKo,
      nameEn: krDisplayNameEn,
      available: krEnabled,
      mode: krEnabled && krApiUrl && krApiKey ? 'live' : krEnabled ? 'sandbox' : 'unconfigured',
      comingSoonReasonKo: krEnabled
        ? null
        : '국내 감정 제휴사 B2B API 키 등록 즉시 자동 활성화됩니다.',
      comingSoonReasonEn: krEnabled
        ? null
        : 'Activates automatically once domestic partner B2B API credentials are configured.',
    },
  ];
}

export function computeAuthenticityPricing({
  partnerId,
  turnaroundTier = 'standard',
  useProCredit = false,
  proCreditsRemaining = 0,
  hasMasterAppraiserPerk = false,
  env = process.env,
}) {
  const partners = listAuthenticityPartners(env);
  const partner = partners.find((p) => p.id === partnerId) || partners[0];
  const tier = turnaroundTier === 'express' ? 'express' : 'standard';
  const basePriceKrw = tier === 'express' ? partner.expressPriceKrw : partner.standardPriceKrw;
  const turnaroundHours =
    tier === 'express' ? partner.expressTurnaroundHours : partner.standardTurnaroundHours;

  // Pro monthly included credit covers Standard tier completely (0 KRW)
  if (useProCredit && tier === 'standard' && partner.supportsProMonthlyCredit && proCreditsRemaining > 0) {
    return {
      partnerId: partner.id,
      turnaroundTier: tier,
      turnaroundHours,
      basePriceKrw,
      discountKrw: basePriceKrw,
      finalPriceKrw: 0,
      paymentMethod: 'pro_monthly_credit',
      perkApplied: null,
    };
  }

  // Archivist T3 `masterAppraiser` perk grants 20% off Express turnaround
  if (tier === 'express' && hasMasterAppraiserPerk) {
    const discountKrw = Math.round(basePriceKrw * MASTER_APPRAISER_EXPRESS_DISCOUNT_RATE);
    return {
      partnerId: partner.id,
      turnaroundTier: tier,
      turnaroundHours,
      basePriceKrw,
      discountKrw,
      finalPriceKrw: Math.max(0, basePriceKrw - discountKrw),
      paymentMethod: partner.mode === 'sandbox' ? 'sandbox_preview' : 'paid_order',
      perkApplied: 'archivist_master_appraiser',
    };
  }

  return {
    partnerId: partner.id,
    turnaroundTier: tier,
    turnaroundHours,
    basePriceKrw,
    discountKrw: 0,
    finalPriceKrw: basePriceKrw,
    paymentMethod: partner.mode === 'sandbox' ? 'sandbox_preview' : 'paid_order',
    perkApplied: null,
  };
}

export function getAuthenticityPartnerAdapter(partnerId, env = process.env) {
  const cleanId = String(partnerId || 'legitgrails').trim().toLowerCase();
  const partners = listAuthenticityPartners(env);
  const meta = partners.find((p) => p.id === cleanId);
  if (!meta) return null;

  return {
    meta,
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

      const apiUrl =
        meta.id === 'legitgrails'
          ? resolveSafePartnerHttpsUrl(env.LEGITGRAILS_API_URL || PARTNER_SPECS.legitgrails.defaultApiUrl)
          : resolveSafePartnerHttpsUrl(env.KR_AUTH_PARTNER_API_URL || '');
      const apiKey =
        meta.id === 'legitgrails'
          ? String(env.LEGITGRAILS_API_KEY || '').trim()
          : String(env.KR_AUTH_PARTNER_API_KEY || '').trim();

      if (!apiUrl || !apiKey) {
        return {
          ok: false,
          status: 503,
          code: 'PARTNER_CONFIG_INVALID',
          error: '감정 파트너 API 엔드포인트 설정이 올바르지 않습니다.',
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
  };
}

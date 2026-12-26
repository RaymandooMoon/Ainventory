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
import { KR_ATELIER_PARTNER_SPEC, createKrPartnerAdapter } from './adapters/krPartnerAdapter.js';
import { LEGITGRAILS_SPEC, createLegitGrailsAdapter } from './adapters/legitgrailsAdapter.js';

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
  legitgrails: LEGITGRAILS_SPEC,
  kr_atelier_partner: KR_ATELIER_PARTNER_SPEC,
});

export function listAuthenticityPartners(env = process.env) {
  const isProd = isProductionRuntime(env);
  const lgApiKey = String(env.LEGITGRAILS_API_KEY || '').trim();
  const lgAvailable = Boolean(lgApiKey) || !isProd;
  const krEnabled = String(env.KR_AUTH_PARTNER_ENABLED || '').trim() === '1';
  const krApiUrl = resolveSafePartnerHttpsUrl(env.KR_AUTH_PARTNER_API_URL || '');
  const krApiKey = String(env.KR_AUTH_PARTNER_API_KEY || '').trim();
  const krLiveReady = Boolean(krEnabled && krApiUrl && krApiKey);
  const krAvailable = krLiveReady || (krEnabled && !isProd);
  const krDisplayNameKo = String(env.KR_AUTH_PARTNER_NAME_KO || PARTNER_SPECS.kr_atelier_partner.nameKo).trim();
  const krDisplayNameEn = String(env.KR_AUTH_PARTNER_NAME_EN || PARTNER_SPECS.kr_atelier_partner.nameEn).trim();

  return [
    {
      ...PARTNER_SPECS.legitgrails,
      available: lgAvailable,
      mode: lgApiKey ? 'live' : isProd ? 'unconfigured' : 'sandbox',
      comingSoonReasonKo: lgAvailable
        ? null
        : '글로벌 감정 기관 연동 준비 중이에요. 잠시 후 다시 이용해 주세요.',
      comingSoonReasonEn: lgAvailable
        ? null
        : 'Global authentication partner is not connected yet. Please try again later.',
    },
    {
      ...PARTNER_SPECS.kr_atelier_partner,
      nameKo: krDisplayNameKo,
      nameEn: krDisplayNameEn,
      available: krAvailable,
      mode: krLiveReady ? 'live' : krAvailable ? 'sandbox' : 'unconfigured',
      comingSoonReasonKo: krAvailable
        ? null
        : krEnabled
          ? '국내 감정 기관 연동 준비 중이에요. 잠시 후 다시 이용해 주세요.'
          : '국내 감정 제휴사 B2B API 키 등록 즉시 자동 활성화됩니다.',
      comingSoonReasonEn: krAvailable
        ? null
        : krEnabled
          ? 'Domestic authentication partner is not connected yet. Please try again later.'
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

  if (cleanId === 'legitgrails') {
    return createLegitGrailsAdapter(meta, { env, resolveSafeHttpsUrl: resolveSafePartnerHttpsUrl });
  }
  if (cleanId === 'kr_atelier_partner') {
    return createKrPartnerAdapter(meta, { env, resolveSafeHttpsUrl: resolveSafePartnerHttpsUrl });
  }
  return null;
}

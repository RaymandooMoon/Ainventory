/**
 * server/billingService.js
 * ---------------------------------------------------------------------------
 * Subscription & Billing Orchestration Service for iNVTRY Pro.
 * Primary PG Adapter: Toss Payments / PortOne V2 (KRW domestic cards, Toss Pay,
 * KakaoPay, NaverPay). Extensible adapter interface pre-wired for Stripe.
 * Enforces idempotent webhook & payment confirmation via `payment_events.event_id`.
 */

import crypto from 'node:crypto';
import { resolveStartAllowanceTotal, resolveTierQuotaPolicy } from './aiQuotaService.js';

function freeVisionLabels() {
  const { limit } = resolveTierQuotaPolicy('garment_vision', 'free');
  const total = resolveStartAllowanceTotal();
  const ko = `옷 사진 분석은 24시간에 ${limit}회.`;
  const en = `${limit} garment ${limit === 1 ? 'scan' : 'scans'} per 24 hours.`;
  if (!total) return { ko, en };
  return {
    ko: `${ko} 이메일 인증 후 옷 등록 시 첫 ${total}회는 한도에 포함되지 않아요.`,
    en: total === 1
      ? `${en} With a verified email, your first scan to add clothes doesn’t count.`
      : `${en} With a verified email, your first ${total} scans to add clothes don’t count.`,
  };
}

export const BILLING_PLANS = Object.freeze({
  free: Object.freeze({
    key: 'free',
    tier: 'free',
    billingCycle: 'none',
    nameKo: 'Free',
    nameEn: 'Free',
    amountKrw: 0,
    monthlyEquivalentKrw: 0,
    vtonLimitLabelKo: '360° 8각도 피팅 최근 24시간 3회',
    vtonLimitLabelEn: '3 360° try-ons / 24h',
    get visionLimitLabelKo() { return freeVisionLabels().ko; },
    get visionLimitLabelEn() { return freeVisionLabels().en; },
    get featuresKo() {
      return [this.vtonLimitLabelKo, this.visionLimitLabelKo, '옷장 · 캘린더 무제한'];
    },
    get featuresEn() {
      return [this.vtonLimitLabelEn, this.visionLimitLabelEn, 'Unlimited closet & calendar'];
    },
  }),
  pro_monthly: Object.freeze({
    key: 'pro_monthly',
    tier: 'premium',
    billingCycle: 'monthly',
    nameKo: 'iNVTRY Pro 월간',
    nameEn: 'iNVTRY Pro Monthly',
    amountKrw: 6900,
    monthlyEquivalentKrw: 6900,
    durationDays: 30,
    vtonLimitLabelKo: '360° 8각도 피팅 최근 30일 60회',
    vtonLimitLabelEn: '60 360° AI try-ons / 30 days',
    visionLimitLabelKo: '의류 자동 분석 최근 30일 300회',
    visionLimitLabelEn: '300 garment scans / 30 days',
    featuresKo: [
      '360° 8각도 피팅 최근 30일 60회',
      '의류 자동 분석 최근 30일 300회',
      '옷장 결품 추천 · 상세 통계',
    ],
    featuresEn: [
      '60 360° multi-angle try-ons / 30 days',
      '300 garment scans / 30 days',
      'Wardrobe gap picks & full analytics',
    ],
  }),
  pro_yearly: Object.freeze({
    key: 'pro_yearly',
    tier: 'premium',
    billingCycle: 'yearly',
    nameKo: 'iNVTRY Pro 연간',
    nameEn: 'iNVTRY Pro Yearly',
    amountKrw: 59000,
    monthlyEquivalentKrw: 4917,
    discountPct: 29,
    durationDays: 365,
    vtonLimitLabelKo: '360° 8각도 피팅 최근 30일 60회',
    vtonLimitLabelEn: '60 360° AI try-ons / 30 days',
    visionLimitLabelKo: '의류 자동 분석 최근 30일 300회',
    visionLimitLabelEn: '300 garment scans / 30 days',
    featuresKo: [
      '월간 대비 29% 할인 (월 4,917원)',
      '360° 8각도 피팅 최근 30일 60회',
      '옷장 결품 추천 · 상세 통계',
    ],
    featuresEn: [
      'Save 29% vs monthly (₩4,917/mo)',
      '60 360° multi-angle try-ons / 30 days',
      'Wardrobe gap picks & full analytics',
    ],
  }),
});

const initializedDbs = new WeakSet();

export async function ensureBillingTables(db) {
  if (!db || typeof db.exec !== 'function') return;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      plan_key TEXT NOT NULL,
      billing_cycle TEXT NOT NULL DEFAULT 'monthly',
      provider TEXT NOT NULL DEFAULT 'toss_portone',
      provider_customer_id TEXT,
      provider_subscription_id TEXT,
      order_id TEXT UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending',
      amount_krw INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'KRW',
      current_period_start TEXT,
      current_period_end TEXT,
      canceled_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_subscriptions_user_status
      ON subscriptions (user_id, status)
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS payment_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      provider TEXT NOT NULL DEFAULT 'toss_portone',
      event_type TEXT NOT NULL,
      user_id INTEGER,
      order_id TEXT,
      amount_krw INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'processed',
      payload_json TEXT,
      processed_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  try {
    await db.exec(`ALTER TABLE users ADD COLUMN subscription_expires_at TEXT`);
  } catch {
    // Column already exists
  }

  initializedDbs.add(db);
}

/**
 * Short non-personal event summary stored in `payment_events.payload_json`.
 * Never stores raw provider payloads, so account erasure has no payload race.
 * @param {{
 *   eventId?: unknown;
 *   eventType?: unknown;
 *   orderId?: unknown;
 *   status?: unknown;
 *   amountKrw?: unknown;
 *   currency?: unknown;
 *   processedAt?: unknown;
 * }} args
 * @returns {string}
 */
export function buildPaymentEventSummary({
  eventId,
  eventType,
  orderId = null,
  status,
  amountKrw = 0,
  currency = 'KRW',
  processedAt,
}) {
  return JSON.stringify({
    eventId: String(eventId || ''),
    type: String(eventType || ''),
    orderId: orderId ? String(orderId) : null,
    status: String(status || ''),
    amount: Math.max(0, Number(amountKrw || 0)),
    currency: String(currency || 'KRW').trim().toUpperCase() || 'KRW',
    time: String(processedAt || ''),
  });
}

async function ensureLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensureBillingTables(db);
}

export function getBillingProviderConfig() {
  const tossClientKey = String(process.env.TOSS_CLIENT_KEY || '').trim();
  const tossSecretKey = String(process.env.TOSS_SECRET_KEY || '').trim();
  const portoneStoreId = String(process.env.PORTONE_STORE_ID || '').trim();
  const portoneApiSecret = String(process.env.PORTONE_API_SECRET || '').trim();
  const stripePublishableKey = String(process.env.STRIPE_PUBLISHABLE_KEY || '').trim();
  const stripeSecretKey = String(process.env.STRIPE_SECRET_KEY || '').trim();

  const liveToss = Boolean(tossClientKey && tossSecretKey);
  const livePortone = Boolean(portoneStoreId && portoneApiSecret);
  const liveStripe = Boolean(stripePublishableKey && stripeSecretKey);

  return {
    primaryProvider: 'toss_portone',
    mode: liveToss || livePortone ? 'live' : 'sandbox',
    tossConfigured: liveToss,
    portoneConfigured: livePortone,
    stripeConfigured: liveStripe,
    tossClientKey: tossClientKey || null,
    portoneStoreId: portoneStoreId || null,
    cbtFreeUpgradeAvailable: process.env.CBT_FREE_PREMIUM_UPGRADE !== '0',
  };
}

export function isBillingSandboxAllowed() {
  const isProd = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
  if (!isProd) return true;
  return String(process.env.ALLOW_BILLING_SANDBOX || '').trim().toLowerCase() === 'true';
}

/**
 * @typedef {{
 *   ok: boolean;
 *   uncertain?: boolean;
 *   state?: 'paid' | 'cancelled' | 'failed' | 'uncertain';
 *   sandbox?: boolean;
 *   providerPaymentId?: string;
 *   amountKrw?: number;
 *   currency?: string;
 *   storeId?: string;
 *   error?: string;
 * }} BillingPaymentCheckResult
 */

/**
 * @param {string} tossSecret
 * @param {{ paymentKey?: string; orderId?: string; amountKrw?: number }} args
 * @returns {Promise<BillingPaymentCheckResult>}
 */
async function verifyTossPayment(tossSecret, { paymentKey, orderId, amountKrw }) {
  const auth = Buffer.from(`${tossSecret}:`).toString('base64');
  let res;
  try {
    res = await fetch('https://api.tosspayments.com/v1/payments/confirm', {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentKey, orderId, amount: amountKrw }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    return { ok: false, uncertain: true, state: 'uncertain', error: '결제 확인이 늦어지고 있어요. 다시 결제하지 마세요.' };
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const error = `토스페이먼츠 승인 확인 실패 (${res.status}): ${errText.slice(0, 120)}`;
    if (res.status >= 500) {
      return { ok: false, uncertain: true, state: 'uncertain', error };
    }
    return { ok: false, uncertain: false, error };
  }
  const data = await res.json().catch(() => null);
  if (!data) {
    return { ok: false, uncertain: true, state: 'uncertain', error: '결제 확인 응답을 해석하지 못했습니다.' };
  }
  const status = String(data?.status || '').trim().toUpperCase();
  if (status === 'CANCELED' || status === 'PARTIAL_CANCELED') {
    return { ok: false, uncertain: false, state: 'cancelled', error: `토스 결제가 취소되었습니다. (status: ${status})` };
  }
  if (status === 'ABORTED' || status === 'EXPIRED') {
    return { ok: false, uncertain: false, state: 'failed', error: `토스 결제가 실패했습니다. (status: ${status})` };
  }
  if (status !== 'DONE') {
    return { ok: false, uncertain: false, error: `토스 결제가 완료되지 않았습니다. (status: ${status || 'UNKNOWN'})` };
  }
  const currency = String(data?.currency || 'KRW').trim().toUpperCase();
  if (currency !== 'KRW') return { ok: false, uncertain: false, error: '지원하지 않는 결제 통화입니다.' };
  if (String(data?.orderId || orderId) !== String(orderId)) {
    return { ok: false, uncertain: false, error: '토스 주문 번호가 일치하지 않습니다.' };
  }
  const totalAmount = Number(data?.totalAmount ?? 0);
  if (totalAmount !== Number(amountKrw)) {
    return { ok: false, uncertain: false, error: '결제 금액이 주문 금액과 일치하지 않습니다.' };
  }
  return {
    ok: true,
    state: 'paid',
    sandbox: false,
    providerPaymentId: String(data?.paymentKey || paymentKey),
    amountKrw: totalAmount,
  };
}

/**
 * @param {string} tossSecret
 * @param {{ paymentKey?: string; orderId?: string; amountKrw?: number }} args
 * @returns {Promise<BillingPaymentCheckResult>}
 */
async function lookupTossPayment(tossSecret, { paymentKey, orderId, amountKrw }) {
  const auth = Buffer.from(`${tossSecret}:`).toString('base64');
  let res;
  try {
    res = await fetch(`https://api.tosspayments.com/v1/payments/${encodeURIComponent(String(paymentKey))}`, {
      method: 'GET',
      headers: { Authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    return { ok: false, uncertain: true, state: 'uncertain', error: '결제 확인이 늦어지고 있어요. 다시 결제하지 마세요.' };
  }
  if (!res.ok) {
    return {
      ok: false,
      uncertain: true,
      state: 'uncertain',
      error: `토스페이먼츠 결제 조회 실패 (${res.status})`,
    };
  }
  const data = await res.json().catch(() => null);
  if (!data) {
    return { ok: false, uncertain: true, state: 'uncertain', error: '결제 조회 응답을 해석하지 못했습니다.' };
  }
  const status = String(data?.status || '').trim().toUpperCase();
  const totalAmount = Number(data.totalAmount);
  if (data.currency !== 'KRW' || data.orderId !== orderId || data.paymentKey !== paymentKey ||
      totalAmount !== amountKrw || !(totalAmount > 0)) {
    return { ok: false, uncertain: true, state: 'uncertain' };
  }
  if (status === 'DONE') {
    return {
      ok: true,
      state: 'paid',
      sandbox: false,
      providerPaymentId: String(data?.paymentKey || paymentKey),
      amountKrw: totalAmount,
    };
  }
  if (status === 'CANCELED') {
    return { ok: false, uncertain: false, state: 'cancelled', error: `토스 결제가 취소되었습니다. (status: ${status})` };
  }
  if (status === 'ABORTED' || status === 'EXPIRED' || status === 'FAILED') {
    return { ok: false, uncertain: false, state: 'failed', error: `토스 결제가 실패했습니다. (status: ${status})` };
  }
  return { ok: false, uncertain: true, state: 'uncertain', error: '결제 확인이 늦어지고 있어요. 다시 결제하지 마세요.' };
}

/**
 * @param {string} portoneSecret
 * @param {{ paymentKey?: string; orderId?: string; amountKrw?: number; storeId?: string }} args
 * @returns {Promise<BillingPaymentCheckResult>}
 */
async function verifyPortonePayment(portoneSecret, { paymentKey, orderId, amountKrw, storeId }) {
  if (String(paymentKey) !== String(orderId)) {
    return { ok: false, uncertain: false, error: '결제 식별자가 주문 번호와 일치하지 않습니다.' };
  }
  let res;
  try {
    res = await fetch(
      `https://api.portone.io/payments/${encodeURIComponent(String(paymentKey))}`,
      { headers: { Authorization: `PortOne ${portoneSecret}` }, signal: AbortSignal.timeout(10000) }
    );
  } catch {
    return { ok: false, uncertain: true, state: 'uncertain', error: '결제 확인이 늦어지고 있어요. 다시 결제하지 마세요.' };
  }
  if (!res.ok) {
    const error = `PortOne 결제 검증 실패 (${res.status})`;
    if (res.status >= 500) {
      return { ok: false, uncertain: true, state: 'uncertain', error };
    }
    return { ok: false, uncertain: false, error };
  }
  const data = await res.json().catch(() => null);
  if (!data) {
    return { ok: false, uncertain: true, state: 'uncertain', error: 'PortOne 결제 응답을 해석하지 못했습니다.' };
  }
  const paymentStatus = String(data?.status || '').trim().toUpperCase();
  // Authenticity lookups supply the store saved at checkout. Subscription verification is unchanged.
  if (storeId !== undefined && (!storeId || data.storeId !== storeId || data.id !== orderId ||
      data.currency !== 'KRW' || data.amount?.total !== amountKrw || !(amountKrw > 0) ||
      paymentStatus.startsWith('PARTIAL'))) {
    return { ok: false, uncertain: true, state: 'uncertain' };
  }
  if (paymentStatus === 'CANCELLED' || paymentStatus === 'CANCELED' || paymentStatus === 'PARTIAL_CANCELLED') {
    return { ok: false, uncertain: false, state: 'cancelled', error: `결제가 취소되었습니다. (status: ${paymentStatus})` };
  }
  if (paymentStatus === 'FAILED') {
    return { ok: false, uncertain: false, state: 'failed', error: `결제가 실패했습니다. (status: ${paymentStatus})` };
  }
  if (paymentStatus !== 'PAID') {
    return { ok: false, uncertain: false, error: `결제가 완료되지 않았습니다. (status: ${paymentStatus || 'UNKNOWN'})` };
  }
  const paymentCurrency = String(data?.currency || 'KRW').trim().toUpperCase();
  if (paymentCurrency !== 'KRW') return { ok: false, uncertain: false, error: '지원하지 않는 결제 통화입니다.' };
  const returnedId = String(data?.id || paymentKey);
  if (returnedId !== String(orderId)) {
    return { ok: false, uncertain: false, error: 'PortOne 결제 번호가 주문 번호와 일치하지 않습니다.' };
  }
  const paidAmount = Number(data?.amount?.total ?? 0);
  if (paidAmount !== Number(amountKrw)) {
    return { ok: false, uncertain: false, error: '결제 금액이 주문 금액과 일치하지 않습니다.' };
  }
  return { ok: true, state: 'paid', sandbox: false, providerPaymentId: returnedId, amountKrw: paidAmount,
    ...(storeId ? { storeId: data.storeId, currency: data.currency } : {}) };
}

/**
 * Provider adapter registry: Toss Payments / PortOne primary + Stripe interface.
 * @param {string} [provider]
 * @returns {{
 *   provider: string;
 *   verifyPayment: (args: { paymentKey?: string; orderId?: string; amountKrw?: number }) => Promise<BillingPaymentCheckResult>;
 *   lookupPayment: (args: { paymentKey?: string; orderId?: string; amountKrw?: number; storeId?: string }) => Promise<BillingPaymentCheckResult>;
 * }}
 */
export function getBillingProviderAdapter(provider = 'toss_portone') {
  const clean = String(provider || 'toss_portone').trim().toLowerCase();
  if (clean === 'stripe') {
    return {
      provider: 'stripe',
      async verifyPayment({ paymentKey, orderId, amountKrw }) {
        const secret = String(process.env.STRIPE_SECRET_KEY || '').trim();
        const hasOtherLivePg = Boolean(
          String(process.env.TOSS_SECRET_KEY || '').trim() ||
            String(process.env.PORTONE_API_SECRET || '').trim()
        );
        if (!secret) {
          if (!isBillingSandboxAllowed() || hasOtherLivePg) {
            return {
              ok: false,
              sandbox: false,
              error: '운영 환경에서 Stripe 결제 검증 시크릿이 구성되지 않았습니다.',
            };
          }
          return {
            ok: true,
            sandbox: true,
            providerPaymentId: paymentKey || `stripe_sbx_${orderId}`,
            amountKrw,
          };
        }
        return {
          ok: false,
          sandbox: false,
          error: 'Stripe 라이브 결제 검증이 아직 활성화되지 않았습니다.',
        };
      },
      async lookupPayment() {
        return {
          ok: false,
          uncertain: true,
          state: 'uncertain',
          error: 'Stripe 결제 상태 조회가 아직 활성화되지 않았습니다.',
        };
      },
    };
  }

  return {
    provider: 'toss_portone',
    async verifyPayment({ paymentKey, orderId, amountKrw }) {
      const tossSecret = String(process.env.TOSS_SECRET_KEY || '').trim();
      const portoneSecret = String(process.env.PORTONE_API_SECRET || '').trim();
      const cleanPaymentKey = String(paymentKey || '').trim();

      if (clean === 'sandbox' && (tossSecret || portoneSecret)) {
        return { ok: false, uncertain: true, state: 'uncertain' };
      }
      if ((tossSecret || portoneSecret) && !cleanPaymentKey) {
        return { ok: false, sandbox: false, error: '결제 식별자(paymentKey)가 필요합니다.' };
      }
      if (tossSecret) return verifyTossPayment(tossSecret, { paymentKey: cleanPaymentKey, orderId, amountKrw });
      if (portoneSecret) return verifyPortonePayment(portoneSecret, { paymentKey: cleanPaymentKey, orderId, amountKrw });

      if (!isBillingSandboxAllowed()) {
        return {
          ok: false,
          sandbox: false,
          error: '운영 환경에서 결제 검증 시크릿이 구성되지 않았습니다.',
        };
      }
      return {
        ok: true,
        sandbox: true,
        providerPaymentId: cleanPaymentKey || `toss_sbx_${crypto.randomBytes(6).toString('hex')}`,
        amountKrw,
      };
    },
    async lookupPayment({ paymentKey, orderId, amountKrw, storeId }) {
      const tossSecret = String(process.env.TOSS_SECRET_KEY || '').trim();
      const portoneSecret = String(process.env.PORTONE_API_SECRET || '').trim();
      const cleanPaymentKey = String(paymentKey || '').trim();

      if (!cleanPaymentKey) {
        return { ok: false, uncertain: true, state: 'uncertain', error: '결제 식별자(paymentKey)가 필요합니다.' };
      }
      if (clean === 'portone' && portoneSecret && storeId) {
        return verifyPortonePayment(portoneSecret, { paymentKey: cleanPaymentKey, orderId, amountKrw, storeId });
      }
      if ((clean === 'toss' || (clean === 'toss_portone' && !portoneSecret)) && tossSecret) {
        return lookupTossPayment(tossSecret, { paymentKey: cleanPaymentKey, orderId, amountKrw });
      }
      return {
        ok: false,
        uncertain: true,
        state: 'uncertain',
        error: '결제 상태 조회 시크릿이 구성되지 않았습니다.',
      };
    },
  };
}

const ALLOWED_BILLING_PROVIDERS = new Set(['toss_portone', 'stripe']);

export async function createCheckoutOrder(
  db,
  { userId, planKey = 'pro_monthly', provider = 'toss_portone' }
) {
  await ensureLazy(db);
  const uid = Number(userId);
  const plan = BILLING_PLANS[String(planKey)] || null;
  if (!plan || plan.amountKrw <= 0) {
    return { ok: false, status: 400, error: '유효한 유료 플랜을 선택해 주세요.' };
  }

  const orderId = `invtry_${crypto.randomBytes(16).toString('hex')}`;
  const nowIso = new Date().toISOString();
  const cleanProvider = String(provider || 'toss_portone').trim().toLowerCase();
  if (!ALLOWED_BILLING_PROVIDERS.has(cleanProvider)) {
    return { ok: false, status: 400, error: '지원하지 않는 결제 제공자입니다.' };
  }

  await db
    .prepare(
      `INSERT INTO subscriptions (user_id, plan_key, billing_cycle, provider, order_id, status, amount_krw, currency, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, 'KRW', ?, ?)`
    )
    .run(uid, plan.key, plan.billingCycle, cleanProvider, orderId, plan.amountKrw, nowIso, nowIso);

  const cfg = getBillingProviderConfig();
  return {
    ok: true,
    checkout: {
      orderId,
      planKey: plan.key,
      orderName: plan.nameKo,
      amountKrw: plan.amountKrw,
      currency: 'KRW',
      provider: cleanProvider,
      mode: cfg.mode,
      tossClientKey: cfg.tossClientKey,
      portoneStoreId: cfg.portoneStoreId,
    },
  };
}

async function lockUserBillingRow(txDb, userId) {
  // Serialize concurrent confirms, cancels, and refunds per member on Postgres.
  if (txDb?.dialect === 'postgres') {
    await txDb.prepare('SELECT id FROM users WHERE id = ? FOR UPDATE').get(userId);
  }
}

export async function confirmCheckoutPayment(
  db,
  { userId, orderId, paymentKey = '', eventId = null }
) {
  await ensureLazy(db);
  const uid = Number(userId);
  const cleanOrderId = String(orderId || '').trim();
  if (!cleanOrderId) {
    return { ok: false, status: 400, error: '주문 번호(orderId)가 필요합니다.' };
  }

  const subRow = await db
    .prepare('SELECT * FROM subscriptions WHERE order_id = ?')
    .get(cleanOrderId);
  if (!subRow) {
    return { ok: false, status: 404, error: '결제 주문을 찾을 수 없습니다.' };
  }
  if (uid > 0 && Number(subRow.user_id) !== uid) {
    return { ok: false, status: 403, error: '본인의 결제 주문만 확인할 수 있습니다.' };
  }

  const resolvedEventId = String(eventId || `confirm:${cleanOrderId}`).trim().slice(0, 140);
  const existingEvent = await db
    .prepare('SELECT * FROM payment_events WHERE event_id = ?')
    .get(resolvedEventId);
  if (existingEvent || subRow.status !== 'pending') {
    return {
      ok: true,
      idempotent: true,
      subscription: await getUserSubscriptionStatus(db, Number(subRow.user_id)),
    };
  }

  const plan = BILLING_PLANS[subRow.plan_key] || BILLING_PLANS.pro_monthly;
  const adapter = getBillingProviderAdapter(subRow.provider || 'toss_portone');
  const verification = await adapter.verifyPayment({
    paymentKey,
    orderId: cleanOrderId,
    amountKrw: Number(subRow.amount_krw || plan.amountKrw),
  });

  if (!verification.ok) {
    return {
      ok: false,
      status: 400,
      error: verification.error || '결제 검증에 실패했습니다.',
    };
  }

  const providerPaymentId = verification.providerPaymentId
    ? String(verification.providerPaymentId).trim()
    : '';
  if (providerPaymentId) {
    const reusedOrder = await db
      .prepare(
        'SELECT id FROM subscriptions WHERE provider_subscription_id = ? AND order_id != ? LIMIT 1'
      )
      .get(providerPaymentId, cleanOrderId);
    if (reusedOrder) {
      return {
        ok: false,
        status: 400,
        error: '이미 다른 주문에 사용된 결제 식별자입니다.',
      };
    }
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const durationMs = (plan.durationDays || 30) * 24 * 60 * 60 * 1000;

  let wasAlreadyProcessed = false;
  let wasReusedPayment = false;
  try {
    await db.transaction(async (txDb) => {
      await lockUserBillingRow(txDb, Number(subRow.user_id));

      if (providerPaymentId) {
        const reusedInTx = await txDb
          .prepare(
            'SELECT id FROM subscriptions WHERE provider_subscription_id = ? AND order_id != ? LIMIT 1'
          )
          .get(providerPaymentId, cleanOrderId);
        if (reusedInTx) {
          throw Object.assign(new Error('REUSED_PAYMENT_ID'), { code: 'REUSED_PAYMENT_ID' });
        }
      }

      const userRowExists = await txDb
        .prepare('SELECT id FROM users WHERE id = ?')
        .get(Number(subRow.user_id));

      const existingEndRow = await txDb
        .prepare(
          `SELECT MAX(current_period_end) AS max_end
           FROM subscriptions
           WHERE user_id = ? AND status IN ('active', 'canceled') AND current_period_end IS NOT NULL`
        )
        .get(Number(subRow.user_id));
      const existingEndMs = parseIsoMs(existingEndRow?.max_end);
      const periodAnchorMs = Number.isFinite(existingEndMs) && existingEndMs > nowMs ? existingEndMs : nowMs;
      const periodEndIso = new Date(periodAnchorMs + durationMs).toISOString();

      const subUpd = await txDb
        .prepare(
          `UPDATE subscriptions
           SET status = 'active',
               provider_subscription_id = ?,
               current_period_start = ?,
               current_period_end = ?,
               canceled_at = NULL,
               updated_at = ?
           WHERE id = ? AND status = 'pending'`
        )
        .run(providerPaymentId || null, nowIso, periodEndIso, nowIso, subRow.id);
      if (Number(subUpd?.changes || 0) === 0) {
        throw Object.assign(new Error('ALREADY_PROCESSED'), { code: 'ALREADY_PROCESSED' });
      }

      if (userRowExists) {
        await txDb
          .prepare(
            `UPDATE subscriptions
             SET status = 'superseded', updated_at = ?
             WHERE user_id = ? AND status = 'active' AND id != ?`
          )
          .run(nowIso, Number(subRow.user_id), subRow.id);
      }

      const confirmedAmountKrw = Number(verification.amountKrw || subRow.amount_krw);
      await txDb
        .prepare(
          `INSERT INTO payment_events (event_id, provider, event_type, user_id, order_id, amount_krw, status, payload_json, processed_at)
           VALUES (?, ?, 'payment.confirmed', ?, ?, ?, 'processed', ?, ?)`
        )
        .run(
          resolvedEventId,
          adapter.provider,
          userRowExists ? Number(subRow.user_id) : null,
          cleanOrderId,
          confirmedAmountKrw,
          buildPaymentEventSummary({
            eventId: resolvedEventId,
            eventType: 'payment.confirmed',
            orderId: cleanOrderId,
            status: 'processed',
            amountKrw: confirmedAmountKrw,
            currency: subRow.currency || 'KRW',
            processedAt: nowIso,
          }),
          nowIso
        );

      if (userRowExists) {
        await txDb
          .prepare(
            `UPDATE users
             SET subscription_tier = 'premium',
                 subscription_source = ?,
                 premium_upgraded_at = COALESCE(premium_upgraded_at, ?),
                 subscription_expires_at = ?
             WHERE id = ?`
          )
          .run(
            verification.sandbox ? `${adapter.provider}_sandbox` : adapter.provider,
            nowIso,
            periodEndIso,
            Number(subRow.user_id)
          );
      }
    });
  } catch (err) {
    if (err?.code === 'ALREADY_PROCESSED') {
      wasAlreadyProcessed = true;
    } else if (err?.code === 'REUSED_PAYMENT_ID') {
      wasReusedPayment = true;
    } else {
      throw err;
    }
  }

  if (wasReusedPayment) {
    return {
      ok: false,
      status: 400,
      error: '이미 다른 주문에 사용된 결제 식별자입니다.',
    };
  }

  return {
    ok: true,
    idempotent: wasAlreadyProcessed,
    sandbox: Boolean(verification.sandbox),
    subscription: await getUserSubscriptionStatus(db, Number(subRow.user_id)),
  };
}

export function verifyPortoneWebhookSignature(rawBody, signatureHeader) {
  const secret = String(process.env.PORTONE_WEBHOOK_SECRET || '').trim();
  const isProd = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
  if (!secret) {
    return !isProd; // Fail closed in production; allow dev/test webhook fixtures when unset
  }
  if (!signatureHeader) return false;
  let payloadBytes = null;
  if (Buffer.isBuffer(rawBody)) {
    payloadBytes = rawBody;
  } else if (typeof rawBody === 'string') {
    payloadBytes = Buffer.from(rawBody, 'utf8');
  } else if (rawBody && typeof rawBody === 'object' && !isProd) {
    // Allow legacy non-production unit callers passing objects; production requires raw bytes.
    payloadBytes = Buffer.from(JSON.stringify(rawBody), 'utf8');
  }
  if (!payloadBytes || payloadBytes.length === 0) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(payloadBytes)
    .digest('hex');
  const provided = String(signatureHeader).replace(/^sha256=/i, '').trim();
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

function isSameWebhookEventType(storedEventType, incomingEventType) {
  const stored = String(storedEventType || '').trim().toLowerCase();
  const incoming = String(incomingEventType || '').trim().toLowerCase();
  if (!stored || !incoming) return false;
  if (stored === incoming) return true;
  // Earlier paid webhooks persisted event_type = 'payment.confirmed' via confirmCheckoutPayment.
  return stored === 'payment.confirmed' && /paid|confirmed|completed/i.test(incoming);
}

async function hasProcessedWebhookEvent(dbOrTx, { eventId, legacyFallbackId, eventType }) {
  const existing = await dbOrTx
    .prepare('SELECT id FROM payment_events WHERE event_id = ?')
    .get(eventId);
  if (existing) return true;
  if (legacyFallbackId && legacyFallbackId !== eventId) {
    const legacyRow = await dbOrTx
      .prepare('SELECT id, event_type FROM payment_events WHERE event_id = ?')
      .get(legacyFallbackId);
    if (legacyRow && isSameWebhookEventType(legacyRow.event_type, eventType)) {
      return true;
    }
  }
  return false;
}

async function applyRefundWebhookRevocation(
  db,
  { subRow, eventId, legacyFallbackId = '', eventType, payload }
) {
  const nowIso = new Date().toISOString();
  const uid = Number(subRow.user_id);
  let refunded = false;
  let canceled = false;
  let missing = false;
  let duplicateEvent = false;
  await db.transaction(async (txDb) => {
    await lockUserBillingRow(txDb, uid);
    if (await hasProcessedWebhookEvent(txDb, { eventId, legacyFallbackId, eventType })) {
      duplicateEvent = true;
      return;
    }
    const currentSub = await txDb
      .prepare('SELECT * FROM subscriptions WHERE id = ?')
      .get(subRow.id);
    if (!currentSub) {
      missing = true;
      return;
    }
    const userRowExists = await txDb
      .prepare('SELECT id FROM users WHERE id = ?')
      .get(uid);
    const refundAmountKrw = Math.max(
      0,
      Number(payload.amountKrw || payload.amount || currentSub.amount_krw || 0)
    );
    const eventIns = await txDb
      .prepare(
        `INSERT INTO payment_events (event_id, provider, event_type, user_id, order_id, amount_krw, status, payload_json, processed_at)
         VALUES (?, ?, ?, ?, ?, ?, 'processed', ?, ?)
         ON CONFLICT(event_id) DO NOTHING`
      )
      .run(
        eventId,
        currentSub.provider || 'toss_portone',
        eventType,
        userRowExists ? uid : null,
        currentSub.order_id,
        refundAmountKrw,
        buildPaymentEventSummary({
          eventId,
          eventType,
          orderId: currentSub.order_id,
          status: 'processed',
          amountKrw: refundAmountKrw,
          currency: payload.currency || payload.data?.currency || currentSub.currency || 'KRW',
          processedAt: nowIso,
        }),
        nowIso
      );
    if (Number(eventIns?.changes ?? 1) === 0) {
      duplicateEvent = true;
      return;
    }

    // Another message about an order that is already refunded: its time was taken back once.
    if (currentSub.status === 'refunded') {
      duplicateEvent = true;
      return;
    }

    const wasNeverPaid =
      currentSub.status === 'pending' ||
      (!currentSub.current_period_start && !currentSub.current_period_end);

    await txDb
      .prepare(
        `UPDATE subscriptions
         SET status = ?, canceled_at = COALESCE(canceled_at, ?), updated_at = ?
         WHERE id = ?`
      )
      .run(wasNeverPaid ? 'canceled' : 'refunded', nowIso, nowIso, currentSub.id);

    if (wasNeverPaid) {
      canceled = true;
      return;
    }

    refunded = true;
    if (!userRowExists) {
      return;
    }
    // Orders are stacked: a later one starts where this one ends. Take back the unused part of the
    // refunded period from the later ones, so nobody keeps time of a refunded order or loses paid time.
    const nowMs = parseIsoMs(nowIso);
    const refundedEndMs = parseIsoMs(currentSub.current_period_end);
    const refundedPlan = BILLING_PLANS[currentSub.plan_key] || BILLING_PLANS.pro_monthly;
    const refundedStartMs = refundedEndMs - (refundedPlan.durationDays || 30) * 24 * 60 * 60 * 1000;
    const unusedMs = Number.isFinite(refundedEndMs)
      ? Math.max(0, refundedEndMs - Math.max(nowMs, refundedStartMs))
      : 0;
    const remaining = await txDb
      .prepare(
        `SELECT id, status, current_period_end FROM subscriptions
         WHERE user_id = ? AND id != ?
           AND status IN ('active', 'canceled', 'superseded')
           AND current_period_end IS NOT NULL AND current_period_end > ?
         ORDER BY current_period_end DESC, id DESC`
      )
      .all(uid, currentSub.id, nowIso);
    for (const row of remaining) {
      const endMs = parseIsoMs(row.current_period_end);
      if (unusedMs > 0 && endMs > refundedEndMs) {
        row.current_period_end = new Date(endMs - unusedMs).toISOString();
        await txDb
          .prepare('UPDATE subscriptions SET current_period_end = ?, updated_at = ? WHERE id = ?')
          .run(row.current_period_end, nowIso, row.id);
      }
    }
    const otherEntitled = remaining[0];

    if (otherEntitled?.current_period_end) {
      if (otherEntitled.status === 'superseded') {
        await txDb
          .prepare(
            `UPDATE subscriptions
             SET status = 'active', updated_at = ?
             WHERE id = ? AND status = 'superseded'`
          )
          .run(nowIso, otherEntitled.id);
      }
      await txDb
        .prepare(
          `UPDATE users
           SET subscription_tier = 'premium', subscription_expires_at = ?
           WHERE id = ? AND role != 'admin'`
        )
        .run(otherEntitled.current_period_end, uid);
    } else {
      await txDb
        .prepare(
          `UPDATE users
           SET subscription_tier = 'free', subscription_source = 'refunded', subscription_expires_at = NULL
           WHERE id = ? AND role != 'admin'`
        )
        .run(uid);
    }
  });
  if (duplicateEvent) {
    return { ok: true, idempotent: true };
  }
  if (missing) {
    return { ok: true, idempotent: true, refunded: false, subscription: await getUserSubscriptionStatus(db, uid) };
  }
  return {
    ok: true,
    idempotent: false,
    refunded,
    ...(canceled ? { canceled: true } : {}),
    subscription: await getUserSubscriptionStatus(db, uid),
  };
}

export async function processPortoneWebhookEvent(db, payload = {}) {
  await ensureLazy(db);
  const eventType = String(payload.type || payload.eventType || '').trim() || 'Transaction.Paid';
  const orderId = String(payload.orderId || payload.data?.orderId || '').trim();
  const paymentKey = String(payload.paymentId || payload.paymentKey || payload.data?.paymentId || '').trim();
  const explicitEventId = String(payload.eventId || payload.event_id || '').trim();
  const fallbackBase = String(
    payload.paymentId || payload.data?.paymentId || payload.orderId || payload.data?.orderId || ''
  ).trim();
  const legacyFallbackId = explicitEventId ? '' : fallbackBase;
  const eventId = explicitEventId || (fallbackBase ? `${eventType.toLowerCase()}:${fallbackBase}` : '');
  if (!eventId) {
    return { ok: false, status: 400, error: 'eventId가 필요합니다.' };
  }

  if (await hasProcessedWebhookEvent(db, { eventId, legacyFallbackId, eventType })) {
    return { ok: true, idempotent: true };
  }

  if (orderId && /refund|cancel|revok|chargeback/i.test(eventType)) {
    const subRow = await db.prepare('SELECT * FROM subscriptions WHERE order_id = ?').get(orderId);
    if (subRow) {
      return applyRefundWebhookRevocation(db, {
        subRow,
        eventId,
        legacyFallbackId,
        eventType,
        payload,
      });
    }
  }

  if (orderId && /paid|confirmed|completed/i.test(eventType)) {
    const subRow = await db.prepare('SELECT * FROM subscriptions WHERE order_id = ?').get(orderId);
    if (subRow) {
      return confirmCheckoutPayment(db, {
        userId: Number(subRow.user_id),
        orderId,
        paymentKey,
        eventId,
      });
    }
  }

  const processedAt = new Date().toISOString();
  const amountKrw = Math.max(0, Number(payload.amountKrw || payload.amount || 0));
  const currency = payload.currency || payload.data?.currency || 'KRW';
  const insRes = await db
    .prepare(
      `INSERT INTO payment_events (event_id, provider, event_type, order_id, amount_krw, status, payload_json, processed_at)
       VALUES (?, 'toss_portone', ?, ?, ?, 'logged', ?, ?)
       ON CONFLICT(event_id) DO NOTHING`
    )
    .run(
      eventId,
      eventType,
      orderId || null,
      amountKrw,
      buildPaymentEventSummary({
        eventId,
        eventType,
        orderId: orderId || null,
        status: 'logged',
        amountKrw,
        currency,
        processedAt,
      }),
      processedAt
    );

  return { ok: true, idempotent: Number(insRes?.changes ?? 1) === 0 };
}

const SPECIAL_NON_PAID_SOURCES = new Set(['cbt_free', 'trial', 'promo', 'comp', 'gift', 'admin_grant', 'admin']);

function formatSubscriptionRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    planKey: row.plan_key,
    billingCycle: row.billing_cycle,
    provider: row.provider,
    orderId: row.order_id,
    status: row.status,
    amountKrw: Number(row.amount_krw || 0),
    currentPeriodStart: row.current_period_start || null,
    currentPeriodEnd: row.current_period_end || null,
    canceledAt: row.canceled_at || null,
  };
}

function parseIsoMs(rawIso) {
  if (!rawIso) return NaN;
  return Date.parse(String(rawIso));
}

function selectPaidSubscriptions(paidRows, pendingOrder, nowMs) {
  const byLatestEnd = (a, b) => parseIsoMs(b.current_period_end) - parseIsoMs(a.current_period_end);
  const unexpiredActive = paidRows
    .filter((row) => row.status === 'active' && parseIsoMs(row.current_period_end) > nowMs)
    .sort(byLatestEnd);
  const unexpiredCanceled = paidRows
    .filter((row) => row.status === 'canceled' && parseIsoMs(row.current_period_end) > nowMs)
    .sort(byLatestEnd);
  // Prefer any live unexpired active subscription over a canceled grace row (H2)
  const entitledSub = unexpiredActive[0] || unexpiredCanceled[0] || null;
  const maxUnexpiredEnd = [...unexpiredActive, ...unexpiredCanceled].sort(byLatestEnd)[0]?.current_period_end || null;
  return {
    entitledSub,
    effectiveExpiresAt: maxUnexpiredEnd,
    latestPaidSub: paidRows[0] || null,
    pendingOrder: pendingOrder || null,
  };
}

async function syncExpiredEntitlementIfNeeded(db, userRow, paidRows, nowIso, nowMs) {
  const uid = Number(userRow?.id || 0);
  if (!uid || String(userRow?.role || '').trim().toLowerCase() === 'admin') return;
  const hasActiveToExpire = paidRows.some(
    (row) => row.status === 'active' && Number.isFinite(parseIsoMs(row.current_period_end)) && parseIsoMs(row.current_period_end) <= nowMs
  );
  if (hasActiveToExpire) {
    await db
      .prepare(
        `UPDATE subscriptions
         SET status = 'expired', updated_at = ?
         WHERE user_id = ? AND status = 'active' AND current_period_end IS NOT NULL AND current_period_end <= ?`
      )
      .run(nowIso, uid, nowIso)
      .catch(() => {});
  }
  const rawTier = String(userRow?.subscription_tier || 'free').trim().toLowerCase();
  if (rawTier === 'premium' || rawTier === 'pro') {
    // M4: Guard against overwriting a concurrent fresh grant or checkout confirmation
    const seenExp = userRow?.subscription_expires_at ?? null;
    await db
      .prepare(
        `UPDATE users
         SET subscription_tier = 'free'
         WHERE id = ? AND role != 'admin'
           AND ((? IS NULL AND subscription_expires_at IS NULL) OR subscription_expires_at = ?)
           AND NOT EXISTS (
             SELECT 1 FROM subscriptions
             WHERE user_id = ? AND status IN ('active', 'canceled') AND current_period_end > ?
           )`
      )
      .run(uid, seenExp, seenExp, uid, nowIso)
      .catch(() => {});
  }
}

function buildNonPaidOrExpiredPayload({ userRow, latestPaidSub, baseFields, nowMs }) {
  const rawTier = String(userRow?.subscription_tier || 'free').trim().toLowerCase();
  const rawSource = String(userRow?.subscription_source || '').trim().toLowerCase();
  const userExpiresAt = userRow?.subscription_expires_at || null;
  const userExpiresMs = parseIsoMs(userExpiresAt);
  const hasPremiumFlag = rawTier === 'premium' || rawTier === 'pro';
  const hasUnexpiredUserDate = Number.isFinite(userExpiresMs) && userExpiresMs > nowMs;
  const hasExpiredUserDate = Number.isFinite(userExpiresMs) && userExpiresMs <= nowMs;

  if (hasPremiumFlag && SPECIAL_NON_PAID_SOURCES.has(rawSource) && !hasExpiredUserDate) {
    return {
      ...baseFields,
      tier: 'premium',
      isPremium: true,
      entitlementSource: rawSource === 'cbt_free' ? 'cbt_free' : 'special',
      activePlanKey: rawSource === 'cbt_free' ? 'cbt_free' : 'pro_monthly',
      status: 'active',
      cancelAtPeriodEnd: false,
      canceledAt: null,
      expiresAt: userExpiresAt,
      isExpired: false,
    };
  }
  if (
    hasPremiumFlag &&
    !latestPaidSub &&
    (hasUnexpiredUserDate || (!userExpiresAt && rawSource !== 'canceled' && rawSource !== 'refunded'))
  ) {
    return {
      ...baseFields,
      tier: 'premium',
      isPremium: true,
      entitlementSource: rawSource ? 'paid' : 'special',
      activePlanKey: 'pro_monthly',
      status: 'active',
      cancelAtPeriodEnd: false,
      canceledAt: null,
      expiresAt: userExpiresAt,
      isExpired: false,
    };
  }
  const expiredAt = latestPaidSub?.current_period_end || userExpiresAt || null;
  const isExpired = Boolean(
    hasExpiredUserDate ||
      (latestPaidSub?.current_period_end && parseIsoMs(latestPaidSub.current_period_end) <= nowMs)
  );
  return {
    ...baseFields,
    tier: 'free',
    isPremium: false,
    entitlementSource: 'none',
    activePlanKey: 'free',
    status:
      latestPaidSub?.status === 'refunded'
        ? 'refunded'
        : latestPaidSub?.status === 'canceled'
          ? 'canceled'
          : isExpired
            ? 'expired'
            : 'free',
    cancelAtPeriodEnd: false,
    canceledAt: latestPaidSub?.canceled_at || null,
    expiresAt: expiredAt,
    isExpired,
  };
}

function buildEffectiveSubscriptionPayload({
  userRow,
  entitledSub,
  effectiveExpiresAt,
  latestPaidSub,
  pendingOrder,
  nowMs,
}) {
  const isAdmin = String(userRow?.role || '').trim().toLowerCase() === 'admin';
  const userExpiresAt = userRow?.subscription_expires_at || null;
  const baseFields = {
    subscriptionSource: userRow?.subscription_source || (isAdmin ? 'admin' : null),
    premiumUpgradedAt: userRow?.premium_upgraded_at || null,
    latestSubscription: formatSubscriptionRow(entitledSub || latestPaidSub || pendingOrder),
    activeSubscription: formatSubscriptionRow(entitledSub),
    pendingOrder: formatSubscriptionRow(pendingOrder),
  };

  if (isAdmin) {
    return {
      ...baseFields,
      tier: 'premium',
      isPremium: true,
      entitlementSource: 'admin',
      activePlanKey: entitledSub?.plan_key || 'pro_monthly',
      status: entitledSub?.status || 'active',
      cancelAtPeriodEnd: Boolean(entitledSub?.status === 'canceled'),
      canceledAt: entitledSub?.canceled_at || null,
      expiresAt: effectiveExpiresAt || entitledSub?.current_period_end || userExpiresAt,
      isExpired: false,
    };
  }
  if (entitledSub) {
    return {
      ...baseFields,
      tier: 'premium',
      isPremium: true,
      entitlementSource: 'paid',
      activePlanKey: entitledSub.plan_key || 'pro_monthly',
      status: entitledSub.status,
      cancelAtPeriodEnd: entitledSub.status === 'canceled',
      canceledAt: entitledSub.canceled_at || null,
      expiresAt: effectiveExpiresAt || entitledSub.current_period_end || userExpiresAt,
      isExpired: false,
    };
  }
  return buildNonPaidOrExpiredPayload({ userRow, latestPaidSub, baseFields, nowMs });
}

/**
 * Single authoritative source of truth for subscription entitlement, expiry
 * boundary (`nowMs >= Date.parse(expiresAt)` -> `free`), cancel grace period,
 * pending-order isolation, and admin/cbt_free grant separation.
 */
export async function resolveEffectiveSubscription(
  db,
  userRowOrId,
  { nowMs = Date.now(), syncExpired = true } = {}
) {
  await ensureLazy(db);
  const uid = typeof userRowOrId === 'object' && userRowOrId !== null
    ? Number(userRowOrId.id || 0)
    : Number(userRowOrId || 0);
  const inputRow = typeof userRowOrId === 'object' && userRowOrId !== null ? userRowOrId : null;
  let userRow = inputRow;
  if (uid > 0 && (!userRow || userRow.subscription_expires_at === undefined)) {
    const dbRow = await db
      .prepare(
        'SELECT id, role, subscription_tier, subscription_source, premium_upgraded_at, subscription_expires_at FROM users WHERE id = ?'
      )
      .get(uid);
    // M5: Preserve caller RBAC role override when reloading missing columns from users
    userRow = dbRow ? { ...dbRow, ...(inputRow?.role ? { role: inputRow.role } : {}) } : inputRow;
  }
  // M6: Query paid history and latest pending order separately so abandoned checkouts never hide active subs
  const [paidRows, pendingOrder] = uid > 0
    ? await Promise.all([
        db
          .prepare(
            `SELECT * FROM subscriptions
             WHERE user_id = ?
               AND (status IN ('active', 'expired', 'refunded') OR (status = 'canceled' AND current_period_end IS NOT NULL))
             ORDER BY id DESC LIMIT 20`
          )
          .all(uid),
        db
          .prepare(
            `SELECT * FROM subscriptions
             WHERE user_id = ? AND status = 'pending'
             ORDER BY id DESC LIMIT 1`
          )
          .get(uid),
      ])
    : [[], null];

  const { entitledSub, effectiveExpiresAt, latestPaidSub } = selectPaidSubscriptions(
    paidRows,
    pendingOrder,
    nowMs
  );
  const resolved = buildEffectiveSubscriptionPayload({
    userRow,
    entitledSub,
    effectiveExpiresAt,
    latestPaidSub,
    pendingOrder,
    nowMs,
  });
  if (syncExpired && !resolved.isPremium && resolved.isExpired) {
    await syncExpiredEntitlementIfNeeded(db, userRow, paidRows, new Date(nowMs).toISOString(), nowMs);
  }
  return resolved;
}

export async function cancelUserSubscription(db, userId, { nowMs = Date.now() } = {}) {
  await ensureLazy(db);
  const uid = Number(userId);
  const nowIso = new Date(nowMs).toISOString();

  await db.transaction(async (txDb) => {
    await lockUserBillingRow(txDb, uid);
    await txDb
      .prepare(
        `UPDATE subscriptions
         SET status = 'canceled',
             canceled_at = ?,
             updated_at = ?
         WHERE user_id = ? AND status = 'active'`
      )
      .run(nowIso, nowIso, uid);

    const graceRow = await txDb
      .prepare(
        `SELECT current_period_end
         FROM subscriptions
         WHERE user_id = ? AND status = 'canceled' AND current_period_end IS NOT NULL
         ORDER BY current_period_end DESC
         LIMIT 1`
      )
      .get(uid);

    const graceEndIso = graceRow?.current_period_end || null;
    if (graceEndIso && parseIsoMs(graceEndIso) > nowMs) {
      await txDb
        .prepare(
          `UPDATE users
           SET subscription_tier = 'premium',
               subscription_expires_at = ?
           WHERE id = ? AND role != 'admin'`
        )
        .run(graceEndIso, uid);
    } else {
      await txDb
        .prepare(
          `UPDATE users
           SET subscription_tier = 'free',
               subscription_source = 'canceled'
           WHERE id = ? AND role != 'admin'`
        )
        .run(uid);
    }
  });

  return resolveEffectiveSubscription(db, uid, { nowMs, syncExpired: true });
}

export async function getUserSubscriptionStatus(db, userId, { nowMs = Date.now() } = {}) {
  return resolveEffectiveSubscription(db, userId, { nowMs, syncExpired: true });
}

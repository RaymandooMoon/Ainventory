/**
 * server/billingService.js
 * ---------------------------------------------------------------------------
 * Subscription & Billing Orchestration Service for iNVTRY Pro.
 * Primary PG Adapter: Toss Payments / PortOne V2 (KRW domestic cards, Toss Pay,
 * KakaoPay, NaverPay). Extensible adapter interface pre-wired for Stripe.
 * Enforces idempotent webhook & payment confirmation via `payment_events.event_id`.
 */

import crypto from 'node:crypto';

export const BILLING_PLANS = Object.freeze({
  free: Object.freeze({
    key: 'free',
    tier: 'free',
    billingCycle: 'none',
    nameKo: 'Free',
    nameEn: 'Free',
    amountKrw: 0,
    monthlyEquivalentKrw: 0,
    vtonLimitLabelKo: '정면 가상 피팅 일 3회',
    vtonLimitLabelEn: '3 front AI try-ons / day',
    visionLimitLabelKo: '의류 자동 분석 일 15회',
    visionLimitLabelEn: '15 garment scans / day',
    featuresKo: ['정면 가상 피팅 일 3회', '의류 분석 일 15회', '옷장 · 캘린더 무제한'],
    featuresEn: ['3 front try-ons / day', '15 garment scans / day', 'Unlimited closet & calendar'],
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
    vtonLimitLabelKo: '360° 8각도 피팅 월 60회',
    vtonLimitLabelEn: '60 360° AI try-ons / month',
    visionLimitLabelKo: '의류 자동 분석 월 300회',
    visionLimitLabelEn: '300 garment scans / month',
    featuresKo: [
      '360° 8각도 피팅 월 60회',
      '의류 자동 분석 월 300회',
      '옷장 결품 추천 · 상세 통계',
    ],
    featuresEn: [
      '60 360° multi-angle try-ons / mo',
      '300 garment scans / mo',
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
    vtonLimitLabelKo: '360° 8각도 피팅 월 60회',
    vtonLimitLabelEn: '60 360° AI try-ons / month',
    visionLimitLabelKo: '의류 자동 분석 월 300회',
    visionLimitLabelEn: '300 garment scans / month',
    featuresKo: [
      '월간 대비 29% 할인 (월 4,917원)',
      '360° 8각도 피팅 월 60회',
      '옷장 결품 추천 · 상세 통계',
    ],
    featuresEn: [
      'Save 29% vs monthly (₩4,917/mo)',
      '60 360° multi-angle try-ons / mo',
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

function isBillingSandboxAllowed() {
  const isProd = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
  if (!isProd) return true;
  return String(process.env.ALLOW_BILLING_SANDBOX || '').trim().toLowerCase() === 'true';
}

/**
 * Provider adapter registry: Toss Payments / PortOne primary + Stripe interface.
 */
export function getBillingProviderAdapter(provider = 'toss_portone') {
  const clean = String(provider || 'toss_portone').trim().toLowerCase();
  if (clean === 'stripe') {
    return {
      provider: 'stripe',
      async verifyPayment({ paymentKey, orderId, amountKrw }) {
        const secret = String(process.env.STRIPE_SECRET_KEY || '').trim();
        if (!secret) {
          if (!isBillingSandboxAllowed()) {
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
          ok: Boolean(paymentKey),
          sandbox: false,
          providerPaymentId: String(paymentKey || ''),
          amountKrw,
        };
      },
    };
  }

  // Default: Toss Payments / PortOne V2 primary adapter
  return {
    provider: 'toss_portone',
    async verifyPayment({ paymentKey, orderId, amountKrw }) {
      const tossSecret = String(process.env.TOSS_SECRET_KEY || '').trim();
      const portoneSecret = String(process.env.PORTONE_API_SECRET || '').trim();

      if (tossSecret && paymentKey) {
        const auth = Buffer.from(`${tossSecret}:`).toString('base64');
        const res = await fetch('https://api.tosspayments.com/v1/payments/confirm', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            paymentKey,
            orderId,
            amount: amountKrw,
          }),
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          return {
            ok: false,
            error: `토스페이먼츠 승인 확인 실패 (${res.status}): ${errText.slice(0, 120)}`,
          };
        }
        const data = await res.json();
        return {
          ok: true,
          sandbox: false,
          providerPaymentId: String(data?.paymentKey || paymentKey),
          amountKrw: Number(data?.totalAmount ?? amountKrw),
        };
      }

      if (portoneSecret && paymentKey) {
        const res = await fetch(
          `https://api.portone.io/payments/${encodeURIComponent(String(paymentKey))}`,
          {
            headers: { Authorization: `PortOne ${portoneSecret}` },
            signal: AbortSignal.timeout(10000),
          }
        );
        if (!res.ok) {
          return { ok: false, error: `PortOne 결제 검증 실패 (${res.status})` };
        }
        const data = await res.json();
        const paidAmount = Number(data?.amount?.total ?? 0);
        if (paidAmount !== Number(amountKrw)) {
          return { ok: false, error: '결제 금액이 주문 금액과 일치하지 않습니다.' };
        }
        return {
          ok: true,
          sandbox: false,
          providerPaymentId: String(data?.id || paymentKey),
          amountKrw: paidAmount,
        };
      }

      if (!isBillingSandboxAllowed()) {
        return {
          ok: false,
          sandbox: false,
          error: '운영 환경에서 결제 검증 시크릿이 구성되지 않았습니다.',
        };
      }

      // Sandbox / CBT Test Checkout mode when live PG secrets aren't provisioned yet
      return {
        ok: true,
        sandbox: true,
        providerPaymentId: paymentKey || `toss_sbx_${crypto.randomBytes(6).toString('hex')}`,
        amountKrw,
      };
    },
  };
}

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

  const orderId = `invtry_${uid}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const nowIso = new Date().toISOString();
  const cleanProvider = String(provider || 'toss_portone').trim().toLowerCase();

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

export async function confirmCheckoutPayment(
  db,
  { userId, orderId, paymentKey = '', eventId = null, provider = 'toss_portone' }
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
  if (existingEvent) {
    return {
      ok: true,
      idempotent: true,
      subscription: await getUserSubscriptionStatus(db, Number(subRow.user_id)),
    };
  }

  const plan = BILLING_PLANS[subRow.plan_key] || BILLING_PLANS.pro_monthly;
  const adapter = getBillingProviderAdapter(provider || subRow.provider);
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

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const periodEndIso = new Date(
    nowMs + (plan.durationDays || 30) * 24 * 60 * 60 * 1000
  ).toISOString();

  await db.transaction(async (txDb) => {
    await txDb
      .prepare(
        `INSERT INTO payment_events (event_id, provider, event_type, user_id, order_id, amount_krw, status, payload_json, processed_at)
         VALUES (?, ?, 'payment.confirmed', ?, ?, ?, 'processed', ?, ?)`
      )
      .run(
        resolvedEventId,
        adapter.provider,
        Number(subRow.user_id),
        cleanOrderId,
        Number(verification.amountKrw || subRow.amount_krw),
        JSON.stringify({
          providerPaymentId: verification.providerPaymentId,
          sandbox: Boolean(verification.sandbox),
        }),
        nowIso
      );

    await txDb
      .prepare(
        `UPDATE subscriptions
         SET status = 'active',
             provider_subscription_id = ?,
             current_period_start = ?,
             current_period_end = ?,
             canceled_at = NULL,
             updated_at = ?
         WHERE id = ?`
      )
      .run(verification.providerPaymentId || null, nowIso, periodEndIso, nowIso, subRow.id);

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
  });

  return {
    ok: true,
    idempotent: false,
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
  const expected = crypto
    .createHmac('sha256', secret)
    .update(typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody || {}))
    .digest('hex');
  const provided = String(signatureHeader).replace(/^sha256=/i, '').trim();
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
}

export async function processPortoneWebhookEvent(db, payload = {}) {
  await ensureLazy(db);
  const eventId = String(
    payload.eventId || payload.event_id || payload.paymentId || payload.orderId || ''
  ).trim();
  if (!eventId) {
    return { ok: false, status: 400, error: 'eventId가 필요합니다.' };
  }

  const existing = await db
    .prepare('SELECT id FROM payment_events WHERE event_id = ?')
    .get(eventId);
  if (existing) {
    return { ok: true, idempotent: true };
  }

  const eventType = String(payload.type || payload.eventType || 'Transaction.Paid').trim();
  const orderId = String(payload.orderId || payload.data?.orderId || '').trim();
  const paymentKey = String(payload.paymentId || payload.paymentKey || payload.data?.paymentId || '').trim();

  if (orderId && /paid|confirmed|completed/i.test(eventType)) {
    const subRow = await db.prepare('SELECT * FROM subscriptions WHERE order_id = ?').get(orderId);
    if (subRow) {
      return confirmCheckoutPayment(db, {
        userId: Number(subRow.user_id),
        orderId,
        paymentKey,
        eventId,
        provider: subRow.provider || 'toss_portone',
      });
    }
  }

  await db
    .prepare(
      `INSERT INTO payment_events (event_id, provider, event_type, order_id, amount_krw, status, payload_json, processed_at)
       VALUES (?, 'toss_portone', ?, ?, ?, 'logged', ?, ?)`
    )
    .run(
      eventId,
      eventType,
      orderId || null,
      Math.max(0, Number(payload.amountKrw || payload.amount || 0)),
      JSON.stringify(payload).slice(0, 2000),
      new Date().toISOString()
    );

  return { ok: true, idempotent: false };
}

export async function cancelUserSubscription(db, userId) {
  await ensureLazy(db);
  const uid = Number(userId);
  const nowIso = new Date().toISOString();

  await db.transaction(async (txDb) => {
    await txDb
      .prepare(
        `UPDATE subscriptions
         SET status = 'canceled',
             canceled_at = ?,
             updated_at = ?
         WHERE user_id = ? AND status = 'active'`
      )
      .run(nowIso, nowIso, uid);

    await txDb
      .prepare(
        `UPDATE users
         SET subscription_tier = 'free',
             subscription_source = 'canceled'
         WHERE id = ? AND role != 'admin'`
      )
      .run(uid);
  });

  return getUserSubscriptionStatus(db, uid);
}

export async function getUserSubscriptionStatus(db, userId) {
  await ensureLazy(db);
  const uid = Number(userId);
  const userRow = await db
    .prepare(
      'SELECT id, role, subscription_tier, subscription_source, premium_upgraded_at, subscription_expires_at FROM users WHERE id = ?'
    )
    .get(uid);

  const latestSub = await db
    .prepare(
      `SELECT * FROM subscriptions
       WHERE user_id = ?
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(uid);

  const rawTier = String(userRow?.subscription_tier || 'free').trim().toLowerCase();
  const isPro = userRow?.role === 'admin' || rawTier === 'premium' || rawTier === 'pro';

  return {
    tier: isPro ? 'premium' : 'free',
    isPremium: isPro,
    subscriptionSource: userRow?.subscription_source || null,
    premiumUpgradedAt: userRow?.premium_upgraded_at || null,
    expiresAt: userRow?.subscription_expires_at || latestSub?.current_period_end || null,
    activePlanKey: isPro ? latestSub?.plan_key || 'pro_monthly' : 'free',
    latestSubscription: latestSub
      ? {
          id: latestSub.id,
          planKey: latestSub.plan_key,
          billingCycle: latestSub.billing_cycle,
          provider: latestSub.provider,
          orderId: latestSub.order_id,
          status: latestSub.status,
          amountKrw: Number(latestSub.amount_krw || 0),
          currentPeriodEnd: latestSub.current_period_end || null,
          canceledAt: latestSub.canceled_at || null,
        }
      : null,
  };
}

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { getAuthenticityAction } from '../../src/components/authenticity/authenticityAction.ts';

import {
  isOrderAllowedInBillingMode,
  isSandboxOrderAllowed,
} from '../../server/authenticity/authenticityService.js';
import {
  computeAuthenticityPricing,
  getAuthenticityPartnerAdapter,
  getRequiredAnglesForCategory,
  isSandboxSimulationAllowed,
  listAuthenticityPartners,
  resolveSafePartnerHttpsUrl,
  verifyPartnerWebhookSignature,
} from '../../server/authenticity/partnerRegistry.js';

describe('Phase 3 Unit — Authenticity Guard Partner Registry, Pricing, SSRF & HMAC Webhook', () => {
  it('lists LegitGrails globally by default and activates Korean domestic partner dynamically via env', () => {
    const defaultPartners = listAuthenticityPartners({});
    assert.equal(defaultPartners.length, 2);
    assert.equal(defaultPartners[0].id, 'legitgrails');
    assert.equal(defaultPartners[0].available, true);
    assert.equal(defaultPartners[0].mode, 'sandbox');
    assert.equal(defaultPartners[1].id, 'kr_atelier_partner');
    assert.equal(defaultPartners[1].available, false);

    const enabledPartners = listAuthenticityPartners({
      LEGITGRAILS_API_KEY: ['synthetic', 'lg', 'unit', 'token'].join('-'),
      KR_AUTH_PARTNER_ENABLED: '1',
      KR_AUTH_PARTNER_API_URL: 'https://api.kr-partner.example/v1/orders',
      KR_AUTH_PARTNER_API_KEY: ['synthetic', 'kr', 'unit', 'token'].join('-'),
    });
    assert.equal(enabledPartners[0].mode, 'live');
    assert.equal(enabledPartners[1].available, true);
    assert.equal(enabledPartners[1].mode, 'live');
  });

  it('maps garment categories to 4 required fresh live-camera photo angles', () => {
    const apparel = getRequiredAnglesForCategory('outer', '코트');
    assert.equal(apparel.length, 4);
    assert.equal(apparel[1].key, 'brand_neck_label');

    const shoes = getRequiredAnglesForCategory('shoes', '스니커즈');
    assert.equal(shoes.length, 4);
    assert.equal(shoes[1].key, 'insole_logo');

    const bag = getRequiredAnglesForCategory('accessory', 'bag');
    assert.equal(bag.length, 4);
    assert.equal(bag[2].key, 'serial_date_code');
  });

  it('computes Pro monthly free Standard credit and Archivist T3 Master Appraiser 20% Express discount', () => {
    const proStd = computeAuthenticityPricing({
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      useProCredit: true,
      proCreditsRemaining: 1,
      hasMasterAppraiserPerk: false,
      env: {},
    });
    assert.equal(proStd.finalPriceKrw, 0);
    assert.equal(proStd.paymentMethod, 'pro_monthly_credit');

    const expressDiscounted = computeAuthenticityPricing({
      partnerId: 'legitgrails',
      turnaroundTier: 'express',
      useProCredit: false,
      proCreditsRemaining: 0,
      hasMasterAppraiserPerk: true,
      env: {},
    });
    assert.equal(expressDiscounted.basePriceKrw, 29000);
    assert.equal(expressDiscounted.discountKrw, 5800);
    assert.equal(expressDiscounted.finalPriceKrw, 23200);
    assert.equal(expressDiscounted.perkApplied, 'archivist_master_appraiser');
  });

  it('blocks SSRF / private IPv4 / bracketed IPv6 / IPv4-mapped IPv6 / non-HTTPS partner URLs', () => {
    assert.equal(resolveSafePartnerHttpsUrl('http://api.legitgrails.com/v1/orders'), null);
    assert.equal(resolveSafePartnerHttpsUrl('https://127.0.0.1/orders'), null);
    assert.equal(resolveSafePartnerHttpsUrl('https://127.0.0.2/orders'), null);
    assert.equal(resolveSafePartnerHttpsUrl('https://0.0.0.0/orders'), null);
    assert.equal(resolveSafePartnerHttpsUrl('https://100.64.0.1/orders'), null);
    assert.equal(resolveSafePartnerHttpsUrl('https://169.254.169.254/latest/meta-data'), null);
    assert.equal(resolveSafePartnerHttpsUrl('https://10.0.0.5/internal'), null);
    assert.equal(resolveSafePartnerHttpsUrl('https://localhost./orders'), null);
    assert.equal(resolveSafePartnerHttpsUrl('https://[::1]/orders'), null);
    assert.equal(resolveSafePartnerHttpsUrl('https://[::ffff:127.0.0.1]/orders'), null);
    assert.equal(resolveSafePartnerHttpsUrl('https://[::ffff:169.254.169.254]/latest/meta-data'), null);
    assert.equal(resolveSafePartnerHttpsUrl('https://[fd00::1]/orders'), null);
    assert.equal(resolveSafePartnerHttpsUrl('https://[fe80::1]/orders'), null);
    assert.equal(resolveSafePartnerHttpsUrl('https://user:pass@api.partner.com/v1'), null);
    assert.equal(resolveSafePartnerHttpsUrl('https://api.partner.com/v1#frag'), null);
    assert.equal(
      resolveSafePartnerHttpsUrl('https://api.legitgrails.com/v1/orders'),
      'https://api.legitgrails.com/v1/orders'
    );
  });

  it('strictly disables sandbox verdict simulation in production runtimes even if override env is set', () => {
    assert.equal(isSandboxSimulationAllowed({ NODE_ENV: 'production', ALLOW_SANDBOX_AUTH_SIMULATION: 'true' }), false);
    assert.equal(isSandboxSimulationAllowed({ K_SERVICE: 'ainventory-api', ALLOW_SANDBOX_AUTH_SIMULATION: 'true' }), false);
    assert.equal(isSandboxSimulationAllowed({ RENDER: 'true', ALLOW_SANDBOX_AUTH_SIMULATION: 'true' }), false);
    assert.equal(isSandboxSimulationAllowed({ NODE_ENV: 'development' }), false);
    assert.equal(isSandboxSimulationAllowed({ NODE_ENV: 'development', ALLOW_SANDBOX_AUTH_SIMULATION: 'true' }), true);
    assert.equal(isSandboxSimulationAllowed({ NODE_ENV: 'test' }), true);
  });

  it('verifies HMAC-SHA256 webhook signatures strictly and fails closed when secret is unset or payload empty', () => {
    const secret = ['phase3', 'webhook', 'test', 'signing', 'secret', '2026'].join('-');
    const rawBody = Buffer.from(JSON.stringify({ order_id: 'ord_1', verdict: 'authentic' }), 'utf8');
    const validSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

    assert.equal(verifyPartnerWebhookSignature('legitgrails', rawBody, validSig, {}), false);
    assert.equal(verifyPartnerWebhookSignature('legitgrails', Buffer.alloc(0), validSig, { LEGITGRAILS_WEBHOOK_SECRET: secret }), false);
    assert.equal(
      verifyPartnerWebhookSignature('legitgrails', rawBody, `sha256=${validSig}`, {
        LEGITGRAILS_WEBHOOK_SECRET: secret,
      }),
      true
    );
    assert.equal(
      verifyPartnerWebhookSignature('legitgrails', Buffer.from('{"tampered":true}'), validSig, {
        LEGITGRAILS_WEBHOOK_SECRET: secret,
      }),
      false
    );
  });

  it('marks keyless partners unavailable in production with bilingual reasons while keeping sandbox outside production', () => {
    for (const prodEnv of [
      { NODE_ENV: 'production' },
      { K_SERVICE: 'ainventory-api' },
      { RENDER: 'true' },
      { NODE_ENV: 'production', KR_AUTH_PARTNER_ENABLED: '1', KR_AUTH_PARTNER_API_URL: 'https://api.kr-partner.example/v1/orders' },
    ]) {
      const partners = listAuthenticityPartners(prodEnv);
      assert.equal(partners[0].available, false);
      assert.equal(partners[0].mode, 'unconfigured');
      assert.ok(partners[0].comingSoonReasonKo && partners[0].comingSoonReasonEn);
      if (prodEnv.KR_AUTH_PARTNER_ENABLED === '1') {
        assert.equal(partners[1].available, false);
        assert.equal(partners[1].mode, 'unconfigured');
        assert.ok(partners[1].comingSoonReasonKo && partners[1].comingSoonReasonEn);
      }
    }

    const prodWithKeys = listAuthenticityPartners({
      NODE_ENV: 'production',
      LEGITGRAILS_API_KEY: ['synthetic', 'lg', 'prod', 'token'].join('-'),
      KR_AUTH_PARTNER_ENABLED: '1',
      KR_AUTH_PARTNER_API_URL: 'https://api.kr-partner.example/v1/orders',
      KR_AUTH_PARTNER_API_KEY: ['synthetic', 'kr', 'prod', 'token'].join('-'),
    });
    assert.equal(prodWithKeys[0].available, true);
    assert.equal(prodWithKeys[0].mode, 'live');
    assert.equal(prodWithKeys[1].available, true);
    assert.equal(prodWithKeys[1].mode, 'live');

    const devNoKey = listAuthenticityPartners({ NODE_ENV: 'development', KR_AUTH_PARTNER_ENABLED: '1' });
    assert.equal(devNoKey[0].available, true);
    assert.equal(devNoKey[0].mode, 'sandbox');
    assert.equal(devNoKey[1].available, true);
    assert.equal(devNoKey[1].mode, 'sandbox');
  });

  it('derives fallback webhook eventId only from request-identity fields (ignoring timestamps and delivery metadata)', () => {
    for (const partnerId of ['legitgrails', 'kr_atelier_partner'] as const) {
      const adapter = getAuthenticityPartnerAdapter(partnerId, { KR_AUTH_PARTNER_ENABLED: '1' });
      assert.ok(adapter);

      const explicit = adapter.normalizeWebhookPayload({
        order_id: 'ord_42',
        verdict: 'additional_photos_needed',
        event_id: 'evt_explicit_9',
      });
      assert.equal(explicit.eventId, 'evt_explicit_9');

      const first = adapter.normalizeWebhookPayload({
        order_id: 'ord_42',
        verdict: 'additional_photos_needed',
        requested_angles: ['care_wash_tag', 'brand_neck_label'],
        notes: 'Close-up of main label',
        timestamp: 1766700000,
        delivery_id: 'dlv_1',
      });
      const sameWithNewTimeAndMeta = adapter.normalizeWebhookPayload({
        order_id: 'ord_42',
        verdict: 'additional_photos_needed',
        requested_angles: ['brand_neck_label', 'care_wash_tag'],
        notes: '  Close-up of main label  ',
        timestamp: 1766700120,
        sent_at: '2026-12-26T06:56:00Z',
        delivery_id: 'dlv_2',
        attempt: 2,
      });
      const secondDifferentNote = adapter.normalizeWebhookPayload({
        order_id: 'ord_42',
        verdict: 'additional_photos_needed',
        requested_angles: ['brand_neck_label', 'care_wash_tag'],
        notes: 'Close-up of wash tag',
        timestamp: 1766700000,
      });
      const secondDifferentAngles = adapter.normalizeWebhookPayload({
        order_id: 'ord_42',
        verdict: 'additional_photos_needed',
        requested_angles: ['serial_date_code'],
        notes: 'Close-up of main label',
        timestamp: 1766700000,
      });
      const secondDifferentCert = adapter.normalizeWebhookPayload({
        order_id: 'ord_42',
        verdict: 'authentic',
        certificate_code: 'CERT-1',
      });
      const thirdDifferentCert = adapter.normalizeWebhookPayload({
        order_id: 'ord_42',
        verdict: 'authentic',
        certificate_code: 'CERT-2',
      });
      assert.equal(first.eventId, sameWithNewTimeAndMeta.eventId);
      assert.notEqual(first.eventId, secondDifferentNote.eventId);
      assert.notEqual(first.eventId, secondDifferentAngles.eventId);
      assert.notEqual(secondDifferentCert.eventId, thirdDifferentCert.eventId);
      assert.ok(first.eventId.length <= 128);

      const longOrderA = adapter.normalizeWebhookPayload({
        order_id: 'o'.repeat(180),
        verdict: 'additional_photos_needed',
        notes: 'first',
      });
      const longOrderB = adapter.normalizeWebhookPayload({
        order_id: 'o'.repeat(180),
        verdict: 'additional_photos_needed',
        notes: 'second',
      });
      assert.ok(longOrderA.eventId.length <= 128);
      assert.notEqual(longOrderA.eventId, longOrderB.eventId);
    }
  });
});

describe('Item detail authenticity action', () => {
  it('offers certificate, progress, photo or result actions for existing submissions', () => {
    for (const [status, label] of Object.entries({
      authentic: 'Certificate',
      pending: 'Check Status',
      submitted: 'Check Status',
      in_review: 'Check Status',
      action_required: 'Add photos',
      additional_photos_needed: 'Add photos',
      counterfeit: 'View result',
      inconclusive: 'View result',
    })) {
      assert.equal(getAuthenticityAction(status, 'en')?.label, label);
      assert.match(getAuthenticityAction(status, 'ko')?.label ?? '', /[가-힣]/);
    }
    assert.equal(getAuthenticityAction('unverified', 'en'), null);
  });
});

it('reopens the guard from non-authentic terminal results', () => {
  const sheet = readFileSync('src/components/authenticity/AuthenticityCertificateSheet.tsx', 'utf8');
  const result = sheet.slice(sheet.indexOf("submission.status !== 'authentic'"), sheet.indexOf('data-auth-cert-verified'));
  assert.match(result, /onClick=\{onResubmit\}>\s*\{tx\(lang, '다시 신청', 'Submit again'\)/);
  const detail = readFileSync('src/components/ItemDetailSheet.jsx', 'utf8');
  assert.match(detail, /onResubmit=\{\(\) => \{\s*setAuthCertOpen\(false\);\s*setAuthGuardOpen\(true\);/);
});

describe('[UPM-AUTHGUARD-01] Member payment and hand-in states', () => {
  it('reserves confirmation for refunded orders and gives the support address for requests', async () => {
    const { paymentMessage, checkWaitMessage, formatCheckPrice } = await import('../../src/components/authenticity/authenticityAction.ts');
    const { ADMIN_CONTACT_EMAIL_FALLBACK } = await import('../../src/utils/accessControl.ts');
    for (const lang of ['ko', 'en']) {
      const pending = paymentMessage('refund_pending', lang);
      assert.equal(pending, (lang === 'ko' ? '환불 요청을 접수했어요. 담당자가 처리해요.' :
        "We've recorded your refund request. A person will handle it.") + ' ' + ADMIN_CONTACT_EMAIL_FALLBACK);
      const confirmed = lang === 'ko' ? '결제 취소가 확인됐어요' : 'Payment cancellation confirmed';
      assert.equal(paymentMessage('refunded', lang), confirmed);
      for (const status of ['confirming', 'pending', 'paid', 'refund_pending', 'failed', 'cancelled', null]) {
        const message = paymentMessage(status, lang);
        assert.notEqual(message, confirmed);
        assert.doesNotMatch(message, /자동 환불|auto.refund|refunded/i);
      }
      const unusablePaid = paymentMessage('paid', lang, false, true);
      assert.match(unusablePaid, /환불|refund/i);
      assert.doesNotMatch(unusablePaid, /자동 환불|auto.refund|refunded/i);
      assert.match(paymentMessage('confirming', lang), /다시 결제하지|do not pay again/i);
      assert.match(checkWaitMessage('submitted', false, lang), /접수.*확인|whether.*received/i);
      assert.match(checkWaitMessage('in_review', true, lang), /담당자|person/i);
    }
    for (const amount of [null, undefined, NaN]) assert.equal(formatCheckPrice(amount), '–');
    assert.equal(formatCheckPrice(0), '₩0');
  });

  it('re-reads the order on retry, never pays while confirming and reuses paid terms', async () => {
    const { resolveCheckPayment } = await import('../../src/components/authenticity/authenticityAction.ts');
    let checkouts = 0;
    let status = 'confirming';
    const read = async () => ({ order: { status, orderId: 'original', partnerId: 'legitgrails', turnaroundTier: 'express' as const, amountKrw: 23200 }, submissions: [] });
    const open = async () => { checkouts += 1; return { orderId: 'second' }; };
    assert.equal((await resolveCheckPayment(read, open)).blocked, true);
    status = 'paid';
    const retry = await resolveCheckPayment(read, open);
    assert.equal(retry.orderId, 'original');
    assert.equal(retry.partnerId, 'legitgrails');
    assert.equal(retry.turnaroundTier, 'express');
    assert.equal(checkouts, 0);
    await assert.rejects(resolveCheckPayment(async () => { throw new Error('offline'); }, open));
    assert.equal(checkouts, 0);
    const blockedUnusable = await resolveCheckPayment(
      async () => ({
        order: { status: 'paid', orderId: 'old-real', partnerId: 'legitgrails', turnaroundTier: 'standard' as const, amountKrw: 19000, unusable: true },
        submissions: [],
      }),
      open
    );
    assert.equal(blockedUnusable.blocked, true);
    assert.equal(checkouts, 0);
  });

  it('accepts sandbox orders only outside live mode when sandbox is allowed and live portone orders only for the configured store', () => {
    const sandboxCfg = { mode: 'sandbox', portoneConfigured: false, portoneStoreId: null };
    assert.equal(isSandboxOrderAllowed(sandboxCfg, true), true);
    assert.equal(isSandboxOrderAllowed(sandboxCfg, false), false);
    assert.equal(isOrderAllowedInBillingMode({ provider: 'sandbox', store_id: null }, sandboxCfg, true), true);
    assert.equal(isOrderAllowedInBillingMode({ provider: 'sandbox', store_id: null }, sandboxCfg, false), false);
    assert.equal(isOrderAllowedInBillingMode({ provider: 'portone', store_id: 'store-a' }, sandboxCfg, true), false);
    assert.equal(isOrderAllowedInBillingMode({ provider: 'toss_portone', store_id: null }, sandboxCfg, true), false);

    const livePortoneCfg = { mode: 'live', portoneConfigured: true, portoneStoreId: 'store-a' };
    assert.equal(isSandboxOrderAllowed(livePortoneCfg, true), false);
    assert.equal(isOrderAllowedInBillingMode({ provider: 'portone', store_id: 'store-a' }, livePortoneCfg, true), true);
    assert.equal(isOrderAllowedInBillingMode({ provider: 'portone', store_id: 'store-b' }, livePortoneCfg, true), false);
    assert.equal(isOrderAllowedInBillingMode({ provider: 'portone', store_id: null }, livePortoneCfg, true), false);
    assert.equal(isOrderAllowedInBillingMode({ provider: 'sandbox', store_id: null }, livePortoneCfg, true), false);
    assert.equal(isOrderAllowedInBillingMode({ provider: 'toss_portone', store_id: 'store-a' }, livePortoneCfg, true), false);

    const liveNoPortoneCfg = { mode: 'live', portoneConfigured: false, portoneStoreId: null };
    assert.equal(isOrderAllowedInBillingMode({ provider: 'sandbox', store_id: null }, liveNoPortoneCfg, true), false);
    assert.equal(isOrderAllowedInBillingMode({ provider: 'portone', store_id: '' }, liveNoPortoneCfg, true), false);
  });
});

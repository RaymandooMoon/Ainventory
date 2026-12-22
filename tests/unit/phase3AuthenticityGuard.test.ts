import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { getAuthenticityAction } from '../../src/components/authenticity/authenticityAction.ts';

import {
  computeAuthenticityPricing,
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

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CBT_FREE_UPGRADE_COPY,
  PREMIUM_FEATURE_CATALOG,
  PREMIUM_FEATURE_KEYS,
  getPremiumFeatureCopy,
  hasPremiumFeatureAccess,
  hasStrictPremiumAccess,
} from '../../src/shared/premiumFeatures.js';

const FORBIDDEN_COPY_PATTERNS = [
  /누끼/,
  /gemini/i,
  /6,900/,
  /혁신적/,
  /압도적/,
  /차세대/,
  /seamless/i,
  /revolutionary/i,
  /empower/i,
  /elevate/i,
  /delve/i,
  /tapestry/i,
  /[✨🚀👑💎🔥🎉]/u,
];

describe('Premium Features Catalog & CBT Free Upgrade Access Gate', () => {
  it('resolves hasPremiumFeatureAccess across free, premium, admin, demo, and null users', () => {
    assert.equal(
      hasPremiumFeatureAccess({ id: 10, role: 'member', subscriptionTier: 'free', isPremium: false }),
      false
    );
    assert.equal(
      hasPremiumFeatureAccess({ id: 11, role: 'member' }),
      false
    );
    assert.equal(
      hasPremiumFeatureAccess({ id: 12, role: 'member', subscriptionTier: 'premium', isPremium: true }),
      true
    );
    assert.equal(
      hasPremiumFeatureAccess({ id: 13, role: 'member', subscriptionTier: 'premium' }),
      true
    );
    assert.equal(
      hasPremiumFeatureAccess({ id: 14, role: 'member', isPremium: true }),
      true
    );
    assert.equal(
      hasPremiumFeatureAccess({ id: 15, role: 'member', subscription_tier: 'premium' }),
      true
    );
    assert.equal(
      hasPremiumFeatureAccess({ id: 1, role: 'admin', subscriptionTier: 'free' }),
      true
    );
    assert.equal(
      hasPremiumFeatureAccess({ id: 2, role: 'site_demo', isSiteDemo: true, subscriptionTier: 'free' }),
      true
    );
    assert.equal(
      hasPremiumFeatureAccess({ id: 3, role: 'member', isSampleDemo: true }),
      true
    );
    assert.equal(hasPremiumFeatureAccess(null), true);
    assert.equal(hasPremiumFeatureAccess(undefined), true);

    // Strict premium access denies guests, sample demo, and site_demo while honoring premium/pro/admin
    assert.equal(hasStrictPremiumAccess(null), false);
    assert.equal(hasStrictPremiumAccess(undefined), false);
    assert.equal(hasStrictPremiumAccess({ id: 2, role: 'site_demo', isSiteDemo: true, isPremium: true }), false);
    assert.equal(hasStrictPremiumAccess({ id: 3, role: 'member', isSampleDemo: true, isPremium: true }), false);
    assert.equal(hasStrictPremiumAccess({ id: 10, role: 'member', subscriptionTier: 'free' }), false);
    assert.equal(hasStrictPremiumAccess({ id: 12, role: 'member', subscriptionTier: 'premium' }), true);
    assert.equal(hasStrictPremiumAccess({ id: 13, role: 'member', subscription_tier: 'pro' }), true);
    assert.equal(hasStrictPremiumAccess({ id: 14, role: 'member', isPremium: true }), true);
    assert.equal(hasStrictPremiumAccess({ id: 1, role: 'admin', subscriptionTier: 'free' }), true);
  });

  it('defines complete KO/EN copy for all 9 premium feature keys and falls back to general', () => {
    assert.deepEqual([...PREMIUM_FEATURE_KEYS], [
      'turnaround_360',
      'place_backdrop',
      'original_hd',
      'smart_care',
      'calendar_export',
      'wardrobe_analytics',
      'ai_look_variants',
      'weather_glass_control',
      'general',
    ]);

    const catalogKeys = PREMIUM_FEATURE_KEYS as ReadonlyArray<keyof typeof PREMIUM_FEATURE_CATALOG>;
    for (const key of catalogKeys) {
      const entry = getPremiumFeatureCopy(key);
      assert.equal(entry.key, key);
      assert.equal(entry, PREMIUM_FEATURE_CATALOG[key]);
      const entryRecord = entry as unknown as Record<string, string>;
      for (const field of ['titleKo', 'titleEn', 'descKo', 'descEn', 'ctaKo', 'ctaEn', 'dismissKo', 'dismissEn'] as const) {
        const value = entryRecord[field];
        assert.equal(typeof value, 'string', `${key}.${field} must be a string`);
        assert.ok(value.trim().length > 0, `${key}.${field} must be non-empty`);
      }
    }

    assert.equal(getPremiumFeatureCopy('unknown_key').key, 'general');
    assert.equal(getPremiumFeatureCopy(null).key, 'general');
    assert.equal(getPremiumFeatureCopy(undefined).key, 'general');
  });

  it('satisfies Ainventory Humanizer UI copy guardrails across all Premium & CBT strings', () => {
    const allStrings: Array<{ path: string; text: string }> = [];

    const catalogKeys = PREMIUM_FEATURE_KEYS as ReadonlyArray<keyof typeof PREMIUM_FEATURE_CATALOG>;
    for (const key of catalogKeys) {
      const entry = PREMIUM_FEATURE_CATALOG[key];
      for (const [field, text] of Object.entries(entry)) {
        if (field !== 'key' && typeof text === 'string') {
          allStrings.push({ path: `PREMIUM_FEATURE_CATALOG.${key}.${field}`, text });
        }
      }
    }

    for (const [field, text] of Object.entries(CBT_FREE_UPGRADE_COPY)) {
      allStrings.push({ path: `CBT_FREE_UPGRADE_COPY.${field}`, text });
    }

    for (const { path, text } of allStrings) {
      assert.ok(text.trim().length > 0, `${path} must not be empty`);
      for (const pattern of FORBIDDEN_COPY_PATTERNS) {
        assert.equal(
          pattern.test(text),
          false,
          `${path} violated Humanizer guardrail (${pattern}): "${text}"`
        );
      }
    }
  });
});

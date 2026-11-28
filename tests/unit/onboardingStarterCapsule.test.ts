import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  INBODY_MATRIX_CELLS,
  classifyInBodyType,
  getRepresentativeMetricsForInBodyCell,
} from '../../src/shared/inbodyBodyType.js';
import {
  computeOnboardingSummary,
  getDefaultBodyStatsForDemographic,
  normalizeOnboardingAgeGroup,
  selectStarterCapsule6,
} from '../../src/shared/onboardingStarterCapsule.js';
import {
  resolveInitialOnboardingStep,
  resolveOnboardingPresentation,
} from '../../src/services/onboardingService.ts';
import { resolveStudioStatusCapsule } from '../../src/services/studioStatusCapsule.ts';
import { buildCanonicalCharacterIdentityPromptBlock } from '../../src/services/weatherPromptBuilder.ts';

describe('Onboarding 2.1 shared demographics, InBody 2D matrix, starter capsule, and presentation state', () => {
  it('maps vton_timeout cleanly to retry guidance instead of false AI-fitting-off copy', () => {
    const capsule = resolveStudioStatusCapsule('vton_timeout', 'ko');
    assert.equal(capsule.action, 'retry');
    assert.ok(!capsule.message.includes('꺼져 있어요'));
    assert.ok(capsule.message.includes('시간'));
  });
  it('computes demographic default body stats across gender and age groups', () => {
    const male30s = getDefaultBodyStatsForDemographic('male', '30s');
    const female20s = getDefaultBodyStatsForDemographic('female', '20s');
    assert.equal(male30s.heightCm, 174);
    assert.equal(male30s.weightKg, 75);
    assert.equal(female20s.heightCm, 162);
    assert.equal(female20s.weightKg, 54);
    assert.equal(normalizeOnboardingAgeGroup(null, 27), '20s');
    assert.equal(normalizeOnboardingAgeGroup(null, 65), '60s');
  });

  it('classifies all 11 InBody 2D matrix cells accurately and round-trips tapped cell metrics for both genders', () => {
    // Spot-check clinical male thresholds (10% / 15% / 20% BF, 18.5 / 21.5 / 25.0 BMI)
    assert.equal(
      classifyInBodyType({ gender: 'male', heightCm: 175, weightKg: 82, bodyFatPct: 11.5 }).key,
      'athlete'
    );
    assert.equal(
      classifyInBodyType({ gender: 'male', heightCm: 175, weightKg: 72, bodyFatPct: 12.0 }).key,
      'muscular'
    );
    assert.equal(
      classifyInBodyType({ gender: 'male', heightCm: 175, weightKg: 74, bodyFatPct: 17.5 }).key,
      'balanced'
    );
    assert.equal(
      classifyInBodyType({ gender: 'male', heightCm: 175, weightKg: 62, bodyFatPct: 23.0 }).key,
      'skinny_fat'
    );
    assert.equal(
      classifyInBodyType({ gender: 'male', heightCm: 175, weightKg: 85, bodyFatPct: 26.0 }).key,
      'obese'
    );

    // Every interactive cell round-trips cleanly for both male & female
    for (const gender of ['male', 'female'] as const) {
      const h = gender === 'female' ? 163 : 175;
      for (const cell of INBODY_MATRIX_CELLS) {
        const rep = getRepresentativeMetricsForInBodyCell(cell.id, gender, h);
        const classified = classifyInBodyType({
          gender,
          heightCm: h,
          weightKg: rep.weightKg,
          bodyFatPct: rep.bodyFatPct,
        });
        assert.equal(
          classified.cellId,
          cell.id,
          `Expected ${gender} cell ${cell.id} round-trip, got ${classified.cellId}`
        );
      }
    }
  });

  it('injects INBODY BODY-TYPE & COMPOSITION LOCK into AI character identity prompt when bodyFatPct is provided', () => {
    const prompt = buildCanonicalCharacterIdentityPromptBlock({
      gender: 'male',
      heightCm: 176,
      weightKg: 74,
      bodyFatPct: 12.5,
      inbodyType: 'muscular',
      bodyShape: 'muscular_athletic',
    });
    assert.ok(prompt.includes('INBODY BODY-TYPE & COMPOSITION LOCK'));
    assert.ok(prompt.includes('근육형'));
    assert.ok(prompt.includes('Body Fat 12.5%'));
  });

  it('curates 6 balanced starter capsule garments (1 outer, 2 top, 2 bottom, 1 shoes) with studio webp assets', () => {
    for (const gender of ['male', 'female'] as const) {
      for (const personalColor of ['spring_warm', 'summer_cool', 'autumn_warm', 'winter_cool']) {
        const items = selectStarterCapsule6({ personalColor, gender, ageGroup: '30s' });
        assert.equal(items.length, 6);
        const counts = items.reduce<Record<string, number>>((acc, item) => {
          acc[item.category] = (acc[item.category] || 0) + 1;
          return acc;
        }, {});
        assert.equal(counts.outer, 1);
        assert.equal(counts.top, 2);
        assert.equal(counts.bottom, 2);
        assert.equal(counts.shoes, 1);
        for (const item of items) {
          assert.ok(String(item.image_url).endsWith('.webp'));
          if (gender === 'male') {
            assert.ok(!String(item.subcategory).includes('skirt'));
            assert.ok(!String(item.name).includes('스커트'));
          }
        }
      }
    }
  });

  it('resolves photo-first step order and wizard vs slim banner vs none presentation states accurately', () => {
    const newGoogleUser = {
      id: 10,
      username: 'google_newuser',
      displayName: 'New User',
      role: 'member' as const,
      defaultCloset: 'closet_google_newuser',
      profileCompleted: false,
      garmentCount: 0,
      onboarding: computeOnboardingSummary({
        onboarding_status: 'not_started',
        onboarding_step: 'photo_capture',
        onboarding_steps_json: '{}',
      }),
    };
    assert.equal(resolveOnboardingPresentation(newGoogleUser, 0, 'google_new'), 'wizard');
    assert.equal(resolveInitialOnboardingStep(newGoogleUser, 0), 'photo_capture');

    // Legacy pre-v2 user who saved skin tone once (profileCompleted=true) yet still has 0 garments
    const legacyZeroItemUser = {
      ...newGoogleUser,
      profileCompleted: true,
      personalColor: 'autumn_warm',
      skinToneHex: '#DFBA9B',
      onboarding: computeOnboardingSummary({
        onboarding_status: 'not_started',
        onboarding_step: 'identity_body',
        onboarding_steps_json: '{}',
        personal_color: 'autumn_warm',
        skin_tone_hex: '#DFBA9B',
      }),
    };
    assert.equal(resolveOnboardingPresentation(legacyZeroItemUser, 0, null), 'banner');
    assert.equal(legacyZeroItemUser.onboarding.completedCount, 1);
    assert.equal(resolveInitialOnboardingStep(legacyZeroItemUser, 0), 'identity_body');

    // Deferred user gets slim resume banner
    const deferredUser = {
      ...newGoogleUser,
      onboarding: computeOnboardingSummary({
        onboarding_status: 'deferred',
        onboarding_step: 'closet_seed',
        onboarding_steps_json: JSON.stringify({ photo_capture: 'photo', identity_body: true }),
      }),
    };
    assert.equal(resolveOnboardingPresentation(deferredUser, 0, null), 'banner');
    assert.equal(resolveInitialOnboardingStep(deferredUser, 0), 'closet_seed');

    // Completed user gets neither wizard nor banner
    const completedUser = {
      ...newGoogleUser,
      profileCompleted: true,
      onboarding: computeOnboardingSummary({
        onboarding_status: 'completed',
        onboarding_step: 'first_tryon',
      }),
    };
    assert.equal(resolveOnboardingPresentation(completedUser, 6, null), 'none');

    // Demo accounts never trigger onboarding
    assert.equal(
      resolveOnboardingPresentation({ ...newGoogleUser, isSampleDemo: true }, 0, null),
      'none'
    );
  });
});

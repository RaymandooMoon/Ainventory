import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LAYERED_10_CATALOG } from '../../src/shared/layered10Catalog.js';
import { LUXURY_STREET_CATALOG } from '../../src/shared/luxuryStreetCatalog.js';
import { selectStarterCapsule6 } from '../../src/shared/onboardingStarterCapsule.js';
import {
  STARTER_HD_GARMENTS,
  STARTER_STYLE_PRESETS,
  resolveStarterProfileBuckets,
} from '../../src/shared/starterStyleCatalog.js';

const pool = new Set(
  [...STARTER_HD_GARMENTS, ...LAYERED_10_CATALOG, ...LUXURY_STREET_CATALOG].map((item) => item.key)
);
const profiles = [
  { heightCm: 150, weightKg: 40, bodyShape: 'ectomorph_thin', ageGroup: '20s' },
  { heightCm: 165, weightKg: 60, bodyShape: 'standard_balanced', ageGroup: '30s' },
  { heightCm: 185, weightKg: 86, bodyShape: 'muscular_athletic', ageGroup: '40s' },
  { heightCm: 160, weightKg: 80, bodyShape: 'plus_curvy', ageGroup: '60s' },
  { heightCm: 175, weightKg: 65, bodyShape: 'skinny_fat', ageGroup: '10s' },
  { heightCm: 180, weightKg: 95, ageGroup: '50s' },
];

function checkCapsule(items: ReturnType<typeof selectStarterCapsule6>, gender: string) {
  assert.deepEqual(items.map((item) => item.category).sort(), [
    'bottom',
    'bottom',
    'outer',
    'shoes',
    'top',
    'top',
  ]);
  assert.equal(new Set(items.map((item) => item.key)).size, 6);
  for (const item of items) {
    assert.ok(pool.has(item.key));
    if (gender === 'male') assert.ok(!item.subcategory.includes('skirt'));
  }
}

describe('Starter capsule profile selection', () => {
  for (const base of [
    { gender: 'female', personalColor: 'autumn_warm', style: 'business_casual' },
    { gender: 'male', personalColor: 'winter_cool', style: 'urban_street' },
  ]) {
    it('varies ' + base.style + ' by profile with repeatable ordering', () => {
      const capsules = profiles.map((profile) => {
        const keys = () => selectStarterCapsule6({ ...base, ...profile }).map((item) => item.key);
        const first = keys();
        assert.deepEqual(keys(), first);
        return first.sort().join('|');
      });
      assert.ok(new Set(capsules).size >= 4);
    });
  }

  for (const { key: style } of STARTER_STYLE_PRESETS) {
    it('varies by profile and preserves defaults for ' + style, () => {
      for (const gender of ['male', 'female']) {
        for (const personalColor of ['autumn_warm', 'winter_cool']) {
          const base = { style, gender, personalColor };
          const capsules = profiles.map((profile) => {
            const keys = selectStarterCapsule6({ ...base, ...profile }).map((item) => item.key);
            if (personalColor === 'winter_cool') {
              assert.ok(!keys.includes('st_28_olive_nylon_jogger'));
              if (profile.bodyShape === 'plus_curvy') {
                assert.ok(!keys.includes('starter_stone_wide_trousers'));
              }
            }
            if (style === 'urban_street' || style === 'hiphop') {
              assert.ok(keys.some((key) => key.endsWith('_tee')));
            }
            return keys.sort().join('|');
          });
          assert.ok(new Set(capsules).size >= 3, [style, gender, personalColor].join(' '));
          assert.deepEqual(selectStarterCapsule6(base), selectStarterCapsule6({
            ...base,
            ageGroup: '30s',
            heightCm: gender === 'female' ? 165 : 175,
            bodyShape: 'standard_balanced',
          }));
        }
      }
    });

    it('keeps valid, distinct slots across the profile matrix for ' + style, () => {
      for (const gender of ['male', 'female']) {
        for (const personalColor of ['spring_warm', 'summer_cool', 'autumn_warm', 'winter_cool']) {
          for (const ageGroup of ['10s', '30s', '60s']) {
            for (const heightCm of [150, 165, 185]) {
              const frames = [
                ...profiles.slice(0, 5).map(({ bodyShape }) => ({ bodyShape })),
                ...[18, 21, 25, 29].map((bmi) => ({ weightKg: bmi * (heightCm / 100) ** 2 })),
              ];
              for (const frame of frames) {
                const options = { style, gender, personalColor, ageGroup, heightCm, ...frame };
                checkCapsule(selectStarterCapsule6(options), gender);
              }
            }
          }
        }
      }
    });
  }

  it('normalizes profile labels and rounds only valid measurements', () => {
    const buckets = resolveStarterProfileBuckets;
    assert.equal(buckets({ bodyShape: ' Upper_Developed ' }).frame, 'athletic');
    assert.equal(buckets({ bodyShape: 'lower_developed', heightCm: 165, weightKg: 90 }).frame, 'balanced');
    assert.equal(buckets({ gender: 'Female', heightCm: 167.96 }).heightBucket, 'tall');
    assert.equal(buckets({ heightCm: 95 }).heightBucket, 'regular');
    assert.equal(buckets({ heightCm: 230.01 }).heightBucket, 'regular');
    assert.equal(buckets({ heightCm: 170, weightKg: 180.01 }).frame, 'balanced');
    assert.equal(buckets({ heightCm: 200, weightKg: 107.96 }).frame, 'soft');
    assert.equal(buckets({ ageGroup: ' UNDER_10 ' }).ageBucket, 'young');
    for (const ageGroup of ['70s', '80s', '90S_PLUS']) {
      assert.equal(buckets({ ageGroup }).ageBucket, 'mature');
    }
    assert.deepEqual(
      selectStarterCapsule6({ gender: ' Female ', heightCm: 167.96, ageGroup: '70s' }),
      selectStarterCapsule6({ gender: 'female', heightCm: 168, ageGroup: '60s' })
    );
  });

  it('defaults invalid measurements and unknown labels safely', () => {
    const invalid = { heightCm: 'abc', weightKg: -5, bodyShape: 'xyz', ageGroup: null };
    checkCapsule(selectStarterCapsule6(invalid), 'male');
    assert.deepEqual(resolveStarterProfileBuckets(invalid), {
      frame: 'balanced',
      heightBucket: 'regular',
      ageBucket: 'mid',
    });
  });

  it('prioritizes explicit shapes and applies gender-specific height and BMI thresholds', () => {
    assert.deepEqual(
      resolveStarterProfileBuckets({
        gender: 'female',
        heightCm: 156,
        weightKg: 75,
        bodyShape: 'skinny_fat',
        ageGroup: '10s',
      }),
      { frame: 'balanced', heightBucket: 'petite', ageBucket: 'young' }
    );
    const metrics = { heightCm: 180, weightKg: 81, ageGroup: '60s' };
    assert.deepEqual(resolveStarterProfileBuckets({ ...metrics, gender: 'male' }), {
      frame: 'athletic',
      heightBucket: 'tall',
      ageBucket: 'mature',
    });
    assert.equal(resolveStarterProfileBuckets({ ...metrics, gender: 'female' }).frame, 'balanced');
    assert.equal(resolveStarterProfileBuckets({ heightCm: 200, weightKg: 108 }).frame, 'soft');
    assert.equal(resolveStarterProfileBuckets({ heightCm: 200, weightKg: 75 }).frame, 'slim');
  });
});

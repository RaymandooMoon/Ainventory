import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BODY_SHAPE_OPTIONS,
  getBodyShapeStylingAdvice,
  normalizeBodyShapeKey,
  resolveAnatomicalProfile,
  suggestBodyShapeFromMetrics,
} from '../../src/utils/bodyAnthropometrics.js';

describe('bodyAnthropometrics profile & morph target resolution', () => {
  it('exposes all 7 canonical body shape presets', () => {
    assert.equal(BODY_SHAPE_OPTIONS.length, 7);
    const keys = BODY_SHAPE_OPTIONS.map((o) => o.key);
    assert.ok(keys.includes('standard_balanced'));
    assert.ok(keys.includes('plus_curvy'));
  });

  it('normalizes legacy and contract body shape aliases deterministically', () => {
    assert.equal(normalizeBodyShapeKey('slim_lean'), 'ectomorph_thin');
    assert.equal(normalizeBodyShapeKey('athletic_muscular'), 'muscular_athletic');
    assert.equal(normalizeBodyShapeKey('standard_balanced'), 'standard_balanced');
    assert.equal(normalizeBodyShapeKey('unknown_shape_xyz'), null);
  });

  it('suggests realistic body shapes across diverse BMI & proportion regimes', () => {
    const lean = suggestBodyShapeFromMetrics({ heightCm: 180, weightKg: 56, gender: 'male' });
    assert.equal(lean, 'ectomorph_thin');

    const plus = suggestBodyShapeFromMetrics({ heightCm: 164, weightKg: 98, gender: 'female' });
    assert.equal(plus, 'plus_curvy');
  });

  it('resolves complete anatomical profile with clamped dimensions and morph scales', () => {
    const profile = resolveAnatomicalProfile({
      gender: 'female',
      heightCm: 165,
      weightKg: 54,
      bodyShape: 'standard_balanced',
    });
    assert.equal(profile.heightCm, 165);
    assert.equal(profile.weightKg, 54);
    assert.ok(profile.bmi > 18 && profile.bmi < 22);
    assert.ok(profile.morph.heightScale > 0.8 && profile.morph.heightScale < 1.2);
    assert.ok(getBodyShapeStylingAdvice(profile.bodyShape).length > 0);
  });
});

describe('default girth calibration (7th/8th Korean national body survey, ages 20-39)', () => {
  // [gender, heightCm, weightKg, chestCm, waistCm, hipCm]
  const SURVEY_GROUPS: ReadonlyArray<readonly ['female' | 'male', number, number, number, number, number]> = [
    ['female', 161.1, 55.6, 86.6, 72.3, 93.6],
    ['female', 161.9, 57.7, 87.7, 74.8, 94.5],
    ['female', 161.0, 55.2, 84.9, 71.2, 92.8],
    ['female', 160.3, 57.3, 86.5, 75.5, 93.6],
    ['male', 174.5, 73.0, 99.9, 82.2, 96.9],
    ['male', 174.6, 77.8, 102.6, 86.9, 98.8],
    ['male', 173.9, 71.8, 95.6, 80.6, 95.8],
    ['male', 173.2, 75.6, 98.6, 85.5, 97.3],
  ];

  it('matches female waist and male chest survey means within 1.0 cm and each group within 3.5 cm', () => {
    const femaleWaistErrors: number[] = [];
    const maleChestErrors: number[] = [];

    for (const [gender, heightCm, weightKg, chest, waist] of SURVEY_GROUPS) {
      const profile = resolveAnatomicalProfile({ gender, heightCm, weightKg });
      if (gender === 'female') {
        const err = profile.waistCm - waist;
        femaleWaistErrors.push(err);
        assert.ok(
          Math.abs(err) <= 3.5,
          `female ${heightCm}/${weightKg}: waist error ${err.toFixed(2)} cm exceeds 3.5 cm`
        );
      } else {
        const err = profile.chestCm - chest;
        maleChestErrors.push(err);
        assert.ok(
          Math.abs(err) <= 3.5,
          `male ${heightCm}/${weightKg}: chest error ${err.toFixed(2)} cm exceeds 3.5 cm`
        );
      }
    }

    const femaleMeanErr =
      femaleWaistErrors.reduce((sum, e) => sum + e, 0) / femaleWaistErrors.length;
    const maleMeanErr = maleChestErrors.reduce((sum, e) => sum + e, 0) / maleChestErrors.length;

    assert.ok(
      Math.abs(femaleMeanErr) <= 1.0,
      `female waist mean signed error ${femaleMeanErr.toFixed(3)} cm exceeds 1.0 cm`
    );
    assert.ok(
      Math.abs(maleMeanErr) <= 1.0,
      `male chest mean signed error ${maleMeanErr.toFixed(3)} cm exceeds 1.0 cm`
    );
  });

  it('stays monotonic, bounded, and keeps female waist below hip across heights 150-190 and BMI 17.5-32', () => {
    for (let heightCm = 150; heightCm <= 190; heightCm += 5) {
      let prevFemaleWaist = -Infinity;
      let prevMaleChest = -Infinity;

      for (let bmiTenths = 175; bmiTenths <= 320; bmiTenths += 1) {
        const bmi = bmiTenths / 10;
        const weightKg = bmi * (heightCm / 100) ** 2;

        const female = resolveAnatomicalProfile({ gender: 'female', heightCm, weightKg });
        assert.ok(
          female.waistCm >= prevFemaleWaist,
          `female waist decreased at h=${heightCm}, bmi=${bmi}: ${prevFemaleWaist} -> ${female.waistCm}`
        );
        assert.ok(
          female.waistCm >= 54 && female.waistCm <= 130,
          `female waist out of bounds at h=${heightCm}, bmi=${bmi}: ${female.waistCm}`
        );
        assert.ok(
          female.waistCm < female.hipCm,
          `female waist >= hip at h=${heightCm}, bmi=${bmi}: ${female.waistCm} >= ${female.hipCm}`
        );
        prevFemaleWaist = female.waistCm;

        const male = resolveAnatomicalProfile({ gender: 'male', heightCm, weightKg });
        assert.ok(
          male.chestCm >= prevMaleChest,
          `male chest decreased at h=${heightCm}, bmi=${bmi}: ${prevMaleChest} -> ${male.chestCm}`
        );
        assert.ok(
          male.chestCm >= 68 && male.chestCm <= 138,
          `male chest out of bounds at h=${heightCm}, bmi=${bmi}: ${male.chestCm}`
        );
        prevMaleChest = male.chestCm;
      }
    }
  });

  it('applies shape preset multipliers when shape is chosen or supported by body fat evidence', () => {
    const upper = resolveAnatomicalProfile({
      gender: 'male',
      heightCm: 174.5,
      weightKg: 73,
      bodyShape: 'upper_developed',
    });
    const standard = resolveAnatomicalProfile({
      gender: 'male',
      heightCm: 174.5,
      weightKg: 73,
      bodyShape: 'standard_balanced',
    });
    assert.ok(upper.chestCm > standard.chestCm);

    const bfEvidenced = resolveAnatomicalProfile({
      gender: 'male',
      heightCm: 174.5,
      weightKg: 73,
      bodyFatPct: 12,
    });
    assert.equal(bfEvidenced.recommendedShape, 'muscular_athletic');
    assert.equal(bfEvidenced.sources.bodyFatPct, 'user');
    assert.equal(bfEvidenced.chestCm, 104.4);
  });

  it('ignores sign-up default shapes without body fat when deciding shape evidence', () => {
    const maleSignupShape = resolveAnatomicalProfile({
      gender: 'male',
      heightCm: 174.6,
      weightKg: 77.8,
      bodyShape: 'plus_curvy',
    });
    const maleNoShape = resolveAnatomicalProfile({
      gender: 'male',
      heightCm: 174.6,
      weightKg: 77.8,
    });
    assert.equal(maleSignupShape.chestCm, 101.7);
    assert.equal(maleSignupShape.chestCm, maleNoShape.chestCm);
    assert.equal(maleSignupShape.hipCm, 100.4);
    assert.equal(maleSignupShape.waistCm, 86.1);

    const maleUpperChosen = resolveAnatomicalProfile({
      gender: 'male',
      heightCm: 174.5,
      weightKg: 73,
      bodyShape: 'upper_developed',
    });
    assert.equal(maleUpperChosen.chestCm, 103.4);

    const malePlusWithBf = resolveAnatomicalProfile({
      gender: 'male',
      heightCm: 174.6,
      weightKg: 77.8,
      bodyShape: 'plus_curvy',
      bodyFatPct: 27,
    });
    assert.equal(malePlusWithBf.chestCm, 107.4);

    const femaleSignupShape = resolveAnatomicalProfile({
      gender: 'female',
      heightCm: 163,
      weightKg: 74,
      bodyShape: 'plus_curvy',
    });
    const femaleNoShape = resolveAnatomicalProfile({
      gender: 'female',
      heightCm: 163,
      weightKg: 74,
    });
    assert.equal(femaleSignupShape.waistCm, femaleNoShape.waistCm);
  });

  it('preserves user-typed chest/waist and keeps legacy female waist morph baseline', () => {
    const profile = resolveAnatomicalProfile({
      gender: 'female',
      heightCm: 163,
      weightKg: 54,
      chestCm: 88.5,
      waistCm: 70,
    });
    assert.equal(profile.chestCm, 88.5);
    assert.equal(profile.waistCm, 70);
    assert.equal(profile.sources.chestCm, 'user');
    assert.equal(profile.sources.waistCm, 'user');

    const standardShape = BODY_SHAPE_OPTIONS.find((option) => option.key === 'standard_balanced');
    assert.ok(standardShape);
    const bmi = Number((54 / 1.63 ** 2).toFixed(1));
    const oldBaseWaist = 67.5 * (163 / 163) + (bmi - 20.5) * 2.05;
    const clampedRatio = Math.max(0.74, Math.min(1.42, 0.55 + 0.45 * (70 / oldBaseWaist)));
    const expectedWaistScale = Number((standardShape.morph.waistScale * clampedRatio).toFixed(3));
    assert.equal(profile.morph.waistScale, expectedWaistScale);
  });

  it('keeps unchanged female default girths and uses base girths without shape evidence', () => {
    const female = resolveAnatomicalProfile({ gender: 'female', heightCm: 161.1, weightKg: 55.6 });
    assert.equal(female.chestCm, 86);
    assert.equal(female.hipCm, 92.3);

    const male = resolveAnatomicalProfile({ gender: 'male', heightCm: 174.5, weightKg: 73 });
    assert.equal(male.waistCm, 83);
    assert.equal(male.hipCm, 98);

    const unspecified = resolveAnatomicalProfile({
      gender: 'unspecified',
      heightCm: 174.5,
      weightKg: 73,
    });
    assert.equal(unspecified.chestCm, 99.2);
  });

  it('keeps all 8 survey groups within 3.5 cm and each gender/girth mean error within 1.5 cm', () => {
    const errorsByGender = {
      female: { chest: [] as number[], waist: [] as number[], hip: [] as number[] },
      male: { chest: [] as number[], waist: [] as number[], hip: [] as number[] },
    };

    for (const [gender, heightCm, weightKg, chest, waist, hip] of SURVEY_GROUPS) {
      const profile = resolveAnatomicalProfile({ gender, heightCm, weightKg });
      const groupErrors = [
        ['chest', Math.round(profile.chestCm * 10) - Math.round(chest * 10)],
        ['waist', Math.round(profile.waistCm * 10) - Math.round(waist * 10)],
        ['hip', Math.round(profile.hipCm * 10) - Math.round(hip * 10)],
      ] as const;

      for (const [girth, errTenths] of groupErrors) {
        const err = errTenths / 10;
        errorsByGender[gender][girth].push(errTenths);
        assert.ok(
          Math.abs(err) <= 3.5,
          `${gender} ${heightCm}/${weightKg} ${girth}: error ${err.toFixed(1)} cm exceeds 3.5 cm`
        );
      }
    }

    for (const gender of ['female', 'male'] as const) {
      for (const girth of ['chest', 'waist', 'hip'] as const) {
        const errs = errorsByGender[gender][girth];
        const meanErr = errs.reduce((sum, e) => sum + e, 0) / (errs.length * 10);
        assert.ok(
          Math.abs(meanErr) <= 1.5,
          `${gender} ${girth}: mean signed error ${meanErr.toFixed(3)} cm exceeds 1.5 cm`
        );
      }
    }
  });

  it('has no jump across female, male, and unspecified for heights 150-190 and BMI 17.5-32', () => {
    for (const gender of ['female', 'male', 'unspecified'] as const) {
      for (let heightCm = 150; heightCm <= 190; heightCm += 5) {
        let prev: { chestCm: number; waistCm: number; hipCm: number } | null = null;

        for (let bmiTenths = 175; bmiTenths <= 320; bmiTenths += 1) {
          const bmi = bmiTenths / 10;
          const weightKg = bmi * (heightCm / 100) ** 2;
          const profile = resolveAnatomicalProfile({ gender, heightCm, weightKg });
          assert.equal(profile.bmi, bmi, `${gender} h=${heightCm}, bmi=${bmi}: got ${profile.bmi}`);

          if (prev !== null) {
            for (const key of ['chestCm', 'waistCm', 'hipCm'] as const) {
              const deltaTenths: number = Math.round(profile[key] * 10) - Math.round(prev[key] * 10);
              const delta = deltaTenths / 10;
              assert.ok(
                deltaTenths >= 0 && deltaTenths <= 6,
                `${gender} ${key} jumped at h=${heightCm}, bmi=${bmi}: ${prev[key]} -> ${profile[key]} (${delta.toFixed(1)} cm)`
              );
            }
          }

          prev = { chestCm: profile.chestCm, waistCm: profile.waistCm, hipCm: profile.hipCm };
        }
      }
    }
  });

  it('has no jump for any saved shape when a member edits their weight', () => {
    for (const gender of ['female', 'male', 'unspecified'] as const) {
      for (const { key: body_shape } of BODY_SHAPE_OPTIONS) {
        for (const heightCm of [150, 163, 175, 190]) {
          let prev: ReturnType<typeof resolveAnatomicalProfile> | null = null;
          for (let bmiTenths = 160; bmiTenths <= 380; bmiTenths += 1) {
            const weightKg = (bmiTenths / 10) * (heightCm / 100) ** 2;
            const profile = resolveAnatomicalProfile({ gender, heightCm, weightKg, body_shape });
            for (const key of ['chestCm', 'waistCm', 'hipCm'] as const) {
              const delta = prev ? profile[key] - prev[key] : 0;
              assert.ok(
                delta > -0.15 && delta < 0.65,
                `${gender} ${body_shape} ${key} h=${heightCm} bmi=${bmiTenths / 10}: ${delta.toFixed(1)} cm`
              );
            }
            prev = profile;
          }
        }
      }
    }
  });

  it('treats an empty or zero body fat as not entered', () => {
    const base = { gender: 'male', heightCm: 175, weightKg: 67.4 };
    for (const body_fat_pct of [0, '', null]) {
      const profile = resolveAnatomicalProfile({ ...base, body_fat_pct });
      const plain = resolveAnatomicalProfile(base);
      assert.equal(profile.recommendedShape, plain.recommendedShape);
      assert.equal(profile.waistCm, plain.waistCm);
    }
  });

  it('still applies shape preset multipliers to hip when shape has evidence', () => {
    const maleBase = resolveAnatomicalProfile({ gender: 'male', heightCm: 174.5, weightKg: 73 });
    const maleLowerChosen = resolveAnatomicalProfile({
      gender: 'male',
      heightCm: 174.5,
      weightKg: 73,
      bodyShape: 'lower_developed',
    });
    assert.equal(maleBase.hipCm, 98);
    assert.equal(maleLowerChosen.hipCm, 102.8);

    const malePlusBase = resolveAnatomicalProfile({
      gender: 'male',
      heightCm: 174.6,
      weightKg: 77.8,
    });
    const malePlusWithBf = resolveAnatomicalProfile({
      gender: 'male',
      heightCm: 174.6,
      weightKg: 77.8,
      bodyShape: 'plus_curvy',
      bodyFatPct: 27,
    });
    assert.equal(malePlusBase.hipCm, 100.4);
    assert.equal(malePlusWithBf.hipCm, 106);

    const femaleBase = resolveAnatomicalProfile({ gender: 'female', heightCm: 163, weightKg: 54 });
    const femaleWithBf = resolveAnatomicalProfile({
      gender: 'female',
      heightCm: 163,
      weightKg: 54,
      bodyFatPct: 30,
    });
    assert.equal(femaleBase.hipCm, 91.7);
    assert.equal(femaleWithBf.hipCm, 91);
  });
});

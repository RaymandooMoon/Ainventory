import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSilhouetteShape } from '../../src/components/onboarding/onboardingSilhouette.ts';

function torsoXs(path: string): number[] {
  return [...path.matchAll(/[MLQ]\s*(-?[\d.]+)/g)].map((m) => Number(m[1]));
}

describe('onboarding preview silhouette', () => {
  it('draws a different frame for each gender', () => {
    const male = buildSilhouetteShape('male', 22);
    const female = buildSilhouetteShape('female', 22);
    assert.notEqual(male.torso, female.torso);
  });

  it('widens the outline as BMI rises', () => {
    const slim = torsoXs(buildSilhouetteShape('male', 18).torso);
    const heavy = torsoXs(buildSilhouetteShape('male', 30).torso);
    const span = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
    assert.ok(span(heavy) > span(slim));
  });

  it('falls back to a reference build for a missing BMI', () => {
    assert.deepEqual(buildSilhouetteShape('female', Number.NaN), buildSilhouetteShape('female', 22));
  });
});

import assert from 'node:assert/strict';
import { usesLegacyStage } from '../../src/dev-hq/officeStageAssets.ts';
import { computeNightTintAlpha } from '../../src/dev-hq/officeWeatherShadowOverlay.ts';

// Support Vitest and the repository's node --test command.
const runner = process.env.VITEST ? 'vitest' : 'node:test';
const { test } = await import(runner);

test('modular skins skip the legacy stage', () => {
  assert.equal(usesLegacyStage('pixel-tycoon'), false);
  assert.equal(usesLegacyStage('clay-diorama'), false);
});

test('the noir shell reduces night tint to 35% of the legacy tint', () => {
  assert.equal(computeNightTintAlpha(false), 0.3);
  assert.equal(computeNightTintAlpha(true), 0.105);
});

import assert from 'node:assert/strict';
import { test as nodeTest } from 'node:test';
import { solarBlendWeights, solarSourceOverAlpha } from '../../src/dev-hq/exec-slice/execSuiteHelpers.ts';

// Vitest is optional in this workspace.
const test: typeof nodeTest = process.env.VITEST ? (await import('vitest' as string)).test : nodeTest;

function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} differs from ${expected}`);
}

for (const [input, noir] of [[-1, 0], [0, 0], [0.1, 0.1], [0.25, 0.25], [0.5, 0.5], [1, 1], [2, 1]] as const) {
  test(`solar blend at ${input}`, () => {
    const weights = solarBlendWeights(input);
    close(weights.day, 1 - noir);
    close(weights.noir, noir);
    close(weights.day + weights.noir, 1);
    for (const opacity of [0.4, 1]) {
      const passes = solarSourceOverAlpha(weights, opacity);
      close(passes.day * (1 - passes.noir), opacity * weights.day);
      close(passes.noir, opacity * noir);
    }
  });
}

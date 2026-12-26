import { evaluateLiveMotionHeuristics } from '../../../server/possessionAntiSpoofService.js';

export * from '../../../server/possessionAntiSpoofService.js';

export function createGeminiAntiSpoofChecker() {
  return async ({ divergence, motionDelta, motionTelemetry, expectedMotionCode }) =>
    evaluateLiveMotionHeuristics({ divergence, motionDelta, motionTelemetry, expectedMotionCode });
}

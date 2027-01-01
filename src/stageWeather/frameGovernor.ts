export type StageWeatherQuality = 'full' | 'lite' | 'still';

export interface FrameGovernor {
  /** Feeds the gap between two frames; answers the new quality when it has to drop, else null. */
  push(deltaMs: number): StageWeatherQuality | null;
  quality(): StageWeatherQuality;
}

const WINDOW_MS = 1000;
/** Start-up, tab switches and a long task say nothing about the effect. */
const IGNORE_ABOVE_MS = 250;
const WARM_UP_MS = 1200;
const FULL_LIMIT_MS = 20;
/** 30 fps screens (battery saver) sit at 33 ms and must stay on lite. */
const LITE_LIMIT_MS = 38;

/** Only ever steps down, so a device on the edge settles instead of flickering between qualities. */
export function createFrameGovernor(start: StageWeatherQuality = 'full'): FrameGovernor {
  let quality = start;
  let warm = 0;
  let sum = 0;
  let count = 0;
  return {
    quality: () => quality,
    push(deltaMs) {
      if (quality === 'still' || !(deltaMs > 0) || deltaMs > IGNORE_ABOVE_MS) return null;
      if (warm < WARM_UP_MS) {
        warm += deltaMs;
        return null;
      }
      sum += deltaMs;
      count += 1;
      if (sum < WINDOW_MS) return null;
      const average = sum / count;
      sum = 0;
      count = 0;
      if (average <= (quality === 'full' ? FULL_LIMIT_MS : LITE_LIMIT_MS)) return null;
      quality = quality === 'full' ? 'lite' : 'still';
      warm = 0;
      return quality;
    },
  };
}

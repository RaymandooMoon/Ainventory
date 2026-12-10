import type { EffectiveWeatherMode } from '../services/weatherPromptBuilder.ts';

/** Weather modes the studio foreground overlay accepts. */
export type OverlayWeatherMode = EffectiveWeatherMode | 'mild' | 'forecast' | 'realtime';

/** Indoor stages never show outdoor weather, so they always resolve to `clear`. */
export function resolveOverlayWeather(weather: OverlayWeatherMode, isIndoorStage: boolean): OverlayWeatherMode {
  return isIndoorStage ? 'clear' : weather;
}

/**
 * Clear weather mounts no foreground `<canvas>`: the studio stays canvas-free apart from
 * the three.js stage and the character relight layer (UPM-STUDIO-02 stage contract).
 */
export function shouldMountWeatherCanvas(activeWeather: OverlayWeatherMode): boolean {
  return activeWeather !== 'clear';
}

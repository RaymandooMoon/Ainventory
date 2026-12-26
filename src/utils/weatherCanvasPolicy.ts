import type { EffectiveWeatherMode } from '../services/weatherPromptBuilder.ts';

/** Weather modes the studio foreground overlay accepts. */
export type OverlayWeatherMode = EffectiveWeatherMode | 'mild' | 'forecast' | 'realtime';

const SUPPRESSED_ICY_STAGE_MODES = new Set([
  'snow',
  'snowy_winter',
  'coldwave',
  'winter_cold',
  'blizzard_coldwave',
  'frost_morning',
]);

export function isSuppressedIcyStageWeather(weather: string): boolean {
  return SUPPRESSED_ICY_STAGE_MODES.has(String(weather || '').trim().toLowerCase());
}

/**
 * Inside the app, icy weather renders no snow, coldwave, or frost stage effects.
 * Sleet resolves to plain rain (without frost or snow).
 */
export function resolveAppStageWeatherMode(weather: string): string {
  const mode = String(weather || '').trim().toLowerCase();
  if (SUPPRESSED_ICY_STAGE_MODES.has(mode)) return 'clear';
  if (mode === 'sleet' || mode === 'sleet_freezing') return 'rain';
  return weather;
}

/** Indoor stages never show outdoor weather, and icy app weather stays clear (or rain for sleet). */
export function resolveOverlayWeather(weather: OverlayWeatherMode, isIndoorStage: boolean): OverlayWeatherMode {
  return isIndoorStage ? 'clear' : (resolveAppStageWeatherMode(weather) as OverlayWeatherMode);
}

/**
 * Clear weather mounts no foreground `<canvas>`: the studio stays canvas-free apart from
 * the three.js stage and the character relight layer (UPM-STUDIO-02 stage contract).
 */
export function shouldMountWeatherCanvas(activeWeather: OverlayWeatherMode): boolean {
  return activeWeather !== 'clear';
}

/**
 * The three.js stage owns outdoor weather (rain, wet mirror, umbrella). The 2D foreground
 * overlay is the fallback for when WebGL is unavailable or was lost, and it stays hidden
 * while the character-return flow covers the stage.
 */
export function shouldRenderWeatherOverlay({
  canReturnToCharacter,
  threeStageAvailable,
}: {
  canReturnToCharacter: boolean;
  threeStageAvailable: boolean;
}): boolean {
  return !canReturnToCharacter && !threeStageAvailable;
}

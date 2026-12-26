import type { EffectiveWeatherMode } from '../services/weatherPromptBuilder.ts';

/** Weather modes the studio foreground overlay accepts. */
export type OverlayWeatherMode = EffectiveWeatherMode | 'mild' | 'forecast' | 'realtime';

/**
 * One switch for snow, sleet and cold drawn over the outfit picture. The glass of buttons and
 * bars never freezes inside the app, whatever this says (see resolveWeatherGlassSurface).
 */
export const APP_STAGE_ICY_WEATHER_ENABLED: boolean = true;

/** Weather for the outfit picture: with the switch off, snow and cold are clear and sleet is rain. */
export function resolveAppStageWeather(
  weather: EffectiveWeatherMode,
  icyEnabled: boolean = APP_STAGE_ICY_WEATHER_ENABLED
): EffectiveWeatherMode {
  if (icyEnabled) return weather;
  if (weather === 'snow' || weather === 'coldwave') return 'clear';
  if (weather === 'sleet') return 'rain';
  return weather;
}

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

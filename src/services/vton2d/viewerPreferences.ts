/**
 * vton2d/viewerPreferences.ts — Viewer mode, VTON style preference persistence and weather mood normalization.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { resolveEffectiveWeatherFromRaw } from '../weatherPromptBuilder.ts';
import type { CanonicalViewerMode, VtonStyleMode, WeatherMoodKey } from './types.ts';

const LEGACY_MODE_STORAGE_KEYS = [
  'ainventory_view_mode',
  'ainventory_render_mode',
] as const;

/**
 * Safely normalizes ANY legacy viewer/render mode value ('3d', '3D', '2.5d', '25d',
 * '2.5d-studio', 'webgl', objects, undefined, or legacy localStorage mode keys)
 * to the single canonical mode `'2d-vton'` with zero errors and zero external mutations.
 */
export function normalizeViewerMode(rawMode?: unknown): CanonicalViewerMode {
  try {
    if (rawMode === undefined && typeof localStorage !== 'undefined') {
      for (const key of LEGACY_MODE_STORAGE_KEYS) {
        const legacyVal = localStorage.getItem(key);
        if (legacyVal) break;
      }
    } else if (rawMode && typeof rawMode === 'object') {
      const candidate = (rawMode as Record<string, unknown>).mode;
      void candidate;
    }
  } catch {
    // Ignore storage or getter errors
  }
  return '2d-vton';
}

export const VTON_STYLE_PREF_STORAGE_KEY = 'ainventory_vton_style_pref_v1';

export const VTON_STYLE_PREF_EVENT = 'ainventory:vton-style-change';

export function normalizeVtonStyleMode(raw?: unknown): VtonStyleMode {
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  if (
    s === 'stylized_isometric' ||
    s === 'stylized-isometric' ||
    s === 'stylized' ||
    s === 'isometric' ||
    s === 'character'
  ) {
    return 'stylized_isometric';
  }
  return 'photorealistic';
}

export function getStoredVtonStylePreference(): VtonStyleMode | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(VTON_STYLE_PREF_STORAGE_KEY);
    if (!raw) return null;
    const trimmed = raw.trim().toLowerCase();
    if (trimmed === 'photorealistic') return 'photorealistic';
    if (trimmed === 'stylized_isometric') return 'stylized_isometric';
    return null;
  } catch {
    return null;
  }
}

export function setStoredVtonStylePreference(
  mode: VtonStyleMode | null | undefined
): VtonStyleMode | null {
  const normalized: VtonStyleMode | null =
    mode === 'photorealistic'
      ? 'photorealistic'
      : mode === 'stylized_isometric'
        ? 'stylized_isometric'
        : null;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      if (normalized) {
        window.localStorage.setItem(VTON_STYLE_PREF_STORAGE_KEY, normalized);
      } else {
        window.localStorage.removeItem(VTON_STYLE_PREF_STORAGE_KEY);
      }
    } catch {
      // ignore storage write error
    }
    try {
      window.dispatchEvent(
        new CustomEvent(VTON_STYLE_PREF_EVENT, { detail: { styleMode: normalized } })
      );
    } catch {
      // ignore CustomEvent dispatch errors
    }
  }
  return normalized;
}

/**
 * Resolves the active VTON render style:
 * - When no user face photo is registered (`!hasFacePhoto`), defaults to `'stylized_isometric'`
 *   (Character Simulation / 캐릭터 시뮬레이션).
 * - When a user face photo is registered (`hasFacePhoto`), honors `'stylized_isometric'` if explicitly
 *   chosen, otherwise uses `'photorealistic'` (Photorealistic Model / 실사 모델).
 */
export function resolveEffectiveVtonStyleMode(params: {
  preferredStyle?: VtonStyleMode | null;
  hasFacePhoto: boolean;
}): VtonStyleMode {
  if (!params.hasFacePhoto) {
    return 'stylized_isometric';
  }
  if (params.preferredStyle === 'stylized_isometric') {
    return 'stylized_isometric';
  }
  return 'photorealistic';
}

// oxlint-disable-next-line typescript/no-explicit-any
export function normalizeWeatherMoodKey(rawWeather?: any): WeatherMoodKey {
  if (!rawWeather) return 'studio_neutral';
  const effective = resolveEffectiveWeatherFromRaw(rawWeather);
  switch (effective) {
    case 'rain':
      return 'rainy';
    case 'snow':
      return 'snowy';
    case 'coldwave':
      return 'coldwave';
    case 'heatwave':
      return 'heatwave';
    case 'wind':
      return 'windy';
    case 'cloudy':
      return 'cloudy';
    case 'clear': {
      if (typeof rawWeather === 'string') {
        const s = rawWeather.toLowerCase();
        if (s.includes('warm') || s.includes('mild') || s.includes('포근')) return 'mild';
        if (s.includes('clear') || s.includes('sun') || s.includes('맑음')) return 'clear';
        return 'studio_neutral';
      }
      if (typeof rawWeather === 'object') {
        const cond = String(
          rawWeather.scenarioKey || rawWeather.condition || rawWeather.mood || ''
        ).toLowerCase();
        const maxT = Number(rawWeather.tempMax ?? rawWeather.temperatureMax ?? rawWeather.temp);
        if (
          cond.includes('warm') ||
          cond.includes('mild') ||
          cond.includes('포근') ||
          (Number.isFinite(maxT) && maxT >= 18 && maxT <= 25)
        ) {
          return 'mild';
        }
        return 'clear';
      }
      return 'studio_neutral';
    }
    default:
      return 'studio_neutral';
  }
}

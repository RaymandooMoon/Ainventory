import {
  fetchDirectOpenMeteoWeather,
  type DirectOpenMeteoOptions,
  type DirectOpenMeteoWeather,
} from '../../utils/liveWeatherClient.ts';
import type { SliceWeatherKind, SliceWeatherLevel } from './execAutonomousLife.ts';
import { formatLiveWeatherBadge, resolveSliceWeather } from './sliceWeatherMapping.ts';

const CITY_NAMES_EN: Record<string, string> = { seoul: 'Seoul', 'san-francisco': 'San Francisco' };

/** City name for the weather badge. An unknown city keeps the name its office pack gives. */
export function formatCityName(cityKey: string, cityNameKo: string, locale: 'ko' | 'en' = 'ko'): string {
  return locale === 'en' ? (CITY_NAMES_EN[cityKey] ?? cityNameKo) : cityNameKo;
}

export const LIVE_WEATHER_RETRY_MS = Object.freeze([15_000, 60_000]);

export function formatWeatherUnavailableBadge(cityName: string, locale: 'ko' | 'en' = 'ko'): string {
  return locale === 'en' ? `${cityName} weather unavailable` : `${cityName} 날씨 확인 안 됨`;
}

/** A browser timer is a number, a Node one an object. */
type WeatherTimer = ReturnType<typeof setTimeout> | number;

export interface LiveWeatherSyncOptions {
  readonly cityKey: string;
  readonly cityName: string;
  readonly lat: number;
  readonly lon: number;
  readonly locale?: 'ko' | 'en';
  readonly onBadge: (text: string) => void;
  readonly onWeather: (weather: SliceWeatherKind, level: SliceWeatherLevel | null) => void;
  readonly fetchWeather?: (options: DirectOpenMeteoOptions) => Promise<DirectOpenMeteoWeather | null>;
  readonly retryMs?: readonly number[];
  readonly setTimer?: (fn: () => void, ms: number) => WeatherTimer;
  readonly clearTimer?: (id: WeatherTimer) => void;
}

/** Syncs live city weather: cleared on a city change, badge says when it could not be read, bounded retries. */
export function startLiveWeatherSync(opts: LiveWeatherSyncOptions): () => void {
  const locale = opts.locale ?? 'ko';
  const fetchWeather = opts.fetchWeather ?? fetchDirectOpenMeteoWeather;
  const retryMs = opts.retryMs ?? LIVE_WEATHER_RETRY_MS;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((id) => clearTimeout(id));
  let active = true;
  let retryTimer: WeatherTimer | undefined;

  // The last city's weather goes first; a failed read later leaves a hand-picked sky alone.
  opts.onWeather('clear', 2);
  opts.onBadge(locale === 'en' ? `${opts.cityName} checking weather` : `${opts.cityName} 날씨 확인 중`);

  const load = async (attempt: number) => {
    let w: DirectOpenMeteoWeather | null = null;
    try {
      w = await fetchWeather({
        cityKey: opts.cityKey,
        cityName: opts.cityName,
        lat: opts.lat,
        lon: opts.lon,
        dayTarget: 'today',
      });
    } catch {
      w = null;
    }
    if (!active) return;
    if (!w) {
      opts.onBadge(formatWeatherUnavailableBadge(opts.cityName, locale));
      if (attempt < retryMs.length) {
        retryTimer = setTimer(() => {
          retryTimer = undefined;
          void load(attempt + 1);
        }, retryMs[attempt]);
      }
      return;
    }
    const resolved = resolveSliceWeather(w.currentWeatherCode ?? w.weatherCode, {
      precipitationMm: w.currentPrecipitation,
      snowfallCm: w.currentSnowfall,
      intervalSec: w.currentIntervalSec,
      visibilityM: w.visibilityM,
      air: w.airQuality ?? null,
    });
    const temp = Math.round(w.currentTemp ?? w.tempC);
    opts.onBadge(
      formatLiveWeatherBadge({
        cityName: opts.cityName,
        tempC: temp,
        condition: w.condition,
        weather: resolved.weather,
        level: resolved.level,
        air: w.airQuality ?? null,
        locale,
      })
    );
    opts.onWeather(resolved.weather, resolved.level);
  };

  void load(0);
  return () => {
    active = false;
    if (retryTimer !== undefined) clearTimer(retryTimer);
  };
}

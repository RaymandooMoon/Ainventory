import { useEffect, useState } from 'react';
import {
  LIVE_WEATHER_OBSERVATION_TTL_MS,
  SNOW_SEASON_ALWAYS_UNTIL_MS,
  resolveSnowLevel,
  selectFreshCurrentWeatherObservation,
  type CachedWeatherObservationRecord,
  type SnowLevel,
} from '../utils/snowSeason.ts';
import {
  SITE_WEATHER_SESSION_KEY,
  WEATHER_SURFACE_CACHE_KEY,
  subscribeWeatherSurface,
} from '../utils/weatherSurfaceTheme.ts';

const MAX_TIMEOUT_MS = 2_147_483_647;

function readCachedWeatherRecords(): CachedWeatherObservationRecord[] {
  if (typeof window === 'undefined') return [];
  const records: CachedWeatherObservationRecord[] = [];

  try {
    const raw = window.localStorage?.getItem(WEATHER_SURFACE_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { fetchedAt?: unknown; input?: unknown };
      records.push({ fetchedAt: parsed?.fetchedAt, data: parsed?.input });
    }
  } catch {
    // Ignore storage access errors.
  }

  try {
    const raw = window.sessionStorage?.getItem(SITE_WEATHER_SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { fetchedAt?: unknown; weather?: unknown };
      records.push({ fetchedAt: parsed?.fetchedAt, data: parsed?.weather });
    }
  } catch {
    // Ignore storage access errors.
  }

  return records;
}

function evaluateSnowState(nowMs: number = Date.now()): {
  readonly level: SnowLevel;
  readonly nextCheckAtMs: number | null;
} {
  // While the always-snow season holds, return level 3 without touching storage.
  if (Number.isFinite(nowMs) && nowMs < SNOW_SEASON_ALWAYS_UNTIL_MS) {
    return { level: 3, nextCheckAtMs: SNOW_SEASON_ALWAYS_UNTIL_MS };
  }
  const observation = selectFreshCurrentWeatherObservation(readCachedWeatherRecords(), nowMs);
  return {
    level: resolveSnowLevel({ nowMs, weatherCode: observation?.weatherCode ?? null }),
    nextCheckAtMs: observation ? observation.expiresAt : null,
  };
}

// Share the retry deadline across subscribers and remounts in this tab.
let nextAttemptAt = 0;

export function useSnowLevel(refreshWeather?: () => Promise<void>): SnowLevel {
  const [level, setLevel] = useState<SnowLevel>(() => evaluateSnowState().level);

  useEffect(() => {
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const clearTimer = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    };

    const scheduleRecheckAt = (targetMs: number | null) => {
      clearTimer();
      if (targetMs === null) return;
      const remaining = targetMs - Date.now();
      const delay = Math.min(Math.max(0, remaining) + 50, MAX_TIMEOUT_MS);
      timerId = setTimeout(() => {
        timerId = null;
        refresh();
      }, delay);
    };

    const refresh = () => {
      const now = Date.now();
      const next = evaluateSnowState(now);
      setLevel(next.level);
      if (next.nextCheckAtMs !== null || !refreshWeather || document.hidden) {
        scheduleRecheckAt(next.nextCheckAtMs);
        return;
      }
      if (now < nextAttemptAt) {
        scheduleRecheckAt(nextAttemptAt);
        return;
      }
      // Arm the retry before bootstrap can synchronously publish a cache update.
      nextAttemptAt = now + LIVE_WEATHER_OBSERVATION_TTL_MS;
      scheduleRecheckAt(nextAttemptAt);
      void refreshWeather().catch(() => {
        // Snow stays off until a fresh observation arrives.
      });
    };

    refresh();

    const unsubscribeWeather = subscribeWeatherSurface(() => {
      refresh();
    });

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        refresh();
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === WEATHER_SURFACE_CACHE_KEY || event.key === null) {
        refresh();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', onStorage);
    }

    return () => {
      unsubscribeWeather();
      clearTimer();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', onStorage);
      }
    };
  }, [refreshWeather]);

  return level;
}

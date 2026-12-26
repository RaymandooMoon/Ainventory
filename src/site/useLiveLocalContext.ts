import { useCallback, useEffect, useRef, useState } from 'react';
import { LIVE_WEATHER_OBSERVATION_TTL_MS } from '../utils/snowSeason.ts';
import { fetchDirectOpenMeteoWeather } from '../utils/liveWeatherClient.ts';
import {
  SITE_WEATHER_SESSION_KEY,
  enforceWeatherGlassEntitlement,
  setWeatherGlassScope,
  syncLiveWeatherSurface,
} from '../utils/weatherSurfaceTheme.ts';
import type { SiteLang } from './siteContent.ts';

export type LocalContextSource = 'idle' | 'loading' | 'city' | 'unavailable';

export interface LiveLocalContext {
  readonly status: LocalContextSource;
  readonly isLoading: boolean;
  readonly placeLabel: string;
  readonly weatherLabel: string;
  readonly temperatureC: number | null;
  readonly isRainy: boolean;
  readonly errorHint: string | null;
  readonly requestCityWeather: () => void;
}

interface SitePlaceResponse {
  readonly latitude?: number | null;
  readonly longitude?: number | null;
  readonly city?: string | null;
  readonly region?: string | null;
  readonly country?: string | null;
}

const SEOUL_DEFAULT = {
  cityKey: 'seoul',
  cityName: '서울 · 명동',
  lat: 37.5665,
  lon: 126.978,
} as const;

function describeWmoWeather(code: number, lang: SiteLang): { label: string; isRainy: boolean } {
  if (code === 0) {
    return { label: lang === 'ko' ? '맑음' : 'Clear', isRainy: false };
  }
  if (code >= 1 && code <= 3) {
    return { label: lang === 'ko' ? '구름 조금' : 'Partly Cloudy', isRainy: false };
  }
  if (code === 45 || code === 48) {
    return { label: lang === 'ko' ? '안개' : 'Foggy', isRainy: false };
  }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return { label: lang === 'ko' ? '비' : 'Rain', isRainy: true };
  }
  if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) {
    return { label: lang === 'ko' ? '눈' : 'Snow', isRainy: true };
  }
  if (code >= 95) {
    return { label: lang === 'ko' ? '뇌우 · 비' : 'Storm', isRainy: true };
  }
  return { label: lang === 'ko' ? '흐림' : 'Cloudy', isRainy: false };
}

async function fetchJsonWithTimeout<T>(
  url: string,
  signal: AbortSignal,
  timeoutMs = 5000
): Promise<T | null> {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  signal.addEventListener('abort', onParentAbort, { once: true });
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener('abort', onParentAbort);
  }
}

async function resolveSiteCoordsAndWeather(signal: AbortSignal) {
  const geo = await fetchJsonWithTimeout<SitePlaceResponse>(
    '/api/site/place',
    signal,
    3800
  );
  if (signal.aborted) return null;

  const lat =
    typeof geo?.latitude === 'number' &&
    Number.isFinite(geo.latitude) &&
    geo.latitude >= -90 &&
    geo.latitude <= 90
      ? geo.latitude
      : null;
  const lon =
    typeof geo?.longitude === 'number' &&
    Number.isFinite(geo.longitude) &&
    geo.longitude >= -180 &&
    geo.longitude <= 180
      ? geo.longitude
      : null;
  const hasGeo = lat !== null && lon !== null;

  const cityParts = [geo?.city, geo?.region].filter(
    (v, idx, arr): v is string =>
      typeof v === 'string' && Boolean(v.trim()) && arr.indexOf(v) === idx
  );
  const place = hasGeo
    ? cityParts.slice(0, 2).join(' · ') ||
      (typeof geo?.country === 'string' ? geo.country.trim() : '') ||
      SEOUL_DEFAULT.cityName
    : SEOUL_DEFAULT.cityName;

  const weather = await fetchDirectOpenMeteoWeather({
    cityKey: hasGeo ? 'gps' : SEOUL_DEFAULT.cityKey,
    cityName: place,
    lat: lat !== null && lon !== null ? lat : SEOUL_DEFAULT.lat,
    lon: lat !== null && lon !== null ? lon : SEOUL_DEFAULT.lon,
    dayTarget: 'today',
  });
  if (signal.aborted || !weather) return null;

  return { place, weather };
}

let siteWeatherBootPromise: Promise<void> | null = null;

/**
 * Automatically hydrates the brand showcase website with real-time weather & air quality
 * using same-origin `/api/site/place` (Cloudflare edge approximate city rounded to ~10 km,
 * no third-party IP lookup; fallback: Seoul real-time Open-Meteo).
 * Showcase visitors always experience live weather glass ON.
 */
export function bootstrapSiteLiveWeatherSurface(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  setWeatherGlassScope('site');
  enforceWeatherGlassEntitlement(null);

  try {
    const raw = window.sessionStorage?.getItem(SITE_WEATHER_SESSION_KEY);
    if (raw) {
      const cached = JSON.parse(raw) as { fetchedAt?: number; weather?: Record<string, unknown> };
      if (
        cached?.weather &&
        typeof cached.fetchedAt === 'number' &&
        Number.isFinite(cached.fetchedAt) &&
        cached.fetchedAt > 0 &&
        Date.now() - cached.fetchedAt < LIVE_WEATHER_OBSERVATION_TTL_MS
      ) {
        syncLiveWeatherSurface(cached.weather, { force: true, fetchedAt: cached.fetchedAt });
        return Promise.resolve();
      }
    }
  } catch {
    // Ignore storage read errors
  }

  if (siteWeatherBootPromise) return siteWeatherBootPromise;

  const controller = new AbortController();
  siteWeatherBootPromise = resolveSiteCoordsAndWeather(controller.signal)
    .then((result) => {
      if (!result?.weather) return;
      const fetchedAt = result.weather.fetchedAt ?? Date.now();
      try {
        window.sessionStorage?.setItem(
          SITE_WEATHER_SESSION_KEY,
          JSON.stringify({ fetchedAt, weather: result.weather })
        );
      } catch {
        // Ignore storage write errors
      }
      syncLiveWeatherSurface(result.weather, { force: true, fetchedAt });
    })
    .catch(() => {})
    .finally(() => {
      siteWeatherBootPromise = null;
    });

  return siteWeatherBootPromise;
}

interface InternalLiveState {
  readonly status: LocalContextSource;
  readonly rawPlace: string | null;
  readonly rawWeatherCode: number | null;
  readonly temperatureC: number | null;
  readonly isRainy: boolean;
}

const INITIAL_STATE: InternalLiveState = {
  status: 'idle',
  rawPlace: null,
  rawWeatherCode: null,
  temperatureC: null,
  isRainy: false,
};

/**
 * Privacy-first, zero-permission city weather & air-quality lookup.
 * - Never invokes navigator.geolocation or sends visitor IPs to a third-party geo service.
 * - Queries same-origin `/api/site/place` (coarse Cloudflare city rounded to ~10 km, fallback: Seoul)
 *   + Open-Meteo current weather & air quality and syncs global weather glass.
 */
export function useLiveLocalContext(lang: SiteLang): LiveLocalContext {
  const [state, setState] = useState<InternalLiveState>(INITIAL_STATE);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const requestCityWeather = useCallback(() => {
    if (typeof window === 'undefined' || typeof fetch !== 'function') {
      setState({
        status: 'unavailable',
        rawPlace: null,
        rawWeatherCode: null,
        temperatureC: null,
        isRainy: false,
      });
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setState((prev) => ({
      ...prev,
      status: 'loading',
    }));

    void (async () => {
      const result = await resolveSiteCoordsAndWeather(controller.signal);
      if (controller.signal.aborted) return;

      if (!result?.weather) {
        setState({
          status: 'unavailable',
          rawPlace: null,
          rawWeatherCode: null,
          temperatureC: null,
          isRainy: false,
        });
        return;
      }

      const fetchedAt = result.weather.fetchedAt ?? Date.now();
      syncLiveWeatherSurface(result.weather, { force: true, fetchedAt });
      try {
        window.sessionStorage?.setItem(
          SITE_WEATHER_SESSION_KEY,
          JSON.stringify({ fetchedAt, weather: result.weather })
        );
      } catch {
        // Ignore storage write errors
      }

      setState({
        status: 'city',
        rawPlace: result.place,
        rawWeatherCode: result.weather.weatherCode,
        temperatureC: result.weather.tempC,
        isRainy: result.weather.isRainy,
      });
    })();
  }, []);

  const placeLabel =
    state.rawPlace ??
    (state.status === 'loading'
      ? lang === 'ko'
        ? '도시 확인 중…'
        : 'Checking city…'
      : lang === 'ko'
        ? '서울 · 명동'
        : 'Seoul · Myeongdong');

  const weatherLabel = (() => {
    if (state.temperatureC !== null && state.rawWeatherCode !== null) {
      const desc = describeWmoWeather(state.rawWeatherCode, lang);
      return `${state.temperatureC}°C · ${desc.label}`;
    }
    if (state.temperatureC !== null) {
      return `${state.temperatureC}°C`;
    }
    if (state.status === 'loading') {
      return lang === 'ko' ? '날씨 조회 중…' : 'Checking weather…';
    }
    return lang === 'ko' ? '실시간 날씨 조회 가능' : 'Opt-in live weather';
  })();

  const errorHint =
    state.status === 'unavailable'
      ? lang === 'ko'
        ? '날씨 서버 연결이 제한되어 기본 서울 프리뷰를 표시합니다.'
        : 'Live weather unavailable — showing Seoul preview.'
      : null;

  return {
    status: state.status,
    isLoading: state.status === 'loading',
    placeLabel,
    weatherLabel,
    temperatureC: state.temperatureC,
    isRainy: state.isRainy,
    errorHint,
    requestCityWeather,
  };
}

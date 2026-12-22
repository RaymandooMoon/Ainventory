export type SnowLevel = 0 | 1 | 2 | 3;

export interface ResolveSnowLevelInput {
  readonly nowMs?: number;
  readonly weatherCode?: number | null;
}

export interface SnowIntroStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

// Always level 3 through 2027-01-01 23:59:59 KST (owner decision 2026-12-23).
export const SNOW_SEASON_ALWAYS_UNTIL_MS = Date.parse('2027-01-02T00:00:00+09:00');
export const SNOW_INTRO_DAY_STORAGE_KEY = 'invtry_snow_intro_day';
export const LIVE_WEATHER_OBSERVATION_TTL_MS = 15 * 60 * 1000;

export interface CachedWeatherObservationRecord {
  readonly fetchedAt?: unknown;
  readonly data?: unknown;
}

export interface FreshCurrentWeatherObservation {
  readonly weatherCode: number;
  readonly fetchedAt: number;
  readonly expiresAt: number;
}

function toFiniteWeatherCode(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isCurrentObservationRecord(record: Record<string, unknown>): boolean {
  if (
    record.isSimulated === true ||
    record.fallbackUsed === true ||
    record.weatherUnavailable === true
  ) {
    return false;
  }
  if (typeof record.scenarioKey === 'string') {
    const scenario = record.scenarioKey.trim().toLowerCase();
    if (scenario !== '' && scenario !== 'live') return false;
  }
  if (typeof record.dayTarget === 'string' && record.dayTarget.trim().toLowerCase() !== 'today') {
    return false;
  }
  // Only records carrying live current-conditions fields represent current observations.
  return (
    toFiniteWeatherCode(record.currentWeatherCode) !== null ||
    toFiniteWeatherCode(record.currentTemp) !== null ||
    toFiniteWeatherCode(record.currentWindSpeed) !== null ||
    toFiniteWeatherCode(record.currentPrecipitation) !== null ||
    toFiniteWeatherCode(record.currentSnowfall) !== null ||
    toFiniteWeatherCode(record.currentIntervalSec) !== null
  );
}

/**
 * Picks the freshest non-stale current weather observation from cached storage records.
 * Rejects undated, expired, simulated, and daily-forecast-only records.
 */
export function selectFreshCurrentWeatherObservation(
  records: ReadonlyArray<CachedWeatherObservationRecord | null | undefined>,
  nowMs: number = Date.now(),
  ttlMs: number = LIVE_WEATHER_OBSERVATION_TTL_MS
): FreshCurrentWeatherObservation | null {
  if (!Number.isFinite(nowMs) || !Number.isFinite(ttlMs) || ttlMs <= 0) return null;

  let best: FreshCurrentWeatherObservation | null = null;

  for (let i = 0; i < records.length; i += 1) {
    const entry = records[i];
    if (
      !entry ||
      typeof entry.fetchedAt !== 'number' ||
      !Number.isFinite(entry.fetchedAt) ||
      entry.fetchedAt <= 0
    ) {
      continue;
    }
    if (nowMs - entry.fetchedAt > ttlMs) continue;

    const raw = entry.data;
    if (!raw || typeof raw !== 'object') continue;
    const record = raw as Record<string, unknown>;
    if (!isCurrentObservationRecord(record)) continue;

    const weatherCode =
      toFiniteWeatherCode(record.currentWeatherCode) ?? toFiniteWeatherCode(record.weatherCode);
    if (weatherCode === null) continue;

    if (!best || entry.fetchedAt > best.fetchedAt) {
      best = {
        weatherCode,
        fetchedAt: entry.fetchedAt,
        expiresAt: entry.fetchedAt + ttlMs,
      };
    }
  }

  return best;
}

export function snowLevelFromWmo(code: number | null | undefined): SnowLevel {
  if (typeof code !== 'number' || !Number.isFinite(code)) return 0;
  switch (code) {
    case 71:
    case 77:
    case 85:
      return 1;
    case 73:
      return 2;
    case 75:
    case 86:
      return 3;
    default:
      return 0;
  }
}

export function resolveSnowLevel({
  nowMs = Date.now(),
  weatherCode,
}: ResolveSnowLevelInput = {}): SnowLevel {
  if (Number.isFinite(nowMs) && nowMs < SNOW_SEASON_ALWAYS_UNTIL_MS) {
    return 3;
  }
  return snowLevelFromWmo(weatherCode);
}

function localCalendarDayKey(nowMs: number): string {
  const date = new Date(nowMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function shouldPlaySnowIntro(
  storage: Pick<SnowIntroStorage, 'getItem'> | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!storage || !Number.isFinite(nowMs)) return false;
  try {
    return storage.getItem(SNOW_INTRO_DAY_STORAGE_KEY) !== localCalendarDayKey(nowMs);
  } catch {
    return false;
  }
}

export function markSnowIntroPlayed(
  storage: Pick<SnowIntroStorage, 'setItem'> | null | undefined,
  nowMs: number = Date.now()
): void {
  if (!storage || !Number.isFinite(nowMs)) return;
  try {
    storage.setItem(SNOW_INTRO_DAY_STORAGE_KEY, localCalendarDayKey(nowMs));
  } catch {
    // Ignore storage write errors.
  }
}

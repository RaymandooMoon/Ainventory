/** Kept free of other imports so services can use it without loading the studio screens. */
export interface StudioKnownTemps {
  readonly current: number | null;
  readonly avg: number | null;
  readonly min: number | null;
  readonly max: number | null;
}

interface StudioTempSource {
  readonly reading?: string;
  readonly currentTemp?: unknown;
  readonly avgTemp?: unknown;
  readonly tempMin?: unknown;
  readonly tempMax?: unknown;
}

function toFiniteRoundedTemp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;
}

export function getKnownStudioTemps(
  weather: StudioTempSource | null | undefined
): StudioKnownTemps {
  if (!weather || (weather.reading !== 'live' && weather.reading !== 'scenario')) {
    return { current: null, avg: null, min: null, max: null };
  }
  return {
    current: toFiniteRoundedTemp(weather.currentTemp),
    avg: toFiniteRoundedTemp(weather.avgTemp),
    min: toFiniteRoundedTemp(weather.tempMin),
    max: toFiniteRoundedTemp(weather.tempMax),
  };
}

/** The middle of the day's low and high. The server's avgTemp is a feels-like figure, so it is never used here. */
export function getDayMeanTemp(weather: StudioTempSource | null | undefined): number | null {
  const { min, max } = getKnownStudioTemps(weather);
  return min !== null && max !== null ? Math.round((min + max) / 2) : null;
}

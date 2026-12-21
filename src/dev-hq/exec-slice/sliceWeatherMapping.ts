import type { SliceWeatherKind } from './execAutonomousLife.ts';
import { type AirParticleReading, classifyAirParticles } from '../../utils/airParticleKind.ts';

/**
 * Weather shown through the window. Precipitation and fog come first (you see the rain, not the
 * dust); otherwise 황사 only for mineral dust and 미세먼지 for ordinary bad air.
 * `air` may be the full Open-Meteo reading or, for older callers, just its grade.
 */
export function mapOpenMeteoToSliceWeather(code: number, air?: AirParticleReading | string | null): SliceWeatherKind {
  if (code >= 95) return 'thunderstorm';
  // WMO codes: 71-77 snow, 85-86 snow showers; 51-67 drizzle/rain, 80-82 rain showers.
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if (code >= 45 && code <= 48) return 'fog';
  const reading: AirParticleReading | null =
    typeof air === 'string' ? { grade: air } : air ?? null;
  const kind = classifyAirParticles(reading);
  if (kind === 'yellow_dust') return 'yellow_dust';
  if (kind === 'fine_dust') return 'haze';
  return 'clear';
}

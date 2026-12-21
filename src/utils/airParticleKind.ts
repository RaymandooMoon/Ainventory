/**
 * Tells 황사 (yellow dust: coarse mineral dust blown in from deserts) apart from ordinary
 * 미세먼지 (fine-particle pollution), from the same Open-Meteo air-quality reading.
 *
 * Before 2026-12-22 any "bad" air-quality grade was shown as 황사, so an ordinary fine-dust day
 * (e.g. PM10 91) read as yellow dust. 황사 is mineral dust: Open-Meteo's `dust` value is high, or
 * PM10 is very high while PM2.5 is only a small part of it (coarse particles).
 */
export type AirParticleKind = 'yellow_dust' | 'fine_dust' | null;

export interface AirParticleReading {
  readonly pm10?: number | null;
  readonly pm25?: number | null;
  readonly dust?: number | null;
  readonly grade?: string | null;
}

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

/** Mineral dust in the air (μg/m³) from which the reading counts as 황사. */
export const YELLOW_DUST_MINERAL_UG_M3 = 80;
/** Only when no dust value is available: PM10 from which a coarse (low PM2.5 share) reading counts as 황사. */
export const YELLOW_DUST_COARSE_PM10 = 151;
/** PM2.5 / PM10 at or below which the particles are mostly coarse (mineral) rather than fine. */
export const YELLOW_DUST_COARSE_RATIO = 0.35;

export function isMineralDustReading(aq: AirParticleReading | null | undefined): boolean {
  if (!aq) return false;
  const dust = num(aq.dust);
  // A modelled dust value decides on its own; a low one is never overridden by the PM ratio.
  if (dust !== undefined) return dust >= YELLOW_DUST_MINERAL_UG_M3;
  const pm10 = num(aq.pm10);
  const pm25 = num(aq.pm25);
  if (pm10 !== undefined && pm10 >= YELLOW_DUST_COARSE_PM10 && pm25 !== undefined && pm10 > 0) {
    return pm25 / pm10 <= YELLOW_DUST_COARSE_RATIO;
  }
  return false;
}

/** 'yellow_dust' (황사), 'fine_dust' (미세먼지 나쁨 이상) or null (air is fine). */
export function classifyAirParticles(aq: AirParticleReading | null | undefined): AirParticleKind {
  if (!aq) return null;
  if (isMineralDustReading(aq)) return 'yellow_dust';
  const pm10 = num(aq.pm10);
  const pm25 = num(aq.pm25);
  const grade = String(aq.grade || '');
  if (grade === 'bad' || grade === 'very_bad' || (pm10 !== undefined && pm10 >= 81) || (pm25 !== undefined && pm25 >= 36)) {
    return 'fine_dust';
  }
  return null;
}

/** Short Korean / English label for the air reading, or null when the air is fine. */
export function airParticleLabel(kind: AirParticleKind, lang: string = 'ko'): string | null {
  const isEn = String(lang || '').toLowerCase().startsWith('en');
  if (kind === 'yellow_dust') return isEn ? 'Yellow dust' : '황사';
  if (kind === 'fine_dust') return isEn ? 'Fine dust' : '미세먼지';
  return null;
}

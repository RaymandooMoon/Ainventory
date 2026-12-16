import { Cloud, CloudRain, CloudSun, Snowflake, Sun } from 'lucide-react';
import {
  localizeCalendarNote,
  localizeOutfitTitle,
  tx,
} from '../../utils/i18n.ts';

/** Live weather snapshot fields the calendar reads (shape varies by provider). */
export interface CalendarWeatherInput {
  condition?: unknown;
  label?: unknown;
  weather_summary?: unknown;
  summary?: unknown;
  tempCurrent?: unknown;
  temp_c?: unknown;
  tempAvg?: unknown;
  feelsLikeTemp?: unknown;
  tempMax?: unknown;
  tempMin?: unknown;
}

/** A calendar wear-log entry; `T` is the garment record type. */
export interface CalendarEntryLike<T = unknown> {
  weather_summary?: unknown;
  note?: unknown;
  temp_c?: unknown;
  outfit_id?: unknown;
  item_ids?: unknown;
  items?: readonly (T | null | undefined)[] | null;
}

export interface CalendarOutfitLike {
  id?: unknown;
  item_ids?: unknown;
  title?: unknown;
}

const WEATHER_KO_TO_EN: Record<string, string> = {
  맑음: 'Clear',
  쾌청: 'Sunny',
  '구름 조금': 'Partly Cloudy',
  '구름 많음': 'Mostly Cloudy',
  흐림: 'Cloudy',
  비: 'Rain',
  소나기: 'Showers',
  눈: 'Snow',
  선선함: 'Crisp',
  쌀쌀함: 'Chilly',
  포근함: 'Mild',
};

export function inferWeatherKey(rawSummary: unknown): string {
  const s = String(rawSummary || '').trim().toLowerCase();
  if (!s) return '';
  if (/비|소나기|rain|shower|drizzle/.test(s)) return 'rain';
  if (/눈|snow|sleet/.test(s)) return 'snow';
  if (/구름\s*조금|구름조금|partly/.test(s)) return 'partly';
  if (/흐림|구름|안개|cloud|overcast|fog/.test(s)) return 'cloudy';
  if (/맑음|쾌청|clear|sun/.test(s)) return 'clear';
  return '';
}

export function resolveDefaultWeatherFields(liveWeather: CalendarWeatherInput | null | undefined) {
  if (!liveWeather || typeof liveWeather !== 'object') {
    return { weatherKey: 'clear', tempInput: '' };
  }
  const inferred = inferWeatherKey(
    liveWeather.condition || liveWeather.label || liveWeather.weather_summary || liveWeather.summary
  );
  const weatherKey = inferred || 'clear';
  let rawTemp: unknown =
    liveWeather.tempCurrent ??
    liveWeather.temp_c ??
    liveWeather.tempAvg ??
    liveWeather.feelsLikeTemp;
  if (rawTemp === undefined || rawTemp === null || rawTemp === '') {
    const tMax = Number(liveWeather.tempMax);
    const tMin = Number(liveWeather.tempMin);
    if (Number.isFinite(tMax) && Number.isFinite(tMin)) {
      rawTemp = (tMax + tMin) / 2;
    } else if (Number.isFinite(tMax)) {
      rawTemp = tMax;
    }
  }
  const tempInput =
    rawTemp !== undefined && rawTemp !== null && rawTemp !== '' && Number.isFinite(Number(rawTemp))
      ? String(Math.round(Number(rawTemp)))
      : '';
  return { weatherKey, tempInput };
}

export function parseIsoDateLocal(dateStr: unknown): Date {
  const match = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function formatIsoDateLocal(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftIsoDate(dateStr: unknown, deltaDays: number): string {
  const dt = parseIsoDateLocal(dateStr);
  dt.setDate(dt.getDate() + deltaDays);
  return formatIsoDateLocal(dt);
}

export function shiftIsoMonth(dateStr: unknown, deltaMonths: number): string {
  const dt = parseIsoDateLocal(dateStr);
  const targetDay = dt.getDate();
  const shifted = new Date(dt.getFullYear(), dt.getMonth() + deltaMonths, 1);
  const maxDay = new Date(shifted.getFullYear(), shifted.getMonth() + 1, 0).getDate();
  shifted.setDate(Math.min(targetDay, maxDay));
  return formatIsoDateLocal(shifted);
}

export function localizeWeatherText(rawSummary: unknown, lang = 'ko'): string {
  const raw = String(rawSummary || '').trim();
  if (!raw) return '';
  if (lang !== 'en') return raw;
  if (Object.hasOwn(WEATHER_KO_TO_EN, raw)) {
    return WEATHER_KO_TO_EN[raw];
  }
  return localizeCalendarNote(raw, 'en');
}

export function resolveWeatherVisual(entry: CalendarEntryLike | null | undefined, lang = 'ko') {
  const rawSummary = String(entry?.weather_summary || '').trim();
  const rawNote = String(entry?.note || '').trim();
  const combined = `${rawSummary} ${rawNote}`.toLowerCase();

  let tempLabel = '';
  if (entry?.temp_c !== null && entry?.temp_c !== undefined && entry?.temp_c !== '') {
    const num = Number(entry.temp_c);
    if (Number.isFinite(num)) {
      tempLabel = `${Math.round(num)}°`;
    }
  }
  if (!tempLabel) {
    const rangeMatch = rawNote.match(/\((-?\d+°\/-?\d+°)\)/);
    if (rangeMatch) {
      tempLabel = rangeMatch[1];
    } else {
      const singleMatch = `${rawSummary} ${rawNote}`.match(/(-?\d+)\s*°C?/i);
      if (singleMatch) {
        tempLabel = `${singleMatch[1]}°`;
      }
    }
  }

  let IconComp = Sun;
  if (/비|소나기|우천|rain|shower|drizzle/.test(combined)) {
    IconComp = CloudRain;
  } else if (/눈|설경|snow|sleet/.test(combined)) {
    IconComp = Snowflake;
  } else if (/구름\s*조금|구름조금|partly/.test(combined)) {
    IconComp = CloudSun;
  } else if (/흐림|구름|안개|cloud|overcast|fog/.test(combined)) {
    IconComp = Cloud;
  }

  const condLabel = localizeWeatherText(rawSummary, lang);
  if (!tempLabel && !condLabel) return null;

  return {
    IconComp,
    tempLabel,
    condLabel,
  };
}

export function resolveEntryItems<T>(
  entry: CalendarEntryLike<T> | null | undefined,
  outfits: readonly CalendarOutfitLike[],
  garmentMap: ReadonlyMap<number, T>
): T[] {
  if (!entry) return [];
  const matchedOutfit = outfits.find((o) => Number(o.id) === Number(entry.outfit_id));
  const rawIds: unknown[] =
    Array.isArray(entry.item_ids) && entry.item_ids.length > 0
      ? entry.item_ids
      : Array.isArray(matchedOutfit?.item_ids)
        ? matchedOutfit.item_ids
        : [];

  const fromMap = rawIds
    .map((id) => garmentMap.get(Number(id)))
    .filter((item): item is T => Boolean(item));
  if (fromMap.length > 0) return fromMap;

  if (Array.isArray(entry.items) && entry.items.length > 0) {
    return entry.items.filter((item): item is T => Boolean(item));
  }
  return [];
}

export function resolveEntryTitle(
  entry: CalendarEntryLike | null | undefined,
  outfits: readonly CalendarOutfitLike[],
  lang = 'ko'
): string {
  if (!entry) return '';
  const matchedOutfit = outfits.find((o) => Number(o.id) === Number(entry.outfit_id));
  return (
    localizeOutfitTitle(matchedOutfit?.title as string | null | undefined, lang) ||
    localizeCalendarNote(entry.note as string | null | undefined, lang) ||
    tx(lang, '데일리 룩', 'Daily Look')
  );
}

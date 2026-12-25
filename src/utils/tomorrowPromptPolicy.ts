export type WeatherDayTarget = 'today' | 'tomorrow';

export type TimeOfDayPhase = 'sunrise' | 'day' | 'sunset' | 'night';

export const OUTFIT_GENERATED_DATE_STORAGE_KEY = 'ainventory_outfit_generated_date_v1';
export const TOMORROW_PROMPT_COUNT_STORAGE_KEY = 'ainventory_tomorrow_prompt_count_v1';
export const MAX_TOMORROW_OUTFIT_PROMPTS = 3;

const KO_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function getLocalDateKey(date: Date = new Date()): string {
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const year = safeDate.getFullYear();
  const month = String(safeDate.getMonth() + 1).padStart(2, '0');
  const day = String(safeDate.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function resolveTimeOfDayPhase(
  date: Date = new Date(),
  hourOverride?: number | null
): TimeOfDayPhase {
  let fractionalHour: number;
  if (typeof hourOverride === 'number' && Number.isFinite(hourOverride)) {
    fractionalHour = ((hourOverride % 24) + 24) % 24;
  } else {
    const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
    fractionalHour = safeDate.getHours() + safeDate.getMinutes() / 60;
  }

  if (fractionalHour >= 5.5 && fractionalHour < 7.5) {
    return 'sunrise';
  }
  if (fractionalHour >= 7.5 && fractionalHour < 17.0) {
    return 'day';
  }
  if (fractionalHour >= 17.0 && fractionalHour < 19.5) {
    return 'sunset';
  }
  return 'night';
}

export function readExplicitClientTodOverride(): TimeOfDayPhase | null {
  if (typeof window !== 'undefined') {
    const validPhases: ReadonlySet<string> = new Set(['sunrise', 'day', 'sunset', 'night']);
    try {
      const search = new URLSearchParams(window.location.search);
      const param = String(search.get('tod') || '').trim().toLowerCase();
      if (validPhases.has(param)) {
        return param as TimeOfDayPhase;
      }
    } catch {
      // ignore URL parse error
    }
    const winOverride = String(
      (window as unknown as { __AINVENTORY_TOD_OVERRIDE__?: string }).__AINVENTORY_TOD_OVERRIDE__ ||
        ''
    )
      .trim()
      .toLowerCase();
    if (validPhases.has(winOverride)) {
      return winOverride as TimeOfDayPhase;
    }
  }
  return null;
}

export function resolveEffectiveClientTimeOfDay(date: Date = new Date()): TimeOfDayPhase {
  return readExplicitClientTodOverride() ?? resolveTimeOfDayPhase(date);
}

interface ZonedDateParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

function readZonedDateParts(date: Date, timeZone?: string | null): ZonedDateParts | null {
  const trimmed = typeof timeZone === 'string' ? timeZone.trim() : '';
  if (!trimmed) return null;
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: trimmed,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts: Record<string, string> = {};
    for (const part of formatter.formatToParts(date)) {
      parts[part.type] = part.value;
    }
    if (!parts.year || !parts.month || !parts.day || !parts.hour || !parts.minute) return null;
    const year = Number(parts.year);
    const month = Number(parts.month);
    const day = Number(parts.day);
    const rawHour = Number(parts.hour);
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = Number(parts.minute);
    if (
      !Number.isInteger(year) ||
      !Number.isInteger(month) ||
      !Number.isInteger(day) ||
      !Number.isInteger(hour) ||
      !Number.isInteger(minute)
    ) {
      return null;
    }
    return { year, month, day, hour, minute };
  } catch {
    return null;
  }
}

export function formatWeatherCapsuleDateTime(
  dateInput: Date | number = new Date(),
  dayTarget: WeatherDayTarget = 'today',
  lang: 'ko' | 'en' = 'ko',
  timeZone?: string | null
): string {
  const baseDate =
    typeof dateInput === 'number'
      ? new Date(dateInput)
      : Number.isNaN(dateInput.getTime())
        ? new Date()
        : new Date(dateInput.getTime());

  const zoned = readZonedDateParts(baseDate, timeZone);
  let month: number;
  let day: number;
  let weekdayIdx: number;
  let hh: string;
  let mm: string;

  if (zoned) {
    const dayOffset = dayTarget === 'tomorrow' ? 1 : 0;
    const targetUtc = new Date(Date.UTC(zoned.year, zoned.month - 1, zoned.day + dayOffset));
    month = targetUtc.getUTCMonth() + 1;
    day = targetUtc.getUTCDate();
    weekdayIdx = targetUtc.getUTCDay();
    hh = String(zoned.hour).padStart(2, '0');
    mm = String(zoned.minute).padStart(2, '0');
  } else {
    hh = String(baseDate.getHours()).padStart(2, '0');
    mm = String(baseDate.getMinutes()).padStart(2, '0');
    const targetDate = new Date(baseDate.getTime());
    if (dayTarget === 'tomorrow') {
      targetDate.setDate(targetDate.getDate() + 1);
    }
    month = targetDate.getMonth() + 1;
    day = targetDate.getDate();
    weekdayIdx = targetDate.getDay();
  }

  // The clock belongs to today, so tomorrow's label carries the date alone.
  const timeText = dayTarget === 'tomorrow' ? '' : ` ${hh}:${mm}`;

  if (lang === 'en') {
    const weekday = EN_WEEKDAYS[weekdayIdx] || 'Mon';
    const prefix = dayTarget === 'tomorrow' ? 'Tmrw ' : '';
    return `${prefix}${month}/${day}(${weekday})${timeText}`;
  }

  const weekday = KO_WEEKDAYS[weekdayIdx] || '월';
  const prefix = dayTarget === 'tomorrow' ? '내일 ' : '오늘 ';
  return `${prefix}${month}.${day}(${weekday})${timeText}`;
}

export interface TomorrowOutfitPromptCheckInput {
  hour: number;
  todayDateStr: string;
  lastGeneratedDateStr: string | null | undefined;
  shownCount: number;
  dayTarget: WeatherDayTarget;
}

export function shouldShowTomorrowOutfitPrompt(input: TomorrowOutfitPromptCheckInput): boolean {
  if (input.dayTarget !== 'today') return false;
  if (!Number.isFinite(input.hour) || input.hour < 20) return false;
  if (!input.todayDateStr || !input.lastGeneratedDateStr) return false;
  if (input.lastGeneratedDateStr !== input.todayDateStr) return false;
  if (!Number.isFinite(input.shownCount) || input.shownCount >= MAX_TOMORROW_OUTFIT_PROMPTS) {
    return false;
  }
  return true;
}

export function readTodayOutfitGeneratedDate(): string | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(OUTFIT_GENERATED_DATE_STORAGE_KEY);
    return raw && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim()) ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function markTodayOutfitGenerated(date: Date = new Date()): string {
  const key = getLocalDateKey(date);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(OUTFIT_GENERATED_DATE_STORAGE_KEY, key);
    } catch {
      // ignore storage quota errors
    }
  }
  return key;
}

export function readTomorrowPromptShownCount(): number {
  if (typeof window === 'undefined' || !window.localStorage) return 0;
  try {
    const raw = window.localStorage.getItem(TOMORROW_PROMPT_COUNT_STORAGE_KEY);
    const parsed = Number.parseInt(String(raw ?? '0'), 10);
    return Number.isFinite(parsed) && parsed > 0
      ? Math.min(MAX_TOMORROW_OUTFIT_PROMPTS, parsed)
      : 0;
  } catch {
    return 0;
  }
}

export function incrementTomorrowPromptShownCount(): number {
  const next = Math.min(MAX_TOMORROW_OUTFIT_PROMPTS, readTomorrowPromptShownCount() + 1);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(TOMORROW_PROMPT_COUNT_STORAGE_KEY, String(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

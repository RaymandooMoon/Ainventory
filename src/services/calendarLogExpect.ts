import type { DemoCalendarLogExpect } from './demoCalendarStore.ts';

export type StoredCalendarLogLike = {
  worn_date?: string | null;
  status?: string | null;
  item_ids?: readonly (number | string)[] | null;
  outfit_id?: number | string | null;
  hidden_item_count?: number | string | null;
  change_mark?: string | null;
  note?: string | null;
  weather_summary?: string | null;
  temp_c?: number | string | null;
};

export function buildExpectedFromStoredLog(
  stored: StoredCalendarLogLike
): DemoCalendarLogExpect {
  const hiddenCount = Number(stored.hidden_item_count);
  return {
    worn_date: String(stored.worn_date ?? ''),
    status: String(stored.status ?? 'worn'),
    item_ids: Array.isArray(stored.item_ids) ? stored.item_ids.map(Number) : [],
    outfit_id:
      stored.outfit_id === null ||
      stored.outfit_id === undefined ||
      stored.outfit_id === ''
        ? null
        : Number(stored.outfit_id),
    hidden_item_count:
      Number.isSafeInteger(hiddenCount) && hiddenCount > 0 ? hiddenCount : 0,
    change_mark: String(stored.change_mark ?? ''),
    note: String(stored.note ?? ''),
    weather_summary: String(stored.weather_summary ?? ''),
    temp_c:
      stored.temp_c === null || stored.temp_c === undefined || stored.temp_c === ''
        ? null
        : Number(stored.temp_c),
  };
}

/**
 * Shapes shared by the calendar view, its lookbook grid and its slide-over drawer.
 */
import type { LooseGarment, LooseRecord } from '../../types/records.ts';

/** A wear-log row from `/calendar` (worn_date, outfit_id, item_ids, status, note...). */
export type CalendarLogEntry = LooseRecord;

/** A saved outfit row from `/outfits` (id, title, item_ids...). */
export type CalendarOutfit = LooseRecord;

export type CalendarEntryStatus = 'planned' | 'worn';

/** What the drawer hands back when the user saves a day. */
export interface CalendarSaveEntryInput {
  existingEntry: CalendarLogEntry | null;
  worn_date: string;
  outfit_id: number | null;
  item_ids: number[];
  status: CalendarEntryStatus;
  weather_summary: string;
  temp_c: number | null;
  note: string;
}

export interface CalendarDrawerSharedProps {
  onClose?: () => void;
  selectedDate: string;
  initialEntryId?: number | null;
  onChangeDate?: (dateStr: string) => void;
  todayStr: string;
  outfits?: CalendarOutfit[];
  garments?: LooseGarment[];
  garmentMap: ReadonlyMap<number, LooseGarment>;
  liveWeather?: LooseRecord | null;
  lang?: string;
  saving?: boolean;
  onSaveEntry?: (input: CalendarSaveEntryInput) => void | Promise<void>;
  onDeleteEntry?: (logId: number) => void | Promise<void>;
}

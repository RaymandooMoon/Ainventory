/**
 * Wear-calendar entries for the shared site demo account, kept only in this browser.
 *
 * Everyone who taps "try without signing in" on the homepage lands in the same server account,
 * so its calendar must never be written on the server: one visitor's entries would show up for
 * the next. The server keeps refusing calendar writes for that account (no `calendar:write`);
 * the calendar screen reads and writes this local list instead.
 */

export type DemoCalendarLog = {
  id: number;
  closet_owner: string;
  worn_date: string;
  outfit_id: number | null;
  status: string;
  item_ids: number[];
  weather_summary: string;
  temp_c: number | null;
  note: string;
};

export const DEMO_CALENDAR_STORAGE_KEY = 'ainventory_demo_calendar_v1';
const MAX_ENTRIES = 200;

function readAll(): DemoCalendarLog[] {
  try {
    const raw = globalThis.localStorage?.getItem(DEMO_CALENDAR_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as DemoCalendarLog[]) : [];
  } catch {
    return [];
  }
}

function writeAll(rows: DemoCalendarLog[]): void {
  try {
    globalThis.localStorage?.setItem(
      DEMO_CALENDAR_STORAGE_KEY,
      JSON.stringify(rows.slice(0, MAX_ENTRIES))
    );
  } catch {
    // Storage full or blocked: the entry simply is not kept.
  }
}

export function listDemoCalendarLogs(closet: string): DemoCalendarLog[] {
  return readAll()
    .filter((row) => row.closet_owner === closet)
    .sort((a, b) => String(b.worn_date).localeCompare(String(a.worn_date)));
}

export function saveDemoCalendarLog(
  input: Omit<DemoCalendarLog, 'id'> & { id?: number | null }
): DemoCalendarLog {
  const rows = readAll();
  const existingIndex =
    input.id != null ? rows.findIndex((row) => Number(row.id) === Number(input.id)) : -1;
  const id =
    existingIndex >= 0
      ? Number(rows[existingIndex].id)
      : Math.min(0, ...rows.map((row) => Number(row.id) || 0)) - 1;
  const row: DemoCalendarLog = {
    id,
    closet_owner: String(input.closet_owner || 'sample'),
    worn_date: String(input.worn_date || '').slice(0, 10),
    outfit_id: input.outfit_id != null && Number(input.outfit_id) > 0 ? Number(input.outfit_id) : null,
    status: String(input.status || 'worn'),
    item_ids: Array.isArray(input.item_ids) ? input.item_ids.map(Number).filter((n) => n > 0) : [],
    weather_summary: String(input.weather_summary || ''),
    temp_c: input.temp_c == null || input.temp_c === ('' as unknown) ? null : Number(input.temp_c),
    note: String(input.note || ''),
  };
  if (existingIndex >= 0) rows[existingIndex] = row;
  else rows.unshift(row);
  writeAll(rows);
  return row;
}

export function deleteDemoCalendarLog(id: number): void {
  writeAll(readAll().filter((row) => Number(row.id) !== Number(id)));
}

// 샘플 계정에서는 브라우저에 저장된 캘린더 기록까지 반영해 캘린더 화면과 건수를 맞춥니다.
export function countEffectiveCalendarLogs({
  isSiteDemo,
  closetOwner,
  serverLogCount,
}: {
  isSiteDemo: boolean;
  closetOwner: string;
  serverLogCount: number;
}): number {
  const safeServerCount = Math.max(0, Number(serverLogCount) || 0);
  if (isSiteDemo) {
    return listDemoCalendarLogs(closetOwner).length;
  }
  return safeServerCount;
}

/**
 * 샘플 계정에서 "착용"으로 기록한 옷은 서버가 아니라 이 브라우저에만 남습니다.
 * 통계 화면도 같은 기록을 세어, 안내가 말한 활용률과 화면의 숫자가 같게 합니다.
 */
export function withDemoWearLogs<
  T extends { id?: number | string | null; wear_count?: number | string | null },
>(garments: readonly T[], closetOwner: string): T[] {
  const wornTimes = new Map<number, number>();
  for (const log of listDemoCalendarLogs(closetOwner)) {
    if (log.status !== 'worn') continue;
    for (const id of new Set(log.item_ids)) wornTimes.set(id, (wornTimes.get(id) || 0) + 1);
  }
  return garments.map((garment) => {
    const extra = wornTimes.get(Number(garment.id)) || 0;
    return extra > 0
      ? { ...garment, wear_count: (Number(garment.wear_count) || 0) + extra }
      : garment;
  });
}

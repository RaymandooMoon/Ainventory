export declare const ATTENDANCE_DAILY_REWARD_I: number;
export declare const ATTENDANCE_STREAK_7_BONUS_I: number;
export declare const ATTENDANCE_STREAK_30_BONUS_I: number;
export declare const MAX_ATTENDANCE_DATES_STORED: number;

export interface AttendanceRewardComputation {
  ok: boolean;
  alreadyClaimed: boolean;
  reason?: 'invalid_date';
  dailyRewardI: number;
  streak7BonusI: number;
  streak30BonusI: number;
  totalAwardedI: number;
  newStreak: number;
  nextAttendanceDates: string[];
  lastAttendanceDate: string | null;
}

export declare function isValidEconomyDateKey(value: unknown): value is string;
export declare function shiftDateKeyDays(dateKey: string, deltaDays: number): string;
export declare function normalizeAttendanceDates(rawDates: unknown): string[];
export declare function deriveLastAttendanceDate(
  attendanceDates: readonly string[] | null | undefined
): string | null;
export declare function computeStreakEndingAt(
  attendanceDates: readonly string[] | null | undefined,
  targetDateKey: string
): number;
export declare function computeAttendanceStreakFromDates(
  attendanceDates: readonly string[] | null | undefined,
  todayDateKey?: string
): number;
export declare function computeAttendanceClaimReward(
  attendanceDates: readonly string[] | null | undefined,
  todayDateKey: string
): AttendanceRewardComputation;

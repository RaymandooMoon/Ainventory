/**
 * Charm view data layer (masterplan F). Pure functions only: the page feeds
 * in what the HQ API returned and gets back the mood, progress and activity
 * to draw. No AI reports a live status yet, so WORKING / BREAK come from how
 * recently the AI itself did something.
 */
import { computeLevelFromXp } from '../../shared/progressionEngine.js';
import type { HqAvatarPose } from '../avatar/avatarCatalog.ts';

export type CharmState = 'APPROVAL_REQUEST' | 'ALERT' | 'WORKING' | 'BREAK';
export type CharmReaction = 'pet' | 'shake' | null;

export interface CharmAuditEntry {
  id: string;
  actor: string;
  action: string;
  at: string;
}

export interface CharmUsageRow {
  agentId: string;
  day: string;
  costUsd: number;
  errors: number;
}

export interface CharmApproval {
  id: string;
  agentId: string;
  title: string;
  detail: string;
  status: string;
  createdAt: string;
}

export interface CharmMood {
  state: CharmState;
  pose: HqAvatarPose;
  costSpike: boolean;
  todayCostUsd: number;
  pendingApproval: CharmApproval | null;
  /** The AI's own few words from office_set_status, when fresh (decision D9). */
  statusNote: string | null;
}

/** What the AI last said it was doing (MCP office_set_status). */
export interface CharmReportedStatus {
  status: 'working' | 'break' | 'blocked';
  note: string | null;
  updatedAt: string;
}

/** Server-side lifetime counter (`agents[].progress`); survives the 7-day audit retention. */
export interface CharmLifetimeProgress {
  tasksTotal: number;
  streakDays: number;
  lastActiveDay: string | null;
}

export interface CharmProgress {
  tasks: number;
  streakDays: number;
  level: number;
  progressPct: number;
  tasksToNextLook: number;
}

export const CHARM_WORKING_WINDOW_MS = 15 * 60_000;
/** A self-report older than this no longer describes the AI (it may have quit without saying). */
export const CHARM_REPORT_FRESH_MS = 30 * 60_000;

const REPORTED_STATE: Record<CharmReportedStatus['status'], CharmState> = { working: 'WORKING', break: 'BREAK', blocked: 'ALERT' };

function freshReport(reported: CharmReportedStatus | null | undefined, now: Date): CharmReportedStatus | null {
  if (!reported || !(reported.status in REPORTED_STATE)) return null;
  const age = now.getTime() - Date.parse(reported.updatedAt);
  return age >= 0 && age <= CHARM_REPORT_FRESH_MS ? reported : null;
}
export const CHARM_LONG_PRESS_MS = 500;
export const CHARM_SHAKE_THRESHOLD = 18;
const XP_PER_TASK = 10;
const XP_PER_STREAK_DAY = 5;
const SPIKE_MIN_USD = 1;
const SPIKE_RATIO = 2;
const DAY_MS = 86_400_000;

const STATE_POSE: Readonly<Record<CharmState, HqAvatarPose>> = Object.freeze({
  APPROVAL_REQUEST: 'charm_happy',
  ALERT: 'charm_worried',
  WORKING: 'laptop',
  BREAK: 'idle',
});

const utcDay = (date: Date) => date.toISOString().slice(0, 10);

function costByDay(usage: readonly CharmUsageRow[], agentId: string): Map<string, { cost: number; errors: number }> {
  return usage
    .filter((row) => row.agentId === agentId)
    .reduce((acc, row) => {
      const prev = acc.get(row.day) ?? { cost: 0, errors: 0 };
      return new Map(acc).set(row.day, { cost: prev.cost + row.costUsd, errors: prev.errors + row.errors });
    }, new Map<string, { cost: number; errors: number }>());
}

function isCostSpike(days: Map<string, { cost: number }>, today: string): boolean {
  const todayCost = days.get(today)?.cost ?? 0;
  const earlier = [...days.entries()].filter(([day]) => day < today).map(([, v]) => v.cost);
  if (todayCost < SPIKE_MIN_USD || earlier.length === 0) return false;
  const average = earlier.reduce((sum, cost) => sum + cost, 0) / earlier.length;
  return todayCost > average * SPIKE_RATIO;
}

function newestPending(approvals: readonly CharmApproval[], agentId: string): CharmApproval | null {
  const pending = approvals.filter((a) => a.agentId === agentId && a.status === 'pending');
  return pending.reduce<CharmApproval | null>((best, a) => (!best || a.createdAt > best.createdAt ? a : best), null);
}

function pickState(pending: CharmApproval | null, errorsToday: number, recentlyActive: boolean): CharmState {
  if (pending) return 'APPROVAL_REQUEST';
  if (errorsToday > 0) return 'ALERT';
  return recentlyActive ? 'WORKING' : 'BREAK';
}

export function deriveCharmMood(input: {
  agentId: string;
  approvals: readonly CharmApproval[];
  usage: readonly CharmUsageRow[];
  audit: readonly CharmAuditEntry[];
  reported?: CharmReportedStatus | null;
  now: Date;
}): CharmMood {
  const { agentId, now } = input;
  const report = freshReport(input.reported, now);
  const today = utcDay(now);
  const days = costByDay(input.usage, agentId);
  const pendingApproval = newestPending(input.approvals, agentId);
  const recentlyActive = input.audit.some(
    (entry) => entry.actor === agentId && now.getTime() - Date.parse(entry.at) <= CHARM_WORKING_WINDOW_MS
  );
  const derived = pickState(pendingApproval, days.get(today)?.errors ?? 0, recentlyActive);
  const state = report && !pendingApproval ? REPORTED_STATE[report.status] : derived;
  return {
    state,
    pose: STATE_POSE[state],
    costSpike: isCostSpike(days, today),
    todayCostUsd: Math.round((days.get(today)?.cost ?? 0) * 100) / 100,
    pendingApproval,
    statusNote: report?.note ?? null,
  };
}

function streakEndingNow(activeDays: ReadonlySet<string>, now: Date): number {
  const start = activeDays.has(utcDay(now)) ? 0 : 1;
  let streak = 0;
  while (activeDays.has(utcDay(new Date(now.getTime() - (start + streak) * DAY_MS)))) streak += 1;
  return streak;
}

/** A stored streak still counts if its last active day is today or yesterday. */
function liveLifetimeStreak(lifetime: CharmLifetimeProgress | null | undefined, now: Date): number {
  if (!lifetime?.lastActiveDay) return 0;
  const yesterday = utcDay(new Date(now.getTime() - DAY_MS));
  return lifetime.lastActiveDay >= yesterday ? lifetime.streakDays : 0;
}

export function computeCharmProgress(input: {
  agentId: string;
  audit: readonly CharmAuditEntry[];
  usage: readonly CharmUsageRow[];
  now: Date;
  lifetime?: CharmLifetimeProgress | null;
}): CharmProgress {
  const own = input.audit.filter((entry) => entry.actor === input.agentId);
  const activeDays = new Set([
    ...own.map((entry) => entry.at.slice(0, 10)),
    ...input.usage.filter((row) => row.agentId === input.agentId).map((row) => row.day),
  ]);
  const streakDays = Math.max(streakEndingNow(activeDays, input.now), liveLifetimeStreak(input.lifetime, input.now));
  const tasks = Math.max(own.length, input.lifetime?.tasksTotal ?? 0);
  const level = computeLevelFromXp(tasks * XP_PER_TASK + streakDays * XP_PER_STREAK_DAY);
  return {
    tasks,
    streakDays,
    level: level.level,
    progressPct: level.progressPct,
    tasksToNextLook: Math.max(1, Math.ceil(level.xpNeededForNext / XP_PER_TASK)),
  };
}

export function buildCharmActivity(audit: readonly CharmAuditEntry[], agentId: string, limit = 3): CharmAuditEntry[] {
  return audit
    .filter((entry) => entry.actor === agentId)
    .toSorted((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .slice(0, limit);
}

export function wrapCharmIndex(index: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return (((index + delta) % count) + count) % count;
}

const clampUnit = (value: number) => Math.max(-1, Math.min(1, value)) + 0;

/** DeviceOrientation beta/gamma (degrees) → gaze offset in [-1, 1]; a phone held at 45° looks straight ahead. */
export function gazeFromTilt(beta: number | null, gamma: number | null): { x: number; y: number } {
  return { x: clampUnit((gamma ?? 0) / 30), y: clampUnit(((beta ?? 45) - 45) / 30) };
}

export function isShakeMotion(acceleration: { x: number | null; y: number | null; z: number | null } | null): boolean {
  if (!acceleration) return false;
  const { x, y, z } = acceleration;
  return Math.hypot(x ?? 0, y ?? 0, z ?? 0) > CHARM_SHAKE_THRESHOLD;
}

export type CharmPointerGesture = 'next' | 'previous' | 'long-press' | null;
export const CHARM_SWIPE_MIN_PX = 60;
export const CHARM_PINCH_OUT_RATIO = 0.7;
const TAP_SLOP_PX = 10;

/** One finger lifted after moving dx/dy over ms: a horizontal swipe, a long press, or nothing. */
export function classifyPointerGesture(dx: number, dy: number, ms: number): CharmPointerGesture {
  if (Math.abs(dx) >= CHARM_SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy) * 1.5) return dx < 0 ? 'next' : 'previous';
  if (Math.hypot(dx, dy) <= TAP_SLOP_PX && ms >= CHARM_LONG_PRESS_MS) return 'long-press';
  return null;
}

/** Two fingers moving together far enough reads as "zoom out to the whole office". */
export function isPinchOut(startDistance: number, currentDistance: number): boolean {
  return startDistance > 0 && currentDistance / startDistance <= CHARM_PINCH_OUT_RATIO;
}

export type CharmSurfaceMode = 'phone' | 'watch';

export function countPendingApprovals(approvals: readonly CharmApproval[], agentId: string): number {
  return approvals.filter((a) => a.agentId === agentId && a.status === 'pending').length;
}

const OUTFIT_TONES = ['#D8C3A5', '#C9C9CE', '#A7A29A', '#E5DED3', '#8E8E93'];

/** A stable neutral tone per outfit id, used until the real part art lands (decision D8). */
export function outfitTone(appearance: Record<string, string> | null): string {
  const id = appearance?.outfit ?? '';
  const hash = [...id].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 0);
  return OUTFIT_TONES[hash % OUTFIT_TONES.length];
}

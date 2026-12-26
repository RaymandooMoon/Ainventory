/**
 * The three steps of the quest-style /connect screen (D3, Stitch pixel mockup 2):
 * pick a tool → paste the snippet once → the AI says hi (checks in).
 * Pure functions, no DOM.
 */
import type { ConnectToolId } from './connectSnippets.ts';

export type QuestStepState = 'done' | 'current' | 'todo';
export type ConnectAgentBadge = 'working' | 'break' | 'blocked' | 'offline' | 'waiting';

/** A self-report older than 30 minutes is treated as offline (matches charm & office views). */
export const CONNECT_REPORT_FRESH_MS = 30 * 60_000;

export interface QuestAgent {
  checkedInWithCurrentKey?: boolean;
  /** False while the last status came with an earlier key. */
  statusFromCurrentKey?: boolean;
  reportedStatus?: unknown;
  progress?: { lastActiveDay?: string | null } | null;
  appearanceProposal?: unknown;
  character?: string | null;
}

export interface QuestInput {
  tool: ConnectToolId | null;
  /** The snippet was copied or opened at least once. */
  pasted: boolean;
  agent: QuestAgent | null;
}

export interface QuestView {
  steps: readonly [QuestStepState, QuestStepState, QuestStepState];
  doneCount: number;
}

/** Fall back to lifetime activity for older summaries and agents without a key. */
export function agentHasCheckedIn(agent: QuestAgent | null | undefined): boolean {
  if (!agent) return false;
  return agent.checkedInWithCurrentKey ?? Boolean(agent.reportedStatus || agent.appearanceProposal || agent.progress?.lastActiveDay);
}

interface FreshStatusReport {
  status: 'working' | 'break' | 'blocked';
  note: string | null;
}

function readFreshReport(agent: QuestAgent | null | undefined, nowMs: number): FreshStatusReport | null {
  const report = agent?.reportedStatus as { status?: unknown; note?: unknown; updatedAt?: unknown } | null | undefined;
  if (!report || agent?.checkedInWithCurrentKey === false || agent?.statusFromCurrentKey === false) return null;
  if (report.status !== 'working' && report.status !== 'break' && report.status !== 'blocked') return null;
  if (typeof report.updatedAt !== 'string') return null;
  const age = nowMs - Date.parse(report.updatedAt);
  if (!Number.isFinite(age) || age < 0 || age > CONNECT_REPORT_FRESH_MS) return null;
  const note = typeof report.note === 'string' && report.note.trim() ? report.note.trim() : null;
  return { status: report.status, note };
}

/** Pill state for the agent card: fresh self-report wins, stale/other check-ins show offline. */
export function resolveAgentStatus(agent: QuestAgent | null | undefined, nowMs: number = Date.now()): ConnectAgentBadge {
  if (!agentHasCheckedIn(agent)) return 'waiting';
  return readFreshReport(agent, nowMs)?.status ?? 'offline';
}

/** Fresh self-reported status note, or null when absent or stale. */
export function resolveFreshStatusNote(agent: QuestAgent | null | undefined, nowMs: number = Date.now()): string | null {
  return readFreshReport(agent, nowMs)?.note ?? null;
}

/** Show "New hire · no desk yet" only before the AI has checked in or been cast to a character. */
export function shouldShowNewHireLabel(agent: QuestAgent | null | undefined): boolean {
  return !agentHasCheckedIn(agent) && !agent?.character;
}

export function buildConnectQuest(input: QuestInput): QuestView {
  const done = [input.tool !== null, input.pasted || agentHasCheckedIn(input.agent), agentHasCheckedIn(input.agent)];
  const firstOpen = done.indexOf(false);
  const steps = done.map((d, i) => (d ? 'done' : i === firstOpen ? 'current' : 'todo')) as unknown as QuestView['steps'];
  return { steps, doneCount: done.filter(Boolean).length };
}

/** Fills `{name}`-style slots in a copy string. */
export function fillQuestCopy(template: string, vars: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? vars[key] : match));
}

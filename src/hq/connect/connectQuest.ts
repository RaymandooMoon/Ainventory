/**
 * The three steps of the quest-style /connect screen (D3, Stitch pixel mockup 2):
 * pick a tool → paste the snippet once → the AI says hi (checks in).
 * Pure functions, no DOM.
 */
import type { ConnectToolId } from './connectSnippets.ts';

export type QuestStepState = 'done' | 'current' | 'todo';

export interface QuestAgent {
  reportedStatus?: unknown;
  progress?: { lastActiveDay?: string | null } | null;
  appearanceProposal?: unknown;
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

/** An AI has checked in once it reported a status, proposed a look or did any counted work. */
export function agentHasCheckedIn(agent: QuestAgent | null | undefined): boolean {
  if (!agent) return false;
  return Boolean(agent.reportedStatus || agent.appearanceProposal || agent.progress?.lastActiveDay);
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

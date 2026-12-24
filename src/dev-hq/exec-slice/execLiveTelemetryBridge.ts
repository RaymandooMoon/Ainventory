/**
 * Track A + C pure helpers:
 * 1. Maps `/api/dev-hq/state` real-time agent-pulse sessions & active tasks onto `/dev` executive trio.
 * 2. Computes overhead status chips for `/dev` executives with explicit `source` fields.
 */
import type { HqAgentSourceKind } from '../../shared/hqAgentEvent.ts';
import { BOARD_ACTIVITY_COPY } from '../devHqCopy.ts';
import type { DevHqLiveTaskDto, DevHqLocale } from '../devHqTypes.ts';
import type { ActorStatusChip, PlatformBridgeVisualEvent } from './execSuiteTypes.ts';
import { mapLiveTaskToDisplay } from './devLiveBoardModel.ts';
import { clipChipText } from './execStatusChips.ts';

export interface LiveTelemetrySessionDto {
  readonly actorId?: string;
  readonly taskKo?: string;
  readonly taskEn?: string;
  readonly source?: string;
  readonly status?: string;
  readonly evidence?: 'measured' | 'self_reported';
  readonly timestamp?: string;
}

type CoreExecKey = 'exec-ceo' | 'exec-aro' | 'exec-cto' | 'dept-cto-stitch';

function routeSessionToCoreExec(actorId: string): CoreExecKey | null {
  const id = String(actorId || '').trim().toLowerCase();
  if (!id) return null;
  if (id === 'dept-cto-stitch' || id === 'prism') return 'dept-cto-stitch';
  if (id === 'exec-ceo' || id.startsWith('dept-ceo-') || id === 'anchor') return 'exec-ceo';
  if (id === 'exec-aro' || id.startsWith('dept-aro-') || id === 'mirror') return 'exec-aro';
  if (id === 'exec-cto' || id.startsWith('dept-cto-') || id === 'forge') return 'exec-cto';
  return null;
}

function resolveSessionSource(session: LiveTelemetrySessionDto): HqAgentSourceKind {
  if (session.timestamp !== undefined) {
    const ms = Date.parse(session.timestamp);
    if (!Number.isFinite(ms)) return 'unknown';
  }
  if (session.evidence === 'measured') return 'measured';
  return 'self_reported';
}

export function mapLiveTelemetrySessionsToExecUpdates(
  sessions: readonly LiveTelemetrySessionDto[] | null | undefined
): {
  readonly chipsByExec: Readonly<Record<string, ActorStatusChip>>;
  readonly events: readonly PlatformBridgeVisualEvent[];
} {
  const chipsByExec: Record<string, ActorStatusChip> = {};
  const events: PlatformBridgeVisualEvent[] = [];
  if (!Array.isArray(sessions)) return { chipsByExec, events };

  for (const session of sessions) {
    const execId = routeSessionToCoreExec(String(session?.actorId || ''));
    const rawTask = String(session?.taskKo || session?.taskEn || '').trim();
    if (!execId || !rawTask) continue;
    const clipped = clipChipText(rawTask);
    const source = resolveSessionSource(session);
    if (!chipsByExec[execId]) {
      chipsByExec[execId] = { tone: 'working', text: clipped, source };
      events.push({
        agentId: execId,
        action: 'WORKING',
        sourceApp: String(session?.source || 'agent-pulse'),
        sourceKind: source,
        title: rawTask,
        meaningKo: clipped,
        workIntensity: 0.9,
      });
    }
  }

  return { chipsByExec, events };
}

/** Maps active tasks from `/api/dev-hq/state` (`liveOperations.activeTasks`) to executive chips. */
export function mapActiveLiveTasksToTelemetryChips(
  tasks: readonly DevHqLiveTaskDto[] | null | undefined,
  locale: DevHqLocale = 'ko',
): Readonly<Record<string, ActorStatusChip>> {
  const chips: Record<string, ActorStatusChip> = {};
  if (!Array.isArray(tasks)) return chips;
  for (const task of tasks) {
    if (task.status !== 'ACTIVE') continue;
    const display = mapLiveTaskToDisplay(task, locale);
    const clipped = clipChipText(display.title);
    for (const actorId of task.actorIds ?? []) {
      const execId = routeSessionToCoreExec(actorId);
      if (!execId || chips[execId]) continue;
      chips[execId] = { tone: 'working', text: clipped, source: display.source.kind };
    }
  }
  return chips;
}

export interface ExecStatusActorInput {
  readonly id: string;
  readonly activity: 'SEATED' | 'WALKING' | 'ACTIVITY';
  readonly statusKo: string;
  readonly carryingCoffee: boolean;
  readonly seatedInBoardroom: boolean;
  readonly statusSource?: HqAgentSourceKind;
}

export function buildExecutiveStatusChips(input: {
  readonly actors: readonly ExecStatusActorInput[];
  readonly telemetryChips: Readonly<Record<string, ActorStatusChip>>;
  readonly pendingApprovalsByActor: Readonly<Record<string, number>>;
  readonly approvalSourceByActor?: Readonly<Record<string, HqAgentSourceKind>>;
  readonly thinkingAgentId: string | null;
  readonly locale?: DevHqLocale;
}): Readonly<Record<string, ActorStatusChip>> {
  const labels = BOARD_ACTIVITY_COPY[input.locale ?? 'ko'].chipLabels;
  const out: Record<string, ActorStatusChip> = {};
  for (const actor of input.actors) {
    if (input.thinkingAgentId === actor.id) {
      out[actor.id] = { tone: 'working', text: labels.thinking, source: 'self_reported' };
      continue;
    }
    const liveChip = input.telemetryChips[actor.id];
    if (liveChip) {
      out[actor.id] = { ...liveChip, source: liveChip.source ?? 'self_reported' };
      continue;
    }
    const approvalCount = Number(input.pendingApprovalsByActor[actor.id] || 0);
    if (approvalCount > 0) {
      out[actor.id] = {
        tone: 'approval',
        text: labels.approvalCount(approvalCount),
        source: input.approvalSourceByActor?.[actor.id] ?? 'measured',
      };
      continue;
    }
    const actorSource: HqAgentSourceKind = actor.statusSource ?? 'staged';
    if (actor.carryingCoffee) {
      out[actor.id] = { tone: 'break', text: labels.coffeeBreak, source: actorSource };
      continue;
    }
    if (actor.seatedInBoardroom) {
      out[actor.id] = {
        tone: actorSource === 'staged' ? 'idle' : 'working',
        text: labels.stagedBoardroom,
        source: actorSource,
      };
      continue;
    }
    if (actor.activity === 'WALKING') {
      out[actor.id] = {
        tone: actorSource === 'staged' ? 'idle' : 'working',
        text: labels.stagedWalking,
        source: actorSource,
      };
    }
  }
  return out;
}

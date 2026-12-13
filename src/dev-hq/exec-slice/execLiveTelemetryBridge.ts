/**
 * Track A + C pure helpers:
 * 1. Maps `/api/dev-hq/state` real-time agent-pulse sessions onto `/dev` executive trio.
 * 2. Computes overhead status chips for `/dev` executives (thinking > live pulse > approvals > activity).
 */
import type { ActorStatusChip, PlatformBridgeVisualEvent } from './execSuiteTypes.ts';
import { clipChipText } from './execStatusChips.ts';

export interface LiveTelemetrySessionDto {
  readonly actorId?: string;
  readonly taskKo?: string;
  readonly taskEn?: string;
  readonly source?: string;
  readonly status?: string;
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
    if (!chipsByExec[execId]) {
      chipsByExec[execId] = { tone: 'working', text: clipped };
      events.push({
        agentId: execId,
        action: 'WORKING',
        sourceApp: String(session?.source || 'agent-pulse'),
        title: rawTask,
        meaningKo: clipped,
        workIntensity: 0.9,
      });
    }
  }

  return { chipsByExec, events };
}

export interface ExecStatusActorInput {
  readonly id: string;
  readonly activity: 'SEATED' | 'WALKING' | 'ACTIVITY';
  readonly statusKo: string;
  readonly carryingCoffee: boolean;
  readonly seatedInBoardroom: boolean;
}

export function buildExecutiveStatusChips(input: {
  readonly actors: readonly ExecStatusActorInput[];
  readonly telemetryChips: Readonly<Record<string, ActorStatusChip>>;
  readonly pendingApprovalsByActor: Readonly<Record<string, number>>;
  readonly thinkingAgentId: string | null;
}): Readonly<Record<string, ActorStatusChip>> {
  const out: Record<string, ActorStatusChip> = {};
  for (const actor of input.actors) {
    if (input.thinkingAgentId === actor.id) {
      out[actor.id] = { tone: 'working', text: '실무 판단 중' };
      continue;
    }
    const liveChip = input.telemetryChips[actor.id];
    if (liveChip) {
      out[actor.id] = liveChip;
      continue;
    }
    const approvalCount = Number(input.pendingApprovalsByActor[actor.id] || 0);
    if (approvalCount > 0) {
      out[actor.id] = { tone: 'approval', text: `결재 ${approvalCount}건` };
      continue;
    }
    if (actor.carryingCoffee) {
      out[actor.id] = { tone: 'break', text: '커피 휴식' };
      continue;
    }
    if (actor.seatedInBoardroom) {
      out[actor.id] = { tone: 'working', text: '대회의실 회의' };
      continue;
    }
    if (actor.activity === 'WALKING') {
      out[actor.id] = { tone: 'working', text: '사옥 이동 중' };
    }
  }
  return out;
}

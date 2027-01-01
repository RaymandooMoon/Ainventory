/**
 * Tenant-isolated pack reconciliation and exact agent lookup helpers
 * for the executive-suite renderer.
 */
import type { OfficePackManifest } from '../../office-platform/officePackSchema.ts';
import {
  createAgentFromBlueprint,
  getAgentBoardroomSeat,
  type AutonomousDecisionLog,
  type SimExecutiveAgent,
} from './execAutonomousLife.ts';
import type { ActorSpriteKey } from './execCrewSprites.ts';
import {
  formatDefaultStatus,
  isFixedDeskId,
  type AgentSlotType,
  type DeskId,
  type DeskPropId,
  type ExecActorBlueprint,
} from './execSuiteSceneData.ts';
import type { OledWarRoomTelemetry } from './officeCanvasOverlays.ts';

export function initialOledTelemetryForTenant(opts: {
  readonly tenantId?: string;
  readonly brandName?: string;
  readonly accentHex?: string;
  readonly locale?: 'ko' | 'en';
}): OledWarRoomTelemetry {
  const isMooncrew = opts.tenantId === 'mooncrew';
  const en = opts.locale === 'en';
  return {
    tenantId: opts.tenantId,
    ...(opts.locale ? { locale: opts.locale } : {}),
    brandName: opts.brandName || 'iNVTRY',
    accentHex: opts.accentHex || '#D6B889',
    pendingApprovals: null,
    pendingCommands: null,
    integrationsRead: false,
    latestHeadline: isMooncrew
      ? (en ? 'Loading AI crew status' : 'AI 동료 상태를 읽는 중')
      : (en ? 'Loading connector status' : '연동 상태를 읽는 중'),
    integrations: {},
    mooncrewSummary: null,
  };
}

export interface PackResetScopeInput {
  readonly packId?: string;
  readonly workspaceId?: string;
  readonly tenant?: {
    readonly tenantId?: string;
    readonly workspaceId?: string;
  };
}

/**
 * Derives the scene reset boundary for a pack: `tenantId`, plus `workspaceId`
 * when present (or `packId` for Mooncrew packs, which encode workspaceId as
 * `mooncrew-<workspaceId>` under shared `tenantId: 'mooncrew'`).
 */
export function resolvePackResetScope(
  pack: PackResetScopeInput | null | undefined,
): string {
  if (!pack) return '';
  const tenantId = String(pack.tenant?.tenantId || '');
  const explicitWorkspaceId =
    typeof pack.workspaceId === 'string' && pack.workspaceId.trim()
      ? pack.workspaceId.trim()
      : typeof pack.tenant?.workspaceId === 'string' && pack.tenant.workspaceId.trim()
        ? pack.tenant.workspaceId.trim()
        : '';
  if (explicitWorkspaceId) {
    return `${tenantId}\0${explicitWorkspaceId}`;
  }
  if (tenantId === 'mooncrew') {
    return `${tenantId}\0${String(pack.packId || '')}`;
  }
  return tenantId;
}

/**
 * True when tenant, workspaceId, or access scope changed and prior logs,
 * timers, and per-actor state must be cleared.
 */
export function shouldResetSceneScope(
  prevPack: PackResetScopeInput | null | undefined,
  nextPack: PackResetScopeInput,
  prevAccessScope?: string,
  nextAccessScope?: string,
): boolean {
  if (
    prevAccessScope !== undefined &&
    nextAccessScope !== undefined &&
    prevAccessScope !== nextAccessScope
  ) {
    return true;
  }
  if (!prevPack) return false;
  return resolvePackResetScope(prevPack) !== resolvePackResetScope(nextPack);
}

export function resetTenantSceneState(deps: {
  readonly actorExternalUrlByExec: Map<string, string | null>;
  readonly actorSourceAppByExec: Map<string, string | null>;
  readonly relayTimers: ReturnType<typeof setTimeout>[];
  readonly logs: AutonomousDecisionLog[];
  readonly screenPowerByExec: Map<string, number>;
  readonly propAlphasByExec: Map<string, Record<DeskPropId, number>>;
  readonly clearTimeoutFn?: (timer: ReturnType<typeof setTimeout>) => void;
}): void {
  deps.actorExternalUrlByExec.clear();
  deps.actorSourceAppByExec.clear();
  const stop = deps.clearTimeoutFn ?? clearTimeout;
  while (deps.relayTimers.length > 0) {
    const t = deps.relayTimers.pop();
    if (t !== undefined) stop(t);
  }
  deps.logs.length = 0;
  deps.screenPowerByExec.clear();
  deps.propAlphasByExec.clear();
}

export function findMatchingAgent<
  T extends { readonly bp: { readonly id: string; readonly nickname: string } },
>(agents: readonly T[], rawAgentId: string): T | undefined {
  const id = String(rawAgentId || '');
  if (!id) return undefined;
  const lower = id.toLowerCase();
  return agents.find((a) => a.bp.id === id || a.bp.nickname.toLowerCase() === lower);
}

export function reconcilePackAgents(opts: {
  readonly agents: readonly SimExecutiveAgent[];
  readonly nextPack: OfficePackManifest;
  readonly tenantChanged: boolean;
  readonly actorSourceAppByExec: ReadonlyMap<string, string | null>;
  readonly toValidSpriteKey: (raw: string) => ActorSpriteKey;
  readonly locale?: 'ko' | 'en';
}): SimExecutiveAgent[] {
  const { agents, nextPack, tenantChanged, actorSourceAppByExec, toValidSpriteKey, locale = 'ko' } = opts;
  const desiredPackAgents = nextPack.agents.slice(0, 6);
  const nextAgents: SimExecutiveAgent[] = [];

  desiredPackAgents.forEach((pSpec, idx) => {
    const existing = tenantChanged ? undefined : agents.find((a) => a.bp.id === pSpec.id);
    const safeDeskId: DeskId = isFixedDeskId(pSpec.deskId) ? pSpec.deskId : 'none';
    const safeSlotType: AgentSlotType =
      pSpec.slotType ?? (isFixedDeskId(safeDeskId) ? 'exec-desk' : 'boardroom-seat');
    const nextBp: ExecActorBlueprint = {
      id: pSpec.id,
      deskId: safeDeskId,
      spriteKey: toValidSpriteKey(pSpec.spriteKey),
      name: pSpec.name,
      nickname: pSpec.nickname,
      roleBadge: pSpec.roleBadge,
      slotType: safeSlotType,
      roleKo: pSpec.roleKo,
      roleEn: pSpec.roleEn,
      laptopModelKo: pSpec.laptopModelKo,
      hasDualMonitor: pSpec.hasDualMonitor,
      portraitSrc: pSpec.portraitSrc,
      seatUV: { ...pSpec.seatUV },
      standUV: { ...pSpec.standUV },
      visitUV: { ...pSpec.visitUV },
      heightRatio: pSpec.heightRatio,
      defaultStatusKo: pSpec.defaultStatusKo,
    };

    if (existing) {
      existing.slotIndex = idx;
      Object.assign(existing.bp, nextBp);
      if (existing.seatedInBoardroom) Object.assign(existing, getAgentBoardroomSeat(existing).seatUV);
      if (existing.roomId === 'exec-suite' && existing.activity === 'SEATED' && safeSlotType === 'exec-desk') {
        existing.u = pSpec.seatUV.u;
        existing.v = pSpec.seatUV.v;
        if (!actorSourceAppByExec.get(existing.bp.id)) {
          existing.statusKo = formatDefaultStatus(pSpec.defaultStatusKo, locale);
        }
      }
      nextAgents.push(existing);
    } else {
      nextAgents.push(createAgentFromBlueprint(nextBp, idx, undefined, locale));
    }
  });

  return nextAgents;
}

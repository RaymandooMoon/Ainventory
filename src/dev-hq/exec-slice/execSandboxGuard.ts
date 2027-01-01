/**
 * Pure guards for live-board actor ownership, read-only interaction gating,
 * Mooncrew OLED telemetry construction, and accessible office room labels.
 */
import type { RoomId } from './boardroomSceneData.ts';
import type { BoardOffice } from './devLiveBoardModel.ts';
import type { DeskPropId } from './execSuiteSceneData.ts';
import type { SpatialInteractiveZone } from './execSpatialHotspots.ts';
import { buildMooncrewOledSummary, type MooncrewOfficeLoadState } from './mooncrewOfficeBridge.ts';
import type { LiveIntegrationStatus, OledWarRoomTelemetry } from './officeCanvasOverlays.ts';
import type { ReadState } from './sourcedCount.ts';

export function isControlledByBoard(
  boardOffice: BoardOffice | null | undefined,
  actorId: string,
): boolean {
  return Boolean(boardOffice?.[actorId]);
}

export function hasBoardControlledActors(
  boardOffice: BoardOffice | null | undefined,
): boolean {
  if (!boardOffice) return false;
  return Object.values(boardOffice).some(Boolean);
}

export function unlockedAgentsForEvent<T extends { readonly bp: { readonly id: string } }>(
  agents: readonly T[],
  boardOffice: BoardOffice | null | undefined,
): T[] {
  return agents.filter((ag) => !isControlledByBoard(boardOffice, ag.bp.id));
}

export function isCoffeeBarLockedByBoardActors(
  actors: readonly { readonly id: string; readonly slotType?: string }[] | undefined,
  boardOffice: BoardOffice | null | undefined,
): boolean {
  if (!boardOffice) return false;
  if (!actors || actors.length === 0) return hasBoardControlledActors(boardOffice);
  return !actors.some((a) => a.slotType !== 'boardroom-seat' && !isControlledByBoard(boardOffice, a.id));
}

export function isCoffeeBarLockedByBoard<
  T extends { readonly bp: { readonly id: string; readonly slotType?: string } },
>(agents: readonly T[], boardOffice: BoardOffice | null | undefined): boolean {
  return isCoffeeBarLockedByBoardActors(
    agents.map((a) => ({ id: a.bp.id, slotType: a.bp.slotType })),
    boardOffice,
  );
}

export function isDeskPropInteractive(
  prop: DeskPropId,
  interactivePropsEnabled: boolean,
): boolean {
  return interactivePropsEnabled && (prop === 'documents' || prop === 'tablet');
}

export function isSpatialZoneInteractive(
  zone: SpatialInteractiveZone,
  interactiveZonesEnabled: boolean,
): boolean {
  if (zone === 'oled-wall') return interactiveZonesEnabled;
  return true;
}

export function resolvePublicRoomCounts(opts: {
  readonly mooncrewMode: boolean;
  readonly mooncrewReady: boolean;
  readonly snapshotRoomCounts?: Readonly<Record<RoomId, number>> | null;
  readonly fallbackExecCount: number;
  readonly fallbackBoardroomCount: number;
}): { readonly execCount: number | null; readonly boardroomCount: number | null } {
  if (opts.mooncrewMode) {
    if (!opts.mooncrewReady || !opts.snapshotRoomCounts) {
      return { execCount: null, boardroomCount: null };
    }
    return {
      execCount: opts.snapshotRoomCounts['exec-suite'],
      boardroomCount: opts.snapshotRoomCounts['boardroom-suite'],
    };
  }
  return {
    execCount: opts.snapshotRoomCounts?.['exec-suite'] ?? opts.fallbackExecCount,
    boardroomCount: opts.snapshotRoomCounts?.['boardroom-suite'] ?? opts.fallbackBoardroomCount,
  };
}

export function describeOfficeCanvasAriaLabel(opts: {
  readonly brandName: string;
  readonly activeRoomId: RoomId;
  readonly mooncrewMode: boolean;
  readonly execCount: number | null;
  readonly boardroomCount: number | null;
  readonly locale?: 'ko' | 'en';
}): string {
  const en = opts.locale === 'en';
  const roomLabel = en
    ? (opts.activeRoomId === 'boardroom-suite' ? 'Boardroom' : 'Executive Suite')
    : (opts.activeRoomId === 'boardroom-suite' ? '대회의실' : '임원실');
  if (opts.mooncrewMode) {
    if (opts.execCount === null || opts.boardroomCount === null) {
      return en
        ? `${opts.brandName} AI office, current room: ${roomLabel}. Use the buttons above to switch rooms.`
        : `${opts.brandName} AI 사무실, 현재 공간 ${roomLabel}. 상단 버튼으로 공간을 바꿀 수 있어요.`;
    }
    return en
      ? `${opts.brandName} AI office, current room: ${roomLabel}. Executive Suite ${opts.execCount} AI, Boardroom ${opts.boardroomCount} AI. Use the buttons above to switch rooms.`
      : `${opts.brandName} AI 사무실, 현재 공간 ${roomLabel}. 임원실 AI ${opts.execCount}명, 대회의실 AI ${opts.boardroomCount}명. 상단 버튼으로 공간을 바꿀 수 있어요.`;
  }
  return en
    ? `${opts.brandName} AI office, current room: ${roomLabel}. Executive Suite ${opts.execCount ?? 0} characters, Boardroom ${opts.boardroomCount ?? 0} characters.`
    : `${opts.brandName} AI 사무실, 현재 공간 ${roomLabel}. 임원실 캐릭터 ${opts.execCount ?? 0}명, 대회의실 캐릭터 ${opts.boardroomCount ?? 0}명.`;
}

export function buildOledWarRoomTelemetry(opts: {
  readonly tenantId: string;
  readonly locale?: 'ko' | 'en';
  readonly brandName: string;
  readonly accentHex?: string;
  /** null when the server's list was not read. */
  readonly pendingApprovals: number | null;
  readonly pendingCommands: number | null;
  readonly officeStateRead: ReadState;
  readonly integrationsRead: ReadState;
  readonly latestHeadline: string;
  readonly integrations: Record<string, LiveIntegrationStatus>;
  readonly mooncrewOffice?: MooncrewOfficeLoadState | null;
  readonly now?: Date;
}): OledWarRoomTelemetry {
  const hasIntegrations = opts.integrationsRead === 'read' || opts.integrationsRead === 'stale';
  const mooncrewSummary =
    opts.tenantId === 'mooncrew' && opts.mooncrewOffice?.kind === 'ready'
      ? buildMooncrewOledSummary(opts.mooncrewOffice, opts.now ?? new Date(), opts.locale ?? 'ko')
      : null;
  return {
    tenantId: opts.tenantId,
    ...(opts.locale ? { locale: opts.locale } : {}),
    brandName: opts.brandName,
    accentHex: opts.accentHex || '#D6B889',
    pendingApprovals: opts.pendingApprovals,
    pendingCommands: opts.pendingCommands,
    integrationsRead: hasIntegrations,
    stateStale: opts.officeStateRead === 'stale',
    integrationsStale: opts.integrationsRead === 'stale',
    latestHeadline: opts.latestHeadline,
    integrations: opts.integrations,
    mooncrewSummary,
  };
}

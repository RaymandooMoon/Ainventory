/**
 * Mooncrew → executive-suite bridge (pure). A Mooncrew workspace becomes an `OfficePackManifest`
 * whose agents sit at the suite's desks, and changes between two polls become the same
 * `PlatformBridgeVisualEvent`s the suite already animates (desk work, espresso break, alert, approval).
 */
import type { OfficePackAgentSpec, OfficePackManifest } from '../../office-platform/officePackSchema.ts';
import type { PlatformBridgeVisualEvent } from './execSuiteTypes.ts';

export type MooncrewReportedStatus = {
  readonly status: 'working' | 'break' | 'blocked';
  readonly note: string | null;
  readonly updatedAt: string;
};

export interface MooncrewOfficeAgent {
  readonly id: string;
  readonly displayName: string;
  readonly toolKind: string;
  readonly reportedStatus?: MooncrewReportedStatus | null;
}

export interface MooncrewOfficeApproval {
  readonly id: string;
  readonly agentId: string;
  readonly title: string;
  readonly status: string;
}

export interface MooncrewOfficeSnapshot {
  readonly agents: readonly MooncrewOfficeAgent[];
  readonly approvals: readonly MooncrewOfficeApproval[];
}

export const MOONCREW_MAX_SEATS = 6;
export const MOONCREW_POLL_MS = 15_000;
export const MOONCREW_REPORT_FRESH_MS = 30 * 60_000;
const DESK_SEATS = 3;
const SOURCE_APP = 'mooncrew';

const TOOL_LABEL_KO: Readonly<Record<string, string>> = {
  'claude-code': 'Claude Code',
  'claude-desktop': 'Claude 앱',
  cursor: 'Cursor',
  antigravity: 'Antigravity',
  chatgpt: 'ChatGPT',
};
const TOOL_LABEL_EN: Readonly<Record<string, string>> = { ...TOOL_LABEL_KO, 'claude-desktop': 'Claude app' };

const STATUS_KO: Readonly<Record<MooncrewReportedStatus['status'], string>> = {
  working: '일하는 중',
  break: '휴식 중',
  blocked: '막힘',
};
const IDLE_KO = '연결됨 · 대기 중';

/** Extra agents (4..6) wait in the boardroom, as white-label packs already do. */
const BOARDROOM_SEAT: Pick<OfficePackAgentSpec, 'seatUV' | 'standUV' | 'visitUV' | 'heightRatio'> = {
  seatUV: { u: 0.485, v: 0.538 },
  standUV: { u: 0.545, v: 0.415 },
  visitUV: { u: 0.545, v: 0.415 },
  heightRatio: 0.136,
};

export function isMooncrewOfficeSource(search: string): boolean {
  return new URLSearchParams(search).get('source') === 'mooncrew';
}

export const mooncrewActorId = (agentId: string): string => `mc-${agentId}`;

function freshReport(agent: MooncrewOfficeAgent, now: Date): MooncrewReportedStatus | null {
  const report = agent.reportedStatus;
  if (!report || !(report.status in STATUS_KO)) return null;
  const age = now.getTime() - Date.parse(report.updatedAt);
  return age >= 0 && age <= MOONCREW_REPORT_FRESH_MS ? report : null;
}

export function mooncrewStatusKo(agent: MooncrewOfficeAgent, now: Date): string {
  const report = freshReport(agent, now);
  if (!report) return IDLE_KO;
  return report.note ? `${STATUS_KO[report.status]} · ${report.note}` : STATUS_KO[report.status];
}

function toSeat(base: OfficePackManifest, agent: MooncrewOfficeAgent, index: number, now: Date): OfficePackAgentSpec {
  const template = base.agents[index % base.agents.length];
  const atDesk = index < DESK_SEATS && index < base.agents.length;
  return {
    ...template,
    ...(atDesk ? {} : { ...BOARDROOM_SEAT, deskId: 'none', roomId: 'boardroom-suite', slotType: 'boardroom-seat' as const }),
    id: mooncrewActorId(agent.id),
    name: agent.displayName,
    nickname: agent.displayName,
    roleBadge: 'AI',
    roleKo: TOOL_LABEL_KO[agent.toolKind] ?? 'AI 도구',
    roleEn: TOOL_LABEL_EN[agent.toolKind] ?? 'AI tool',
    defaultStatusKo: mooncrewStatusKo(agent, now),
    outboundWebhookUrl: undefined,
  };
}

export function buildMooncrewOfficePack(
  base: OfficePackManifest,
  input: { readonly workspaceId: string; readonly agents: readonly MooncrewOfficeAgent[] },
  now: Date
): OfficePackManifest {
  return {
    ...base,
    packId: `mooncrew-${input.workspaceId}`,
    updatedAtIso: now.toISOString(),
    tenant: {
      ...base.tenant,
      tenantId: 'mooncrew',
      brandName: 'Mooncrew',
      taglineKo: 'AI 동료들의 사무실',
      taglineEn: 'Where your AI crew works',
      customWallLogoText: 'Mooncrew',
      customWallLogoSubtext: undefined,
      githubRepo: undefined,
      probeUrl: undefined,
    },
    agents: input.agents.slice(0, MOONCREW_MAX_SEATS).map((agent, i) => toSeat(base, agent, i, now)),
  };
}

function statusEvent(agent: MooncrewOfficeAgent, report: MooncrewReportedStatus): PlatformBridgeVisualEvent {
  const base = { agentId: mooncrewActorId(agent.id), sourceApp: SOURCE_APP, title: mooncrewStatusKo(agent, new Date(report.updatedAt)) };
  if (report.status === 'break') return { ...base, action: 'BREAK' };
  if (report.status === 'blocked') return { ...base, action: 'ALERT' };
  return { ...base, action: 'WORKING', moveAction: 'RETURN_DESK' };
}

const reportKey = (r: MooncrewReportedStatus | null): string => (r ? `${r.status}|${r.note ?? ''}|${r.updatedAt}` : '');

/** Office events for what changed since the previous poll; `prev = null` is the first load (no approval replay). */
export function mooncrewBridgeEvents(
  prev: MooncrewOfficeSnapshot | null,
  next: MooncrewOfficeSnapshot,
  now: Date
): PlatformBridgeVisualEvent[] {
  const seated = next.agents.slice(0, MOONCREW_MAX_SEATS);
  const seatedIds = new Set(seated.map((a) => a.id));
  const events: PlatformBridgeVisualEvent[] = [];
  for (const agent of seated) {
    const report = freshReport(agent, now);
    const before = prev?.agents.find((a) => a.id === agent.id);
    const prevReport = before ? freshReport(before, now) : null;
    if (report && reportKey(report) !== reportKey(prevReport)) events.push(statusEvent(agent, report));
  }
  if (!prev) return events;
  const seen = new Set(prev.approvals.map((a) => a.id));
  for (const ap of next.approvals) {
    if (ap.status !== 'pending' || seen.has(ap.id) || !seatedIds.has(ap.agentId)) continue;
    events.push({ agentId: mooncrewActorId(ap.agentId), action: 'APPROVAL_REQUEST', sourceApp: SOURCE_APP, title: ap.title });
  }
  return events;
}

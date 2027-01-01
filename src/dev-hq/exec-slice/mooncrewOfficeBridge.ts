/**
 * Mooncrew → executive-suite bridge (pure). A Mooncrew workspace becomes an `OfficePackManifest`
 * whose agents sit at the suite's desks, and changes between two polls become the same
 * `PlatformBridgeVisualEvent`s the suite already animates (desk work, espresso break, alert, approval).
 */
import { parseHqAgentEventTime } from '../../shared/hqAgentEvent.ts';
import type { OfficePackAgentSpec, OfficePackManifest } from '../../office-platform/officePackSchema.ts';
import type { ActorStatusChip, PlatformBridgeVisualEvent } from './execSuiteTypes.ts';
import type { MooncrewOledItem, MooncrewOledSummary } from './officeCanvasOverlays.ts';
import { CREW_PORTRAIT_ROOT, CREW_SPRITE_KEYS, CREW_SPRITE_ROOT, crewSpriteKeyFor, isCrewSpriteKey, type CrewSpriteKey } from './execCrewSprites.ts';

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
  /** Owner-chosen crew character; null/absent = automatic. */
  readonly character?: string | null;
}

export interface MooncrewOfficeApproval {
  readonly id: string;
  readonly agentId: string;
  readonly title: string;
  /** What the AI wrote about the request; empty when it wrote only a title. */
  readonly detail?: string;
  readonly status: string;
  readonly createdAt?: string;
}

export interface MooncrewOfficeSnapshot {
  readonly agents: readonly MooncrewOfficeAgent[];
  readonly approvals: readonly MooncrewOfficeApproval[];
}

export const MOONCREW_MAX_SEATS = 6;
export const MOONCREW_POLL_MS = 15_000;
export const MOONCREW_LIVE_WINDOW_MS = 2 * 60_000;
export const MOONCREW_REPORT_FRESH_MS = 30 * 60_000;

/** True only when a real Mooncrew agent signal from the last 2 minutes exists. */
export function hasRecentMooncrewSignal(
  agents: readonly MooncrewOfficeAgent[] | null | undefined,
  nowMs: number,
): boolean {
  if (!Array.isArray(agents)) return false;
  for (const agent of agents) {
    const raw = agent?.reportedStatus?.updatedAt;
    const ts = parseHqAgentEventTime(raw);
    if (ts !== null && nowMs - ts >= 0 && nowMs - ts <= MOONCREW_LIVE_WINDOW_MS) {
      return true;
    }
  }
  return false;
}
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
// An AI can be connected and still not report: say only what is known.
const IDLE_LABEL = { ko: '최근 보고 없음', en: 'No recent report' } as const;
const IDLE_KO = IDLE_LABEL.ko;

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
const seatedAgents = (agents: readonly MooncrewOfficeAgent[]) => agents.slice(0, MOONCREW_MAX_SEATS);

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

export function mooncrewStatusText(
  agent: MooncrewOfficeAgent,
  now: Date,
  lang: 'ko' | 'en' = 'ko'
): string {
  if (lang === 'en') {
    const report = freshReport(agent, now);
    if (!report) return IDLE_LABEL.en;
    const statusEn =
      report.status === 'working' ? 'Working' : report.status === 'break' ? 'On break' : 'Blocked';
    return report.note ? `${statusEn} · ${report.note}` : statusEn;
  }
  return mooncrewStatusKo(agent, now);
}

/**
 * Each AI gets its own crew figure. An owner's choice always wins (two AIs may share one on purpose);
 * the rest get a stable pick from their id, moved to the next figure nobody uses yet.
 */
export function assignCrewSpriteKeys(agents: ReadonlyArray<string | Pick<MooncrewOfficeAgent, 'id' | 'character'>>): CrewSpriteKey[] {
  const list = agents.map((a) => (typeof a === 'string' ? { id: a, character: null } : a));
  const chosen = list.map((a) => (a.character && isCrewSpriteKey(a.character) ? a.character : null));
  const used = new Set<CrewSpriteKey>(chosen.filter((c): c is CrewSpriteKey => c !== null));
  return list.map(({ id }, i) => {
    const picked = chosen[i];
    if (picked) return picked;
    const start = CREW_SPRITE_KEYS.indexOf(crewSpriteKeyFor(id));
    for (let step = 0; step < CREW_SPRITE_KEYS.length; step++) {
      const key = CREW_SPRITE_KEYS[(start + step) % CREW_SPRITE_KEYS.length];
      if (!used.has(key)) {
        used.add(key);
        return key;
      }
    }
    return CREW_SPRITE_KEYS[start];
  });
}

function toSeat(
  base: OfficePackManifest,
  agent: MooncrewOfficeAgent,
  index: number,
  crewKey: CrewSpriteKey,
  now: Date
): OfficePackAgentSpec {
  const template = base.agents[index % base.agents.length];
  const atDesk = index < DESK_SEATS && index < base.agents.length;
  return {
    ...template,
    ...(atDesk ? {} : { ...BOARDROOM_SEAT, deskId: 'none', roomId: 'boardroom-suite', slotType: 'boardroom-seat' as const }),
    id: mooncrewActorId(agent.id),
    spriteKey: crewKey,
    spriteBasePath: CREW_SPRITE_ROOT,
    portraitSrc: `${CREW_PORTRAIT_ROOT}/${crewKey}.webp?v=7`,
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
    agents: seatedAgents(input.agents).map((agent, i, list) =>
      toSeat(base, agent, i, assignCrewSpriteKeys(list)[i], now)
    ),
  };
}

function statusEvent(
  agent: MooncrewOfficeAgent,
  report: MooncrewReportedStatus,
  locale: 'ko' | 'en' = 'ko'
): PlatformBridgeVisualEvent {
  const base = {
    agentId: mooncrewActorId(agent.id),
    sourceApp: SOURCE_APP,
    title: mooncrewStatusText(agent, new Date(report.updatedAt), locale),
  };
  if (report.status === 'break') return { ...base, action: 'BREAK' };
  if (report.status === 'blocked') return { ...base, action: 'ALERT' };
  return { ...base, action: 'WORKING', moveAction: 'RETURN_DESK' };
}

const reportKey = (r: MooncrewReportedStatus | null): string => (r ? `${r.status}|${r.note ?? ''}|${r.updatedAt}` : '');

/** Office events for what changed since the previous poll; `prev = null` is the first load (no approval replay). */
export function mooncrewBridgeEvents(
  prev: MooncrewOfficeSnapshot | null,
  next: MooncrewOfficeSnapshot,
  now: Date,
  locale: 'ko' | 'en' = 'ko'
): PlatformBridgeVisualEvent[] {
  const seated = next.agents.slice(0, MOONCREW_MAX_SEATS);
  const seatedIds = new Set(seated.map((a) => a.id));
  const events: PlatformBridgeVisualEvent[] = [];
  for (const agent of seated) {
    const report = freshReport(agent, now);
    const before = prev?.agents.find((a) => a.id === agent.id);
    const prevReport = before ? freshReport(before, now) : null;
    if (report && reportKey(report) !== reportKey(prevReport)) events.push(statusEvent(agent, report, locale));
  }
  if (!prev) return events;
  const seen = new Set(prev.approvals.map((a) => a.id));
  for (const ap of next.approvals) {
    if (ap.status !== 'pending' || seen.has(ap.id) || !seatedIds.has(ap.agentId)) continue;
    events.push({ agentId: mooncrewActorId(ap.agentId), action: 'APPROVAL_REQUEST', sourceApp: SOURCE_APP, title: ap.title });
  }
  return events;
}

/** Pill above each AI: a pending approval wins, then the fresh self-report, else "waiting". */
export function mooncrewStatusChips(
  snapshot: MooncrewOfficeSnapshot,
  now: Date,
  locale: 'ko' | 'en' = 'ko'
): Record<string, ActorStatusChip> {
  const en = locale === 'en';
  const chips: Record<string, ActorStatusChip> = {};
  for (const agent of seatedAgents(snapshot.agents)) {
    const pending = snapshot.approvals.filter((a) => a.agentId === agent.id && a.status === 'pending').length;
    const report = freshReport(agent, now);
    const statusText = report
      ? (report.note || (en ? (report.status === 'working' ? 'Working' : report.status === 'break' ? 'On break' : 'Blocked') : STATUS_KO[report.status]))
      : '';
    chips[mooncrewActorId(agent.id)] =
      pending > 0
        ? {
            tone: 'approval',
            text: en ? `${pending} approval${pending === 1 ? '' : 's'}` : `승인 요청 ${pending}건`,
            source: 'measured',
          }
        : report
          ? { tone: report.status, text: statusText, source: 'self_reported' }
          : { tone: 'idle', text: en ? IDLE_LABEL.en : IDLE_KO, source: 'not_connected' };
  }
  return chips;
}

/** Boardroom OLED summary for Mooncrew tenants (never falls back to iNVTRY's 6 integration tiles). */
export function buildMooncrewOledSummary(
  snapshot: MooncrewOfficeSnapshot,
  now: Date,
  locale: 'ko' | 'en' = 'ko'
): MooncrewOledSummary {
  let workingCount = 0;
  let breakCount = 0;
  let blockedCount = 0;
  let notConnectedCount = 0;
  for (const agent of snapshot.agents) {
    const report = freshReport(agent, now);
    if (!report) notConnectedCount += 1;
    else if (report.status === 'working') workingCount += 1;
    else if (report.status === 'break') breakCount += 1;
    else blockedCount += 1;
  }
  const chips = mooncrewStatusChips(snapshot, now, locale);
  const items: MooncrewOledItem[] = seatedAgents(snapshot.agents).map((agent) => {
    const chip = chips[mooncrewActorId(agent.id)];
    return {
      name: agent.displayName,
      tone: chip?.tone ?? 'idle',
      statusText: chip?.text ?? (locale === 'en' ? IDLE_LABEL.en : IDLE_KO),
    };
  });
  return {
    connectedAgents: snapshot.agents.length,
    pendingApprovals: snapshot.approvals.filter((a) => a.status === 'pending').length,
    workingCount,
    breakCount,
    blockedCount,
    notConnectedCount,
    items,
  };
}

export function mooncrewHeadline(
  snapshot: MooncrewOfficeSnapshot,
  now: Date,
  locale: 'ko' | 'en' = 'ko'
): string {
  const en = locale === 'en';
  if (snapshot.agents.length === 0) {
    return en
      ? 'No AI connected yet. Connect your first teammate in /hq'
      : '연결된 AI가 아직 없어요. /hq에서 첫 동료를 연결하세요';
  }
  const summary = buildMooncrewOledSummary(snapshot, now, locale);
  if (en) {
    const parts = [`${summary.connectedAgents} AI`];
    if (summary.pendingApprovals > 0) parts.push(`${summary.pendingApprovals} approval${summary.pendingApprovals === 1 ? '' : 's'}`);
    if (summary.blockedCount > 0) parts.push(`${summary.blockedCount} blocked`);
    else if (summary.workingCount > 0) parts.push(`${summary.workingCount} working`);
    else if (summary.breakCount > 0) parts.push(`${summary.breakCount} on break`);
    if (summary.notConnectedCount > 0) parts.push(`${IDLE_LABEL.en} ${summary.notConnectedCount}`);
    return parts.join(' · ');
  }
  const parts = [`AI ${summary.connectedAgents}명`];
  if (summary.pendingApprovals > 0) parts.push(`승인 요청 ${summary.pendingApprovals}건`);
  if (summary.blockedCount > 0) parts.push(`막힘 ${summary.blockedCount}명`);
  else if (summary.workingCount > 0) parts.push(`작업 중 ${summary.workingCount}명`);
  else if (summary.breakCount > 0) parts.push(`휴식 중 ${summary.breakCount}명`);
  if (summary.notConnectedCount > 0) parts.push(`${IDLE_KO} ${summary.notConnectedCount}명`);
  return parts.join(' · ');
}

export function mooncrewHeadlineKo(snapshot: MooncrewOfficeSnapshot, now: Date): string {
  return mooncrewHeadline(snapshot, now, 'ko');
}

const REFRESH_EVENT_TYPES = new Set(['agent.created', 'agent.status', 'approval.created', 'approval.decided', 'appearance.accepted']);

export const MOONCREW_PANEL_APPROVAL_LIMIT = 5;

const LONG_DETAIL_CHARS = 160;
const LONG_DETAIL_LINES = 4;

/** A detail this long starts folded, and can be approved only once it has been opened. */
export function isLongApprovalDetail(detail: string): boolean {
  return Array.from(detail).length > LONG_DETAIL_CHARS || detail.split('\n').length > LONG_DETAIL_LINES;
}

/** "12월 28일 16:02" (or "Dec 28, 16:02" in English) in the reader's own time zone; empty when unreadable. */
export function approvalTime(
  createdAt: string | undefined,
  locale: 'ko' | 'en' = 'ko',
  timeZone?: string,
): string {
  const at = new Date(createdAt ?? '');
  if (Number.isNaN(at.getTime())) return '';
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'ko-KR', {
    month: locale === 'en' ? 'short' : 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(at);
}

/** "12월 28일 16:02" in the reader's own time zone; empty when the time is missing or unreadable. */
export function approvalTimeKo(createdAt: string | undefined, timeZone?: string): string {
  return approvalTime(createdAt, 'ko', timeZone);
}

export function mooncrewHiddenApprovalsCount(totalApprovals: number): number {
  return Math.max(0, totalApprovals - MOONCREW_PANEL_APPROVAL_LIMIT);
}

export type MooncrewOfficeLoadState =
  | { readonly kind: 'closed' | 'signed-out' | 'error' }
  | ({ readonly kind: 'ready'; readonly workspaceId: string } & MooncrewOfficeSnapshot);

export interface MooncrewOfficeCanvasTarget {
  applyOfficePack: (pack: OfficePackManifest) => void;
  handlePlatformBridgeEvent: (ev: PlatformBridgeVisualEvent) => void;
  setActorStatusChips: (chips: Readonly<Record<string, ActorStatusChip>>) => void;
}

const mooncrewRosterKey = (agents: readonly MooncrewOfficeAgent[]) =>
  agents.map((a) => `${a.id}:${a.displayName}:${a.toolKind}:${a.character ?? ''}`).join(',');

export function applyMooncrewOfficeLoad(opts: {
  readonly load: MooncrewOfficeLoadState;
  readonly basePack: OfficePackManifest;
  readonly state: { prev: MooncrewOfficeSnapshot | null; rosterKey: string | null };
  readonly ctrl: MooncrewOfficeCanvasTarget | null;
  readonly setPack: (pack: OfficePackManifest) => void;
  readonly setLatestHeadline: (text: string) => void;
  readonly headlines: Readonly<Record<'closed' | 'signed-out' | 'error', string>>;
  readonly locale?: 'ko' | 'en';
  readonly now?: Date;
}): void {
  const { load, basePack, state, ctrl, setPack, setLatestHeadline, headlines, locale = 'ko' } = opts;
  const now = opts.now ?? new Date();
  if (load.kind !== 'ready') {
    state.prev = null;
    state.rosterKey = null;
    // A fixed time: every failing poll gives the same empty pack, which the canvas skips.
    const emptyPack = buildMooncrewOfficePack(basePack, { workspaceId: 'none', agents: [] }, new Date(0));
    setPack(emptyPack);
    ctrl?.applyOfficePack(emptyPack);
    ctrl?.setActorStatusChips({});
    setLatestHeadline(headlines[load.kind]);
    return;
  }
  const nextRosterKey = mooncrewRosterKey(load.agents);
  if (nextRosterKey !== state.rosterKey) {
    state.rosterKey = nextRosterKey;
    const pack = buildMooncrewOfficePack(basePack, load, now);
    setPack(pack);
    ctrl?.applyOfficePack(pack);
  }
  setLatestHeadline(mooncrewHeadline(load, now, locale));
  if (!ctrl) return; // canvas not ready: diff again on the next read so no event is lost
  for (const ev of mooncrewBridgeEvents(state.prev, load, now, locale)) ctrl.handlePlatformBridgeEvent(ev);
  ctrl.setActorStatusChips(mooncrewStatusChips(load, now, locale));
  state.prev = load;
}

/** True when a realtime socket message means the office should re-read the workspace now. */
export function isMooncrewRefreshMessage(raw: unknown): boolean {
  if (typeof raw !== 'string' || raw.length > 8192) return false;
  try {
    const msg = JSON.parse(raw) as { kind?: unknown; event?: { type?: unknown } };
    return msg.kind === 'event' && typeof msg.event?.type === 'string' && REFRESH_EVENT_TYPES.has(msg.event.type);
  } catch {
    return false;
  }
}

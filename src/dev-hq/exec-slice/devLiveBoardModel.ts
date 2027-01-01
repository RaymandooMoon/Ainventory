import { HQ_AGENT_SYMBOLS } from '../../shared/hqAgentEvent.ts';
import type { HqAgentSourceKind, HqAgentState } from '../../shared/hqAgentEvent.ts';
import { BOARD_ACTIVITY_COPY } from '../devHqCopy.ts';
import type { DevHqLiveTaskDto, DevHqLocale } from '../devHqTypes.ts';

/** Types and plain-text rules for the live development board in /dev. No React here, so tests can read it. */

export type CheckState = 'passed' | 'running' | 'failed' | 'cancelled' | 'unknown' | 'none' | 'unreadable';
export type DeployState = 'live' | 'waiting' | 'not_needed' | 'unknown';
export type TaskState = 'working' | 'needs_you' | 'waiting' | 'blocked' | 'done';

export interface BoardChecks {
  readonly state: CheckState;
  readonly failed: readonly string[];
  readonly atIso: string | null;
}

export interface BoardRepo {
  readonly id: string;
  readonly labelKo: string;
  readonly status: 'ok' | 'error';
  readonly reason: string | null;
  readonly stale?: boolean;
  readonly measuredAtIso: string;
  readonly openPrsTruncated?: boolean;
  readonly openPrs?: readonly {
    readonly number: number;
    readonly title: string;
    readonly url: string | null;
    readonly draft: boolean;
    readonly updatedAtIso: string | null;
    readonly checks: BoardChecks;
  }[];
  readonly merged?: readonly {
    readonly number: number;
    readonly title: string;
    readonly url: string | null;
    readonly mergedAtIso: string | null;
    readonly deploy: readonly { readonly target: string; readonly labelKo: string; readonly state: DeployState }[];
  }[];
  readonly mergedReason?: string | null;
  readonly production?: readonly {
    readonly target: string;
    readonly labelKo: string;
    readonly ok: boolean;
    readonly reason: string | null;
    readonly sha: string | null;
    readonly title: string | null;
    readonly deployedAtIso: string | null;
  }[];
  readonly mainChecks?: BoardChecks;
  readonly failures?: readonly {
    readonly name: string;
    readonly where: string;
    readonly url: string | null;
    readonly failedAtIso: string | null;
    readonly retrying: boolean;
  }[];
  readonly failuresReason?: string | null;
  readonly failuresSinceIso?: string | null;
}

export interface BoardClaude {
  readonly status: 'ok' | 'not_connected' | 'empty' | 'unreadable' | 'invalid';
  readonly writtenAtIso: string | null;
  readonly tasks: readonly {
    readonly title: string;
    readonly project: string;
    readonly state: TaskState;
    readonly step: string;
    readonly needs: string;
    readonly updatedAtIso: string | null;
  }[];
  readonly engines: readonly {
    readonly name: string;
    readonly fiveHourLeftPct: number | null;
    readonly weeklyLeftPct: number | null;
    readonly measuredAtIso: string | null;
  }[];
}

export interface DevBoardDto {
  readonly ok: true;
  readonly generatedAtIso: string;
  readonly github: { readonly auth: string; readonly refreshSeconds: number; readonly repos: readonly BoardRepo[] };
  readonly approvals: {
    readonly measuredAtIso: string;
    readonly count: number;
    readonly items: readonly { readonly id: string; readonly title: string; readonly createdAtIso: string | null }[];
  };
  /** Added by the edge worker. Missing when the page talks to the API directly. */
  readonly claude?: BoardClaude;
  readonly activity?: BoardActivity | null;
  readonly lines?: readonly BoardLine[];
  readonly speakersWithLines?: readonly Speaker[];
}

export const NO_CLAUDE: BoardClaude = { status: 'not_connected', writtenAtIso: null, tasks: [], engines: [] };
export const TASKS_OLD_AFTER_MS = 6 * 60 * 60_000;

const READ_REASONS: Record<string, string> = {
  NO_ACCESS: '이 저장소를 읽을 권한이 없어요',
  TOKEN_NEEDED: '비공개 저장소라 GitHub 읽기 토큰이 필요해요',
  TOKEN_REJECTED: 'GitHub가 토큰을 거절했어요',
  RATE_LIMITED: 'GitHub 조회 한도를 다 썼어요',
  UNREACHABLE: 'GitHub에 연결하지 못했어요',
  GITHUB_ERROR: 'GitHub가 오류를 돌려줬어요',
};

const CLAUDE_REASONS: Record<string, string> = {
  not_connected: '작업 목록이 아직 연결되지 않았어요',
  empty: '작업 목록이 아직 기록되지 않았어요',
  unreadable: '작업 목록을 읽지 못했어요',
  invalid: '작업 목록 형식이 맞지 않아 표시하지 않았어요',
};

export const TASK_STATE_KO: Record<TaskState, string> = {
  working: '작업 중',
  needs_you: '내 확인 필요',
  waiting: '대기',
  blocked: '막힘',
  done: '완료',
};

export const TASK_STATE_EN: Record<TaskState, string> = {
  working: 'Working',
  needs_you: 'Needs your input',
  waiting: 'Waiting',
  blocked: 'Blocked',
  done: 'Done',
};

export function taskStateLabel(state: TaskState, locale: DevHqLocale = 'ko'): string {
  return locale === 'en' ? TASK_STATE_EN[state] : TASK_STATE_KO[state];
}

export const CHECK_STATE_KO: Record<CheckState, string> = {
  passed: '통과',
  running: '진행 중',
  failed: '실패',
  cancelled: '취소됨',
  unknown: '결과 불명',
  none: '최근 기록 없음',
  unreadable: '읽지 못함',
};

export const CHECK_STATE_EN: Record<CheckState, string> = {
  passed: 'Passed',
  running: 'Running',
  failed: 'Failed',
  cancelled: 'Cancelled',
  unknown: 'Unknown',
  none: 'No recent run',
  unreadable: 'Unreadable',
};

export function checkStateLabel(state: CheckState, locale: DevHqLocale = 'ko'): string {
  return locale === 'en' ? CHECK_STATE_EN[state] : CHECK_STATE_KO[state];
}

export function readReasonText(reason: string | null | undefined, locale: DevHqLocale = 'ko'): string {
  const table: Record<string, string> = BOARD_ACTIVITY_COPY[locale].readReasons;
  return (reason && Object.hasOwn(table, reason) ? table[reason] : undefined) || table.FALLBACK;
}

export function claudeReasonText(status: string, locale: DevHqLocale = 'ko'): string {
  const table: Record<string, string> = BOARD_ACTIVITY_COPY[locale].claudeReasons;
  return (Object.hasOwn(table, status) ? table[status] : undefined) || table.FALLBACK;
}

export function readReasonKo(reason: string | null | undefined): string {
  return READ_REASONS[reason || ''] || '읽지 못했어요';
}

export function claudeReasonKo(status: string): string {
  return CLAUDE_REASONS[status] || '작업 목록을 읽지 못했어요';
}

const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
const CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit' });

/** Seoul time: `06:41` today, `12/21 06:41` on another day. */
export function seoulTime(iso: string | null | undefined, now: number = Date.now(), locale: DevHqLocale = 'ko'): string {
  const ms = Date.parse(iso || '');
  if (!Number.isFinite(ms)) return BOARD_ACTIVITY_COPY[locale].timeKinds.missing;
  const day = DAY.format(ms);
  const clock = CLOCK.format(ms);
  return day === DAY.format(now) ? clock : `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} ${clock}`;
}

/** What a merge's deploy column says. */
export function deployText(
  deploy: readonly { labelKo: string; state: DeployState }[],
  locale: DevHqLocale = 'ko',
): { text: string; waiting: boolean } {
  const en = locale === 'en';
  if (deploy.length === 0) return { text: en ? 'No deploy record' : '배포 기록 없음', waiting: false };
  const waiting = deploy.filter((d) => d.state === 'waiting').map((d) => d.labelKo);
  if (waiting.length > 0) {
    return {
      text: en ? `${waiting.join(' · ')} deploy pending` : `${waiting.join('·')} 배포 대기`,
      waiting: true,
    };
  }
  if (deploy.some((d) => d.state === 'unknown')) return { text: en ? 'Could not verify' : '확인하지 못함', waiting: false };
  if (deploy.every((d) => d.state === 'not_needed')) return { text: en ? 'Nothing to deploy' : '배포할 것 없음', waiting: false };
  return { text: en ? 'Live' : '라이브', waiting: false };
}

export function deployTextKo(deploy: readonly { labelKo: string; state: DeployState }[]): { text: string; waiting: boolean } {
  return deployText(deploy, 'ko');
}

export interface BoardCounts {
  /** null = could not be read, never shown as 0. */
  readonly working: number | null;
  readonly needsYou: number | null;
  readonly openPrs: number | null;
  readonly openPrsPartial?: boolean;
  readonly failing: number | null;
  /** Repositories with something unread, so the PR or failure counts do not cover them fully. */
  readonly missingRepos: readonly string[];
  /** Korean reason per repo whose checks could not be read, e.g. '케미: 검사 기록을 읽을 권한이 없어요'. */
  readonly missingReasons: readonly string[];
}

const MISSING_REASON_KO: Record<string, string> = {
  TOKEN_NEEDED: '현황판 전용 GitHub 읽기 토큰이 아직 등록되지 않았어요',
  NO_ACCESS: '등록된 토큰에 이 저장소의 검사 기록을 읽을 권한이 없어요',
  TOKEN_REJECTED: 'GitHub가 토큰을 받지 않았어요(만료 또는 폐기)',
  RATE_LIMITED: 'GitHub 호출 한도에 걸려 잠시 뒤 다시 읽어요',
  UNREACHABLE: 'GitHub에 연결하지 못했어요',
  GITHUB_ERROR: 'GitHub가 오류로 답했어요',
};

export function missingReasonText(code: string | null | undefined, locale: DevHqLocale = 'ko'): string {
  const table: Record<string, string> = BOARD_ACTIVITY_COPY[locale].missingReasons;
  return (code && Object.hasOwn(table, code) ? table[code] : undefined) || table.FALLBACK;
}

export function missingReasonKo(code: string | null): string {
  return (code && MISSING_REASON_KO[code]) || '읽지 못한 이유를 받지 못했어요';
}

export type BoardDatumKind =
  | 'github_repo'
  | 'github_pr'
  | 'github_check'
  | 'github_deploy'
  | 'claude_task'
  | 'claude_engine'
  | 'engine_activity'
  | 'approval';

export interface BoardSourceInput {
  readonly kind: BoardDatumKind;
  readonly readable: boolean;
  readonly reason?: string | null;
  readonly reasonText?: string | null;
  readonly useMissingReason?: boolean;
  readonly timestampIso?: string | null;
  readonly outcome?:
    | CheckState
    | DeployState
    | DevHqLiveTaskDto['outcome']
    | TaskState
    | 'ok'
    | null
    | undefined;
  readonly expectsOutcome?: boolean;
  readonly locale?: DevHqLocale;
}

export interface BoardSourceInfo {
  readonly kind: HqAgentSourceKind;
  readonly timestampIso: string | null;
  readonly timeKind: 'measured' | 'written' | 'none';
  readonly reason: string | null;
  readonly missingTime: boolean;
  readonly missingOutcome: boolean;
  readonly srText: string;
}

const SELF_REPORTED_DATUM_KINDS: ReadonlySet<BoardDatumKind> = new Set([
  'claude_task',
  'claude_engine',
  'engine_activity',
]);

/** Maps each board datum to its honest source symbol, timestamp kind, and screen-reader text. */
export function resolveBoardSource(input: BoardSourceInput, now: number = Date.now()): BoardSourceInfo {
  const locale: DevHqLocale = input.locale ?? 'ko';
  const copy = BOARD_ACTIVITY_COPY[locale];
  const labelOf = (k: HqAgentSourceKind) => copy.sourceKey.labels[k];
  const isSelfReported = SELF_REPORTED_DATUM_KINDS.has(input.kind);
  const validTime = isIso(input.timestampIso);
  const timestampIso = validTime ? input.timestampIso! : null;
  const baseTimeKind: 'measured' | 'written' = isSelfReported ? 'written' : 'measured';

  if (!input.readable || input.outcome === 'unreadable') {
    const reason =
      input.reasonText?.trim() ||
      (input.kind === 'claude_task' || input.kind === 'claude_engine'
        ? claudeReasonText(input.reason || 'unreadable', locale)
        : input.useMissingReason
          ? missingReasonText(input.reason, locale)
          : readReasonText(input.reason, locale));
    return {
      kind: 'not_connected',
      timestampIso,
      timeKind: validTime ? baseTimeKind : 'none',
      reason,
      missingTime: !validTime,
      missingOutcome: false,
      srText: `${labelOf('not_connected')} · ${reason}`,
    };
  }

  const missingTime = !validTime;
  const missingOutcome =
    input.outcome === 'unknown' ||
    Boolean(input.expectsOutcome && (input.outcome === null || input.outcome === undefined));

  if (missingTime || missingOutcome) {
    const parts: string[] = [];
    if (missingTime) parts.push(copy.timeKinds.missing);
    if (missingOutcome) parts.push(copy.outcomeMissing);
    const reason = parts.join(' · ');
    return {
      kind: 'unknown',
      timestampIso,
      timeKind: validTime ? baseTimeKind : 'none',
      reason,
      missingTime,
      missingOutcome,
      srText: `${labelOf('unknown')} · ${reason}`,
    };
  }

  const kind: HqAgentSourceKind = isSelfReported ? 'self_reported' : 'measured';
  const timeText = `${seoulTime(timestampIso, now)} ${copy.timeKinds[baseTimeKind]}`;
  return {
    kind,
    timestampIso,
    timeKind: baseTimeKind,
    reason: null,
    missingTime: false,
    missingOutcome: false,
    srText: `${labelOf(kind)} · ${timeText}`,
  };
}

export type MappedTaskOutcomeState = 'done' | 'failed' | 'stopped' | 'unknown';

/** Never maps failed, skipped, cancelled, unknown, or missing outcome to done. */
export function mapTaskOutcomeToState(
  outcome: DevHqLiveTaskDto['outcome'] | string | null | undefined,
): MappedTaskOutcomeState {
  if (outcome === 'success') return 'done';
  if (outcome === 'failed') return 'failed';
  if (outcome === 'skipped' || outcome === 'cancelled') return 'stopped';
  return 'unknown';
}

export function checkStateToSymbolState(state: CheckState): HqAgentState {
  if (state === 'passed') return 'done';
  if (state === 'running') return 'working';
  if (state === 'failed') return 'failed';
  if (state === 'cancelled') return 'stopped';
  return 'unknown';
}

export interface LiveTaskDisplay {
  readonly id: string;
  readonly title: string;
  readonly source: BoardSourceInfo;
  readonly outcomeState: MappedTaskOutcomeState | null;
  readonly outcomeLabel: string | null;
  readonly timeText: string;
  readonly timestampIso: string | null;
}

export function mapLiveTaskToDisplay(
  task: DevHqLiveTaskDto,
  locale: DevHqLocale = 'ko',
  now: number = Date.now(),
): LiveTaskDisplay {
  const copy = BOARD_ACTIVITY_COPY[locale];
  const isEnded = task.status === 'RECENT_COMPLETED';
  const outcomeState = isEnded ? mapTaskOutcomeToState(task.outcome) : null;
  const outcomeDetail =
    isEnded && (task.outcome === 'skipped' || task.outcome === 'cancelled')
      ? copy.outcomeDetail[task.outcome]
      : null;
  const outcomeLabel = outcomeState
    ? outcomeDetail
      ? `${HQ_AGENT_SYMBOLS.state[outcomeState].label[locale]} (${outcomeDetail})`
      : HQ_AGENT_SYMBOLS.state[outcomeState].label[locale]
    : null;
  const validTime = isIso(task.timestamp);
  const timestampIso = validTime ? task.timestamp : null;
  const timeText = validTime ? seoulTime(task.timestamp, now) : copy.timeKinds.missing;

  let source: BoardSourceInfo;
  if (task.evidence !== 'measured' && task.evidence !== 'self_reported') {
    const parts: string[] = [];
    if (!validTime) parts.push(copy.timeKinds.missing);
    parts.push(copy.outcomeMissing);
    const reason = parts.join(' · ');
    source = {
      kind: 'unknown',
      timestampIso,
      timeKind: 'none',
      reason,
      missingTime: !validTime,
      missingOutcome: true,
      srText: `${copy.sourceKey.labels.unknown} · ${reason}`,
    };
  } else {
    source = resolveBoardSource(
      {
        kind: task.evidence === 'measured' ? 'github_check' : 'engine_activity',
        readable: true,
        timestampIso: task.timestamp,
        outcome: isEnded ? (outcomeState === 'unknown' ? 'unknown' : task.outcome) : undefined,
        expectsOutcome: isEnded,
        locale,
      },
      now,
    );
  }

  return {
    id: task.id,
    title: locale === 'en' ? task.titleEn : task.titleKo,
    source,
    outcomeState,
    outcomeLabel,
    timeText,
    timestampIso,
  };
}

export function newestValidIso(values: readonly (string | null | undefined)[]): string | null {
  let bestIso: string | null = null;
  let bestMs = -Infinity;
  for (const val of values) {
    if (!isIso(val)) continue;
    const ms = Date.parse(val!);
    if (ms >= bestMs) {
      bestMs = ms;
      bestIso = val!;
    }
  }
  return bestIso;
}

export interface BoardKeyCounts {
  readonly measured: number;
  readonly selfReported: number;
  readonly notConnected: number;
  readonly unknown: number;
  readonly notConnectedReasons: readonly string[];
}

function createKeyCounter() {
  let measured = 0;
  let selfReported = 0;
  let notConnected = 0;
  let unknown = 0;
  const reasons: string[] = [];
  return {
    add(info: BoardSourceInfo) {
      if (info.kind === 'measured') measured += 1;
      else if (info.kind === 'self_reported') selfReported += 1;
      else if (info.kind === 'not_connected') {
        notConnected += 1;
        if (info.reason && !reasons.includes(info.reason)) reasons.push(info.reason);
      } else if (info.kind === 'unknown') {
        unknown += 1;
      }
    },
    addNotConnected(reason: string) {
      notConnected += 1;
      if (reason && !reasons.includes(reason)) reasons.push(reason);
    },
    result(): BoardKeyCounts {
      return { measured, selfReported, notConnected, unknown, notConnectedReasons: reasons };
    },
  };
}

/** Counts every data item on the development board by source. Never counts staged animation. */
export function computeBoardKeyCounts(input: {
  readonly board: DevBoardDto | null;
  readonly status: 'loading' | 'locked' | 'ready' | 'error';
  readonly lock: DevBoardLock | null;
  readonly activityEntries?: BoardActivityEntries;
  readonly recentEndedTasks?: readonly DevHqLiveTaskDto[];
  readonly locale?: DevHqLocale;
  readonly now?: number;
}): BoardKeyCounts {
  const locale: DevHqLocale = input.locale ?? 'ko';
  const now = input.now ?? Date.now();
  const copy = BOARD_ACTIVITY_COPY[locale];
  const counter = createKeyCounter();
  const { board } = input;

  if (!board) {
    if (input.status === 'locked') {
      counter.addNotConnected(copy.lockedReason[input.lock?.kind ?? 'signed_out']);
    } else if (input.status === 'error') {
      counter.addNotConnected(copy.errorReason);
    }
    for (const task of input.recentEndedTasks ?? []) {
      counter.add(mapLiveTaskToDisplay(task, locale, now).source);
    }
    return counter.result();
  }

  for (const repo of board.github.repos) {
    if (repo.status !== 'ok') {
      counter.add(resolveBoardSource({ kind: 'github_repo', readable: false, reason: repo.reason, timestampIso: repo.measuredAtIso, locale }, now));
      continue;
    }
    if (repo.failuresReason) {
      counter.add(resolveBoardSource({ kind: 'github_check', readable: false, reason: repo.failuresReason, timestampIso: repo.measuredAtIso, locale }, now));
    } else if ((repo.failures ?? []).length > 0) {
      for (const f of repo.failures ?? []) {
        counter.add(resolveBoardSource({ kind: 'github_check', readable: true, timestampIso: f.failedAtIso, outcome: 'failed', locale }, now));
      }
    } else {
      counter.add(resolveBoardSource({ kind: 'github_check', readable: true, timestampIso: repo.measuredAtIso, outcome: 'passed', locale }, now));
    }
    for (const pr of repo.openPrs ?? []) {
      counter.add(resolveBoardSource({ kind: 'github_pr', readable: pr.checks.state !== 'unreadable', timestampIso: pr.updatedAtIso, outcome: pr.checks.state, locale }, now));
    }
    if (repo.mergedReason) {
      counter.add(resolveBoardSource({ kind: 'github_pr', readable: false, reason: repo.mergedReason, timestampIso: repo.measuredAtIso, locale }, now));
    } else {
      for (const pr of repo.merged ?? []) {
        const hasUnknownDeploy = pr.deploy.some((d) => d.state === 'unknown');
        counter.add(resolveBoardSource({ kind: 'github_pr', readable: true, timestampIso: pr.mergedAtIso, outcome: hasUnknownDeploy ? 'unknown' : 'passed', locale }, now));
      }
    }
    for (const p of repo.production ?? []) {
      counter.add(resolveBoardSource({ kind: 'github_deploy', readable: p.ok, reason: p.reason, timestampIso: p.deployedAtIso, outcome: p.sha ? 'live' : 'unknown', expectsOutcome: true, locale }, now));
    }
    if (repo.mainChecks) {
      counter.add(resolveBoardSource({ kind: 'github_check', readable: repo.mainChecks.state !== 'unreadable', timestampIso: repo.mainChecks.atIso ?? repo.measuredAtIso, outcome: repo.mainChecks.state, expectsOutcome: true, locale }, now));
    }
  }

  const claude = board.claude ?? NO_CLAUDE;
  if (claude.status !== 'ok') {
    counter.add(resolveBoardSource({ kind: 'claude_task', readable: false, reason: claude.status, timestampIso: claude.writtenAtIso, locale }, now));
  } else {
    for (const t of claude.tasks) {
      counter.add(resolveBoardSource({ kind: 'claude_task', readable: true, timestampIso: t.updatedAtIso ?? claude.writtenAtIso, outcome: t.state, locale }, now));
    }
  }
  for (const e of claude.engines) {
    const anyQuota = e.fiveHourLeftPct !== null || e.weeklyLeftPct !== null;
    counter.add(resolveBoardSource({ kind: 'claude_engine', readable: anyQuota, reason: anyQuota ? undefined : 'unreadable', timestampIso: e.measuredAtIso ?? claude.writtenAtIso, locale }, now));
  }

  if (board.approvals.items.length > 0) {
    for (const a of board.approvals.items) {
      counter.add(resolveBoardSource({ kind: 'approval', readable: true, timestampIso: a.createdAtIso ?? board.approvals.measuredAtIso, locale }, now));
    }
  } else {
    counter.add(resolveBoardSource({ kind: 'approval', readable: true, timestampIso: board.approvals.measuredAtIso, locale }, now));
  }

  if (input.activityEntries) {
    for (const entry of input.activityEntries.needsYou) counter.add(entry.source);
    for (const entry of input.activityEntries.rows) counter.add(entry.source);
  }
  for (const task of input.recentEndedTasks ?? []) {
    counter.add(mapLiveTaskToDisplay(task, locale, now).source);
  }

  return counter.result();
}

/** Public-view key counts from sanitized live operations only. Never counts staged animation. */
export function computePublicKeyCounts(input: {
  readonly activeTasks: readonly DevHqLiveTaskDto[];
  readonly recentEndedTasks: readonly DevHqLiveTaskDto[];
  readonly loadError?: boolean;
  readonly locale?: DevHqLocale;
  readonly now?: number;
}): BoardKeyCounts {
  const locale: DevHqLocale = input.locale ?? 'ko';
  const now = input.now ?? Date.now();
  const copy = BOARD_ACTIVITY_COPY[locale];
  const counter = createKeyCounter();
  if (input.loadError) {
    counter.addNotConnected(copy.errorReason);
  }
  for (const task of input.activeTasks) {
    counter.add(mapLiveTaskToDisplay(task, locale, now).source);
  }
  for (const task of input.recentEndedTasks) {
    counter.add(mapLiveTaskToDisplay(task, locale, now).source);
  }
  return counter.result();
}

export function formatOpenPrCount(counts: BoardCounts, locale: DevHqLocale): string {
  if (counts.openPrs === null) return '–';
  if (!counts.openPrsPartial) return String(counts.openPrs);
  return locale === 'ko' ? `${counts.openPrs}건 이상` : `${counts.openPrs} or more`;
}

export function boardCounts(board: DevBoardDto, locale: DevHqLocale = 'ko'): BoardCounts {
  const claude = board.claude ?? NO_CLAUDE;
  const readable = board.github.repos.filter((r) => r.status === 'ok');
  // A stale repo carries the last good list after a failed read, so it is not a current number.
  const prRepos = readable.filter(r => !r.stale && Array.isArray(r.openPrs));
  const partial = prRepos.length !== board.github.repos.length || prRepos.some(r => r.openPrsTruncated);
  const total = prRepos.reduce((n, r) => n + (r.openPrs?.length ?? 0), 0);
  const withChecks = readable.filter((r) => !r.stale && !r.failuresReason);
  return {
    working: claude.status === 'ok' ? claude.tasks.filter((t) => t.state === 'working').length : null,
    needsYou:
      claude.status === 'ok' ? claude.tasks.filter((t) => t.state === 'needs_you').length + board.approvals.count : null,
    openPrs: prRepos.length && (!partial || total > 0) ? total : null,
    ...(partial && total > 0 ? { openPrsPartial: true } : {}),
    failing: withChecks.length > 0 ? withChecks.reduce((n, r) => n + (r.failures?.length ?? 0), 0) : null,
    missingRepos: board.github.repos.filter((r) => !withChecks.includes(r)).map((r) => r.labelKo),
    missingReasons: board.github.repos
      .filter((r) => !withChecks.includes(r))
      .map((r) => `${r.labelKo}: ${missingReasonText((r as { failuresReason?: string | null; reason?: string | null }).failuresReason ?? (r as { reason?: string | null }).reason ?? null, locale)}`),
  };
}

export function isDevBoardDto(value: unknown): value is DevBoardDto {
  const v = value as DevBoardDto | null;
  return Boolean(v && v.ok === true && isIso(v.generatedAtIso) && Array.isArray(v.github?.repos) &&
    Array.isArray(v.approvals?.items) && (v.activity == null || validActivity(v.activity)) &&
    (v.lines === undefined || (Array.isArray(v.lines) && v.lines.length <= 40 && v.lines.every(validLine))) &&
    (v.speakersWithLines === undefined || (Array.isArray(v.speakersWithLines) &&
      v.speakersWithLines.length <= Object.keys(ACTOR_IDS).length && v.speakersWithLines.every(validSpeaker))));
}

export type DevBoardLock =
  | { readonly kind: 'signed_out' }
  /** Google answered, but this browser did not send the session back. */
  | { readonly kind: 'session_missing' }
  | { readonly kind: 'other_account'; readonly account: string | null };

/** Reads why the API refused the board, so the page can say it instead of asking to sign in again. */
export function readBoardLock(body: unknown, cameBackFromSignIn: boolean): DevBoardLock {
  const refusal = (body && typeof body === 'object' ? body : {}) as { reason?: unknown; account?: unknown };
  if (refusal.reason === 'NOT_CHAIRMAN_ACCOUNT') {
    return { kind: 'other_account', account: typeof refusal.account === 'string' ? refusal.account : null };
  }
  return { kind: cameBackFromSignIn ? 'session_missing' : 'signed_out' };
}

const ENGINES = ['Claude', 'OpenCode', 'Gemini', 'Astra', 'Dot'] as const;
type Engine = typeof ENGINES[number];
const ROLE_NAMES = { anchor: 'Anchor', mirror: 'Mirror', forge: 'Forge', design: 'Prism' } as const;
type Role = keyof typeof ROLE_NAMES;
type Action = keyof typeof BOARD_ACTIVITY_COPY.ko.actions;
export const ACTIVITY_TTL_MS = 10 * 60_000;

interface TaskDetails {
  readonly label: string;
  readonly task: string;
  readonly pr: number | null;
}

export interface BoardActor extends TaskDetails {
  readonly role: Role;
  readonly action: Action;
  readonly phase: 'start' | 'heartbeat' | 'end';
  readonly sinceIso: string;
  readonly lastSeenIso: string;
  readonly lastDone: (TaskDetails & { readonly ok: boolean; readonly atIso: string }) | null;
}

export interface BoardActivity {
  readonly writtenAtIso: string;
  readonly actors: Readonly<Partial<Record<Engine, BoardActor>>>;
  readonly needsYou: readonly string[];
  readonly needsYouAtIso: string | null;
}

function isIso(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return false;
  const day = value.slice(0, 10);
  return Number.isFinite(Date.parse(value)) && new Date(day).toISOString().startsWith(day);
}

function validDetails(details: TaskDetails): boolean {
  return typeof details?.task === 'string' && typeof details.label === 'string' &&
    (details.pr === null || (Number.isSafeInteger(details.pr) && details.pr > 0));
}

function validActivity(activity: BoardActivity): boolean {
  const { actors, needsYou, needsYouAtIso, writtenAtIso } = activity;
  if (!isIso(writtenAtIso) || (needsYouAtIso !== null && !isIso(needsYouAtIso)) ||
      !Array.isArray(needsYou) || !needsYou.every(item => typeof item === 'string') ||
      !actors || typeof actors !== 'object' || Array.isArray(actors)) return false;
  return Object.entries(actors).every(([engine, actor]) => {
    if (!ENGINES.some(name => name === engine) || !validDetails(actor)) return false;
    const { role, action, phase, sinceIso, lastSeenIso, lastDone } = actor;
    return typeof role === 'string' && Object.hasOwn(ROLE_NAMES, role) &&
      typeof action === 'string' && Object.hasOwn(BOARD_ACTIVITY_COPY.ko.actions, action) &&
      ['start', 'heartbeat', 'end'].includes(phase) && isIso(sinceIso) && isIso(lastSeenIso) &&
      (lastDone === null || (validDetails(lastDone) && typeof lastDone.ok === 'boolean' && isIso(lastDone.atIso)));
  });
}

interface BoardAssignment {
  readonly mode: 'work' | 'idle' | 'meeting';
  readonly count: number;
  readonly label: string;
  readonly statusKo: string;
  readonly statusText?: string;
  readonly source: HqAgentSourceKind;
}

export type BoardOffice = Readonly<Record<string, BoardAssignment | undefined>>;
export interface BoardActivityView {
  readonly rows: readonly string[];
  readonly needsYou: readonly string[];
  /** Null leaves the demo in control. A private board with no events has three idle desks. */
  readonly office: BoardOffice | null;
}

export interface BoardActivityEntry {
  readonly text: string;
  readonly source: BoardSourceInfo;
}

export interface BoardActivityEntries {
  readonly rows: readonly BoardActivityEntry[];
  readonly needsYou: readonly BoardActivityEntry[];
}

function activityLine(actor: BoardActor, fresh: boolean, now: number, locale: DevHqLocale) {
  const copy = BOARD_ACTIVITY_COPY[locale];
  if (!fresh) return `${copy.seen} ${seoulTime(actor.lastSeenIso, now)}`;
  if (actor.action === 'idle' || actor.phase === 'end') {
    const done = actor.lastDone;
    if (!done) return copy.actions.idle;
    const result = done.ok ? done.label : `${done.label} · ${copy.failed}`;
    return `${copy.actions.idle} · ${copy.last} ${result} (${seoulTime(done.atIso, now)})`;
  }
  const pr = actor.pr === null ? '' : `PR #${actor.pr} `;
  const minutes = Math.max(0, Math.floor((now - Date.parse(actor.sinceIso)) / 60_000));
  return `${copy.actions[actor.action]} · ${pr}${actor.task} · ${copy.minutes(minutes)}`;
}

export function boardActivityView(
  activity: BoardActivity | null | undefined, unlocked: boolean, now: number, locale: DevHqLocale = 'ko',
): BoardActivityView {
  if (!unlocked) return { office: null, rows: [], needsYou: [] };
  const cutoff = now - ACTIVITY_TTL_MS;
  const current = activity && Date.parse(activity.writtenAtIso) >= cutoff;
  const needsYou = current && activity.needsYouAtIso && Date.parse(activity.needsYouAtIso) >= cutoff ? activity.needsYou : [];
  const rows: string[] = [];
  const inactive: string[] = [];
  const active: Record<Role, Engine[]> = { anchor: [], mirror: [], forge: [], design: [] };
  for (const engine of ENGINES) {
    const actor = activity?.actors?.[engine];
    if (!actor) continue;
    const fresh = Boolean(current && Date.parse(actor.lastSeenIso) >= cutoff);
    const working = fresh && actor.phase !== 'end' && actor.action !== 'idle';
    if (working) active[actor.role].push(engine);
    (working ? rows : inactive).push(`${ROLE_NAMES[actor.role]} · ${engine} ${activityLine(actor, fresh, now, locale)}`);
  }
  function assignment(role: Role): BoardAssignment {
    const engines = active[role];
    const count = engines.length;
    const badge = count > 1 ? ` ×${count}` : '';
    const label = ROLE_NAMES[role] + badge + (count ? ` · ${engines.join(', ')}` : '');
    const mode = needsYou.length ? 'meeting' : count ? 'work' : 'idle';
    const action = activity?.actors?.[engines[0]]?.action ?? 'idle';
    const statusKo = mode === 'meeting' ? BOARD_ACTIVITY_COPY.ko.actions.waiting : BOARD_ACTIVITY_COPY.ko.actions[action];
    const statusText = mode === 'meeting' ? BOARD_ACTIVITY_COPY[locale].actions.waiting : BOARD_ACTIVITY_COPY[locale].actions[action];
    const source: HqAgentSourceKind = !activity ? 'not_connected' : !current ? 'unknown' : 'self_reported';
    return { mode, count, label, statusKo, statusText, source };
  }
  return {
    rows: [...rows, ...inactive], needsYou,
    office: { 'exec-cto': assignment('forge'), 'exec-aro': assignment('mirror'), 'exec-ceo': assignment('anchor') },
  };
}

/** Same rows as `boardActivityView`, paired with their honest `BoardSourceInfo`. */
export function boardActivityEntries(
  activity: BoardActivity | null | undefined,
  unlocked: boolean,
  now: number,
  locale: DevHqLocale = 'ko',
): BoardActivityEntries {
  if (!unlocked) return { rows: [], needsYou: [] };
  const cutoff = now - ACTIVITY_TTL_MS;
  const current = activity && Date.parse(activity.writtenAtIso) >= cutoff;
  const needsYouList =
    current && activity.needsYouAtIso && Date.parse(activity.needsYouAtIso) >= cutoff ? activity.needsYou : [];
  const needsYou = needsYouList.map((text) => ({
    text,
    source: resolveBoardSource({ kind: 'engine_activity', readable: true, timestampIso: activity?.needsYouAtIso, locale }, now),
  }));
  const activeRows: BoardActivityEntry[] = [];
  const inactiveRows: BoardActivityEntry[] = [];
  for (const engine of ENGINES) {
    const actor = activity?.actors?.[engine];
    if (!actor) continue;
    const fresh = Boolean(current && Date.parse(actor.lastSeenIso) >= cutoff);
    const working = fresh && actor.phase !== 'end' && actor.action !== 'idle';
    const ts =
      fresh && (actor.action === 'idle' || actor.phase === 'end') && actor.lastDone
        ? actor.lastDone.atIso
        : actor.lastSeenIso;
    const entry: BoardActivityEntry = {
      text: `${ROLE_NAMES[actor.role]} · ${engine} ${activityLine(actor, fresh, now, locale)}`,
      source: resolveBoardSource({ kind: 'engine_activity', readable: true, timestampIso: ts, locale }, now),
    };
    (working ? activeRows : inactiveRows).push(entry);
  }
  return { rows: [...activeRows, ...inactiveRows], needsYou };
}

export const BUBBLE_TTL_MS = 30 * 60_000;
type Speaker = typeof ROLE_NAMES[Role];
const ACTOR_IDS: Record<Speaker, string> = {
  Anchor: 'exec-ceo', Forge: 'exec-cto', Mirror: 'exec-aro', Prism: 'dept-cto-stitch',
};

export interface BoardLine {
  readonly speaker: Speaker;
  readonly text: string;
  readonly atIso: string;
  readonly task?: string;
}

function validSpeaker(value: unknown): value is Speaker {
  return typeof value === 'string' && Object.hasOwn(ACTOR_IDS, value);
}

function validLine(line: BoardLine) {
  const textOk = typeof line?.text === 'string' && line.text.trim().length > 0 &&
    (line.speaker === 'Anchor' || Array.from(line.text).length <= 140);
  return validSpeaker(line?.speaker) && isIso(line.atIso) && textOk &&
    (line.task === undefined || (typeof line.task === 'string' && Array.from(line.task).length <= 60));
}

export interface ActorSpeech {
  readonly bubble: string | null;
  readonly history: readonly BoardLine[];
  readonly source?: HqAgentSourceKind;
}

/** Missing actor = leave demo talk alone. A null bubble still has private history. */
export type BoardSpeech = Readonly<Record<string, ActorSpeech | undefined>>;

export function boardSpeechView(
  lines: readonly BoardLine[] | undefined,
  unlocked: boolean,
  now: number,
  speakersWithLines?: readonly Speaker[],
): BoardSpeech {
  if (!unlocked) return {};
  const list = lines ?? [];
  const hasLines = new Set<string>(speakersWithLines ?? list.map(line => line.speaker));
  if (!hasLines.size) return {};
  const view: Record<string, ActorSpeech> = {};
  for (const [speaker, id] of Object.entries(ACTOR_IDS)) {
    if (!hasLines.has(speaker)) continue;
    const history = list.filter(line => line.speaker === speaker).sort((a, b) => Date.parse(b.atIso) - Date.parse(a.atIso));
    const newest = history[0];
    const age = newest ? now - Date.parse(newest.atIso) : Infinity;
    const bubble = newest && age < BUBBLE_TTL_MS ? newest.text : null;
    if (bubble !== null && newest) {
      view[id] = { history, bubble, source: isIso(newest.atIso) ? 'self_reported' : 'unknown' };
    } else {
      view[id] = { history, bubble: null };
    }
  }
  return view;
}

export function wrapSpeech(text: string, width: number, measure: (row: string) => number) {
  const rows: string[] = [];
  let row = '';
  for (const char of text.replace(/\r\n?/g, '\n').trim()) {
    if (char === '\n') {
      if (rows.length === 2) return { rows, more: true };
      rows.push(row.trimEnd());
      row = '';
      continue;
    }
    if (rows.length === 2) return { rows, more: true };
    if (row && measure(row + char) > width) {
      rows.push(row.trimEnd());
      if (rows.length === 2) return { rows, more: true };
      row = '';
    }
    if (row || char !== ' ') row += char;
  }
  if (row) rows.push(row.trimEnd());
  return { rows, more: false };
}

import { BOARD_ACTIVITY_COPY } from '../devHqCopy.ts';
import type { DevHqLocale } from '../devHqTypes.ts';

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

export const CHECK_STATE_KO: Record<CheckState, string> = {
  passed: '통과',
  running: '진행 중',
  failed: '실패',
  cancelled: '취소됨',
  unknown: '결과 불명',
  none: '최근 기록 없음',
  unreadable: '읽지 못함',
};

export function readReasonKo(reason: string | null | undefined): string {
  return READ_REASONS[reason || ''] || '읽지 못했어요';
}

export function claudeReasonKo(status: string): string {
  return CLAUDE_REASONS[status] || '작업 목록을 읽지 못했어요';
}

const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
const CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit' });

/** Seoul time: `06:41` today, `12/21 06:41` on another day. */
export function seoulTime(iso: string | null | undefined, now: number = Date.now()): string {
  const ms = Date.parse(iso || '');
  if (!Number.isFinite(ms)) return '시각 없음';
  const day = DAY.format(ms);
  const clock = CLOCK.format(ms);
  return day === DAY.format(now) ? clock : `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} ${clock}`;
}

/** What a merge's deploy column says. */
export function deployTextKo(deploy: readonly { labelKo: string; state: DeployState }[]): { text: string; waiting: boolean } {
  if (deploy.length === 0) return { text: '배포 기록 없음', waiting: false };
  const waiting = deploy.filter((d) => d.state === 'waiting').map((d) => d.labelKo);
  if (waiting.length > 0) return { text: `${waiting.join('·')} 배포 대기`, waiting: true };
  if (deploy.some((d) => d.state === 'unknown')) return { text: '확인하지 못함', waiting: false };
  if (deploy.every((d) => d.state === 'not_needed')) return { text: '배포할 것 없음', waiting: false };
  return { text: '라이브', waiting: false };
}

export interface BoardCounts {
  /** null = could not be read, never shown as 0. */
  readonly working: number | null;
  readonly needsYou: number | null;
  readonly openPrs: number | null;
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

export function missingReasonKo(code: string | null): string {
  return (code && MISSING_REASON_KO[code]) || '읽지 못한 이유를 받지 못했어요';
}

export function boardCounts(board: DevBoardDto): BoardCounts {
  const claude = board.claude ?? NO_CLAUDE;
  const readable = board.github.repos.filter((r) => r.status === 'ok');
  const withChecks = readable.filter((r) => !r.failuresReason);
  return {
    working: claude.status === 'ok' ? claude.tasks.filter((t) => t.state === 'working').length : null,
    needsYou:
      claude.status === 'ok' ? claude.tasks.filter((t) => t.state === 'needs_you').length + board.approvals.count : null,
    openPrs: readable.length > 0 ? readable.reduce((n, r) => n + (r.openPrs?.length ?? 0), 0) : null,
    failing: withChecks.length > 0 ? withChecks.reduce((n, r) => n + (r.failures?.length ?? 0), 0) : null,
    missingRepos: board.github.repos.filter((r) => !withChecks.includes(r)).map((r) => r.labelKo),
    missingReasons: board.github.repos
      .filter((r) => !withChecks.includes(r))
      .map((r) => `${r.labelKo}: ${missingReasonKo((r as { failuresReason?: string | null; reason?: string | null }).failuresReason ?? (r as { reason?: string | null }).reason ?? null)}`),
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
}

export type BoardOffice = Readonly<Record<string, BoardAssignment | undefined>>;
export interface BoardActivityView {
  readonly rows: readonly string[];
  readonly needsYou: readonly string[];
  /** Null leaves the demo in control. A private board with no events has three idle desks. */
  readonly office: BoardOffice | null;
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
    return { mode, count, label, statusKo };
  }
  return {
    rows: [...rows, ...inactive], needsYou,
    office: { 'exec-cto': assignment('forge'), 'exec-aro': assignment('mirror'), 'exec-ceo': assignment('anchor') },
  };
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
    view[id] = { history, bubble: newest && age < BUBBLE_TTL_MS ? newest.text : null };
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
